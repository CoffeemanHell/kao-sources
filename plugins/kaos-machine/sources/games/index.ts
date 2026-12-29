/**
 * Games source: PlayStation title IDs and PC games (formerly the EmuCompat plugin).
 * Substantially inspired by https://github.com/EthanC/degoog-extensions (AGPL-3.0).
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import type { Ctx, InitCtx as MediaInitCtx, Query, Settings as MediaSettings, Source, Tab } from "../../core/types.ts";
import { ALL_PLATFORMS, CONSOLE_PLAIN_MIN_KEY, CONSOLE_PLAIN_PLATFORMS, analyzeName, analyzeQuery, pcMinReviews, type Analysis } from "./query.ts";
import { renderNameSearch, renderTargets, searchDeadline, type GameTab } from "./render.ts";
import { caches, getCache } from "./util/cache.ts";
import { withTimeout } from "../../core/http.ts";
import { toggle } from "../../core/settings.ts";
import { CARD_TIMEOUT_MS, DEFAULT_SETTINGS, debug, safely, state, toSettings } from "./state.ts";

export { SETTINGS_SCHEMA as GAME_SETTINGS } from "./state.ts";

const isPlayStation = (analysis: Analysis | null) => analysis?.kind === "ids" && analysis.targets.every(({ platform }) => platform.startsWith("ps"));

/** `byId`: the search was a title ID and these are its cards. */
const findTabs = async (query: string, context: Ctx): Promise<{ tabs: GameTab[]; byId: boolean }> => {
  const analysis = analyzeQuery(query);
  // One deadline for the whole search: late optional lookups are dropped, the cards stay.
  const until = searchDeadline();
  if (analysis?.kind !== "ids") return { tabs: await findNamed(analysis, context, until), byId: false };
  const tabs = await renderTargets(analysis.targets, context.fetch ?? state.fetch, context, until);
  if (tabs.length || isPlayStation(analysis)) return { tabs, byId: true };
  return { tabs: await findNamed(analyzeName(query.trim()), context, until), byId: false };
};

const findNamed = async (analysis: ReturnType<typeof analyzeName>, context: Ctx, until: number): Promise<GameTab[]> => {
  if (!analysis) return [];
  const fetcher = context.fetch ?? state.fetch;
  const minReviews = pcMinReviews();
  if (analysis.kind === "console") {
    return renderNameSearch(analysis, fetcher, context, { minReviews, intent: true, hinted: true, until });
  }
  // "spy game" also finds the game Spy: not the searched name, so the film Spy Game replaces it.
  const found = (tabs: GameTab[], withoutGameWord: boolean) => (withoutGameWord ? tabs.map((tab) => ({ ...tab, otherName: true })) : tabs);
  for (const name of analysis.names) {
    const plain = { minReviews, intent: name.intent, until };
    const tabs = await renderNameSearch({ ...name, platforms: ALL_PLATFORMS }, fetcher, context, plain);
    if (tabs.length) return found(tabs, name.intent);
  }
  // No PC game: console-only games by exact name, from the local databases.
  for (const name of analysis.names) {
    // A lone short word ("cars", "up") needs a game word; "skate 3" is specific enough.
    const oneWord = !/\s/.test(name.title.trim());
    if (!name.intent && oneWord && name.key.length < CONSOLE_PLAIN_MIN_KEY) continue;
    const plain = { minReviews, intent: name.intent, until };
    const tabs = await renderNameSearch({ ...name, platforms: CONSOLE_PLAIN_PLATFORMS }, fetcher, context, plain);
    if (tabs.length) return found(tabs, name.intent);
  }
  return [];
};

export const games: Source = {
  id: "games",

  init(ctx: MediaInitCtx) {
    state.fetch = typeof ctx?.fetch === "function" ? ctx.fetch : null;
    state.cacheFactory = typeof ctx?.useCache === "function" ? ctx.useCache : null;
    caches.clear();
  },

  configure(next: MediaSettings) {
    const previousKey = state.settings.steamGridDbApiKey;
    const values = next ?? {};
    const fallback = DEFAULT_SETTINGS as Record<string, boolean | string>;
    state.settings = toSettings((field) =>
      field.type === "toggle"
        ? toggle(values[field.key], fallback[field.key] as boolean)
        : String(values[field.key] ?? fallback[field.key]).trim(),
    );
    if (previousKey && state.settings.steamGridDbApiKey !== previousKey) {
      void safely(async () => getCache("artwork").clear?.());
    }
  },

  // Every ISBN is a book's: without this the book, a fallback, would wait for Steam's answer first.
  wants: (q: Query) => q.isbn === null && analyzeQuery(q.raw) !== null,

  // Nintendo disc IDs look like words now and then ("BAKE01"): other sources still answer.
  exclusive: (q: Query) => isPlayStation(analyzeQuery(q.raw)),

  async tabs(q: Query, context: Ctx): Promise<Tab[]> {
    try {
      const { tabs: found, byId } = await withTimeout(findTabs(q.raw, context ?? {}), CARD_TIMEOUT_MS);
      // Ids rank first; name tabs keep their own order just under an exact movie match.
      return found.map((tab, rank) => ({ label: tab.label, html: tab.panel, score: byId ? 1 : 0.99 - rank / 100, ref: { type: "game", id: tab.qid ?? "" }, otherName: tab.otherName }));
    } catch (error) {
      debug(`game search failed for "${q.raw}":`, error);
      return [];
    }
  },
};
