import { createCache } from "../../core/cache.ts";
import { getJson } from "../../core/http.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "../../core/time.ts";
import type { Fetch, InitCtx } from "../../core/types.ts";

const TTL = { hit: DAY_MS, miss: 6 * HOUR_MS, error: 5 * MINUTE_MS };

/** Open Library and Wikidata answer slower than the game and film APIs. */
export const BOOK_TIMEOUT_MS = 8000;

export const env = { cached: createCache(undefined, "", TTL).cached, fetch: undefined as Fetch | undefined };

export const setupEnv = (ctx?: InitCtx) => {
  env.fetch = typeof ctx?.fetch === "function" ? ctx.fetch : undefined;
  env.cached = createCache(ctx?.useCache, "ext:media-books", TTL).cached;
};

export const get = (url: string, fetcher?: Fetch) =>
  getJson(url, { fetcher: fetcher ?? env.fetch, timeoutMs: BOOK_TIMEOUT_MS });

export { debug } from "../../core/log.ts";
