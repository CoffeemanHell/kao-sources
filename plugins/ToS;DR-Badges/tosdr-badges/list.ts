import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Get } from "./api.ts";

export type Grade = "A" | "B" | "C" | "D" | "E";
/** A service ToS;DR lists; `grade` is null while it has none. */
export type Site = { id: number; name: string; grade: Grade | null; reviewed: boolean };
/** A service that gets a badge. */
export type Rated = Site & { grade: Grade };
/** The fields of ToS;DR's service list this plugin keeps. */
export type RawService = {
  id: number;
  name: string;
  rating: string;
  urls: string[];
  is_comprehensively_reviewed: boolean;
  updated_at: string;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 10 * 60 * 1000;
// 21 pages today; a wrong page count from the API cannot keep the download going for ever.
const MAX_PAGES = 100;
// The longest name DNS allows. The lookup's cost grows with the square of the length.
const MAX_HOST = 253;
/**
 * Every name under these is somebody else's site, which the grade says nothing about: the entries of ToS;DR's list
 * (December 2026) that are on the Public Suffix List and turn up in searches.
 */
const SHARED = new Set([
  "blogspot.com", "codeberg.page", "csb.app", "fly.dev", "gitbook.io", "github.io", "gob.mx", "gov.uk", "herokuapp.com",
  "myshopify.com", "nhs.uk", "notion.site", "pages.dev", "pythonanywhere.com", "readthedocs.io", "repl.co", "vercel.app",
]);

/** "https://www.Reddit.com/" → "reddit.com"; null for what is no host (curators' typos) or names a path or port. */
const hostOf = (value: string): string | null => {
  if (value.length > MAX_HOST || !value.includes(".")) return null;
  const url = URL.parse(value.includes("://") ? value : `https://${value}`);
  if (!url || url.port || url.pathname !== "/") return null;
  return url.hostname.replace(/\.$/, "").replace(/^www\./, "");
};

const toGrade = (rating: string): Grade | null => (/^[A-E]$/.test(rating) ? (rating as Grade) : null);

/** Which of two services listing the same host counts: a graded one, then the more specific one, then the newer one. */
const byClaim = (a: RawService, b: RawService) =>
  Number(!toGrade(a.rating)) - Number(!toGrade(b.rating)) ||
  a.urls.length - b.urls.length ||
  b.updated_at.localeCompare(a.updated_at);

export const toIndex = (services: RawService[]): Map<string, Site> => {
  const index = new Map<string, Site>();
  for (const service of services.toSorted(byClaim)) {
    const { id, name, rating, urls, is_comprehensively_reviewed: reviewed } = service;
    // It goes into links as it is.
    if (!Number.isInteger(id)) continue;
    const site = { id, name, grade: toGrade(rating), reviewed };
    for (const host of urls.map(hostOf)) if (host && !index.has(host)) index.set(host, site);
  }
  return index;
};

/** The service of the host itself, else of its nearest parent; an ungraded one is not passed over. */
export const findSite = (index: Map<string, Site>, host: string): Site | null => {
  const labels = hostOf(host)?.split(".") ?? [];
  for (let i = 0; i < labels.length; i++) {
    const name = labels.slice(i).join(".");
    const site = index.get(name);
    if (site) return i && SHARED.has(name) ? null : site;
  }
  return null;
};

const slim = ({ id, name, rating, urls, is_comprehensively_reviewed, updated_at }: RawService): RawService => ({
  id, name, rating, urls, is_comprehensively_reviewed, updated_at,
});

const warn = (what: string, error: unknown) => console.warn(`[tosdr-badges] ${what}:`, error);

/** ToS;DR's whole list, kept in memory and in `file`, so no search ever asks ToS;DR about its sites. */
export const createList = ({ get, file, now = Date.now }: { get: Get; file: string; now?: () => number }) => {
  let index = new Map<string, Site>();
  let sites = new Map<number, Site>();
  let nextTry = 0;
  let running: Promise<void> | null = null;

  const use = (services: RawService[], savedAt: number) => {
    index = toIndex(services);
    sites = new Map(index.values().map((site) => [site.id, site]));
    nextTry = savedAt + DAY_MS;
  };

  const save = async (services: RawService[], savedAt: number) => {
    try {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(`${file}.partial`, JSON.stringify({ savedAt, services }));
      await rename(`${file}.partial`, file);
    } catch (error) {
      warn("could not save the list", error);
    }
  };

  const download = async () => {
    const services: RawService[] = [];
    for (let page = 1, end = 1; page <= Math.min(end, MAX_PAGES); page++) {
      const answer = await get(`/service/v3?page=${page}`);
      services.push(...answer.services.map(slim));
      end = answer.page.end;
    }
    if (!services.length) throw new Error("empty list");
    const savedAt = now();
    use(services, savedAt);
    await save(services, savedAt);
  };

  return {
    /** Reads the copy on disk, if there is one. */
    async load() {
      try {
        const { savedAt, services } = JSON.parse(await readFile(file, "utf8"));
        use(services, savedAt);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") warn("could not read the list", error);
      }
    },
    /** Downloads the list when it is a day old; after a failure the old one stays and the next try is ten minutes away. */
    refreshIfStale(): Promise<void> {
      if (!running && now() < nextTry) return Promise.resolve();
      running ??= download()
        .catch((error) => {
          nextTry = now() + RETRY_MS;
          warn("could not download the list", error);
        })
        .finally(() => (running = null));
      return running;
    },
    ready: () => index.size > 0,
    find: (host: string) => findSite(index, host),
    byId: (id: number) => sites.get(id) ?? null,
  };
};
