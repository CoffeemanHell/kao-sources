import type { Term } from "./html.ts";
import { getJson, wikipediaPageSummary, type HttpOptions } from "./http.ts";
import { wikiCode } from "./locale.ts";
import { sleep } from "./time.ts";

/** Wikidata's action API, shared by every source (books, games). */
const WIKIDATA_API = "https://www.wikidata.org/w/api.php";

type Snak = { datavalue?: { value?: unknown } };
export type Claim = { rank?: string; mainsnak?: Snak; qualifiers?: Record<string, Snak[]> };
export type Entity = {
  claims?: Record<string, Claim[]>;
  labels?: Record<string, { value?: string }>;
  aliases?: Record<string, { value?: string }[]>;
  descriptions?: Record<string, { value?: string }>;
  sitelinks?: Record<string, { title?: string }>;
};

export const isQid = (value: unknown): value is string => typeof value === "string" && /^Q\d+$/.test(value);

/** The item a claim points to ("Q42"), or undefined. */
export const claimItem = (claim: Claim | undefined) => (claim?.mainsnak?.datavalue?.value as { id?: unknown } | undefined)?.id;

/** Item ids of a property's claims, anything else dropped. */
export const claimIds = (claims: Claim[] | undefined): string[] => (claims ?? []).map(claimItem).filter(isQid);

// Singer, singer-songwriter, songwriter, rapper. Not musician or composer: Wikidata calls Tom Hanks and Anthony Hopkins that.
const MUSICIANS = new Set(["Q177220", "Q488205", "Q753110", "Q2252262"]);

/**
 * A record label (P264), or a singer with a genre (P136) or a discography (P358): "singer" alone is also said of
 * actors who sang in a film (Meryl Streep). null when the item names no occupation.
 */
export const musicianBy = (claims: Entity["claims"]): boolean | null => {
  const has = (property: string) => claimIds(claims?.[property]).length > 0;
  const jobs = claimIds(claims?.P106);
  if (has("P264") || (jobs.some((job) => MUSICIANS.has(job)) && (has("P136") || has("P358")))) return true;
  return jobs.length ? false : null;
};

// Its search refuses now and then, at once and only for a moment: "Search is currently too busy. Please try again later."
const SEARCH_BUSY = "cirrussearch-too-busy-error";
const SEARCH_BUSY_PAUSE_MS = 500;

const MISSING = new Set(["no-such-entity", "missingtitle"]);

/** A MediaWiki API's answer; rejects on the errors it reports with status 200. A page or item it does not have is no error. */
export const answered = (data: any, host: string) => {
  const code = data?.error?.code;
  if (data?.error && !MISSING.has(code)) throw new Error(`${host}: ${code}`);
  return data;
};

/**
 * Rejects on the errors Wikidata reports with status 200 (its rate limit, a busy server); an item it does not have is
 * no error. A busy search is asked once more when the timeout leaves time.
 */
export const wikidata = async (params: Record<string, string>, options: HttpOptions = {}, again = true): Promise<any> => {
  const until = Date.now() + (options.timeoutMs ?? Infinity);
  const data = await getJson(`${WIKIDATA_API}?${new URLSearchParams({ ...params, format: "json" })}`, options);
  const code = data?.error?.code;
  if (code === SEARCH_BUSY && again && Date.now() + SEARCH_BUSY_PAUSE_MS < until) {
    await sleep(SEARCH_BUSY_PAUSE_MS);
    // Counted after the pause: a stall can make it longer.
    const left = until - Date.now();
    if (left > 0) return wikidata(params, { ...options, timeoutMs: left === Infinity ? undefined : left }, false);
  }
  return answered(data, "www.wikidata.org");
};

/** Items found by a search ("haswbstatement:P1733=292030 …"), best first, or the most linked first. */
export const searchItems = async (srsearch: string, limit: number, options?: HttpOptions, srsort: "relevance" | "incoming_links_desc" = "relevance"): Promise<string[]> => {
  const hits: { title?: unknown }[] = (await wikidata({ action: "query", list: "search", srsearch, srlimit: String(limit), srsort }, options))?.query?.search ?? [];
  return hits.map((hit) => hit?.title).filter(isQid);
};

export const entities = async (ids: string[], params: Record<string, string>, options?: HttpOptions): Promise<Record<string, Entity>> =>
  (await wikidata({ action: "wbgetentities", ids: ids.join("|"), ...params }, options))?.entities ?? {};

/** An item's label in `language`, else the one for every language ("mul", when asked for), else English, else "". */
export const label = (entity: Entity | undefined, language: string) =>
  String(entity?.labels?.[language]?.value ?? entity?.labels?.mul?.value ?? entity?.labels?.en?.value ?? "").trim();

/** An item's label, and whether it is the English one. */
export const term = (entity: Entity | undefined, language: string): Term => ({ text: label(entity, language), english: !entity?.labels?.[language]?.value });

/** How well known an item is: the number of wikis with a page about it. */
export const fame = (item: Entity | undefined) => Object.keys(item?.sitelinks ?? {}).length;

/** The Wikipedias a page is looked for on: the visitor's language, then English. */
export const wikisFor = (language: string) => [...new Set([wikiCode(language), "en"])];

/** The `entities` parameter that asks for those Wikipedias' pages only. */
export const siteFilter = (wikis: string[]) => wikis.map((wiki) => `${wiki}wiki`).join("|");

export type WikiPage = { wiki: string; page: string };

/** An item's pages on `wikis`, in that order; a wiki without one is left out. */
export const pagesOf = (item: Entity | undefined, wikis: string[]): WikiPage[] =>
  wikis.flatMap((wiki) => {
    const page = item?.sitelinks?.[`${wiki}wiki`]?.title;
    return page ? [{ wiki, page }] : [];
  });

export const pageUrl = ({ wiki, page }: WikiPage) => `https://${wiki}.wikipedia.org/wiki/${encodeURIComponent(page.replaceAll(" ", "_"))}`;

/** The start of a Wikipedia article, its address and its item; null for a missing, empty or disambiguation page. */
export const articleSummary = async ({ wiki, page }: WikiPage, options?: HttpOptions): Promise<{ text: string; url: string; qid: string } | null> => {
  const data = await wikipediaPageSummary(wiki, page, options);
  const text = String(data?.extract ?? "").trim();
  if (!text || data.type === "disambiguation") return null;
  const url = String(data.content_urls?.desktop?.page ?? "");
  return { text, url: url.startsWith(`https://${wiki}.wikipedia.org/`) ? url : "", qid: isQid(data.wikibase_item) ? data.wikibase_item : "" };
};

/** An item's short description in `language` only ("2010 film directed by Christopher Nolan"), else "". */
export const description = async (qid: unknown, language: string, options?: HttpOptions): Promise<string> => {
  if (!isQid(qid)) return "";
  const item = (await entities([qid], { props: "descriptions", languages: language }, options))[qid];
  return String(item?.descriptions?.[language]?.value ?? "").trim();
};
