import { createHash } from "node:crypto";
import { cachedIn, isEntry } from "../../core/cache.ts";
import { getJson } from "../../core/http.ts";
import type { Fetch } from "../../core/types.ts";
import { state, TTL } from "./state.ts";

const API = "https://api.listenbrainz.org/1/popularity";
const TOP = 5;

type Kind = "artist" | "release_group" | "recording";
type TopRecording = { mbid: string; title: string; listens: number };

const keyOf = (kind: Kind, mbid: string) => `lb:${kind}:${mbid}`;

const isFresh = async (key: string) => {
  const hit = await state.disk.get(key).catch(() => null);
  return isEntry(hit) && (hit.freshUntil ?? Infinity) >= Date.now();
};

/**
 * How many ListenBrainz users listened to each MBID; null when ListenBrainz did not answer. Only the MBIDs not in the
 * cache are asked for, all in one request.
 */
export const listeners = async (kind: Kind, mbids: string[], fetcher?: Fetch): Promise<Record<string, number | null>> => {
  const ids = [...new Set(mbids.filter(Boolean))];
  const missing = (await Promise.all(ids.map(async (id) => ((await isFresh(keyOf(kind, id))) ? null : id)))).filter((id) => id !== null);
  // One ListenBrainz leaves out or gives no count is counted as 0 now, but any 0 is kept only for the short miss time, since
  // ListenBrainz sometimes leaves out well-known MBIDs and a stored 0 would hide their cards for a month.
  const ask = async (asked: string[]) => {
    const rows: any[] = await getJson(`${API}/${kind.replace("_", "-")}`, {
      fetcher, method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [`${kind}_mbids`]: asked }),
    });
    // A row without a count (null) says no more than a missing row.
    const found = new Map((rows ?? []).filter((row) => row?.total_user_count != null)
      .map((row) => [String(row?.[`${kind}_mbid`]), Number(row.total_user_count) || 0]));
    return new Map(asked.map((id) => [id, found.get(id) ?? 0]));
  };
  // Sent by the first lookup that needs it: another search already asking for the same MBIDs shares its answer.
  let batch: ReturnType<typeof ask> | undefined;
  const askMissing = () => {
    batch ??= ask(missing);
    return batch;
  };
  // An entry that expired or went away after the check above was not in the batch: it is asked for on its own.
  const counts = await Promise.all(ids.map((id) => cachedIn(state.disk, keyOf(kind, id), async () =>
    (await (missing.includes(id) ? askMissing() : ask([id]))).get(id) ?? null, TTL.popularity, (count) => (count ? "hit" : "miss"))));
  return Object.fromEntries(ids.map((id, i) => [id, counts[i]]));
};

// It answers with every recording of the artist: 6.6 MB for The Beatles.
// shortcut: above this (some 25,000 recordings) the card has no songs; read only the answer's start if that ever matters.
const MAX_TOP_BYTES = 16 * 1024 * 1024;

/** ListenBrainz wants a user token here; without one it answers only for the few artists its own cache holds. */
export const topRecordings = async (artistMbid: string, fetcher?: Fetch): Promise<TopRecording[]> => {
  const token = state.listenbrainzToken;
  // What ListenBrainz refused with another token is asked again, also after a restart. The key is stored, so not the token itself.
  const asker = createHash("sha256").update(token).digest("hex").slice(0, 16);
  return (await cachedIn(state.disk, `lb:top:${asker}:${artistMbid}`, async () => {
    const headers: Record<string, string> = token ? { Authorization: `Token ${token}` } : {};
    const rows = await getJson(`${API}/top-recordings-for-artist/${encodeURIComponent(artistMbid)}`, { fetcher, headers, maxBytes: MAX_TOP_BYTES });
    return ((rows ?? []) as any[]).slice(0, TOP).map((row): TopRecording => ({
      mbid: String(row?.recording_mbid ?? ""), title: String(row?.recording_name ?? ""), listens: Number(row?.total_listen_count) || 0,
    }));
  }, TTL.popularity)) ?? [];
};
