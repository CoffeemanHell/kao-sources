// Artist and album cards from MusicBrainz, songs only with a music word ("music creep"). ListenBrainz listener
// counts keep obscure namesakes out; the owner's Navidrome, when set, is searched alongside and wins every field.
import { optional } from "../../core/http.ts";
import { debug } from "../../core/log.ts";
import { similarity, words } from "../../core/match.ts";
import type { Ctx, Fetch, InitCtx, Query, SettingField, Settings, Source, Tab } from "../../core/types.ts";
import { listeners, topRecordings } from "./listenbrainz.ts";
import { findLyrics } from "./lyrics.ts";
import { albumTracks, recordingIsrc, searchAlbums, searchArtists, searchRecordings, type Album, type Artist, type Recording } from "./musicbrainz.ts";
import { ndAlbumTracks, ndCover, ndSearch, type NdAlbum, type NdArtist, type NdSong } from "./navidrome.ts";
import { parseMusicQuery } from "./query.ts";
import { albumLabel, artistLabel, renderAlbum, renderArtist, renderSong, songLabel } from "./render.ts";
import { configureMusic, DEFAULT_MIN_LISTENERS, initMusic, state } from "./state.ts";

// Under index.ts's 9 s budget, with MusicBrainz's one request a second; lyrics get what is left.
const MUSIC_BUDGET_MS = 7000;
const COVER_ART = (mbid: string) => `https://coverartarchive.org/release-group/${mbid}/front-250`;

export const MUSIC_SETTINGS: SettingField[] = [
  {
    key: "minListeners", label: "Minimum listeners", type: "number", min: "0", default: String(DEFAULT_MIN_LISTENERS),
    description: "Hide artists and albums with fewer ListenBrainz listeners than this, so obscure namesakes stay out. Songs (\"music\" or \"song\" in the query) and anything in your Navidrome library skip this check. 0 shows everything.",
  },
  { key: "showLyrics", label: "Show lyrics", type: "toggle", default: "true", description: "Lyrics on song cards, from Navidrome, lrc.red or lrclib." },
  { key: "navidromeUrl", label: "Navidrome URL", type: "text", default: "", placeholder: "https://music.example.com", description: "Optional. Your Navidrome (or any Subsonic) server; its tags win over MusicBrainz. Only read on the server: visitors never see the address." },
  { key: "navidromeUser", label: "Navidrome user", type: "text", default: "" },
  { key: "navidromePassword", label: "Navidrome password", type: "password", default: "", secret: true },
];

const same = (a: string, b: string) => {
  const left = words(a).join(" ");
  return left !== "" && left === words(b).join(" ");
};
const signed = (url: string, ctx: Ctx) => (url && typeof ctx?.signProxyUrl === "function" ? ctx.signProxyUrl(url) : "");
const pick = <T>(owner: T | undefined, fallback: T) => (owner === undefined || owner === "" || (Array.isArray(owner) && !owner.length) ? fallback : owner);

/** Popular enough, or in the owner's library; a threshold of 0 never asks. */
const passes = async (kind: "artist" | "release_group", mbid: string, owned: boolean, fetcher?: Fetch) => {
  if (owned || state.minListeners === 0) return true;
  return ((await listeners(kind, [mbid], fetcher))[mbid] ?? 0) >= state.minListeners;
};

const artistTab = async (title: string, mb: Artist | undefined, nd: NdArtist | undefined, ctx: Ctx): Promise<Tab | null> => {
  const paired = mb && nd && (nd.mbid ? nd.mbid === mb.mbid : same(nd.name, mb.name));
  const base = paired || !nd ? mb : undefined;
  if (!base && !nd) return null;
  if (base && !(await passes("artist", base.mbid, Boolean(nd), ctx?.fetch))) return null;
  const mbid = base?.mbid ?? nd?.mbid ?? "";
  const [popular, image] = await Promise.all([
    mbid ? topRecordings(mbid, ctx?.fetch) : [],
    nd?.coverArt ? ndCover(nd.coverArt, ctx?.fetch) : "",
  ]);
  const view = {
    mbid, name: nd?.name ?? base!.name, genres: pick(nd?.genres, base?.genres ?? []), country: base?.country ?? "",
    begin: base?.begin ?? "", end: base?.end ?? "", image, popular: popular.map((r) => r.title).filter(Boolean),
  };
  return { label: artistLabel(view), html: renderArtist(view), score: similarity(title, view.name), ref: { type: "artist", id: mbid || `nd:${nd?.id}` } };
};

const albumTab = async (title: string, mb: Album | undefined, nd: NdAlbum | undefined, ctx: Ctx): Promise<Tab | null> => {
  const paired = mb && nd && (nd.mbid ? nd.mbid === mb.mbid : same(nd.title, mb.title) && same(nd.artist, mb.artist));
  const base = paired || !nd ? mb : undefined;
  if (!base && !nd) return null;
  if (base && !(await passes("release_group", base.mbid, Boolean(nd), ctx?.fetch))) return null;
  const mbid = base?.mbid ?? nd?.mbid ?? "";
  const [ndTracks, ndArt] = await Promise.all([
    nd ? ndAlbumTracks(nd.id, ctx?.fetch) : [],
    nd?.coverArt ? ndCover(nd.coverArt, ctx?.fetch) : "",
  ]);
  const tracks = ndTracks.length ? ndTracks : await albumTracks(base?.releaseMbid ?? "", ctx?.fetch);
  const view = {
    mbid, title: nd?.title ?? base!.title, artist: pick(nd?.artist, base?.artist ?? ""), year: pick(nd?.year, base?.year ?? ""),
    genres: pick(nd?.genres, base?.genres ?? []), tracks, cover: ndArt || (mbid ? signed(COVER_ART(mbid), ctx) : ""),
  };
  return { label: albumLabel(view), html: renderAlbum(view), score: similarity(title, view.title), ref: { type: "album", id: mbid || `nd:${nd?.id}` } };
};

const plainTabs = async (title: string, ctx: Ctx): Promise<Tab[]> => {
  const [artists, albums, nd] = await Promise.all([
    searchArtists(title, ctx?.fetch), searchAlbums(title, ctx?.fetch), ndSearch(title, "plain", ctx?.fetch),
  ]);
  const tabs = await Promise.all([
    artistTab(title, artists.find((a) => same(a.name, title)), nd.artists.find((a) => same(a.name, title)), ctx),
    albumTab(title, albums.find((a) => same(a.title, title)), nd.albums.find((a) => same(a.title, title)), ctx),
  ]);
  return tabs.filter((tab): tab is Tab => tab !== null);
};

const pairs = (song: NdSong, recording: Recording) =>
  song.mbid ? song.mbid === recording.mbid : same(song.title, recording.title) && same(song.artist, recording.artist);

const trackTabs = async (title: string, ctx: Ctx, until: number): Promise<Tab[]> => {
  const [recordings, nd] = await Promise.all([searchRecordings(title, ctx?.fetch), ndSearch(title, "track", ctx?.fetch)]);
  const exact = recordings.filter((r) => same(r.title, title));
  const songs = nd.songs.filter((s) => same(s.title, title));
  // The owner's copy of one of these recordings first, else the most listened-to one, else the owner's own.
  let base: Recording | undefined;
  let owned = songs.find((s) => exact.some((r) => pairs(s, r)));
  if (owned) base = exact.find((r) => pairs(owned!, r));
  else if (exact.length) {
    const counts = await listeners("recording", exact.map((r) => r.mbid), ctx?.fetch);
    base = exact.toSorted((a, b) => (counts[b.mbid] ?? 0) - (counts[a.mbid] ?? 0))[0];
  } else owned = songs[0];
  if (!base && !owned) return [];
  const mbid = base?.mbid ?? owned?.mbid ?? "";
  const isrc = base?.isrc || (base ? await recordingIsrc(base.mbid, ctx?.fetch) : "");
  const view = {
    mbid, title: owned?.title ?? base!.title, artist: pick(owned?.artist, base?.artist ?? ""), album: pick(owned?.album, base?.album ?? ""),
    year: pick(owned?.year, base?.year ?? ""), durationS: owned?.durationS || Math.round((base?.lengthMs ?? 0) / 1000),
    genres: owned?.genres ?? [], cover: "", lyrics: null as Awaited<ReturnType<typeof findLyrics>>,
  };
  const [cover, lyrics] = await Promise.all([
    owned?.coverArt ? ndCover(owned.coverArt, ctx?.fetch) : "",
    state.showLyrics
      ? optional(findLyrics({ title: view.title, artist: view.artist, album: view.album, durationS: view.durationS, isrc, nd: owned ?? null }, ctx?.fetch), until)
      : null,
  ]);
  view.cover = cover || (base?.albumMbid ? signed(COVER_ART(base.albumMbid), ctx) : "");
  view.lyrics = lyrics ?? null;
  return [{ label: songLabel(view), html: renderSong(view), score: 1, ref: { type: "track", id: mbid || `nd:${owned?.id}` } }];
};

export const music: Source = {
  id: "music",
  init: (ctx: InitCtx) => initMusic(ctx?.useCache),
  configure: (settings: Settings) => configureMusic(settings),
  wants: (q: Query) => q.isbn === null && q.bookTitle === null && parseMusicQuery(q.raw) !== null,
  async tabs(q: Query, ctx: Ctx) {
    const parsed = parseMusicQuery(q.raw);
    if (!parsed) return [];
    try {
      return parsed.kind === "plain" ? await plainTabs(parsed.title, ctx) : await trackTabs(parsed.title, ctx, Date.now() + MUSIC_BUDGET_MS);
    } catch (error) {
      debug("music:", error);
      return [];
    }
  },
};
