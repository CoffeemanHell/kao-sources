import { cachedIn, createStore, forgetInflight } from "../../../core/cache.ts";
import { DAY_MS } from "../../../core/time.ts";
import { PLUGIN_ID, safely, state } from "../state.ts";
import type { Policy, Store } from "../types.ts";

export { isEntry } from "../../../core/cache.ts";

/** One store per lookup kind ("steam-items", "artwork"…), so a kind can be cleared on its own. */
export const caches = new Map<string, Store>();

export const getCache = (name: string): Store => {
  let cache = caches.get(name);
  if (!cache) {
    cache = createStore(state.cacheFactory, `ext:${PLUGIN_ID}:${name}`, DAY_MS);
    caches.set(name, cache);
  }
  return cache;
};

/** Games keep empty strings and lists as answers: only null is "nothing found". An answer that is not whole is kept as briefly as an error. */
export const cached = <T>(name: string, key: string, load: () => Promise<T | null | undefined>, policy: Policy, isWhole = (_: T) => true): Promise<T | null> =>
  cachedIn(getCache(name), key, load, policy, (value) => (isWhole(value) ? "hit" : "error"));

export async function clearStores() {
  await Promise.all(
    [...caches.values()].map((cache) => {
      forgetInflight(cache);
      return safely(async () => cache.clear?.());
    }),
  );
  caches.clear();
}
