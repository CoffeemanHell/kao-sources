// Artist and album cards from MusicBrainz, songs only with a music word ("music creep"). ListenBrainz listener
// counts keep obscure namesakes out; the owner's Navidrome, when set, is searched alongside and wins every field.
import { signed } from "../../core/card.ts";
import { optional } from "../../core/http.ts";
import { debug } from "../../core/log.ts";
import { sameWords, similarity, words } from "../../core/match.ts";
import type { Ctx, Fetch, InitCtx, Query, SettingField, Settings, Source, Tab } from "../../core/types.ts";
import { listeners, topRecordings } from "./listenbrainz.ts";
import { findLyrics } from "./lyrics.ts";
import { contentLanguage } from "../../core/locale.ts";
import {
  albumRelease, artistDetails, groupDetails, NO_CREDITS, recordingDetails, searchAlbums, searchArtistAlbums, searchArtists, searchRecordings,
  searchSingles, artistRecordings,
  type Album, type Artist, type Recording,
} from "./musicbrainz.ts";
import { isMusician, musicNamed, NAME_MS, songArtist, wikiSong, wikiAlbum, wikiAlbumNamed, wikiArtist, wikidataOf, wikiSummary, type WikiAlbum, type WikiArtist } from "./wiki.ts";
import { ndAlbumTracks, ndCover, ndSearch, type NdAlbum, type NdArtist, type NdSong } from "./navidrome.ts";
import { parseMusicQuery, type MusicQuery } from "./query.ts";
import { albumLabel, artistLabel, renderAlbum, renderArtist, renderSong, songLabel } from "./render.ts";
import { configureMusic, DEFAULT_MIN_LISTENERS, initMusic, state } from "./state.ts";

// Under index.ts's 9 s budget, with MusicBrainz's one request a second; lyrics get what is left.
const MUSIC_BUDGET_MS = 7000;
// What MusicBrainz's first searches leave of it: a busy one (three tries, each after a pause) must not eat the time
// the fallbacks (Wikidata, the other search) and the card's details need. Half of a shorter budget.
const FALLBACK_MS = 2500;
const NO_ND: Awaited<ReturnType<typeof ndSearch>> = { artists: [], albums: [], songs: [] };
// The original upload, the best Cover Art Archive has; degoog's image proxy takes up to 25 MB.
const COVER_ART = (mbid: string) => `https://coverartarchive.org/release-group/${mbid}/front`;

export const MUSIC_SETTINGS: SettingField[] = [
  {
    key: "minListeners", label: "Minimum listeners", type: "number", min: "0", default: String(DEFAULT_MIN_LISTENERS),
    description: "Hide artists and albums with fewer ListenBrainz listeners than this, so obscure namesakes stay out. Songs (\"music\" or \"song\" in the query) and anything in your Navidrome library skip this check. 0 shows everything.",
  },
  {
    key: "listenbrainzToken", label: "ListenBrainz token", type: "password", default: "", secret: true,
    description: "Optional. ListenBrainz gives an artist's most played songs only to its users: with your token (free at https://listenbrainz.org/settings/) artist cards list them. Only read on the server.",
  },
  { key: "showLyrics", label: "Show lyrics", type: "toggle", default: "true", description: "Lyrics on song cards, from Navidrome, lrc.red or lrclib." },
  { key: "navidromeUrl", label: "Navidrome URL", type: "text", default: "", placeholder: "https://music.example.com", description: "Optional. Your Navidrome (or any Subsonic) server; its tags win over MusicBrainz. Only read on the server: visitors never see the address." },
  { key: "navidromeUser", label: "Navidrome user", type: "text", default: "" },
  { key: "navidromePassword", label: "Navidrome password", type: "password", default: "", secret: true },
];

/** One credit's words all in the other's: "Jim Morrison; The Doors" and "Jim Morrison, music by The Doors". */
const sameArtist = (a: string, b: string) => {
  const [x, y] = [words(a), words(b)];
  if (!x.length || !y.length) return false;
  const [short, long] = x.length <= y.length ? [x, new Set(y)] : [y, new Set(x)];
  return short.every((w) => long.has(w));
};
/** A title without its edition: "King for a Day… (2016 Remaster) [Deluxe Edition]" is the album "King for a Day…". */
export const bare = (title: string) => {
  let text = title.trimEnd();
  // One trailing "(…)" or "[…]" at a time: a loop, not a backtracking regex.
  for (let match = /[([][^()[\]]*[)\]]$/.exec(text); match; match = /[([][^()[\]]*[)\]]$/.exec(text)) text = text.slice(0, match.index).trimEnd();
  return text || title;
};
/** The same name, with or without its "The": "beatles" is The Beatles. */
const sameName = (a: string, b: string) => {
  const [x, y] = [a, b].map((name) => name.trim().replace(/^the\s(?=\s*\S)/i, ""));
  return sameWords(x, y);
};
const closeness = (title: string, name: string) => (sameName(title, name) ? 1 : similarity(title, name));
const pick = <T>(owner: T | undefined, fallback: T) => (owner === undefined || owner === "" || (Array.isArray(owner) && !owner.length) ? fallback : owner);

/**
 * The MusicBrainz candidate to build on: the owner's copy when Navidrome has one (no threshold), none when Navidrome
 * has an unpaired one (its card stands alone), else the first exact namesake popular enough (a threshold of 0 never asks).
 * A query that named the artist and the album (`named`) is no namesake: its first candidate stands.
 * A ListenBrainz that is down or late says nothing about fame: the candidate Wikidata knows (`fame.known`) stands in,
 * unless its own count is there after all and too low.
 */
const choose = async <T extends { mbid: string }>(
  fame: { kind: "artist" | "release_group"; known: () => Promise<string | undefined> }, candidates: T[], owned: boolean, pairs: ((candidate: T) => boolean)[], until: number, fetcher?: Fetch, named = false,
): Promise<T | undefined> => {
  // Each rule is tried over every candidate before the next, looser one.
  if (owned) return pairs.map((rule) => candidates.find(rule)).find(Boolean);
  if (!candidates.length || state.minListeners === 0 || named) return candidates[0];
  const asked = listeners(fame.kind, candidates.map((c) => c.mbid), fetcher);
  const popular = (counts: Awaited<typeof asked> | null) => candidates.find((c) => (counts?.[c.mbid] ?? 0) >= state.minListeners);
  // Half the time left, so that Wikidata still has the other half.
  const counts = await optional(asked, (Date.now() + until) / 2);
  const chosen = popular(counts);
  if (chosen || (counts && candidates.every((c) => counts[c.mbid] !== null))) return chosen;
  const known = await optional(fame.known(), until);
  const byNow = await optional(asked, Date.now());
  const standIn = candidates.find((c) => c.mbid === known && (byNow?.[c.mbid] ?? null) === null);
  return standIn ?? popular(await optional(asked, until));
};

/**
 * The Wikipedia summary, when there is time. The Wikidata item comes from Wikidata itself (the item that names the
 * MBID), so it does not wait in MusicBrainz's queue; only an item without the MBID falls back on MusicBrainz's link.
 */
const summaryOf = (property: "P434" | "P436", mbid: string, details: Promise<{ wikidata: string } | null>, ctx: Ctx, until: number) =>
  optional((async () => {
    const qid = (await wikidataOf(property, mbid, ctx?.fetch).catch(() => null)) || (await details.catch(() => null))?.wikidata;
    return qid ? wikiSummary(qid, contentLanguage(ctx?.locale), ctx?.fetch) : null;
  })(), until);

const artistTab = async (title: string, mbs: Artist[], nd: NdArtist | undefined, ctx: Ctx, until: number): Promise<Tab | null> => {
  const known = async () => (await wikiArtist(title, ctx?.fetch))?.mbid;
  const base = await choose({ kind: "artist", known }, mbs, Boolean(nd), [(a) => (nd?.mbid ? nd.mbid === a.mbid : sameName(nd?.name ?? "", a.name))], until, ctx?.fetch);
  if (!base && !nd) return null;
  const mbid = base?.mbid ?? nd?.mbid ?? "";
  const detailsTask = artistDetails(mbid, ctx?.fetch);
  detailsTask.catch(() => { });
  const [popular, image, details, summary, onWikidata] = await Promise.all([
    mbid ? optional(topRecordings(mbid, ctx?.fetch), until).then((top) => top ?? []) : [],
    nd?.coverArt ? optional(ndCover(nd.coverArt, ctx?.fetch), until).then((art) => art ?? "") : "",
    optional(detailsTask, until),
    summaryOf("P434", mbid, detailsTask, ctx, until),
    optional(isMusician(mbid, ctx?.fetch), until),
  ]);
  const view = {
    mbid, name: nd?.name ?? base!.name, genres: pick(nd?.genres, pick(details?.genres, base?.genres ?? [])), country: base?.country ?? "",
    begin: base?.begin ?? "", end: base?.end ?? "", image, popular: popular.map((r) => r.title).filter(Boolean),
    origin: [details?.beginArea, details?.area].filter((place, i, all) => place && all.indexOf(place) === i).join(", "),
    members: details?.members ?? [], links: details?.links ?? [], summary: summary ?? null,
  };
  // One of the two must say so: without an answer in time, an actor's filmography stands alone. The search's own tags
  // do not count ("actor", "american").
  const musician = Boolean(details?.genres.length) || onWikidata === true;
  return {
    label: artistLabel(view), html: renderArtist(view), score: closeness(title, view.name), ref: { type: "artist", id: mbid || `nd:${nd?.id}` },
    noMusician: !nd && !musician,
  };
};

// Navidrome tags an album with a release id, MusicBrainz search gives release groups: the id pairs with either, and
// Navidrome's never builds a release-group link or cover.
const albumTab = async (title: string, mbs: Album[], nd: NdAlbum | undefined, ctx: Ctx, until: number, named = false): Promise<Tab | null> => {
  const byId = (a: Album) => Boolean(nd?.mbid) && (nd!.mbid === a.mbid || nd!.mbid === a.releaseMbid);
  const byName = (a: Album) => Boolean(nd) && sameName(bare(nd!.title), bare(a.title)) && sameArtist(nd!.artist, a.artist);
  const known = async () => {
    const items = await Promise.all(mbs.map((a) => wikidataOf("P436", a.mbid, ctx?.fetch)));
    return mbs.find((_, i) => items[i])?.mbid;
  };
  const base = await choose({ kind: "release_group", known }, mbs, Boolean(nd), [byId, byName], until, ctx?.fetch, named);
  if (!base && !nd) return null;
  // The owner's own edition when Navidrome has its release id: its label and credits, and details even when the
  // MusicBrainz search failed. An id equal to the group's is the group itself.
  const ownRelease = nd?.mbid && nd.mbid !== base?.mbid ? nd.mbid : "";
  const releaseTask = albumRelease(ownRelease || base?.releaseMbid || "", ctx?.fetch);
  releaseTask.catch(() => { });
  const groupTask = base
    ? groupDetails(base.mbid, ctx?.fetch)
    : releaseTask.catch(() => null).then((release) => groupDetails(release?.groupMbid || nd?.mbid || "", ctx?.fetch));
  groupTask.catch(() => { });
  const [ndTracks, ndArt, release, group, summary] = await Promise.all([
    // A slow Navidrome costs its tracks and cover, never the whole source (degoog drops it past 9 s).
    nd ? optional(ndAlbumTracks(nd.id, ctx?.fetch), until).then((tracks) => tracks ?? []) : [],
    nd?.coverArt ? optional(ndCover(nd.coverArt, ctx?.fetch), until).then((art) => art ?? "") : "",
    // A busy MusicBrainz costs the track list and credits, never the whole card.
    optional(releaseTask, until),
    optional(groupTask, until),
    summaryOf("P436", base?.mbid ?? "", groupTask, ctx, until),
  ]);
  const mbid = base?.mbid || release?.groupMbid || "";
  const view = {
    mbid, title: nd?.title ?? base!.title, artist: pick(nd?.artist, base?.artist ?? ""), year: pick(nd?.year, base?.year ?? ""),
    genres: pick(nd?.genres, pick(group?.genres, base?.genres ?? [])), tracks: ndTracks.length ? ndTracks : release?.tracks ?? [],
    cover: ndArt || (mbid ? signed(COVER_ART(mbid), ctx) : ""),
    labels: release?.labels ?? [], credits: release?.credits ?? NO_CREDITS, summary: summary ?? null, links: group?.links ?? [],
  };
  return { label: albumLabel(view), html: renderAlbum(view), score: Math.max(closeness(title, view.title), closeness(title, `${view.artist} ${view.title}`)), ref: { type: "album", id: mbid || `nd:${nd?.id}` } };
};

const asAlbum = (known: WikiAlbum): Album => ({ ...known, releaseMbid: "", type: "Album", genres: [] });

const plainTabs = async (title: string, ctx: Ctx, ms: number): Promise<Tab[]> => {
  const until = Date.now() + ms;
  const fallbackMs = Math.min(FALLBACK_MS, ms / 2);
  // One failed search (a busy MusicBrainz) costs its own card only.
  const searchBy = until - fallbackMs;
  // A busy MusicBrainz (null, not "none"): Wikidata names the artist and the album with their MBIDs, in one lookup;
  // the details come later or from the cache. Asked before the searches are given up, and for half the fallback time
  // at most: the cards still need their own lookups. A name Wikidata does not know is MusicBrainz's again.
  const find = async <T extends { mbid: string }>(search: Promise<T[] | null>, known: () => Promise<T | null>, name: (hit: T) => string): Promise<T[]> => {
    const early = await optional(search, searchBy - fallbackMs / 2);
    const standIn = early ? null : await optional(known(), until - fallbackMs / 2);
    // MusicBrainz's hits, when they came meanwhile, follow the stand-in: it can be a namesake with too few listeners.
    const found = early ?? (await optional(search, standIn ? Date.now() : searchBy)) ?? [];
    const hits = found.filter((hit) => sameName(name(hit), title));
    return standIn ? [standIn, ...hits.filter((hit) => hit.mbid !== standIn.mbid)] : hits;
  };
  const [artistHits, foundAlbums, nd] = await Promise.all([
    find<Artist>(searchArtists(title, ctx?.fetch), async () => {
      const known = await wikiArtist(title, ctx?.fetch);
      return known && { ...known, country: "", type: "", begin: "", end: "", genres: [] };
    }, (artist) => artist.name),
    find<Album>(searchAlbums(title, ctx?.fetch), async () => {
      const known = await wikiAlbumNamed(title, ctx?.fetch);
      return known && asAlbum(known);
    }, (album) => album.title),
    optional(ndSearch(title, "plain", ctx?.fetch), searchBy).then((found) => found ?? NO_ND),
  ]);
  const ndArtist = nd.artists.find((a) => sameName(a.name, title));
  let albumHits = foundAlbums;
  let ndAlbum = nd.albums.find((a) => sameName(bare(a.title), title));
  let split = false;
  // Neither an artist nor an album by that name: the artist and the album in one query, either way round ("king
  // crimson red", "red king crimson"). Only then: most plain queries are not music, and each costs a request.
  if (!artistHits.length && !ndArtist && !albumHits.length && !ndAlbum) {
    const named = (a: { artist: string; title: string }) =>
      sameName(`${a.artist} ${bare(a.title)}`, title) || sameName(`${bare(a.title)} ${a.artist}`, title);
    ndAlbum = nd.albums.find(named);
    // A busy MusicBrainz leaves Wikidata half the fallback time to name the album.
    const both = await optional(searchArtistAlbums(title, ctx?.fetch), until - fallbackMs / 2);
    const wiki = both ? null : await optional(wikiAlbum(title, ctx?.fetch), until);
    const found = (both ?? (wiki ? [asAlbum(wiki)] : [])).filter(named);
    albumHits = found.toSorted((a, b) => Number(b.type === "Album") - Number(a.type === "Album"));
    split = true;
  }
  const tabs = await Promise.allSettled([
    artistTab(title, artistHits, ndArtist, ctx, until),
    albumTab(title, albumHits, ndAlbum, ctx, until, split),
  ]);
  return tabs.flatMap((tab) => (tab.status === "fulfilled" && tab.value ? [tab.value] : []));
};

const pairs = (song: NdSong, recording: Recording) =>
  song.mbid ? song.mbid === recording.mbid : sameWords(song.title, recording.title) && sameWords(song.artist, recording.artist);

// A partial date ("1970", "1970-02") sorts after every full date it could be: a known day beats a guess, and the
// order stays total. No date sorts last.
const dateKey = (r: Recording) => {
  const date = r.date || r.year || "9999";
  return date.length < 10 ? `${date}~` : date;
};
const byDate = (a: Recording, b: Recording) => dateKey(a).localeCompare(dateKey(b));

/** The most listened-to recording, on a tie the earliest; past `until` the first by date. */
const mostListened = async (list: Recording[], ctx: Ctx, until: number) => {
  const counts = (await optional(listeners("recording", list.map((r) => r.mbid), ctx?.fetch), until)) ?? {};
  return list.toSorted((a, b) => (counts[b.mbid] ?? 0) - (counts[a.mbid] ?? 0) || byDate(a, b))[0];
};


/**
 * The song's original: its first performer on Wikidata (`known`), else the most listened-to artist among those who
 * put it out as a single; then that artist's studio takes, earliest first, the album take before the single edit,
 * then the most listened-to. Empty when neither names an artist. Past `until` the steps fall back on what is known
 * (the singles, the first artist); with MusicBrainz busy, Wikidata's artist alone still makes a card.
 */
const originalOf = async (title: string, singles: Recording[], known: WikiArtist | null, ctx: Ctx, until: number): Promise<Recording[]> => {
  const artists = known ? [known.mbid] : [...new Set(singles.map((r) => r.artistMbid).filter(Boolean))];
  if (!artists.length) return [];
  const fame = known ? {} : (await optional(listeners("artist", artists, ctx?.fetch), until)) ?? {};
  const artist = artists.toSorted((a, b) => (fame[b] ?? 0) - (fame[a] ?? 0))[0];
  const own = ((await optional(artistRecordings(title, artist, ctx?.fetch), until)) ?? []).filter((r) => sameWords(r.title, title));
  const sung = singles.filter((r) => r.artistMbid === artist);
  // No recording at all (a busy MusicBrainz): Wikidata's artist alone.
  const bareTake = known && !sung.length
    ? [{ mbid: "", title, artist: known.name, artistMbid: known.mbid, album: "", albumMbid: "", year: "", date: "", lengthMs: 0, isrc: "", onAlbum: false }]
    : sung;
  const takes = own.length ? own : bareTake;
  const counts = (await optional(listeners("recording", takes.map((r) => r.mbid), ctx?.fetch), until)) ?? {};
  return takes.toSorted((a, b) => byDate(a, b) || Number(b.onAlbum) - Number(a.onAlbum) || (counts[b.mbid] ?? 0) - (counts[a.mbid] ?? 0));
};

/** The song Wikidata names: the best known by exactly this name, else the one whose title and performer are the text. */
const knownSong = async (asked: string, ctx: Ctx): Promise<{ title: string; artist: WikiArtist } | null> => {
  const artist = await songArtist(asked, ctx?.fetch);
  if (artist) return { title: asked, artist };
  return asked.includes(" ") ? wikiSong(asked, ctx?.fetch) : null;
};

/** The recordings a search asks for (`original` when they are the original artist's) and the owner's copies of the song. */
const findSong = async (asked: string, ctx: Ctx, until: number): Promise<{ original: Recording[]; exact: Recording[]; songs: NdSong[] }> => {
  const searchBy = until - Math.min(FALLBACK_MS, (until - Date.now()) / 2);
  const [singles, nd, song] = await Promise.all([
    optional(searchSingles(asked, ctx?.fetch), searchBy), optional(ndSearch(asked, "track", ctx?.fetch), searchBy).then((found) => found ?? NO_ND),
    optional(knownSong(asked, ctx), until),
  ]);
  const title = song?.title ?? asked;
  const hits = (singles ?? []).filter((r) => sameWords(r.title, title));
  // "creep radiohead": the artist and the song in one query, either way round.
  const both = (s: { artist: string; title: string }) => sameWords(`${s.artist} ${s.title}`, asked) || sameWords(`${s.title} ${s.artist}`, asked);
  // A cover named after the artist ("Creep (Radiohead)") has the words of the search, but is not the song it asks for.
  const whole = (r: Recording) => sameWords(bare(r.title), title);
  let original = song || hits.some(whole) ? await originalOf(title, hits, song?.artist ?? null, ctx, until) : [];
  // Neither names the original (an album track, only live, or a busy MusicBrainz): the most listened-to of
  // MusicBrainz's own hits, which is seldom a cover.
  const wide = original.length ? [] : (await optional(searchRecordings(asked, ctx?.fetch), until)) ?? [];
  const named = wide.some(whole) ? [] : wide.filter(both);
  if (!named.length && !original.length && hits.length) original = await originalOf(title, hits, null, ctx, until);
  const found = named.length ? named : wide.filter((r) => sameWords(r.title, title));
  return { original, exact: original.length ? original : found, songs: nd.songs.filter((s) => sameWords(s.title, title) || both(s)) };
};

const trackTabs = async (asked: string, ctx: Ctx, until: number): Promise<Tab[]> => {
  const { original, exact, songs } = await findSong(asked, ctx, until);
  // The owner's copy of one of these recordings first (or of another take by the original's artist: Navidrome's
  // tags win), else the original, else the owner's own. Another artist's cover never stands in for the original.
  let base: Recording | undefined;
  let owned = songs.find((s) => exact.some((r) => pairs(s, r)))
    ?? (original.length ? songs.find((s) => sameWords(s.artist, original[0].artist)) : undefined);
  if (owned) base = exact.find((r) => pairs(owned!, r)) ?? original[0];
  else if (exact.length) base = original.length ? original[0] : await mostListened(exact, ctx, until);
  else owned = songs[0];
  if (!base && !owned) return [];
  // The owner's copy is the card (its tags win, even for another take): its MBID first. Wikidata's stand-in has
  // none ("", not undefined), so `||`.
  const mbid = owned?.mbid || base?.mbid || "";
  const view = {
    mbid, title: owned?.title ?? base!.title, artist: pick(owned?.artist, base?.artist ?? ""), album: pick(owned?.album, base?.album ?? ""),
    year: pick(owned?.year, base?.year ?? ""), durationS: owned?.durationS || Math.round((base?.lengthMs ?? 0) / 1000),
    genres: owned?.genres ?? [], cover: "", lyrics: null as Awaited<ReturnType<typeof findLyrics>>, credits: NO_CREDITS,
  };
  // Credits, genres and the ISRC lyrics need come in one lookup, inside the deadline.
  const detailsTask = recordingDetails(mbid, ctx?.fetch);
  detailsTask.catch(() => { });
  const [cover, lyrics, details, group] = await Promise.all([
    owned?.coverArt ? optional(ndCover(owned.coverArt, ctx?.fetch), until).then((art) => art ?? "") : "",
    state.showLyrics
      ? optional((async () => {
        const isrc = base?.isrc || (await detailsTask.catch(() => null))?.isrc || "";
        return findLyrics({ title: view.title, artist: view.artist, album: view.album, durationS: view.durationS, isrc, nd: owned ?? null }, ctx?.fetch);
      })(), until)
      : null,
    optional(detailsTask, until),
    // A recording seldom has genres of its own: its album's stand in.
    view.genres.length ? null : optional(groupDetails(base?.albumMbid ?? "", ctx?.fetch), until),
  ]);
  view.credits = details?.credits ?? NO_CREDITS;
  view.genres = pick(view.genres, pick(details?.genres, group?.genres ?? []));
  view.cover = cover || (base?.albumMbid ? signed(COVER_ART(base.albumMbid), ctx) : "");
  view.lyrics = lyrics ?? null;
  const id = mbid || (owned ? `nd:${owned.id}` : `wd:${view.artist}:${view.title}`);
  return [{ label: songLabel(view), html: renderSong(view), score: 1, ref: { type: "track", id } }];
};

export const music: Source = {
  id: "music",
  init: (ctx: InitCtx) => initMusic(ctx?.useCache),
  configure: (settings: Settings) => configureMusic(settings),
  wants: (q: Query) => q.isbn === null && q.bookTitle === null && parseMusicQuery(q.raw) !== null,
  // "creep song" asks for the song itself: that one is waited for.
  extra: (q: Query) => parseMusicQuery(q.raw)?.kind === "plain",
  // MusicBrainz is often busy, and has nothing to add to a writer who makes no music. Someone TMDB knows for anything
  // else can be a namesake of that writer (John Williams, the composer and the novelist).
  beside: (tabs: Tab[]) =>
    !tabs.some((tab) => tab.ref?.type === "author" && !tab.musician) || tabs.some((tab) => tab.ref?.type === "person" && tab.books !== "before"),
  async tabs(q: Query, ctx: Ctx, _t?: unknown, ms = MUSIC_BUDGET_MS) {
    const parsed = parseMusicQuery(q.raw);
    if (!parsed) return [];
    const until = Date.now() + ms;
    const find = ({ kind, title }: MusicQuery, by: number) => (kind === "plain" ? plainTabs(title, ctx, by - Date.now()) : trackTabs(title, ctx, by));
    try {
      // "roxy music", "the black album", "your song": the music word is part of the name.
      const whole = q.raw.trim().replaceAll(/\s+/g, " ");
      const nameMs = Math.min(NAME_MS, ms / 2);
      const named = parsed.title === whole ? null : await optional(musicNamed(whole, ctx?.fetch, nameMs), Date.now() + nameMs);
      // A name whose card does not come (too few listeners, a busy MusicBrainz) leaves the other search its time.
      const wholeBy = until - Math.min(FALLBACK_MS, (until - Date.now()) / 2);
      const tabs = named ? await find({ kind: named, title: whole }, wholeBy) : [];
      return tabs.length ? tabs : await find(parsed, until);
    } catch (error) {
      debug("music:", error);
      return [];
    }
  },
};
