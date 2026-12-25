import { createStore, forgetInflight, type Ttl } from "../../core/cache.ts";
import { minimum, toggle } from "../../core/settings.ts";
import { DAY_MS, MINUTE_MS } from "../../core/time.ts";
import type { Settings, Store, UseCache } from "../../core/types.ts";
import { MARKER_TTL_MS, watchClears } from "./clear-watch.ts";
import { createDiskStore } from "./disk-cache.ts";

const ttl = (hit: number, miss: number, error: number): Ttl => ({ hit, miss, error });

/** Outside data barely changes: kept for weeks so the plugin sends MusicBrainz as little as it can. */
export const TTL = Object.freeze({
  // A MusicBrainz failure is not kept: the request gate already holds back a busy MusicBrainz.
  search: ttl(30 * DAY_MS, 7 * DAY_MS, 0),
  entity: ttl(60 * DAY_MS, 7 * DAY_MS, 0),
  popularity: ttl(30 * DAY_MS, DAY_MS, 10 * MINUTE_MS),
  lyrics: ttl(60 * DAY_MS, 7 * DAY_MS, 10 * MINUTE_MS),
  // Nor is a Wikidata failure: it passes in a moment, and without Wikidata a song search can name a cover's artist.
  wiki: ttl(60 * DAY_MS, 7 * DAY_MS, 0),
  // The owner's own library changes; it is never written to disk.
  navidrome: ttl(DAY_MS, DAY_MS, MINUTE_MS),
});

export const DEFAULT_MIN_LISTENERS = 1000;

export type Navidrome = { url: string; user: string; password: string };

// A cover is up to 2.7 MB as text: 32 of them stay under 90 MB.
const MAX_COVERS = 32;

const libraryStore = (limit?: number) => createStore(null, "ext:kaos-machine:navidrome", TTL.navidrome.hit, limit);

export const state: {
  minListeners: number;
  showLyrics: boolean;
  listenbrainzToken: string;
  listenbrainzGeneration: number;
  navidrome: Navidrome | null;
  navidromeGeneration: number;
  disk: Store;
  memory: Store;
  covers: Store;
} = {
  minListeners: DEFAULT_MIN_LISTENERS,
  showLyrics: true,
  listenbrainzToken: "",
  listenbrainzGeneration: 0,
  navidrome: null,
  navidromeGeneration: 0,
  disk: createStore(null, "ext:kaos-machine:music-disk", TTL.entity.hit),
  memory: libraryStore(),
  covers: libraryStore(MAX_COVERS),
};

/** `store`, emptied when degoog's "clear cache" has removed its marker. */
const followingClear = (store: Store, marker: Store, key: string): Store => {
  const watch = watchClears(marker, key, async () => {
    // Lookups begun before the clear must not write their answers back.
    forgetInflight(self);
    await store.clear?.();
  });
  const self: Store = {
    async get(k) {
      await watch.follow();
      return store.get(k);
    },
    set: (k, value, ttlMs) => watch.write(() => store.set(k, value, ttlMs)),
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
  state.memory = followingClear(libraryStore(), marker, "navidrome");
  state.covers = followingClear(libraryStore(MAX_COVERS), marker, "navidrome-covers");
};

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

export const configureMusic = (settings: Settings) => {
  state.minListeners = minimum(settings?.minListeners, DEFAULT_MIN_LISTENERS);
  state.showLyrics = toggle(settings?.showLyrics);
  // One a header cannot carry makes fetch throw, which counts as ListenBrainz being down: no listener counts either.
  const token = /^[!-~]+$/.exec(text(settings?.listenbrainzToken))?.[0] ?? "";
  // What ListenBrainz refused with the old token is asked again.
  if (token !== state.listenbrainzToken) state.listenbrainzGeneration++;
  state.listenbrainzToken = token;
  let url = text(settings?.navidromeUrl);
  while (url.endsWith("/")) url = url.slice(0, -1);
  const user = text(settings?.navidromeUser);
  const password = typeof settings?.navidromePassword === "string" ? settings.navidromePassword : "";
  const navidrome = /^https?:\/\//i.test(url) && user && password ? { url, user, password } : null;
  // Another server or account: its answers start fresh.
  if (JSON.stringify(navidrome) !== JSON.stringify(state.navidrome)) {
    state.navidromeGeneration++;
    void state.memory.clear?.();
    void state.covers.clear?.();
  }
  state.navidrome = navidrome;
};
