import { debug } from "./log.ts";
import type { Store, UseCache } from "./types.ts";
import { VERSION } from "./version.ts";

export type Ttl = { hit: number; miss: number; error: number };

const MEMORY_LIMIT = 500;

// shortcut: a found answer stays a week past its TTL as a stand-in, so the cache holds more; shorten if memory grows.
const STALE_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

const isEmpty = (v: unknown) => v == null || v === "" || (Array.isArray(v) && v.length === 0);
const byContent = (v: unknown): keyof Ttl => (isEmpty(v) ? "miss" : "hit");

/** degoog's cache, or (tests, no degoog, a store of this process only) an in-memory one that drops the oldest entry past `limit`. */
export const createStore = (useCache: UseCache | null | undefined, ns: string, defaultTtl: number, limit = MEMORY_LIMIT): Store => {
  // Each release has its own namespaces: an update starts with an empty cache, and the old one is never read again.
  if (typeof useCache === "function") return useCache(`${ns}@${VERSION}`, defaultTtl);
  const entries = new Map<string, { value: unknown; expires: number }>();
  return {
    async get(key) {
      const entry = entries.get(key);
      if (entry && entry.expires > Date.now()) return entry.value;
      entries.delete(key);
      return null;
    },
    async set(key, value, ttl = defaultTtl) {
      entries.delete(key);
      const oldest = entries.keys().next().value;
      if (entries.size >= limit && oldest !== undefined) entries.delete(oldest);
      entries.set(key, { value, expires: Date.now() + ttl });
    },
    async clear() {
      entries.clear();
    },
  };
};

export const isEntry = (value: unknown): value is { value: unknown; fetchedAt?: number; freshUntil?: number; staleUntil?: number } =>
  value !== null && typeof value === "object" && "value" in value;

const inflight = new WeakMap<Store, Map<string, Promise<unknown>>>();

const generations = new WeakMap<Store, number>();

/**
 * After a cache reset, lookups start fresh, and a load begun before it settles without writing: its answer still
 * reaches the callers already waiting, but never refills the cleared store.
 */
export const forgetInflight = (store: Store) => {
  inflight.delete(store);
  generations.set(store, (generations.get(store) ?? 0) + 1);
};

/**
 * The stored answer for `key`, else `load()` once (callers asking meanwhile share it).
 * Stored as { value } because degoog's cache returns null on a miss, so "nothing found" stays cacheable;
 * the TTL is ttl.error when load throws, else ttl[outcome(value)] (ttl.miss for null).
 * A found answer is kept STALE_KEEP_MS longer: past its TTL it is looked up again, and when that fails
 * (the source is down) the stale answer is given and kept for ttl.error before the next try. Its last day
 * (staleUntil) is set when it was found: failed refreshes never keep it longer.
 */
export const cachedIn = async <T>(
  store: Store,
  key: string,
  load: () => Promise<T | null | undefined>,
  ttl: Ttl,
  outcome: (value: T) => keyof Ttl = byContent,
): Promise<T | null> => {
  const hit = await store.get(key).catch(() => null);
  if (isEntry(hit) && (hit.freshUntil ?? Infinity) >= Date.now()) return (hit.value ?? null) as T | null;
  const stale = isEntry(hit) ? (hit.value as T) : null;
  const staleDeadline = isEntry(hit) ? hit.staleUntil : undefined;
  let running = inflight.get(store);
  if (!running) {
    running = new Map();
    inflight.set(store, running);
  }
  const pending = running.get(key);
  if (pending) return pending as Promise<T | null>;
  const generation = generations.get(store) ?? 0;
  const task = (async () => {
    let value: T | null = stale;
    let ms = ttl.error;
    let staleUntil = stale === null ? undefined : staleDeadline;
    try {
      const loaded = (await load()) ?? null;
      const kind = loaded === null ? "miss" : outcome(loaded);
      ms = ttl[kind];
      // An "error" outcome (a source failed on the way) keeps the stale answer, like a throw.
      if (kind !== "error" || stale === null) {
        value = loaded;
        staleUntil = kind === "hit" ? Date.now() + ms + STALE_KEEP_MS : undefined;
      }
    } catch (error) {
      debug(`lookup failed for ${key}${stale === null ? "" : " (stale answer given)"}:`, error);
    }
    const now = Date.now();
    const freshUntil = Math.min(now + ms, staleUntil ?? Infinity);
    const keep = staleUntil === undefined ? ms : staleUntil - now;
    const current = (generations.get(store) ?? 0) === generation;
    if (current && ms > 0 && keep > 0) await store.set(key, { value, freshUntil, staleUntil }, keep).catch(() => { });
    return value;
  })().finally(() => running.delete(key));
  running.set(key, task);
  return task;
};

/** One namespace's cache: `cached(key, load, fallback)` gives `fallback` for nothing found. */
export const createCache = (useCache: UseCache | null | undefined, ns: string, ttl: Ttl) => {
  const store = createStore(useCache, ns, ttl.hit);
  const cached = async <T>(key: string, load: () => Promise<T>, fallback: T, outcome?: (v: T) => keyof Ttl): Promise<T> =>
    ((await cachedIn(store, key, load, ttl, outcome)) ?? fallback) as T;
  return { cached };
};
