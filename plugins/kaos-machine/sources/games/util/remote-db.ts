import { clearStores, getCache, isEntry } from "./cache.ts";
import { clearStored, readStored, writeStored } from "../../../core/disk-store.ts";
import { httpGet } from "../../../core/http.ts";
import { DAY_MS } from "../../../core/time.ts";
import { ERROR_TTL_MS, debug, safely } from "../state.ts";
import type { Fetch } from "../types.ts";

const DB_TIMEOUT_MS = 30 * 1000;

const MAX_DB_BYTES = 64 * 1024 * 1024;

const DB_TTL_MS = DAY_MS;

const lists = new Set<{ reset(): void }>();

/** Every cache and loaded list, so tests start from nothing. */
export async function clearCaches() {
  // Reset first: a load still running cannot write its list after the stores are cleared.
  for (const list of lists) list.reset();
  await clearStores();
  await clearStored();
}

/** A new list: `text` goes to disk, `value` is what parse(text) gives. */
type Fetched<T> = { text: string; value: T };

type ListOptions<T> = {
  name: string;
  /** null (or a throw) when the list could not be had; the old one then stays. */
  download(fetcher: Fetch | null): Promise<Fetched<T> | null>;
  parse(text: string): T;
  /** Kept in degoog's cache too, which several instances can share. */
  shared?: boolean;
  /** How long after a failed download it is tried again. */
  retryMs?: number;
};

/**
 * A list read once a day and kept in memory and on disk. A day-old list still answers while the new one is
 * downloaded in the background.
 */
export const createList = <T>({ name, download, parse, shared = false, retryMs = ERROR_TTL_MS }: ListOptions<T>) => {
  let data: T | null = null;
  let loadedAt = 0;
  let retryAt = 0;
  let restoring: Promise<void> | null = null;
  let downloading: Promise<void> | null = null;
  // Work begun before reset() changes nothing after it (it must not bring an old list back).
  let epoch = 0;

  const keep = (value: T, at: number) => {
    data = value;
    loadedAt = at;
  };

  /** After a restart: the list on disk, else (none there, or a day old) the one in the shared cache. */
  const restore = async () => {
    const started = epoch;
    const stored = await readStored(name);
    if (epoch !== started) return;
    if (stored) {
      try {
        keep(parse(stored.text), stored.savedAt);
      } catch (error) {
        debug(`${name}: the list on disk does not parse:`, error);
      }
    }
    if (!shared || Date.now() - loadedAt < DB_TTL_MS) return;
    const entry = await safely(() => getCache(`db-${name}`).get("data"));
    if (epoch === started && isEntry(entry)) keep(entry.value as T, entry.fetchedAt ?? Date.now());
  };

  const refresh = async (fetcher: Fetch | null) => {
    const started = epoch;
    const fetched = await download(fetcher).catch((error: unknown) => {
      debug(`${name}: could not download the list:`, error);
      return null;
    });
    if (epoch !== started) return;
    if (!fetched) {
      retryAt = Date.now() + retryMs;
      return;
    }
    keep(fetched.value, Date.now());
    await writeStored(name, fetched.text);
    if (!shared || epoch !== started) return;
    await safely(() => getCache(`db-${name}`).set("data", { value: fetched.value, fetchedAt: loadedAt }, DB_TTL_MS));
  };

  const list = {
    /** The list as it is now, null before the first one is in; never waits for a download. */
    async current(fetcher: Fetch | null): Promise<T | null> {
      const started = epoch;
      restoring ??= restore();
      await restoring;
      // reset() ran meanwhile: this call belongs to before it and downloads nothing.
      if (epoch !== started) return data;
      if (Date.now() - loadedAt >= DB_TTL_MS && Date.now() >= retryAt && !downloading) {
        const task = refresh(fetcher).finally(() => {
          if (downloading === task) downloading = null;
        });
        downloading = task;
      }
      return data;
    },
    /** What is in memory, without starting anything. */
    known: () => data,
    /** Resolves once a background download (if any) is over. */
    settled: () => downloading ?? Promise.resolve(),
    reset() {
      epoch++;
      data = null;
      loadedAt = 0;
      retryAt = 0;
      restoring = null;
      downloading = null;
    },
  };
  lists.add(list);
  return list;
};

type DbOptions<T> = { name: string; urls: string[]; parse(text: string): T; empty(): T; shared?: boolean };

const isEmptyList = (value: unknown) => (value instanceof Map ? value.size : Object.keys(value as object).length) === 0;

/** A list that is one file: the first of `urls` that answers with one. */
export const createRemoteDb = <T>({ name, urls, parse, empty, shared }: DbOptions<T>) => {
  const download = async (fetcher: Fetch | null) => {
    for (const url of urls) {
      try {
        const response = await httpGet(url, {
          fetcher,
          timeoutMs: DB_TIMEOUT_MS,
          maxBytes: MAX_DB_BYTES,
          headers: { Accept: "*/*" },
        });
        const value = response.ok ? parse(response.text) : null;
        // A maintenance page answered with 200 parses to nothing: the old list stays.
        if (value !== null && !isEmptyList(value)) return { text: response.text, value };
        debug(`${name}: HTTP ${response.status}${response.ok ? " without a list" : ""} for ${url}`);
      } catch (error) {
        debug(`${name}: could not load ${url}:`, error);
      }
    }
    return null;
  };
  const list = createList({ name, download, parse, shared });
  return {
    ...list,
    /** The list, waiting for the download only when there is none yet; `empty()` when that fails. */
    async load(fetcher: Fetch | null): Promise<T> {
      const known = await list.current(fetcher);
      if (known !== null) return known;
      await list.settled();
      return list.known() ?? empty();
    },
  };
};
