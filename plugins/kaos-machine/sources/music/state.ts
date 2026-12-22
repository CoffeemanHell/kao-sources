import { createStore, forgetInflight, type Ttl } from "../../core/cache.ts";
import type { Settings, Store, UseCache } from "../../core/types.ts";
import { createDiskStore } from "./disk-cache.ts";

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const ttl = (hit: number, miss: number, error: number): Ttl => ({ hit, miss, error });

/** Outside data barely changes: kept for weeks so the plugin sends MusicBrainz as little as it can. */
export const TTL = Object.freeze({
  // A MusicBrainz failure is not kept: the request gate already holds back a busy MusicBrainz.
  search: ttl(30 * DAY_MS, 7 * DAY_MS, 0),
  entity: ttl(60 * DAY_MS, 7 * DAY_MS, 0),
  popularity: ttl(30 * DAY_MS, DAY_MS, 10 * MINUTE_MS),
  lyrics: ttl(60 * DAY_MS, 7 * DAY_MS, 10 * MINUTE_MS),
  wiki: ttl(60 * DAY_MS, 7 * DAY_MS, 10 * MINUTE_MS),
  // The owner's own library changes; it is never written to disk.
  navidrome: ttl(DAY_MS, DAY_MS, MINUTE_MS),
});

export const DEFAULT_MIN_LISTENERS = 1000;

export type Navidrome = { url: string; user: string; password: string };

export const state: {
  minListeners: number;
  showLyrics: boolean;
  navidrome: Navidrome | null;
  navidromeGeneration: number;
  disk: Store;
  memory: Store;
} = {
  minListeners: DEFAULT_MIN_LISTENERS,
  showLyrics: true,
  navidrome: null,
  navidromeGeneration: 0,
  disk: createStore(null, "ext:kaos-machine:music-disk", TTL.entity.hit),
  memory: createStore(null, "ext:kaos-machine:navidrome", TTL.navidrome.hit),
};

const MARKER_TTL_MS = 365 * DAY_MS;

/** A store that empties when degoog's "clear cache" has removed its marker since the last look. */
const followingClear = (store: Store, marker: Store, key: string): Store => {
  // A missing marker before any was seen is a fresh start (a restart), not a clear.
  let seen = false;
  // Clears handled so far: a write that saw another call handle one while it waited drops its answer.
  let clears = 0;
  /** true when this call found and handled a clear that came after a marker was seen. */
  const follow = async () => {
    if (await marker.get(key).catch(() => 1)) {
      seen = true;
      return false;
    }
    // Counted before any await: a write waiting on an older marker read sees the clear at once.
    const crossed = seen;
    seen = true;
    if (crossed) clears++;
    // Lookups begun before the clear must not write their answers back.
    forgetInflight(self);
    await store.clear?.();
    await marker.set(key, 1, MARKER_TTL_MS).catch(() => {});
    return crossed;
  };
  const self: Store = {
    async get(k) {
      await follow();
      return store.get(k);
    },
    async set(k, value, ttlMs) {
      // A write that is the first to see a clear comes from a lookup begun before it: dropped, not restored.
      const before = clears;
      if ((await follow()) || clears !== before) return;
      return store.set(k, value, ttlMs);
    },
    clear: async () => store.clear?.(),
  };
  return self;
};

/** degoog's useCache holds the markers that tie the disk store and the Navidrome answers to degoog's "clear cache". */
export const initMusic = (useCache?: UseCache | null) => {
  const marker = createStore(useCache, "ext:kaos-machine:music", MARKER_TTL_MS);
  state.disk = createDiskStore("music", marker);
  // Process memory only: degoog's cache can be a shared Valkey, and the owner's library stays on this server. Only
  // the marker goes to degoog's cache, so a clear there also drops library answers (edited tags show at once).
  state.memory = followingClear(createStore(null, "ext:kaos-machine:navidrome", TTL.navidrome.hit), marker, "navidrome");
};

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

export const configureMusic = (settings: Settings) => {
  const listeners = Number.parseInt(String(settings?.minListeners), 10);
  state.minListeners = listeners >= 0 ? listeners : DEFAULT_MIN_LISTENERS;
  state.showLyrics = !(settings?.showLyrics === false || settings?.showLyrics === "false");
  let url = text(settings?.navidromeUrl);
  while (url.endsWith("/")) url = url.slice(0, -1);
  const user = text(settings?.navidromeUser);
  const password = typeof settings?.navidromePassword === "string" ? settings.navidromePassword : "";
  const navidrome = /^https?:\/\//i.test(url) && user && password ? { url, user, password } : null;
  // Another server or account: its answers start fresh.
  if (JSON.stringify(navidrome) !== JSON.stringify(state.navidrome)) {
    state.navidromeGeneration++;
    void state.memory.clear?.();
  }
  state.navidrome = navidrome;
};
