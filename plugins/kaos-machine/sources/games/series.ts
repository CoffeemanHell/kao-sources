import { cached } from "./util/cache.ts";
import { claimIds, claimItem, entities, isQid, label, searchItems, type Claim, type Entity } from "../../core/wikidata.ts";
import { TTL } from "./state.ts";
import { wikiSlug } from "./wiki.ts";
import { MAX_CREDIT_NAMES, type Credits, type Role } from "./credits.ts";
import type { Fetch } from "./types.ts";
import { safeUrl } from "./util/url.ts";
import { getJson, optional } from "../../core/http.ts";
import { wikiCode } from "../../core/locale.ts";

export type Series = { name: string; ordinal: string; url: string };
/** `wikiUrl`: the game's Wikipedia page, in the page's language, else English; `itchUrl`: its itch.io page (P7294); `platforms`: P400 items; `genres`: P136 names. */
export type GameFacts = { series: Series | null; description: string; genres: string[]; enwiki: string; wikiUrl: string; itchUrl: string; platforms: string[]; credits: Credits };

/** Wikidata properties behind the credits that Wikidata knows (it has no artist property). */
const CREDIT_PROPERTIES: Readonly<Partial<Record<Role, string>>> = Object.freeze({ developer: "P178", publisher: "P123", director: "P57", producer: "P162" });

const ordinalOf = (claim: Claim) => {
  const value = claim.qualifiers?.P1545?.[0]?.datavalue?.value;
  return typeof value === "string" ? value : "";
};

/** Of a game's P179 ("part of the series") claims, the first with a P1545 ordinal, else the first. */
const seriesClaim = (game: Entity | undefined) => {
  const claims = (game?.claims?.P179 ?? []).filter((claim) => isQid(claimItem(claim)));
  return claims.find((claim) => ordinalOf(claim)) ?? claims[0] ?? null;
};

/** What a card needs of the game's own item; kept small, since it is cached for a day. */
type GameItem = {
  description: string;
  enwiki: string;
  wikiUrl: string;
  itchUrl: string;
  platforms: string[];
  seriesId: string;
  ordinal: string;
  creditIds: Partial<Record<Role, string[]>>;
  genreIds?: string[];
};

/** At most this many genres: "action role-playing game, hack and slash" fits the meta line. */
const MAX_GENRES = 3;

const wikipediaUrl = (site: string, page: string) => `https://${site.slice(0, -"wiki".length)}.wikipedia.org/wiki/${wikiSlug(page)}`;

const loadGameItem = async (qid: string, fetcher: Fetch | null, language: string): Promise<GameItem> => {
  const sites = [...new Set([`${wikiCode(language)}wiki`, "enwiki"])];
  const game = (await entities([qid], { props: "claims|descriptions|sitelinks", languages: language, sitefilter: sites.join("|") }, { fetcher }))[qid];
  const claim = seriesClaim(game);
  const site = sites.find((key) => game?.sitelinks?.[key]?.title) ?? "";
  return {
    // Only the page's language: a Turkish card never gets an English description.
    description: String(game?.descriptions?.[language]?.value ?? "").trim(),
    enwiki: String(game?.sitelinks?.enwiki?.title ?? ""),
    wikiUrl: site ? wikipediaUrl(site, String(game?.sitelinks?.[site]?.title)) : "",
    itchUrl: safeUrl(game?.claims?.P7294?.[0]?.mainsnak?.datavalue?.value, "itch.io"),
    platforms: claimIds(game?.claims?.P400),
    seriesId: claim ? String(claimItem(claim)) : "",
    ordinal: claim ? ordinalOf(claim) : "",
    genreIds: claimIds(game?.claims?.P136).slice(0, MAX_GENRES),
    // Only the names a card shows: a long developer list cannot crowd out the director.
    creditIds: Object.fromEntries(
      Object.entries(CREDIT_PROPERTIES).map(([role, property]) => [
        role,
        claimIds(game?.claims?.[property]).slice(0, MAX_CREDIT_NAMES),
      ]),
    ),
  };
};

/** Headings of a series page's list of games, in any language a card uses; "Other games" never. */
const GAMES_HEADINGS = new Set(["releases", "games", "titles", "main series", "game series", "video games", "list of games", "oyunlar", "ana seri"]);

/** Longest wait for the games section; the card's own deadline, a little earlier, when it is sooner. */
const SECTION_WAIT_MS = 1500;
const SECTION_SLACK_MS = 250;

/** Anchor of the first section that lists the series' games ("Releases", "Games"…), else "". */
const loadGamesSection = async (site: string, page: string, fetcher: Fetch | null): Promise<string> => {
  const query = new URLSearchParams({ action: "parse", page, prop: "sections", redirects: "1", format: "json" });
  const data = await getJson(`https://${site.slice(0, -"wiki".length)}.wikipedia.org/w/api.php?${query}`, { fetcher });
  const sections = (data?.parse?.sections ?? []) as { anchor?: string }[];
  // The anchor is the heading as plain text ("Main_series"), with no markup to strip.
  const found = sections.find((section) => GAMES_HEADINGS.has(String(section.anchor ?? "").replaceAll("_", " ").toLowerCase()));
  return String(found?.anchor ?? "");
};

type Name = { label: string; site: string; page: string };

/** Label and Wikipedia page (page's language, else English) of each item, in one request. */
const loadNames = async (ids: string[], fetcher: Fetch | null, language: string): Promise<Record<string, Name>> => {
  const sites = [...new Set([`${wikiCode(language)}wiki`, "enwiki"])];
  const items = await entities(ids, { props: "labels|sitelinks", languages: [...new Set([language, "en"])].join("|"), sitefilter: sites.join("|") }, { fetcher });
  return Object.fromEntries(
    ids.map((id) => {
      const site = sites.find((key) => items[id]?.sitelinks?.[key]?.title) ?? "";
      return [id, { label: label(items[id], language), site, page: site ? String(items[id]?.sitelinks?.[site]?.title) : "" }];
    }),
  );
};

const NO_FACTS: GameFacts = Object.freeze({ series: null, description: "", genres: [], enwiki: "", wikiUrl: "", itchUrl: "", platforms: [], credits: {} });

/**
 * Series, short description, enwiki page and credits of a game's Wikidata item, in `language`.
 * The item and the names are cached apart: a failed names request (short error TTL) keeps the description.
 */
export const gameFacts = async (qid: string, fetcher: Fetch | null, language: string, { names: withNames = true, until = Infinity } = {}): Promise<GameFacts> => {
  if (!isQid(qid)) return NO_FACTS;
  const item = await cached("game-item", `${language}:${qid}`, () => loadGameItem(qid, fetcher, language), TTL.wiki);
  if (!item) return NO_FACTS;
  // Without the details only the links are wanted: no series, credit or genre names.
  // An item cached before genres were read has no genreIds.
  const genreIds = item.genreIds ?? [];
  const ids = withNames ? [...new Set([item.seriesId, ...Object.values(item.creditIds).flat(), ...genreIds].filter(isQid))] : [];
  const names = ids.length ? ((await cached("wikidata-names", `${language}:${ids.join("|")}`, () => loadNames(ids, fetcher, language), TTL.wiki)) ?? {}) : {};

  const credits: Credits = {};
  for (const [role, roleIds] of Object.entries(item.creditIds) as [Role, string[]][]) {
    const found = roleIds.map((id) => names[id]?.label ?? "").filter(Boolean);
    if (found.length) credits[role] = found;
  }
  const named = names[item.seriesId];
  const name = named?.label || named?.page || "";
  // The link opens at the series' list of games when its page has one. A failed or late lookup keeps the
  // bare page and the facts already found; a late one still fills the cache for the next search.
  const sectionDeadline = Math.min(until - SECTION_SLACK_MS, Date.now() + SECTION_WAIT_MS);
  const anchor = name && named.site
    ? ((await optional(cached("series-section", `${named.site}:${named.page}`, () => loadGamesSection(named.site, named.page, fetcher), TTL.wiki), sectionDeadline)) ?? "")
    : "";
  const pageUrl = named?.site ? wikipediaUrl(named.site, named.page) : `https://www.wikidata.org/wiki/${item.seriesId}`;
  const series = name ? { name, ordinal: item.ordinal, url: anchor ? `${pageUrl}#${encodeURIComponent(anchor)}` : pageUrl } : null;
  const genres = genreIds.map((id) => names[id]?.label ?? "").filter(Boolean);
  return { series, description: item.description, genres, enwiki: item.enwiki, wikiUrl: item.wikiUrl, itchUrl: item.itchUrl, platforms: item.platforms ?? [], credits };
};

/** The Wikidata game item whose Steam application ID (P1733) is `appid`. */
export const steamGameQid = (appid: number, fetcher: Fetch | null): Promise<string | null> =>
  cached(
    "steam-qid",
    String(appid),
    // Not an item of the "video game edition" class (Q60997816): it shares the app ID but has no article.
    async () => (await searchItems(`haswbstatement:P1733=${appid} -haswbstatement:P31=Q60997816`, 1, { fetcher }))[0] ?? null,
    TTL.wiki,
  );
