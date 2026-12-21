import { cachedIn, isEntry } from "../../core/cache.ts";
import { getJson } from "../../core/http.ts";
import type { Fetch } from "../../core/types.ts";
import { state, TTL } from "./state.ts";

const API = "https://api.listenbrainz.org/1/popularity";
const TOP = 5;

export type Kind = "artist" | "release_group" | "recording";
export type TopRecording = { mbid: string; title: string; listens: number };

const keyOf = (kind: Kind, mbid: string) => `lb:${kind}:${mbid}`;

const isFresh = async (key: string) => {
  const hit = await state.disk.get(key).catch(() => null);
  return isEntry(hit) && (hit.freshUntil ?? Infinity) >= Date.now();
};

/**
 * How many ListenBrainz users listened to each MBID (0 when unknown). Only the MBIDs not in the cache are asked
 * for, all in one request.
 */
export const listeners = async (kind: Kind, mbids: string[], fetcher?: Fetch): Promise<Record<string, number>> => {
  const ids = [...new Set(mbids.filter(Boolean))];
  const missing = (await Promise.all(ids.map(async (id) => ((await isFresh(keyOf(kind, id))) ? null : id)))).filter((id) => id !== null);
  // One ListenBrainz leaves out or gives no count is unknown (null): counted as 0 now, but kept only for the short miss time, since
  // ListenBrainz sometimes leaves out well-known MBIDs and a stored 0 would hide their cards for a month.
  const ask = async (asked: string[]) => {
    const rows: any[] = await getJson(`${API}/${kind.replace("_", "-")}`, {
      fetcher, method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [`${kind}_mbids`]: asked }),
    });
    // A row without a count (null) is as unknown as a missing row.
    const found = new Map((rows ?? []).filter((row) => row?.total_user_count != null)
      .map((row) => [String(row?.[`${kind}_mbid`]), Number(row.total_user_count) || 0]));
    return new Map(asked.map((id) => [id, found.get(id) ?? null]));
  };
  const batch = missing.length ? ask(missing) : Promise.resolve(new Map<string, number | null>());
  // Without this a failed batch would be an unhandled rejection when every MBID was already cached.
  batch.catch(() => {});
  // An entry that expired or went away after the check above was not in the batch: it is asked for on its own.
  const counts = await Promise.all(ids.map((id) => cachedIn(state.disk, keyOf(kind, id), async () =>
    ((await batch).has(id) ? await batch : await ask([id])).get(id) ?? null, TTL.popularity)));
  return Object.fromEntries(ids.map((id, i) => [id, counts[i] ?? 0]));
};

export const topRecordings = async (artistMbid: string, fetcher?: Fetch): Promise<TopRecording[]> =>
  (await cachedIn(state.disk, `lb:top:${artistMbid}`, async () => {
    const rows = await getJson(`${API}/top-recordings-for-artist/${encodeURIComponent(artistMbid)}`, { fetcher });
    return ((rows ?? []) as any[]).slice(0, TOP).map((row): TopRecording => ({
      mbid: String(row?.recording_mbid ?? ""), title: String(row?.recording_name ?? ""), listens: Number(row?.total_listen_count) || 0,
    }));
  }, TTL.popularity)) ?? [];
