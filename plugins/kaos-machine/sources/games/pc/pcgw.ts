import { httpGet } from "../../../core/http.ts";
import { decode } from "../../../core/html.ts";
import { cached } from "../util/cache.ts";
import { TTL } from "../state.ts";
import type { Fetch } from "../types.ts";

const PCGW = "https://www.pcgamingwiki.com";

/** PCGamingWiki finds a game's page by its Steam app id (a redirect). */
const pcgwUrl = (appid: number) => `${PCGW}/api/appid.php?appid=${appid}`;

/** An engine as the page names it ("Unity 2020") and its engine page (Engine:Unity). */
export type Engine = { name: string; url: string };

const ENGINE_LINK = /href="(\/wiki\/Engine:[^"?]+)" title="Engine:[^"]*">([^<]+)<\/a>/g;

const enginesIn = (html: string): Engine[] =>
  [...html.matchAll(ENGINE_LINK)].map((match) => ({ name: decode(match[2]), url: PCGW + decode(match[1]) })).filter((engine) => engine.name);

/**
 * The names in the infobox's "Engines" rows, up to the next infobox header. Rows the page marks
 * "Former" (an engine the game moved off) are left out, unless every row is one.
 */
const parseEngines = (html: string): Engine[] => {
  const start = html.indexOf(">Engines</th>");
  if (start < 0) return [];
  const end = html.indexOf("template-infobox-header", start);
  const rows = html.slice(start, end < 0 ? undefined : end).split("<tr");
  const current = enginesIn(rows.filter((row) => !row.includes('template-infobox-type">Former<')).join(""));
  const engines = current.length ? current : enginesIn(rows.join(""));
  return engines.filter((engine, index) => engines.findIndex((other) => other.name === engine.name) === index);
};

/**
 * The game's engines, [] when its page names none. Cargo queries are closed to the public, so the page itself is read.
 * shortcut: the whole page (~200 KB) is fetched for one row; cached a day per game.
 */
export const pcgwEngines = (appid: number, fetcher: Fetch | null) =>
  cached<Engine[]>(
    "pcgw-engine-pages",
    String(appid),
    async () => {
      const response = await httpGet(pcgwUrl(appid), { fetcher });
      if (response.status === 404) return [];
      if (!response.ok) throw new Error(`pcgamingwiki.com ${response.status}`);
      return parseEngines(response.text);
    },
    TTL.steam,
  );
