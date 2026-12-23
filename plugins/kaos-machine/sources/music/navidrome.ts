// The owner's Navidrome (any Subsonic server), read on the server side only: its address and credentials never
// reach a page, a proxied URL, the disk or the log.
import { createHash, randomBytes } from "node:crypto";
import { cachedIn } from "../../core/cache.ts";
import { httpGet } from "../../core/http.ts";
import type { Fetch } from "../../core/types.ts";
import { state, TTL } from "./state.ts";

export type NdArtist = { id: string; name: string; mbid: string; genres: string[]; coverArt: string };
export type NdAlbum = {
  id: string; title: string; artist: string; mbid: string; year: string; genres: string[]; songCount: number; coverArt: string;
};
export type NdSong = {
  id: string; title: string; artist: string; album: string; mbid: string; year: string; durationS: number; genres: string[]; coverArt: string;
};
export type NdFound = { artists: NdArtist[]; albums: NdAlbum[]; songs: NdSong[] };

const NOTHING: NdFound = Object.freeze({ artists: [], albums: [], songs: [] }) as NdFound;
const SEARCH_COUNT = "5";
// The original image, inlined (its URL carries the token). One past the cap is asked for again at FALLBACK_SIZE px:
// every byte sits in the page's HTML and in memory (the last covers, for a day).
const MAX_COVER_BYTES = 2 * 1024 * 1024;
const FALLBACK_SIZE = "1200";
const TIMEOUT_MS = 4000;

const str = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value) : "");
const genresOf = (item: any): string[] => {
  const named = (item?.genres ?? []).map((g: any) => str(g?.name)).filter(Boolean);
  if (named.length) return named;
  return str(item?.genre) ? [str(item.genre)] : [];
};

/** The endpoint's URL with token auth (u, t = md5(password + salt), s); never logged or shown. */
const endpoint = (method: string, params: Record<string, string>) => {
  const server = state.navidrome;
  if (!server) return null;
  const salt = randomBytes(6).toString("hex");
  const query = new URLSearchParams({
    // The Subsonic protocol fixes this token as md5(password + salt); there is no other hash to choose.
    ...params, u: server.user, s: salt, t: createHash("md5").update(server.password + salt).digest("hex"), // NOSONAR
    v: "1.16.1", c: "kaos-machine", f: "json",
  });
  return `${server.url}/rest/${method}?${query}`;
};

/** The Subsonic answer, or a plain error that names nothing about the server. */
const call = async (method: string, params: Record<string, string>, fetcher?: Fetch): Promise<any> => {
  const url = endpoint(method, params);
  if (!url) return null;
  let body: any;
  try {
    const response = await httpGet(url, { fetcher, timeoutMs: TIMEOUT_MS, headers: { Accept: "application/json" } });
    body = response.ok ? JSON.parse(response.text)?.["subsonic-response"] : null;
  } catch {
    body = null;
  }
  if (body?.status !== "ok") throw new Error(`navidrome ${method} failed`);
  return body;
};

const remember = <T>(key: string, load: () => Promise<T>): Promise<T | null> =>
  // The generation keeps an old account's late answers out of the new account's keys.
  state.navidrome ? cachedIn(state.memory, `nd:${state.navidromeGeneration}:${key}`, load, TTL.navidrome, () => "hit") : Promise.resolve(null);

export const ndSearch = async (query: string, kind: "plain" | "track", fetcher?: Fetch): Promise<NdFound> =>
  (await remember(`search:${kind}:${query.toLowerCase()}`, async () => {
    const counts = kind === "plain"
      ? { artistCount: SEARCH_COUNT, albumCount: SEARCH_COUNT, songCount: "0" }
      : { artistCount: "0", albumCount: "0", songCount: SEARCH_COUNT };
    const found = (await call("search3", { query, ...counts }, fetcher))?.searchResult3 ?? {};
    return {
      artists: (found.artist ?? []).map((a: any): NdArtist => ({
        id: str(a.id), name: str(a.name), mbid: str(a.musicBrainzId), genres: genresOf(a), coverArt: str(a.coverArt),
      })),
      albums: (found.album ?? []).map((a: any): NdAlbum => ({
        id: str(a.id), title: str(a.name ?? a.title), artist: str(a.artist), mbid: str(a.musicBrainzId), year: str(a.year || ""),
        genres: genresOf(a), songCount: Number(a.songCount) || 0, coverArt: str(a.coverArt),
      })),
      songs: (found.song ?? []).map((s: any): NdSong => ({
        id: str(s.id), title: str(s.title), artist: str(s.artist), album: str(s.album), mbid: str(s.musicBrainzId),
        year: str(s.year || ""), durationS: Number(s.duration) || 0, genres: genresOf(s), coverArt: str(s.coverArt),
      })),
    };
  })) ?? NOTHING;

export const ndAlbumTracks = async (id: string, fetcher?: Fetch): Promise<{ title: string; lengthMs: number }[]> =>
  (await remember(`album:${id}`, async () =>
    ((await call("getAlbum", { id }, fetcher))?.album?.song ?? []).map((s: any) => ({ title: str(s.title), lengthMs: (Number(s.duration) || 0) * 1000 })),
  )) ?? [];

/** Plain lyrics: OpenSubsonic's per-song lyrics first, the classic artist + title lookup after. */
export const ndLyrics = async (song: NdSong, fetcher?: Fetch): Promise<string> =>
  (await remember(`lyrics:${song.id}`, async () => {
    const structured = await call("getLyricsBySongId", { id: song.id }, fetcher).catch(() => null);
    const lines = (structured?.lyricsList?.structuredLyrics?.[0]?.line ?? []).map((line: any) => str(line?.value));
    if (lines.some(Boolean)) return lines.join("\n").trim();
    const classic = await call("getLyrics", { artist: song.artist, title: song.title }, fetcher).catch(() => null);
    // Both failing is an error (kept a minute), not "no lyrics" (kept a day).
    if (!structured && !classic) throw new Error("navidrome lyrics failed");
    return str(classic?.lyrics?.value).trim();
  })) ?? "";

/** The cover as a data: URI: a getCoverArt URL carries the token, so it is never handed to the image proxy. */
export const ndCover = async (coverArt: string, fetcher?: Fetch): Promise<string> => {
  if (!coverArt || !state.navidrome) return "";
  const load = async () => (await coverOnce(coverArt, null, fetcher)) ?? (await coverOnce(coverArt, FALLBACK_SIZE, fetcher)) ?? "";
  // "miss": a found answer would stay a week longer as a stand-in, and covers are too big for that.
  return (await cachedIn(state.covers, `nd:${state.navidromeGeneration}:cover:${coverArt}`, load, TTL.navidrome, () => "miss")) ?? "";
};

/** The cover at `size` (null: the original) as a data: URI; null when it is over the cap, "" when there is none. */
const coverOnce = async (coverArt: string, size: string | null, fetcher?: Fetch): Promise<string | null> => {
  const url = endpoint("getCoverArt", size ? { id: coverArt, size } : { id: coverArt });
  if (!url) return "";
  let response: Response;
  let bytes: Buffer;
  try {
    const send: Fetch = typeof fetcher === "function" ? fetcher : (input, init) => globalThis.fetch(input, init);
    response = await send(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    bytes = Buffer.from(await response.arrayBuffer());
  } catch {
    // Plain message: the fetch error would carry the URL and its token.
    throw new Error("navidrome cover failed");
  }
  if (response.status >= 500) throw new Error(`navidrome cover ${response.status}`);
  const type = (response.headers.get("content-type") ?? "").split(";")[0].trim();
  if (!response.ok || !/^image\/(jpeg|png|webp|gif)$/.test(type)) return "";
  if (!bytes.length) return "";
  return bytes.length <= MAX_COVER_BYTES ? `data:${type};base64,${bytes.toString("base64")}` : null;
};
