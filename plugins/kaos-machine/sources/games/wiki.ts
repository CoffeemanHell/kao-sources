import { cached } from "./util/cache.ts";
import { CONSOLES } from "./platforms.ts";
import { getJson, httpGet } from "../../core/http.ts";
import { articleSummary, entities as wikidataEntities, pagesOf, searchItems, siteFilter, wikisFor, type WikiPage } from "../../core/wikidata.ts";
import { TTL, debug } from "./state.ts";
import type { Console, Fetch, Wiki } from "./types.ts";
import { wikiCode } from "../../core/locale.ts";

const EMULATOR_WIKIS: Readonly<Partial<Record<Console, (title: string) => string>>> = Object.freeze({
  ps2: (title: string) => `https://wiki.pcsx2.net/${wikiSlug(title)}`,
  ps4: (title: string) => `https://wiki.shadps4.net/index.php?title=${wikiSlug(title)}`,
});

const WIKI_URL = "https://en.wikipedia.org";

export const wikiSlug = (title: string) => encodeURIComponent(title).replaceAll("%20", "_");

/** "God of War (2005 video game)" → "God of War". */
const withoutQualifier = (title: string) => {
  const open = title.indexOf("(");
  return (open >= 0 && title.endsWith(")") ? title.slice(0, open) : title).trim();
};

/** Letters and digits of any script, accents dropped: "大神!" and "大神" share a key, "Pokémon" is "pokemon". */
const matchKey = (name: string) => name.normalize("NFKD").toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, "");

/** `onlyExact`: no near names; for a small game a near name is usually another game. */
const searchWikipediaTitles = async (title: string, hint: string, fetcher: Fetch | null, onlyExact = false): Promise<string[]> => {
  const query = new URLSearchParams({
    action: "query",
    list: "search",
    srsearch: `${title} ${hint} video game`,
    srlimit: "5",
    format: "json",
  });
  try {
    const data = await getJson(`${WIKI_URL}/w/api.php?${query}`, { fetcher });
    // "List of roguelikes" mentions video games too, but it is never the game.
    const titles: string[] = ((data?.query?.search ?? []) as { title?: string }[])
      .flatMap((item) => item.title ?? [])
      .filter((candidate) => !/^lists? of /i.test(candidate));
    const needle = title.toLowerCase();
    const exact = titles.filter(
      (candidate) => candidate.toLowerCase() === needle || withoutQualifier(candidate.toLowerCase()) === needle,
    );
    if (exact.length || onlyExact) return exact;
    // No exact title: only a page whose name holds the game's, or the other way round ("2024 in video games" never).
    const key = matchKey(title);
    return titles
      .filter((candidate) => {
        const name = matchKey(withoutQualifier(candidate));
        return !!name && !!key && (name.includes(key) || key.includes(name));
      })
      .slice(0, 3);
  } catch (error) {
    debug("wikipedia search failed:", error);
    return [title];
  }
};

export { wikiLanguage } from "../../core/locale.ts";

const getWikipediaSummary = async (page: string, fetcher: Fetch | null, wiki = "en"): Promise<Wiki | null> => {
  const summary = await articleSummary({ wiki, page }, { fetcher });
  if (!summary) return null;
  return {
    extract: summary.text,
    url: summary.url || `https://${wiki}.wikipedia.org/wiki/${wikiSlug(page)}`,
    // The game's Wikidata item: its series, description and credits come from there.
    ...(summary.qid ? { qid: summary.qid } : {}),
  };
};

const wikiTranslationTitle = async (title: string, language: string, fetcher: Fetch | null) => {
  const query = new URLSearchParams({
    action: "query",
    titles: title,
    prop: "langlinks",
    lllang: language,
    redirects: "1",
    format: "json",
  });
  const data = await getJson(`${WIKI_URL}/w/api.php?${query}`, { fetcher });
  const page = Object.values(data?.query?.pages ?? {})[0] as { langlinks?: Record<string, string>[] } | undefined;
  const translated = page?.langlinks?.[0]?.["*"];
  return translated ? String(translated) : null;
};

/** Wikidata items of the platforms (P400) behind each wiki hint; PC is any of several. */
const WIKIDATA_PLATFORMS: Readonly<Record<string, string>> = Object.freeze({
  ...Object.fromEntries(Object.values(CONSOLES).map(({ hint, item }) => [hint, item])),
  // Old GOG games are listed on MS-DOS, not Windows or "personal computer".
  PC: "Q16338|Q1406|Q170434",
});

/**
 * Language-independent lookup: Wikidata items that are video games (P31=Q7889) on the card's
 * platform (P400) and match the title, then their `<language>wiki` page (English as fallback).
 * Returns null when Wikidata has no such game with a page, so the text search below still runs.
 */
const wikidataGameSummary = async (title: string, hint: string, fetcher: Fetch | null, language: string, onlyExact: boolean) => {
  const platform = WIKIDATA_PLATFORMS[hint];
  if (!platform) return null;
  const platformStatement = platform.split("|").map((item) => "P400=" + item).join("|");
  try {
    const ids = await searchItems(`haswbstatement:P31=Q7889 haswbstatement:${platformStatement} ${title}`, 3, { fetcher });
    if (!ids.length) return null;
    const wikis = wikisFor(language);
    const entities = await wikidataEntities(ids, { props: "sitelinks", sitefilter: siteFilter(wikis) }, { fetcher });
    // The best-ranked game that has a page in some wanted language decides; no mixing of games.
    const named = ({ page }: WikiPage) => !onlyExact || [page.toLowerCase(), withoutQualifier(page.toLowerCase())].includes(title.toLowerCase());
    const pages = ids.map((qid) => pagesOf(entities[qid], wikis)).find((found) => found.some(named)) ?? [];
    for (const { wiki, page } of pages) {
      const summary = await getWikipediaSummary(page, fetcher, wiki);
      if (summary) return summary;
    }
    return null;
  } catch (error) {
    debug(`wikidata lookup failed for "${title}":`, error);
    return null;
  }
};

const loadWikipediaSummary = async (title: string, hint: string, fetcher: Fetch | null, language = "en", onlyExact = false): Promise<Wiki | null> => {
  const viaWikidata = await wikidataGameSummary(title, hint, fetcher, language, onlyExact);
  if (viaWikidata) return viaWikidata;
  let found: { candidate: string; summary: Wiki } | null = null;
  for (const candidate of await searchWikipediaTitles(title, hint, fetcher, onlyExact)) {
    const summary = await getWikipediaSummary(candidate, fetcher);
    if (!summary) continue;
    // Only a game article: the first hit for an odd title can be e.g. "List of Nintendo DS games".
    if (!/video game|PlayStation/i.test(summary.extract)) continue;
    found = { candidate, summary };
    break;
  }
  if (!found || language === "en") return found?.summary ?? null;
  try {
    const translated = await wikiTranslationTitle(found.candidate, language, fetcher);
    const local = translated ? await getWikipediaSummary(translated, fetcher, language) : null;
    return local ?? found.summary;
  } catch (error) {
    debug(`no ${language} Wikipedia summary for "${found.candidate}":`, error);
    return found.summary;
  }
};

export const fetchWikiSummary = (title: unknown, fetcher: Fetch | null, hint = "PS3", language = "en", { onlyExact = false } = {}) => {
  const name = String(title ?? "").trim();
  if (!name) return Promise.resolve(null);
  return cached(
    "wiki",
    JSON.stringify([language, hint, onlyExact, name.toLowerCase()]),
    () => loadWikipediaSummary(name, hint, fetcher, wikiCode(language), onlyExact),
    TTL.wiki,
  );
};

const wikiTitle = (name: unknown) =>
  String(name ?? "")
    .replace(/[™®©]/g, "")
    .replace(/\s+/g, " ")
    .trim();

export const findEmulatorWikiPage = (platform: Console, name: unknown, fetcher: Fetch | null): Promise<string | null> => {
  const buildUrl = EMULATOR_WIKIS[platform];
  const title = wikiTitle(name);
  if (!buildUrl || !title) return Promise.resolve(null);
  return cached(
    "emulator-wiki",
    `${platform}:${title}`,
    async () => {
      const url = buildUrl(title);
      const response = await httpGet(url, { fetcher, method: "HEAD" });
      if (response.ok) return url;
      if (response.status === 404) return null;
      throw new Error(`HTTP ${response.status} for ${url}`);
    },
    TTL.emuWiki,
  );
};
