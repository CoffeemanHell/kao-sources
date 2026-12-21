import { cachedIn } from "../../core/cache.ts";
import { getJson, musicbrainzPauseLeft } from "../../core/http.ts";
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
  mbid: string; title: string; artist: string; album: string; albumMbid: string; year: string; lengthMs: number; isrc: string;
};
export type Track = { title: string; lengthMs: number };

type Tag = { name?: string; count?: number };
type Credit = { name?: string; joinphrase?: string };

/** Lucene: the phrase goes in quotes, so only quotes and backslashes need escaping. */
const phrase = (field: string, value: string) => {
  const escaped = value.replaceAll(/["\\]/g, (char) => `\\${char}`);
  return `${field}:"${escaped}"`;
};

const genresOf = (tags: Tag[] | undefined) =>
  (tags ?? []).filter((tag) => tag?.name).toSorted((a, b) => (b.count ?? 0) - (a.count ?? 0)).slice(0, MAX_GENRES).map((tag) => String(tag.name));
const creditOf = (credits: Credit[] | undefined) => (credits ?? []).map((c) => `${c?.name ?? ""}${c?.joinphrase ?? ""}`).join("").trim();
const yearOf = (date: unknown) => (typeof date === "string" ? date.slice(0, 4) : "");
const str = (value: unknown) => (typeof value === "string" ? value : "");

const isBusy = (error: unknown) => /\b503\b|paused/.test(String((error as Error)?.message));

const TRIES = 3;

/** MusicBrainz is often briefly busy (about half its answers at times): up to TRIES tries, each after the pause. */
const getMusicbrainz = async (url: string, fetcher?: Fetch): Promise<any> => {
  for (let tried = 1; ; tried++) {
    try {
      return await getJson(url, { fetcher });
    } catch (error) {
      if (tried >= TRIES || !isBusy(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, musicbrainzPauseLeft() + 10));
    }
  }
};

const lookup = <T>(key: string, path: string, read: (data: any) => T | null, policy: typeof TTL.search, fetcher?: Fetch) =>
  cachedIn(state.disk, `mb:${key}`, async () => {
    const data = await getMusicbrainz(`${API}/${path}${path.includes("?") ? "&" : "?"}fmt=json`, fetcher);
    return data ? read(data) : null;
  }, policy);

export const searchArtists = async (name: string, fetcher?: Fetch): Promise<Artist[]> =>
  (await lookup(`artist:${name.toLowerCase()}`, `artist?query=${encodeURIComponent(phrase("artist", name))}&limit=5`, (data) =>
    (data.artists ?? []).map((a: any): Artist => ({
      mbid: str(a.id), name: str(a.name), country: str(a.country), type: str(a.type),
      begin: yearOf(a["life-span"]?.begin), end: yearOf(a["life-span"]?.end), genres: genresOf(a.tags),
    })), TTL.search, fetcher)) ?? [];

export const searchAlbums = async (title: string, fetcher?: Fetch): Promise<Album[]> =>
  (await lookup(`album:${title.toLowerCase()}`, `release-group?query=${encodeURIComponent(phrase("releasegroup", title))}&limit=5`, (data) =>
    (data["release-groups"] ?? []).map((g: any): Album => ({
      mbid: str(g.id),
      releaseMbid: str((g.releases ?? []).find((r: any) => r?.status === "Official")?.id ?? g.releases?.[0]?.id),
      title: str(g.title), artist: creditOf(g["artist-credit"]), year: yearOf(g["first-release-date"]),
      type: str(g["primary-type"]), genres: genresOf(g.tags),
    })), TTL.search, fetcher)) ?? [];

export const searchRecordings = async (title: string, fetcher?: Fetch): Promise<Recording[]> =>
  (await lookup(`recording:${title.toLowerCase()}`, `recording?query=${encodeURIComponent(phrase("recording", title))}&limit=10`, (data) =>
    (data.recordings ?? []).map((r: any): Recording => {
      const release = (r.releases ?? []).find((x: any) => x?.status === "Official") ?? r.releases?.[0];
      return {
        mbid: str(r.id), title: str(r.title), artist: creditOf(r["artist-credit"]), album: str(release?.title),
        albumMbid: str(release?.["release-group"]?.id), year: yearOf(r["first-release-date"]),
        lengthMs: Number(r.length) || 0, isrc: str(r.isrcs?.[0]),
      };
    }), TTL.search, fetcher)) ?? [];

/** The tracks of one release of the album, in order. */
export const albumTracks = async (releaseMbid: string, fetcher?: Fetch): Promise<Track[]> =>
  releaseMbid
    ? ((await lookup(`tracks:${releaseMbid}`, `release/${encodeURIComponent(releaseMbid)}?inc=recordings`, (data) =>
      (data.media ?? []).flatMap((m: any) => m?.tracks ?? []).map((t: any): Track => ({ title: str(t.title), lengthMs: Number(t.length) || 0 })),
    TTL.entity, fetcher)) ?? [])
    : [];

export const recordingIsrc = async (mbid: string, fetcher?: Fetch): Promise<string> =>
  (await lookup(`isrc:${mbid}`, `recording/${encodeURIComponent(mbid)}?inc=isrcs`, (data) => str(data.isrcs?.[0]), TTL.entity, fetcher)) ?? "";
