import { cachedIn } from "../../core/cache.ts";
import { getJson, httpGet } from "../../core/http.ts";
import type { Fetch } from "../../core/types.ts";
import { ndLyrics, type NdSong } from "./navidrome.ts";
import { state, TTL } from "./state.ts";

export type Lyrics = { text: string; source: "navidrome" | "lrc.red" | "lrclib" };
type LyricsTrack = { title: string; artist: string; album: string; durationS: number; isrc: string; nd: NdSong | null };

const TIMESTAMP = /^\s*(?:\[\d+:\d+(?:[.:]\d+)?\])+/;
/** lrc.red times each word too: "<00:33.50>Load <00:33.94>up". */
const WORD_TIMES = /<\d+:\d+(?:[.:]\d+)?>/g;
const META = /^\s*\[[a-z#]+:.*\]\s*$/i;

/** Plain text from an LRC file: tags like [ar:…] go, timestamps go, an empty timed line stays as a stanza break. */
const plainFromLrc = (lrc: string) =>
  lrc.split(/\r?\n/).filter((line) => !META.test(line)).map((line) => line.replace(TIMESTAMP, "").replaceAll(WORD_TIMES, "").trim()).join("\n")
    .replaceAll(/\n{3,}/g, "\n\n").trim();

const fromLrcRed = async (isrc: string, fetcher?: Fetch) => {
  if (!isrc) return "";
  const response = await httpGet(`https://lrc.red/s/${encodeURIComponent(isrc)}.lrc`, { fetcher });
  if (response.status === 404) return "";
  if (!response.ok) throw new Error(`lrc.red ${response.status}`);
  return plainFromLrc(response.text);
};

const fromLrclib = async ({ title, artist, album, durationS }: LyricsTrack, fetcher?: Fetch) => {
  const query = new URLSearchParams({ artist_name: artist, track_name: title, ...(album ? { album_name: album } : {}), ...(durationS ? { duration: String(Math.round(durationS)) } : {}) });
  const data = await getJson(`https://lrclib.net/api/get?${query}`, { fetcher });
  return String(data?.plainLyrics ?? "").trim();
};

/** The owner's Navidrome first (never kept on disk), then lrc.red by ISRC, then lrclib by name. */
export const findLyrics = async (track: LyricsTrack, fetcher?: Fetch): Promise<Lyrics | null> => {
  if (track.nd) {
    const text = await ndLyrics(track.nd, fetcher);
    if (text) return { text, source: "navidrome" };
  }
  const key = `lyrics:${JSON.stringify([track.isrc, track.artist.toLowerCase(), track.title.toLowerCase(), track.album.toLowerCase(), Math.round(track.durationS)])}`;
  return cachedIn(state.disk, key, async (): Promise<Lyrics | null> => {
    let failed: unknown = null;
    const red = await fromLrcRed(track.isrc, fetcher).catch((error) => {
      failed = error;
      return "";
    });
    if (red) return { text: red, source: "lrc.red" };
    const lib = await fromLrclib(track, fetcher);
    if (lib) return { text: lib, source: "lrclib" };
    // lrc.red failed and lrclib has none: a failure (retried soon, stale lyrics kept), not "no lyrics" for a week.
    if (failed) throw failed;
    return null;
  }, TTL.lyrics);
};
