// Music lookups are kept for weeks, longer than degoog's memory cache lives (it is emptied on every restart).
import { readStored, removeStored, writeStored } from "../../core/disk-store.ts";
import { forgetInflight } from "../../core/cache.ts";
import { debug } from "../../core/log.ts";
import type { Store } from "../../core/types.ts";
import { VERSION } from "../../core/version.ts";

/** Kept in degoog's cache: when its "clear cache" removes it, the disk store is emptied too. */
export const MARKER_KEY = "alive";
const MARKER_TTL_MS = 365 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 20_000;
const FLUSH_MS = 2 * 60 * 1000;

type Entry = { value: unknown; expires: number };

/**
 * A Store saved to disk (zstd JSON, written at most every flushMs) that follows degoog's cache clear: the marker is
 * put in degoog's cache when the store is made, and a missing marker means degoog was cleared since.
 */
export const createDiskStore = (
  name: string,
  marker: Store,
  {
    maxEntries = MAX_ENTRIES, flushMs = FLUSH_MS, remove = removeStored, version = VERSION,
  }: { maxEntries?: number; flushMs?: number; remove?: (name: string) => Promise<void>; version?: string } = {},
): Store & { flush(): Promise<void> } => {
  let entries = new Map<string, Entry>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  // Clears handled so far: a write that saw another call handle one while it waited drops its answer.
  let clears = 0;
  const markerSet = () => marker.set(MARKER_KEY, 1, MARKER_TTL_MS).catch(() => {});
  const ready = (async () => {
    await markerSet();
    // A file another release wrote is dropped: an update starts with an empty cache.
    const stamp = `${name}-version`;
    if ((await readStored(stamp))?.text !== version) {
      await removeStored(name).catch((error) => debug(`music cache: could not remove ${name}:`, error));
      await writeStored(stamp, version).catch(() => {});
      return;
    }
    const stored = await readStored(name);
    if (!stored) return;
    try {
      entries = new Map(Object.entries(JSON.parse(stored.text) as Record<string, Entry>));
    } catch (error) {
      debug(`music cache: ${name} is unreadable, starting empty:`, error);
    }
  })();

  const flush = async () => {
    if (timer) clearTimeout(timer);
    timer = null;
    const now = Date.now();
    const live = [...entries].filter(([, entry]) => entry.expires > now);
    await writeStored(name, JSON.stringify(Object.fromEntries(live)));
  };
  const schedule = () => {
    if (timer) return;
    timer = setTimeout(() => void flush(), flushMs);
    timer.unref?.();
  };
  /** true when this call found and handled a clear. */
  const followClear = async (): Promise<boolean> => {
    await ready;
    if (await marker.get(MARKER_KEY).catch(() => 1)) return false;
    clears++;
    entries.clear();
    // Lookups begun before the clear must not write their answers back.
    forgetInflight(self);
    if (timer) clearTimeout(timer);
    timer = null;
    // The file goes first: a restart would otherwise bring the cleared entries back. If it cannot be removed, the
    // marker stays away, so the next lookup tries again.
    try {
      await remove(name);
    } catch (error) {
      debug(`music cache: could not remove ${name}:`, error);
      return true;
    }
    await markerSet();
    return true;
  };

  const self: Store & { flush: () => Promise<void> } = {
    async get(key) {
      await followClear();
      const entry = entries.get(key);
      if (!entry) return null;
      if (entry.expires > Date.now()) return entry.value;
      entries.delete(key);
      return null;
    },
    async set(key, value, ttl = MARKER_TTL_MS) {
      // A write that is the first to see a clear comes from a lookup begun before it: dropped, not restored.
      const before = clears;
      if ((await followClear()) || clears !== before) return;
      entries.delete(key);
      if (entries.size >= maxEntries) entries.delete(entries.keys().next().value as string);
      entries.set(key, { value, expires: Date.now() + ttl });
      schedule();
    },
    async clear() {
      await ready;
      entries.clear();
      await flush();
    },
    flush,
  };
  return self;
};
