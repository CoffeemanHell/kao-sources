import { cachedIn } from "../../core/cache.ts";
import { getJson, musicbrainzPauseLeft } from "../../core/http.ts";
import { sleep } from "../../core/time.ts";
import type { Fetch } from "../../core/types.ts";
import { state, TTL } from "./state.ts";

export const MUSICBRAINZ = "https://musicbrainz.org";
const API = `${MUSICBRAINZ}/ws/2`;
const MAX_GENRES = 3;

export type Artist = { mbid: string; name: string; country: string; type: string; begin: string; end: string; genres: string[] };
export type Album = {
  mbid: string; releaseMbid: string; title: string; artist: string; year: string; type: string; genres: string[];
};
export type Recording = {
  mbid: string; title: string; artist: string; artistMbid: string; album: string; albumMbid: string; year: string; date: string;
  lengthMs: number; isrc: string; onAlbum: boolean;
};
export type Track = { title: string; lengthMs: number };
/** "producer" with names, or a performer with what they play or sing. */
export type Credits = { roles: { role: string; names: string[] }[]; performers: { name: string; parts: string[] }[] };
export type Link = { type: string; url: string };
export type Member = { name: string; begin: string; end: string };
type ArtistDetails = {
  type: string; area: string; beginArea: string; members: Member[]; links: Link[]; wikidata: string; genres: string[];
};
type GroupDetails = { genres: string[]; wikidata: string; links: Link[] };
type Release = { groupMbid: string; tracks: Track[]; labels: string[]; credits: Credits };
type RecordingDetails = { isrc: string; genres: string[]; credits: Credits };

export const NO_CREDITS: Credits = { roles: [], performers: [] };

type Tag = { name?: string; count?: number };
type Credit = { name?: string; joinphrase?: string };

/** Lucene: the phrase goes in quotes, so only quotes and backslashes need escaping. */
const phrase = (field: string, value: string) => {
  const escaped = value.replaceAll(/["\\]/g, (char) => `\\${char}`);
  return `${field}:"${escaped}"`;
};

const creditOf = (credits: Credit[] | undefined) => (credits ?? []).map((c) => `${c?.name ?? ""}${c?.joinphrase ?? ""}`).join("").trim();
/** Every genre MusicBrainz voters gave, most votes first. */
const allGenres = (genres: Tag[] | undefined) =>
  (genres ?? []).filter((g) => g?.name).toSorted((a, b) => (b.count ?? 0) - (a.count ?? 0)).map((g) => String(g.name));
const genresOf = (tags: Tag[] | undefined) => allGenres(tags).slice(0, MAX_GENRES);
const yearOf = (date: unknown) => (typeof date === "string" ? date.slice(0, 4) : "");
const str = (value: unknown) => (typeof value === "string" ? value : "");

const isBusy = (error: unknown) => /\b503\b|paused/.test(String((error as Error)?.message));

const TRIES = 3;
// Details are waited for only within the search's budget; past it they keep trying in the background, so the
// answer is in the cache for the next search (MusicBrainz's global limit answers 503 to most requests at times).
const DETAIL_TRIES = 8;

/** MusicBrainz is often briefly busy (about half its answers at times): up to `tries` tries, each after the pause. */
const getMusicbrainz = async (url: string, fetcher?: Fetch, tries = TRIES): Promise<any> => {
  for (let tried = 1; ; tried++) {
    try {
      return await getJson(url, { fetcher });
    } catch (error) {
      if (tried >= tries || !isBusy(error)) throw error;
      await sleep(musicbrainzPauseLeft() + 10);
    }
  }
};

const lookup = <T>(key: string, path: string, read: (data: any) => T | null, policy: typeof TTL.search, fetcher?: Fetch) =>
  cachedIn(state.disk, `mb:${key}`, async () => {
    const tries = policy === TTL.entity ? DETAIL_TRIES : TRIES;
    const data = await getMusicbrainz(`${API}/${path}${path.includes("?") ? "&" : "?"}fmt=json`, fetcher, tries);
    return data ? read(data) : null;
  }, policy);

/** Artists by name or alias ("acdc"); null when MusicBrainz failed (busy), [] when it found none. */
export const searchArtists = (name: string, fetcher?: Fetch): Promise<Artist[] | null> => {
  const query = `${phrase("artist", name)} OR ${phrase("alias", name)}`;
  return lookup(`artist:${name.toLowerCase()}`, `artist?query=${encodeURIComponent(query)}&limit=5`, (data) =>
    (data.artists ?? []).map((a: any): Artist => ({
      mbid: str(a.id), name: str(a.name), country: str(a.country), type: str(a.type),
      begin: yearOf(a["life-span"]?.begin), end: yearOf(a["life-span"]?.end), genres: genresOf(a.tags),
    })), TTL.search, fetcher);
};

const toAlbum = (g: any): Album => ({
  mbid: str(g.id),
  releaseMbid: str((g.releases ?? []).find((r: any) => r?.status === "Official")?.id ?? g.releases?.[0]?.id),
  title: str(g.title), artist: creditOf(g["artist-credit"]), year: yearOf(g["first-release-date"]),
  type: str(g["primary-type"]), genres: genresOf(g.tags),
});

// A single is a song's: "creep" alone is no album.
const NO_SINGLES = " AND NOT primarytype:single";

/** Albums by title; null when MusicBrainz failed (busy), [] when it found none. */
export const searchAlbums = (title: string, fetcher?: Fetch): Promise<Album[] | null> =>
  lookup(`album:${title.toLowerCase()}`, `release-group?query=${encodeURIComponent(phrase("releasegroup", title) + NO_SINGLES)}&limit=5`, (data) =>
    (data["release-groups"] ?? []).map(toAlbum), TTL.search, fetcher);

/** Most words a query is split at: past it "artist album" queries are not tried. */
const MAX_SPLIT_WORDS = 12;

/** Every split of a text into an artist and a title, either way round, for one query; "" when there is none to make. */
const splitsOf = (text: string, field: "releasegroup" | "recording") => {
  const parts = text.trim().split(/\s+/);
  if (parts.length < 2 || parts.length > MAX_SPLIT_WORDS) return "";
  return parts.slice(1).flatMap((_, i) => {
    const [left, right] = [parts.slice(0, i + 1).join(" "), parts.slice(i + 1).join(" ")];
    return [`(${phrase("artist", left)} AND ${phrase(field, right)})`, `(${phrase(field, left)} AND ${phrase("artist", right)})`];
  }).join(" OR ");
};

/**
 * "king crimson red": every split into artist and album ("king" + "crimson red", "king crimson" + "red"), and the
 * same with the album first ("red king crimson"), in one request, so MusicBrainz is asked once whatever the split.
 * null when MusicBrainz failed (busy).
 */
export const searchArtistAlbums = async (text: string, fetcher?: Fetch): Promise<Album[] | null> => {
  const splits = splitsOf(text, "releasegroup");
  if (!splits) return [];
  const query = `(${splits})${NO_SINGLES}`;
  return lookup(`artist-album:${text.toLowerCase()}`, `release-group?query=${encodeURIComponent(query)}&limit=10`, (data) =>
    (data["release-groups"] ?? []).map(toAlbum), TTL.search, fetcher);
};

/** The album a recording came out on: the earliest official release that is not a compilation or live. */
const homeRelease = (releases: any[]) => {
  const official = releases.filter((x) => x?.status === "Official");
  const own = official.filter((x) => !(x?.["release-group"]?.["secondary-types"] ?? []).some((t: string) => t === "Compilation" || t === "Live"));
  const byDate = (list: any[]) => list.toSorted((a, b) => str(a?.date || "9999").localeCompare(str(b?.date || "9999")));
  return byDate(own)[0] ?? byDate(official)[0] ?? releases[0];
};

const toRecording = (r: any): Recording => {
  const release = homeRelease(r.releases ?? []);
  return {
    mbid: str(r.id), title: str(r.title), artist: creditOf(r["artist-credit"]), artistMbid: str(r["artist-credit"]?.[0]?.artist?.id),
    album: str(release?.title), albumMbid: str(release?.["release-group"]?.id), year: yearOf(r["first-release-date"]),
    date: str(r["first-release-date"]), lengthMs: Number(r.length) || 0, isrc: str(r.isrcs?.[0]),
    onAlbum: release?.["release-group"]?.["primary-type"] === "Album",
  };
};

/** null when MusicBrainz failed (busy), [] when it found nothing. */
const recordingsOrNull = (key: string, query: string, limit: number, fetcher?: Fetch): Promise<Recording[] | null> =>
  lookup(key, `recording?query=${encodeURIComponent(query)}&limit=${limit}`, (data) => (data.recordings ?? []).map(toRecording), TTL.search, fetcher);
const recordings = async (key: string, query: string, limit: number, fetcher?: Fetch) => (await recordingsOrNull(key, query, limit, fetcher)) ?? [];

const STUDIO = " AND status:official AND NOT secondarytype:live AND NOT video:true";

/**
 * Recordings with this title, as MusicBrainz ranks them (by text match, not by fame), and in the same request the
 * studio ones whose artist and title together are the text ("creep radiohead").
 */
export const searchRecordings = (title: string, fetcher?: Fetch): Promise<Recording[]> => {
  const splits = splitsOf(title, "recording");
  const query = phrase("recording", title);
  return recordings(`recording:${title.toLowerCase()}`, splits ? `${query} OR ((${splits})${STUDIO})` : query, splits ? 100 : 10, fetcher);
};

/** Studio recordings with this title released as singles (a known song nearly always was); null when MusicBrainz failed. */
export const searchSingles = (title: string, fetcher?: Fetch): Promise<Recording[] | null> =>
  recordingsOrNull(`singles:${title.toLowerCase()}`, `${phrase("recording", title)} AND primarytype:single${STUDIO}`, 100, fetcher);

/** One artist's studio recordings with this title (album and single versions). */
export const artistRecordings = (title: string, artistMbid: string, fetcher?: Fetch): Promise<Recording[]> =>
  recordings(`by:${artistMbid}:${title.toLowerCase()}`, `${phrase("recording", title)} AND arid:${artistMbid}${STUDIO}`, 25, fetcher);

// Roles shown by name, in this order; performers (instrument, vocal) are listed by person instead.
const ROLES = ["producer", "engineer", "recording", "mix", "mastering", "arranger", "design", "art direction", "photography"];
const PERFORMING = new Set(["instrument", "vocal", "performer"]);
// Links worth a visitor's click; MusicBrainz has many more (VIAF, IMDb, Songkick…).
const LINK_TYPES = ["official homepage", "bandcamp", "discogs", "allmusic", "soundcloud"];
const MAX_MEMBERS = 30;

/**
 * Band members, once each: MusicBrainz has one relation per stint and per instrument ("Ian McDonald" five times),
 * so a name's relations merge into its first year and last year (none while any stint is still open).
 */
const membersOf = (relations: any[]): Member[] => {
  const byName = new Map<string, { name: string; begins: string[]; ends: string[]; open: boolean }>();
  for (const r of relations) {
    if (r?.type !== "member of band" || r?.direction !== "backward" || !r?.artist?.name) continue;
    const name = str(r.artist.name);
    const key = r.artist.id ? str(r.artist.id) : name;
    const entry = byName.get(key) ?? { name, begins: [], ends: [], open: false };
    byName.set(key, entry);
    if (yearOf(r.begin)) entry.begins.push(yearOf(r.begin));
    if (yearOf(r.end)) entry.ends.push(yearOf(r.end));
    else entry.open = true;
  }
  const first = (years: string[]) => years.toSorted((a, b) => a.localeCompare(b))[0] ?? "";
  const last = (years: string[]) => years.toSorted((a, b) => b.localeCompare(a))[0] ?? "";
  return [...byName.values()].slice(0, MAX_MEMBERS)
    .map((e): Member => ({ name: e.name, begin: first(e.begins), end: e.open ? "" : last(e.ends) }));
};

/** The links of LINK_TYPES, http(s) only, one per type. */
const linksOf = (relations: Relation[]): Link[] => LINK_TYPES.flatMap((type) => {
  const url = str(relations.find((r) => r?.type === type)?.url?.resource);
  return /^https?:\/\//.test(url) ? [{ type, url }] : [];
});

type Relation = { type?: string; attributes?: string[]; artist?: { name?: string }; url?: { resource?: string } };

const NOT_A_PART = new Set(["lead vocals", "additional", "guest", "solo"]);

/** What a performer did: the instrument, or the kind of vocals. */
const partOf = (rel: Relation) => {
  const attributes = (rel.attributes ?? []).filter((a) => typeof a === "string");
  if (rel.type === "vocal") return attributes.find((a) => a.includes("vocal")) ?? "vocals";
  return attributes.find((a) => !NOT_A_PART.has(a)) ?? "";
};

const addTo = (map: Map<string, Set<string>>, key: string, value: string) => {
  if (!map.has(key)) map.set(key, new Set());
  if (value) map.get(key)!.add(value);
};

/** Credits from artist relations, duplicates dropped; a performer's part is its instrument, or "vocals". */
export const creditsOf = (relations: Relation[]): Credits => {
  const roles = new Map<string, Set<string>>();
  const performers = new Map<string, Set<string>>();
  for (const rel of relations) {
    const name = str(rel?.artist?.name);
    const type = str(rel?.type);
    if (!name || !type) continue;
    if (PERFORMING.has(type)) addTo(performers, name, partOf(rel));
    else if (ROLES.includes(type)) addTo(roles, type, name);
  }
  return {
    roles: ROLES.filter((role) => roles.has(role)).map((role) => ({ role, names: [...roles.get(role)!] })),
    performers: [...performers].map(([name, parts]) => ({ name, parts: [...parts] })),
  };
};

const wikidataOf = (relations: Relation[] | undefined) =>
  /\/(Q\d+)$/.exec(str((relations ?? []).find((r) => r?.type === "wikidata")?.url?.resource))?.[1] ?? "";

export const artistDetails = async (mbid: string, fetcher?: Fetch): Promise<ArtistDetails | null> =>
  mbid
    ? lookup(`artist-details:${mbid}`, `artist/${encodeURIComponent(mbid)}?inc=url-rels+genres+artist-rels`, (data): ArtistDetails => {
      const relations: any[] = data.relations ?? [];
      return {
        type: str(data.type), area: str(data.area?.name), beginArea: str(data["begin-area"]?.name),
        members: membersOf(relations),
        links: linksOf(relations),
        wikidata: wikidataOf(relations), genres: allGenres(data.genres),
      };
    }, TTL.entity, fetcher)
    : null;

export const groupDetails = async (mbid: string, fetcher?: Fetch): Promise<GroupDetails | null> =>
  mbid
    ? lookup(`group-details:${mbid}`, `release-group/${encodeURIComponent(mbid)}?inc=genres+url-rels`, (data): GroupDetails => ({
      genres: allGenres(data.genres), wikidata: wikidataOf(data.relations), links: linksOf(data.relations ?? []),
    }), TTL.entity, fetcher)
    : null;

/** "Elektra · 242 080, EKS 75007-2": each label once, with its catalog numbers. */
const labelsOf = (infos: any[]) => {
  const byLabel = new Map<string, Set<string>>();
  for (const info of infos) {
    const name = str(info?.label?.name);
    if (!name) continue;
    const number = str(info?.["catalog-number"]);
    // MusicBrainz writes "[none]" for a release without one.
    addTo(byLabel, name, number === "[none]" ? "" : number);
  }
  return [...byLabel].map(([name, numbers]) => (numbers.size ? `${name} · ${[...numbers].join(", ")}` : name));
};

/** One release of the album: tracks in order, labels with catalog numbers, and who made it. */
export const albumRelease = async (releaseMbid: string, fetcher?: Fetch): Promise<Release | null> =>
  releaseMbid
    ? lookup(`release:${releaseMbid}`, `release/${encodeURIComponent(releaseMbid)}?inc=recordings+labels+artist-rels+recording-level-rels+release-groups`, (data): Release => {
      const recordings = (data.media ?? []).flatMap((m: any) => m?.tracks ?? []);
      return {
        groupMbid: str(data["release-group"]?.id),
        tracks: recordings.map((t: any): Track => ({ title: str(t.title), lengthMs: Number(t.length) || 0 })),
        labels: labelsOf(data["label-info"] ?? []),
        credits: creditsOf([...(data.relations ?? []), ...recordings.flatMap((t: any) => t?.recording?.relations ?? [])]),
      };
    }, TTL.entity, fetcher)
    : null;

export const recordingDetails = async (mbid: string, fetcher?: Fetch): Promise<RecordingDetails | null> =>
  mbid
    ? lookup(`recording-details:${mbid}`, `recording/${encodeURIComponent(mbid)}?inc=isrcs+genres+artist-rels`, (data): RecordingDetails => ({
      isrc: str(data.isrcs?.[0]), genres: allGenres(data.genres), credits: creditsOf(data.relations ?? []),
    }), TTL.entity, fetcher)
    : null;
