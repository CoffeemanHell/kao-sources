import { resolveArtwork, resolveSteamArtwork } from "./artwork.ts";
import { PLATFORMS, searchTitles } from "./consoles/index.ts";
import { card, labelled } from "../../core/card.ts";
import { esc } from "../../core/html.ts";
import { contentLanguage, language, translator } from "../../core/locale.ts";
import { nameWords, normalizeName } from "./util/url.ts";
import { optional, withTimeout } from "../../core/http.ts";
import { GOG_MIN_REVIEWS, gogGame, gogUrl, type GogGame } from "./pc/gog.ts";
import { itchGames, itchPageOf, type ItchGame } from "./pc/itch.ts";
import { protonTier } from "./pc/proton.ts";
import { itchMinRatings } from "./query.ts";
import { pcMatchKey, searchPc, steamLanguage } from "./pc/steam.ts";
import { CARD_TIMEOUT_MS, I18N_NAMESPACE, MAX_TABS, debug, state } from "./state.ts";
import type { Console, ConsoleCard, Ctx, Fetch, PcGame, Plain, Platform, Region, Row, Target, Wiki } from "./types.ts";
import { fetchWikiSummary, findEmulatorWikiPage } from "./wiki.ts";
import { gameFacts, steamGameQid, type GameFacts, type Series } from "./series.ts";
import { pcgwEngines, type Engine } from "./pc/pcgw.ts";
import { infoboxCredits, MAX_CREDIT_NAMES, type Credits, type Role } from "./credits.ts";

const EXTERNAL_ICON =
  '<i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i>';

export const t = translator(I18N_NAMESPACE);

export type GameTab = { label: string; panel: string };

/** When a search must be done: the slot's card deadline, less a margin for rendering. */
export const searchDeadline = () => Date.now() + CARD_TIMEOUT_MS - 500;

/** Tab labels: "Mario Kart Wii (Wii)". */
const SHORT_NAMES: Readonly<Record<Console, string>> = Object.freeze({
  ps1: "PS1", ps2: "PS2", ps3: "PS3", ps4: "PS4", gc: "GameCube", wii: "Wii", wiiu: "Wii U", ds: "DS", "3ds": "3DS", switch: "Switch",
});

/** Consoles from oldest to newest: the order of a card's "also on" line, and the newest gives the card. */
const CONSOLE_ORDER: readonly Console[] = ["ps1", "ps2", "gc", "ds", "wii", "ps3", "3ds", "wiiu", "ps4", "switch"];

/** Platforms Wikidata lists a game on (P400), oldest first; PC systems are left out, the card names them. */
const PLATFORM_ITEMS: readonly (readonly [string, string])[] = [
  ["Q10677", "PS1"], ["Q10680", "PS2"], ["Q182172", "GameCube"], ["Q132020", "Xbox"], ["Q170323", "DS"], ["Q48263", "Xbox 360"],
  ["Q8079", "Wii"], ["Q10683", "PS3"], ["Q203597", "3DS"], ["Q56942", "Wii U"], ["Q5014725", "PS4"], ["Q13361286", "Xbox One"],
  ["Q19610114", "Switch"], ["Q63184502", "PS5"], ["Q98973368", "Xbox Series X/S"], ["Q48493", "iOS"], ["Q94", "Android"],
];
const PLATFORM_NAMES = new Map(PLATFORM_ITEMS);

/**
 * The game's other platforms: consoles found in the lists, and what Wikidata lists, less the card's own.
 * shortcut: a platform missing from PLATFORM_ITEMS is not named; add its item when one shows up.
 */
const otherPlatforms = (found: Console[], facts: GameFacts | null, own = "") => {
  const names = new Set([...found.map((platform) => SHORT_NAMES[platform]), ...(facts?.platforms ?? []).flatMap((id) => PLATFORM_NAMES.get(id) ?? [])]);
  names.delete(own);
  return PLATFORM_ITEMS.map(([, name]) => name).filter((name) => names.has(name));
};

/** The other platforms of the same game, as plain text on the left of the card's bottom row. */
const alsoOnText = (names: string[]) => (names.length ? `<span class="media-game-also">${t("alsoOn")} ${names.join(" · ")}</span>` : "");

const linksRow = (alsoOn: string[], links: string) => `<div class="media-game-links">${alsoOnText(alsoOn)}${links}</div>`;

const line = (labelKey: string, valueHtml: string) =>
  `<div class="media-line">${labelled(t("labels." + labelKey), valueHtml)}</div>`;

const wantsSeries = () => state.settings.showDetails && state.settings.showSeries;

/** "Series  The Witcher · #3", linked to the series' page; no line without a series. */
const seriesLine = (series: Series | null | undefined) =>
  series && wantsSeries()
    ? [
        line(
          "series",
          `<a class="media-game-series" href="${esc(series.url)}" target="_blank" rel="noopener noreferrer">` +
            esc(series.name) + (series.ordinal ? " · #" + esc(series.ordinal) : "") + "</a>",
        ),
      ]
    : [];

/** The game's Wikidata facts feed the detail rows: the description in the meta line and the series line. */
const wantsFacts = () => state.settings.showDetails;

const wantsCredits = () => state.settings.showDetails && state.settings.showCredits;
const CREDIT_ROLES: readonly Role[] = ["developer", "publisher", "director", "producer", "artist"];

/** One line per known role: "Developer  CD Projekt Red". */
const creditLines = (credits: Credits) =>
  wantsCredits()
    ? CREDIT_ROLES.flatMap((role) => {
        const names = credits[role] ?? [];
        return names.length ? [line(role, esc(names.slice(0, MAX_CREDIT_NAMES).join(", ")))] : [];
      })
    : [];

/**
 * Developer and publisher from the store when it names them, else Wikidata; director, producer
 * and artist from the English Wikipedia infobox, else Wikidata (which has no artist).
 */
const creditsOf = async (
  store: { developers?: string[]; publishers?: string[] },
  facts: GameFacts | null,
  fetcher: Fetch | null,
  until: number,
): Promise<Credits> => {
  if (!wantsCredits()) return {};
  const infobox = facts?.enwiki ? ((await optional(infoboxCredits(facts.enwiki, fetcher), until)) ?? {}) : {};
  const wikidata = facts?.credits ?? {};
  const pick = (...lists: (string[] | undefined)[]) => lists.find((list) => list?.length) ?? [];
  return {
    developer: pick(store.developers, wikidata.developer),
    publisher: pick(store.publishers, wikidata.publisher),
    director: pick(infobox.director, wikidata.director),
    producer: pick(infobox.producer, wikidata.producer),
    artist: pick(infobox.artist),
  };
};

const factsOf = (qid: string | null | undefined, fetcher: Fetch | null, language: string, until: number) =>
  wantsFacts() && qid ? optional(gameFacts(qid, fetcher, language, { until }), until) : Promise.resolve(null);

/** A PC card always reads the game's item, for its Wikipedia and itch.io links; series and credit names only with the details. */
const pcFactsOf = (qid: string | null | undefined, fetcher: Fetch | null, language: string, until: number) =>
  qid ? optional(gameFacts(qid, fetcher, language, { names: wantsFacts(), until }), until) : Promise.resolve(null);

/** The same game's itch.io page: Wikidata's link (P7294), else a game of that name by one of the store's makers. */
const itchLinkOf = async (title: string, store: { developers: string[]; publishers: string[] }, facts: GameFacts | null, fetcher: Fetch | null, until: number) =>
  facts?.itchUrl || ((await optional(itchPageOf(title, [...store.developers, ...store.publishers], fetcher), until)) ?? "");

/** With details on, the Wikidata description ("2018 video game") stands in for the year; the genres stay. */
const describedMeta = (facts: GameFacts | null, year: string, genres = "") => [
  state.settings.showDetails && facts?.description ? esc(facts.description) : year,
  genres,
];

const compatBadge = ({ tone, url }: { tone: string; url: string }) => {
  const className = `media-game-compat media-game-compat--${tone}`;
  const label = t(`compat.${tone}`);
  return url
    ? `<a class="${className}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`
    : `<span class="${className}">${label}</span>`;
};

const renderRegion = (region: Region | null) =>
  region
    ? `<span class="degoog-badge media-game-region media-game-region--${region}">${t("region." + region)}</span>`
    : "";

const TONE_RANK = ["unknown", "nothing", "loadable", "intro", "boots", "menus", "ingame", "playable", "perfect"];

const REGION_RANK = ["jp", "eu", "us"];

export const bestRow = (rows: Row[]) => {
  const score = (row: Row) => [TONE_RANK.indexOf(row.tone), REGION_RANK.indexOf(row.region ?? "")];
  return rows.slice(1).reduce((best, row) => {
    const [a, b] = [score(row), score(best)];
    return a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]) ? row : best;
  }, rows[0]);
};

/** "Persona 5 [PlayStation3 the Best]" is "Persona 5": a trailing edition note is not another game. */
const editionless = (name: string) => {
  const open = name.endsWith("]") ? name.lastIndexOf("[") : -1;
  return open < 0 ? name : name.slice(0, open).trimEnd();
};

/** Rows a "name + console" search reads; region copies fill many of them. */
const HINTED_ROWS = 60;
const HINTED_MAX_TABS = 6;

/**
 * The same game across regions. GameTDB ids share everything but the region letter (RMCE01/RMCP01,
 * AMKE/AMKJ, A42UA/A42UC), so they also join a Japanese and an English name; PlayStation serials do
 * not, so those join by name.
 */
const productKey = (row: Row) => {
  if (row.platform.startsWith("ps")) return normalizeName(editionless(row.name));
  const { id } = row;
  if (id.length === 6) return id.slice(0, 3) + id.slice(4);
  return id.length === 5 ? id.slice(0, 4) : id.slice(0, 3);
};

const ASIAN_REGIONS: ReadonlySet<string | null> = new Set(["jp", "asia", "kr"]);

/** One full card per distinct game, in rank order; a game named exactly as typed is shown alone. */
const renderHintedResults = async (platform: Console, rows: Row[], { title, key }: { title: string; key: string }, fetcher: Fetch | null, context: Ctx | undefined, until: number) => {
  // "persona" lists Persona games, not "UFC Personal Trainer": the typed words must be whole words.
  const spaced = (value: string) => ` ${nameWords(value).join(" ")} `;
  const typed = spaced(title);
  const groups = new Map<string, Row[]>();
  // Demos and trial discs are not games of their own, unless asked for.
  const demo = /\b(?:demo|trial)\b/i;
  const listed = rows.filter((row) => spaced(row.name).includes(typed) && (demo.test(title) || !demo.test(row.name)));
  for (const row of listed) groups.set(productKey(row), [...(groups.get(productKey(row)) ?? []), row]);
  // Two product codes can still be one game (a reprint): groups sharing any name join, in rank order.
  const nameOf = (row: Row) => normalizeName(editionless(row.name));
  const merged: { names: Set<string>; rows: Row[] }[] = [];
  for (const group of groups.values()) {
    const names = new Set(group.map(nameOf));
    const joined = merged.filter((other) => [...names].some((name) => other.names.has(name)));
    const target = joined[0] ?? { names: new Set<string>(), rows: [] };
    if (!joined.length) merged.push(target);
    for (const other of joined.slice(1)) {
      other.names.forEach((name) => target.names.add(name));
      target.rows.push(...other.rows);
      merged.splice(merged.indexOf(other), 1);
    }
    names.forEach((name) => target.names.add(name));
    target.rows.push(...group);
  }
  const all = merged.map((cluster) => cluster.rows);
  const exact = all.find((group) => group.some((row) => normalizeName(editionless(row.name)) === key));
  // Asian-only releases are often the same game under its local name ("Persona 4: The Ultimate in
  // Mayonaka Arena"); they are shown only when nothing was released elsewhere.
  const western = all.filter((group) => group.some((row) => !ASIAN_REGIONS.has(row.region)));
  const shown = western.length ? western : all;
  const picked = exact ? [exact] : shown.slice(0, HINTED_MAX_TABS);
  const tabs = await Promise.all(
    picked.map(async (group): Promise<GameTab | null> => {
      const best = bestRow(group);
      const tab = await withTimeout(renderTarget({ platform, id: best.id }, fetcher, context, { until }), CARD_TIMEOUT_MS).catch(() => null);
      return tab?.panel ? { label: `${editionless(best.name)} (${SHORT_NAMES[platform]})`, panel: tab.panel } : null;
    }),
  );
  return tabs.filter((tab): tab is GameTab => tab !== null);
};

const renderPsResult = async (platform: Console, rows: Row[], fetcher: Fetch | null, context: Ctx | undefined, until: number, alsoOn: Console[] = []) => {
  const topName = normalizeName(rows[0].name);
  const best = bestRow(rows.filter((row) => normalizeName(row.name) === topName));
  const tab = await withTimeout(renderTarget({ platform, id: best.id }, fetcher, context, { until, alsoOn }), CARD_TIMEOUT_MS).catch(() => null);
  return tab?.panel ?? "";
};

/** Store logos from Simple Icons (CC0, simpleicons.org); drawn in the text colour. */
const STORE_ICONS: Readonly<Record<string, string>> = Object.freeze({
  steam: "M11.979 0C5.678 0 .511 4.86.022 11.037l6.432 2.658c.545-.371 1.203-.59 1.912-.59.063 0 .125.004.188.006l2.861-4.142V8.91c0-2.495 2.028-4.524 4.524-4.524 2.494 0 4.524 2.031 4.524 4.527s-2.03 4.525-4.524 4.525h-.105l-4.076 2.911c0 .052.004.105.004.159 0 1.875-1.515 3.396-3.39 3.396-1.635 0-3.016-1.173-3.331-2.727L.436 15.27C1.862 20.307 6.486 24 11.979 24c6.627 0 11.999-5.373 11.999-12S18.605 0 11.979 0zM7.54 18.21l-1.473-.61c.262.543.714.999 1.314 1.25 1.297.539 2.793-.076 3.332-1.375.263-.63.264-1.319.005-1.949s-.75-1.121-1.377-1.383c-.624-.26-1.29-.249-1.878-.03l1.523.63c.956.4 1.409 1.5 1.009 2.455-.397.957-1.497 1.41-2.454 1.012H7.54zm11.415-9.303c0-1.662-1.353-3.015-3.015-3.015-1.665 0-3.015 1.353-3.015 3.015 0 1.665 1.35 3.015 3.015 3.015 1.663 0 3.015-1.35 3.015-3.015zm-5.273-.005c0-1.252 1.013-2.266 2.265-2.266 1.249 0 2.266 1.014 2.266 2.266 0 1.251-1.017 2.265-2.266 2.265-1.253 0-2.265-1.014-2.265-2.265z",
  itch: "M3.13 1.338C2.08 1.96.02 4.328 0 4.95v1.03c0 1.303 1.22 2.45 2.325 2.45 1.33 0 2.436-1.102 2.436-2.41 0 1.308 1.07 2.41 2.4 2.41 1.328 0 2.362-1.102 2.362-2.41 0 1.308 1.137 2.41 2.466 2.41h.024c1.33 0 2.466-1.102 2.466-2.41 0 1.308 1.034 2.41 2.363 2.41 1.33 0 2.4-1.102 2.4-2.41 0 1.308 1.106 2.41 2.435 2.41C22.78 8.43 24 7.282 24 5.98V4.95c-.02-.62-2.082-2.99-3.13-3.612-3.253-.114-5.508-.134-8.87-.133-3.362 0-7.945.053-8.87.133zm6.376 6.477a2.74 2.74 0 0 1-.468.602c-.5.49-1.19.795-1.947.795a2.786 2.786 0 0 1-1.95-.795c-.182-.178-.32-.37-.446-.59-.127.222-.303.412-.486.59a2.788 2.788 0 0 1-1.95.795c-.092 0-.187-.025-.264-.052-.107 1.113-.152 2.176-.168 2.95v.005l-.006 1.167c.02 2.334-.23 7.564 1.03 8.85 1.952.454 5.545.662 9.15.663 3.605 0 7.198-.21 9.15-.664 1.26-1.284 1.01-6.514 1.03-8.848l-.006-1.167v-.004c-.016-.775-.06-1.838-.168-2.95-.077.026-.172.052-.263.052a2.788 2.788 0 0 1-1.95-.795c-.184-.178-.36-.368-.486-.59-.127.22-.265.412-.447.59a2.786 2.786 0 0 1-1.95.794c-.76 0-1.446-.303-1.948-.793a2.74 2.74 0 0 1-.468-.602 2.738 2.738 0 0 1-.463.602 2.787 2.787 0 0 1-1.95.794h-.16a2.787 2.787 0 0 1-1.95-.793 2.738 2.738 0 0 1-.464-.602zm-2.004 2.59v.002c.795.002 1.5 0 2.373.953.687-.072 1.406-.108 2.125-.107.72 0 1.438.035 2.125.107.873-.953 1.578-.95 2.372-.953.376 0 1.876 0 2.92 2.934l1.123 4.028c.832 2.995-.266 3.068-1.636 3.07-2.03-.075-3.156-1.55-3.156-3.025-1.124.184-2.436.276-3.748.277-1.312 0-2.624-.093-3.748-.277 0 1.475-1.125 2.95-3.156 3.026-1.37-.004-2.468-.077-1.636-3.072l1.122-4.027c1.045-2.934 2.545-2.934 2.92-2.934zM12 12.714c-.002.002-2.14 1.964-2.523 2.662l1.4-.056v1.22c0 .056.56.033 1.123.007.562.026 1.124.05 1.124-.008v-1.22l1.4.055C14.138 14.677 12 12.713 12 12.713z",
  gog: "M7.15 15.24H4.36a.4.4 0 0 0-.4.4v2c0 .21.18.4.4.4h2.8v1.32h-3.5c-.56 0-1.02-.46-1.02-1.03v-3.39c0-.56.46-1.02 1.03-1.02h3.48v1.32zM8.16 11.54c0 .58-.47 1.05-1.05 1.05H2.63v-1.35h3.78a.4.4 0 0 0 .4-.4V6.39a.4.4 0 0 0-.4-.4H4.39a.4.4 0 0 0-.41.4v2.02c0 .23.18.4.4.4H6v1.35H3.68c-.58 0-1.05-.46-1.05-1.04V5.68c0-.57.47-1.04 1.05-1.04H7.1c.58 0 1.05.47 1.05 1.04v5.86zM21.36 19.36h-1.32v-4.12h-.93a.4.4 0 0 0-.4.4v3.72h-1.33v-4.12h-.93a.4.4 0 0 0-.4.4v3.72h-1.33v-4.42c0-.56.46-1.02 1.03-1.02h5.61v5.44zM21.37 11.54c0 .58-.47 1.05-1.05 1.05h-4.48v-1.35h3.78a.4.4 0 0 0 .4-.4V6.39a.4.4 0 0 0-.4-.4h-2.03a.4.4 0 0 0-.4.4v2.02c0 .23.18.4.4.4h1.62v1.35H16.9c-.58 0-1.05-.46-1.05-1.04V5.68c0-.57.47-1.04 1.05-1.04h3.43c.58 0 1.05.47 1.05 1.04v5.86zM13.72 4.64h-3.44c-.58 0-1.04.47-1.04 1.04v3.44c0 .58.46 1.04 1.04 1.04h3.44c.57 0 1.04-.46 1.04-1.04V5.68c0-.57-.47-1.04-1.04-1.04m-.3 1.75v2.02a.4.4 0 0 1-.4.4h-2.03a.4.4 0 0 1-.4-.4V6.4c0-.22.17-.4.4-.4H13c.23 0 .4.18.4.4zM12.63 13.92H9.24c-.57 0-1.03.46-1.03 1.02v3.39c0 .57.46 1.03 1.03 1.03h3.39c.57 0 1.03-.46 1.03-1.03v-3.39c0-.56-.46-1.02-1.03-1.02m-.3 1.72v2a.4.4 0 0 1-.4.4v-.01H9.94a.4.4 0 0 1-.4-.4v-1.99c0-.22.18-.4.4-.4h2c.22 0 .4.18.4.4zM23.49 1.1a1.74 1.74 0 0 0-1.24-.52H1.75A1.74 1.74 0 0 0 0 2.33v19.34a1.74 1.74 0 0 0 1.75 1.75h20.5A1.74 1.74 0 0 0 24 21.67V2.33c0-.48-.2-.92-.51-1.24m0 20.58a1.23 1.23 0 0 1-1.24 1.24H1.75A1.23 1.23 0 0 1 .5 21.67V2.33a1.23 1.23 0 0 1 1.24-1.24h20.5a1.24 1.24 0 0 1 1.24 1.24v19.34z",
});

/** Icon-only store link; the store's name stays as the accessible name and the hover tooltip. */
const storeLink = (url: string, store: string, labelKey: string) =>
  `<a class="media-game-store media-game-store--${store}" href="${esc(url)}" target="_blank" rel="noopener noreferrer"` +
  ` title="${t(labelKey)}" aria-label="${t(labelKey)}">` +
  `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path fill="currentColor" d="${STORE_ICONS[store]}"/></svg></a>`;

const DECK_STATUS: Readonly<Record<number, string>> = Object.freeze({ 0: "unknown", 1: "unsupported", 2: "playable", 3: "verified" });

const DECK_ICON_SHAPES: Readonly<Record<string, string>> = Object.freeze({
  verified:
    '<circle cx="12" cy="12" r="11" fill="#59BF40"/>' +
    '<path d="M7 12.5l3.3 3.3L17.2 9" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
  playable:
    '<circle cx="12" cy="12" r="11" fill="#FFC82C"/>' +
    '<circle cx="12" cy="7.3" r="1.6" fill="#1B2838"/><rect x="10.6" y="10.2" width="2.8" height="7.6" rx="1.4" fill="#1B2838"/>',
  unsupported:
    '<circle cx="12" cy="12" r="11" fill="#8B929A"/>' +
    '<circle cx="12" cy="12" r="5.6" fill="none" stroke="#fff" stroke-width="2.2"/><path d="M8.2 15.8l7.6-7.6" stroke="#fff" stroke-width="2.2"/>',
  unknown:
    '<circle cx="12" cy="12" r="11" fill="#8B929A"/>' +
    '<path d="M9.4 9.4a2.6 2.6 0 1 1 3.8 2.3c-.8.4-1.2 1-1.2 1.8v.5" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>' +
    '<circle cx="12" cy="17.3" r="1.3" fill="#fff"/>',
});

const renderDeckStatus = (deck: number) => {
  const status = DECK_STATUS[deck] ?? "unknown";
  return (
    `<span class="media-game-deck" tabindex="0">` +
    `<svg class="media-game-deck-icon media-game-deck-icon--${status}" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">` +
    `${DECK_ICON_SHAPES[status]}</svg><span class="media-game-deck-label">${t("deck." + status)}</span></span>`
  );
};

const renderOsList = ({ appid, platforms }: PcGame, proton: string | null) => {
  const os = (label: string, ok: boolean) => `<span class="media-game-os">${label} ${ok ? "✓" : "✗"}</span>`;
  const linux =
    !platforms.linux && proton
      ? `<a class="media-game-os" href="https://www.protondb.com/app/${appid}" target="_blank" rel="noopener noreferrer">` +
        `Linux (Proton ${esc(proton[0].toUpperCase() + proton.slice(1))})</a>`
      : os("Linux", platforms.linux);
  return `${linux} ${os("macOS", platforms.mac)} ${os("Windows", platforms.windows)}`;
};

/** "Engine  REDengine 3", each name linked to its engine's PCGamingWiki page; no line when the page names none. */
const engineLine = (engines: Engine[] | null) =>
  engines?.length
    ? [
        line(
          "engine",
          engines.map(({ name, url }) => `<a class="media-game-engine" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(name)}</a>`).join(", "),
        ),
      ]
    : [];

const renderPcCard = async (game: PcGame, fetcher: Fetch | null, context: Ctx | undefined, until: number, alsoOn: Console[] = []) => {
  const steamUrl = `https://store.steampowered.com/app/${game.appid}/`;
  const language = contentLanguage(context?.locale);
  const factsTask = optional(steamGameQid(game.appid, fetcher), until).then((qid) => pcFactsOf(qid, fetcher, language, until));
  const [artwork, proton, gog, engines, { facts, credits, itch }] = await Promise.all([
    state.settings.showCover ? optional(resolveSteamArtwork(game.appid, fetcher), until) : null,
    state.settings.showDetails && !game.platforms.linux ? optional(protonTier(game.appid, fetcher), until) : null,
    optional(gogUrl(game.name, fetcher), until),
    state.settings.showDetails ? optional(pcgwEngines(game.appid, fetcher), until) : null,
    // Credits start as soon as the facts are in, not after the cover and the other lookups.
    factsTask.then(async (facts) => {
      const [credits, itch] = await Promise.all([creditsOf(game, facts, fetcher, until), itchLinkOf(game.name, game, facts, fetcher, until)]);
      return { facts, credits, itch };
    }),
  ]);

  const details = state.settings.showDetails;
  return card({
    poster: artwork?.url && typeof context?.signProxyUrl === "function" ? context.signProxyUrl(artwork.url) : "",
    meta: [t("platform.pc"), ...describedMeta(facts, esc(game.year), details ? esc(game.tags.join(", ")) : "")],
    title: game.name,
    href: facts?.wikiUrl || steamUrl,
    lines: details
      ? [line("platforms", renderOsList(game, proton)), line("steamDeck", renderDeckStatus(game.deck)), ...engineLine(engines), ...creditLines(credits), ...seriesLine(facts?.series)]
      : [],
    plot: state.settings.showDescription ? esc(game.description) : "",
    body: linksRow(
      otherPlatforms(alsoOn, facts),
      `${storeLink(steamUrl, "steam", "viewSteam")}${gog ? storeLink(gog, "gog", "viewGog") : ""}${itch ? storeLink(itch, "itch", "viewItch") : ""}`,
    ),
  });
};

/** Steam's games; `alsoOn` goes on the one that is the searched game itself. */
const pcTabs = async (games: PcGame[], fetcher: Fetch | null, context: Ctx | undefined, until: number, alsoOn: { key: string; platforms: Console[] }): Promise<GameTab[]> => {
  const panels = await Promise.all(
    games.map((game) =>
      withTimeout(renderPcCard(game, fetcher, context, until, pcMatchKey(game.name) === alsoOn.key ? alsoOn.platforms : []), CARD_TIMEOUT_MS).catch((error) => {
        debug(`could not render PC game ${game.appid}:`, error);
        return "";
      }),
    ),
  );
  return games
    .map((game, i) => ({ label: game.year ? `${game.name} (PC, ${game.year})` : `${game.name} (PC)`, panel: panels[i] }))
    .filter((tab) => tab.panel);
};

/** A PC game Steam does not sell (often an older one), from GOG. */
const gogTab = (game: GogGame, wiki: Wiki | null, facts: GameFacts | null, credits: Credits, itch: string, context?: Ctx, alsoOn: Console[] = []): GameTab => ({
  label: game.year ? `${game.title} (PC, ${game.year})` : `${game.title} (PC)`,
  panel: card({
    poster: state.settings.showCover && game.cover && typeof context?.signProxyUrl === "function" ? context.signProxyUrl(game.cover) : "",
    meta: [t("platform.pc"), ...describedMeta(facts, esc(game.year), state.settings.showDetails ? esc(game.genres.join(", ")) : "")],
    title: game.title,
    href: wiki?.url || facts?.wikiUrl || game.url,
    lines: state.settings.showDetails ? [...creditLines(credits), ...seriesLine(facts?.series)] : [],
    plot: state.settings.showDescription ? esc(wiki?.extract) : "",
    body: linksRow(otherPlatforms(alsoOn, facts), `${storeLink(game.url, "gog", "viewGog")}${itch ? storeLink(itch, "itch", "viewItch") : ""}`),
  }),
});

const renderGog = async (game: GogGame, fetcher: Fetch | null, context: Ctx | undefined, until: number, alsoOn: Console[] = []) => {
  const language = contentLanguage(context?.locale);
  const wiki = await optional(fetchWikiSummary(game.title, fetcher, "PC", language), until);
  const facts = await pcFactsOf(wiki?.qid, fetcher, language, until);
  const [credits, itch] = await Promise.all([creditsOf(game, facts, fetcher, until), itchLinkOf(game.title, game, facts, fetcher, until)]);
  return gogTab(game, wiki, facts, credits, itch, context, alsoOn);
};

/** A game sold only on itch.io; its page is its store page. */
const itchTab = (game: ItchGame, wiki: Wiki | null, facts: GameFacts | null, credits: Credits, context?: Ctx, alsoOn: Console[] = []): GameTab => ({
  label: `${game.title} (itch.io)`,
  panel: card({
    poster: state.settings.showCover && game.cover && typeof context?.signProxyUrl === "function" ? context.signProxyUrl(game.cover) : "",
    meta: [t("platform.pc"), ...describedMeta(facts, "", state.settings.showDetails ? esc(game.genre) : "")],
    title: game.title,
    href: wiki?.url || facts?.wikiUrl || game.url,
    lines: state.settings.showDetails
      ? [...(game.platforms.length ? [line("platforms", esc(game.platforms.join(", ")))] : []), ...creditLines(credits), ...seriesLine(facts?.series)]
      : [],
    plot: state.settings.showDescription ? esc(wiki?.extract || game.text) : "",
    body: linksRow(otherPlatforms(alsoOn, facts), storeLink(game.url, "itch", "viewItch")),
  }),
});

const renderItch = async (game: ItchGame, fetcher: Fetch | null, context: Ctx | undefined, until: number, alsoOn: Console[] = []) => {
  const language = contentLanguage(context?.locale);
  const wiki = await optional(fetchWikiSummary(game.title, fetcher, "PC", language, { onlyExact: true }), until);
  const facts = await pcFactsOf(wiki?.qid, fetcher, language, until);
  return itchTab(game, wiki, facts, await creditsOf({ developers: [game.author] }, facts, fetcher, until), context, alsoOn);
};

/** The most rated itch.io game of exactly this name, if it has enough ratings. */
const findItch = async (title: string, fetcher: Fetch | null) =>
  (await itchGames(title, fetcher)).find((game) => game.ratings >= itchMinRatings()) ?? null;

const findGog = async (title: string, fetcher: Fetch | null, plain: Plain) => {
  const game = await gogGame(title, fetcher).catch(() => null);
  return game && (plain.intent || game.reviews >= GOG_MIN_REVIEWS) ? game : null;
};

type CardExtras = { wiki: Wiki | null; facts: GameFacts | null; credits: Credits; emuWiki: string | null; coverUrl: string; region: boolean; alsoOn: Console[] };

const renderCard = (game: ConsoleCard, { wiki, facts, credits, emuWiki, coverUrl, region, alsoOn }: CardExtras) => {
  // The title opens the game's Wikipedia page whenever there is one, description shown or not.
  const links = game.links(wiki, emuWiki);

  return card({
    poster: coverUrl,
    meta: [t(`platform.${game.platform}`), ...describedMeta(facts, "", state.settings.showDetails ? esc((facts?.genres ?? []).join(", ")) : ""), region ? renderRegion(game.region) : "", `<span class="media-game-id">${esc(game.id)}</span>`],
    title: game.name,
    href: links.page,
    // An unknown rating is no data: no line, same as a console with no emulator list.
    lines: state.settings.showDetails
      ? [...(game.compat && game.compat.tone !== "unknown" ? [line(game.compat.labelKey, compatBadge(game.compat))] : []), ...creditLines(credits), ...seriesLine(facts?.series)]
      : [],
    plot: state.settings.showDescription ? esc(wiki?.extract) : "",
    body: (() => {
      const more = links.more
        ? `<a class="media-game-more" href="${esc(links.more)}" target="_blank" rel="noopener noreferrer">${t("viewPage")} ${EXTERNAL_ICON}</a>`
        : "";
      const others = otherPlatforms(alsoOn, facts, SHORT_NAMES[game.platform]);
      return others.length ? linksRow(others, more) : more;
    })(),
  });
};

const renderTarget = async (
  { platform: key, id }: Target,
  fetcher: Fetch | null,
  context?: Ctx,
  { region = false, until = searchDeadline(), alsoOn = [] as Console[] } = {},
): Promise<GameTab | null> => {
  try {
    // A card that cannot be resolved in time is dropped; the other tabs of the search stay.
    const game = await optional(PLATFORMS[key].resolve(id, fetcher, until), until);
    if (!game) return null;
    // A PS2-shaped serial can resolve to a PS1 game: describe it as one.
    const platform = PLATFORMS[game.platform];

    const wantsCover = state.settings.showCover && Boolean(state.settings.steamGridDbApiKey);
    const artworkTask = wantsCover ? optional(resolveArtwork(game.name, fetcher), until) : Promise.resolve(null);
    if (platform.adoptArtworkTitle) {
      const artwork = await artworkTask;
      if (artwork?.title) game.name = artwork.title;
    }
    const language = contentLanguage(context?.locale);
    // Read even with the description off: the title opens the game's Wikipedia page.
    const wikiTask = optional(fetchWikiSummary(game.name, fetcher, platform.wikiHint, language), until);
    const [artwork, { wiki, facts, credits }, emuWikiPage, named] = await Promise.all([
      artworkTask,
      // Facts and credits start as soon as the summary names the Wikidata item.
      wikiTask.then(async (wiki) => {
        const facts = await factsOf(wiki?.qid, fetcher, language, until);
        return { wiki, facts, credits: await creditsOf({}, facts, fetcher, until) };
      }),
      optional(findEmulatorWikiPage(game.platform, game.name, fetcher), until),
      platform.compat ? optional(platform.compat(game.name, fetcher), until) : null,
    ]);
    if (named?.compat) game.compat = named.compat;
    const emuWiki = named?.page ?? emuWikiPage;

    const coverUrl =
      artwork?.url && typeof context?.signProxyUrl === "function"
        ? context.signProxyUrl(artwork.url)
        : "";
    return { label: `${game.name} (${SHORT_NAMES[game.platform]})`, panel: renderCard(game, { wiki, facts, credits, emuWiki, coverUrl, region, alsoOn }) };
  } catch (error) {
    debug(`could not render ${id}:`, error);
    return null;
  }
};

export const renderTargets = async (targets: Target[], fetcher: Fetch | null, context?: Ctx, until = searchDeadline()): Promise<GameTab[]> =>
  (
    await Promise.all(
      targets.map((target) =>
        withTimeout(renderTarget(target, fetcher, context, { region: true, until }), CARD_TIMEOUT_MS).catch(() => null),
      ),
    )
  ).filter((tab): tab is GameTab => tab !== null);

/** How long a name search waits for a console list still downloading, and for GOG after a Steam miss. */
const CONSOLE_LIST_WAIT_MS = 3000;
// A hinted search has only the console list to show, so it waits longer for a list still downloading.
const HINTED_LIST_WAIT_MS = 5000;

const GOG_WAIT_MS = 2500;

/** `whole`: a hinted search's full text ("mario kart wii"), tried first as one exact game name. */
type NameSearch = { platforms: readonly Platform[]; title: string; key: string; whole?: string };

export const renderNameSearch = async ({ platforms, title, key, whole }: NameSearch, fetcher: Fetch | null, context: Ctx | undefined, plain: Plain): Promise<GameTab[]> => {
  const failed = (platform: Platform) => (error: unknown): never[] => {
    debug(`${platform} name search failed for "${title}":`, error);
    return [];
  };
  const pcSearch = platforms.includes("pc")
    ? searchPc(title, fetcher, {
        plain,
        language: language.browser ? steamLanguage(context?.locale) : "english",
      }).catch(failed("pc"))
    : Promise.resolve<PcGame[]>([]);
  // Console lists load alongside Steam; a list still downloading is waited for only briefly (longer for a hinted search).
  const exact = pcMatchKey(title);
  const wholeKey = whole ? pcMatchKey(whole) : "";
  // Both searches of a hinted query share one wait: a list still downloading is waited for once.
  const findRows = async (platform: Console) => {
    if (!plain.hinted) return { rows: (await searchTitles(platform, key, fetcher)).filter((row) => pcMatchKey(row.name) === exact), list: false };
    const [rows, wholeRows] = await Promise.all([
      searchTitles(platform, key, fetcher, HINTED_ROWS),
      wholeKey ? searchTitles(platform, normalizeName(whole), fetcher) : [],
    ]);
    const named = wholeRows.filter((row) => pcMatchKey(row.name) === wholeKey);
    return named.length ? { rows: named, list: false } : { rows, list: true };
  };
  const consoleRows = platforms
    .filter((platform): platform is Console => platform !== "pc")
    .map((platform) =>
      withTimeout(findRows(platform), plain.hinted ? HINTED_LIST_WAIT_MS : CONSOLE_LIST_WAIT_MS)
        .then(({ rows, list }) => ({ platform, rows, list }))
        .catch((error: unknown) => ({ platform, rows: failed(platform)(error) as Row[], list: false })),
    );
  // A plain PC search shows nothing without a PC hit (Steam, else GOG); console-only plain searches skip this.
  const steamMissed = platforms.includes("pc") && !(await pcSearch).length;
  const until = plain.until ?? searchDeadline();
  const gog = steamMissed ? await optional(findGog(title, fetcher, plain), Math.min(until, Date.now() + GOG_WAIT_MS)) : null;
  // Steam and GOG both missed: a game sold only on itch.io.
  const itch = steamMissed && !gog ? await optional(findItch(title, fetcher), until) : null;
  if (steamMissed && !gog && !itch) return [];
  const found = await Promise.all(consoleRows);
  // One game on several platforms is one card: the PC game of this very name, else the newest console.
  // The other platforms become a line on it; a hinted search ("persona ps3") keeps its card per game.
  const pcGames = await pcSearch;
  const pcHasIt = Boolean(gog || itch) || pcGames.some((game) => pcMatchKey(game.name) === exact);
  const same = plain.hinted
    ? []
    : found.filter(({ rows, list }) => rows.length && !list).map(({ platform }) => platform).sort((a, b) => CONSOLE_ORDER.indexOf(a) - CONSOLE_ORDER.indexOf(b));
  // No PC game: every console's card is drawn at once within the deadline, and the newest that came leads.
  const consolePanel = async (): Promise<GameTab[]> => {
    const tabs = await Promise.all(
      same.map(async (platform): Promise<GameTab | null> => {
        const rows = found.find((search) => search.platform === platform)?.rows ?? [];
        const others = same.filter((other) => other !== platform);
        const panel = await renderPsResult(platform, rows, fetcher, context, until, others).catch(() => "");
        return panel ? { label: `${rows[0].name} (${SHORT_NAMES[platform]})`, panel } : null;
      }),
    );
    const lead = tabs.findLast((tab): tab is GameTab => tab !== null);
    return lead ? [lead] : [];
  };
  // Steam's games, else the one GOG or itch.io game.
  const pcPanels = async (): Promise<GameTab[]> => {
    const alsoOn = pcHasIt ? same : [];
    if (gog) return [await renderGog(gog, fetcher, context, until, alsoOn)];
    if (itch) return [await renderItch(itch, fetcher, context, until, alsoOn)];
    return pcTabs(pcGames.slice(0, MAX_TABS), fetcher, context, until, { key: exact, platforms: alsoOn });
  };
  const [psTabs, leadTab, pcAll] = await Promise.all([
    Promise.all(
      found.map(async ({ platform, rows, list }): Promise<GameTab[]> => {
        if (!rows.length || same.includes(platform)) return [];
        if (list) return renderHintedResults(platform, rows, { title, key }, fetcher, context, until);
        // A hinted search of one exact name: that console's card, alone.
        const panel = await renderPsResult(platform, rows, fetcher, context, until).catch(() => "");
        return panel ? [{ label: `${rows[0].name} (${SHORT_NAMES[platform]})`, panel }] : [];
      }),
    ).then((tabs) => tabs.flat()),
    pcHasIt ? [] : consolePanel(),
    pcPanels(),
  ]);
  // A hinted search has no PC tabs; it may fill the media slot's six.
  const max = plain.hinted ? HINTED_MAX_TABS : MAX_TABS;
  const consoleTabs = [...leadTab, ...psTabs];
  return [...pcAll.slice(0, Math.max(0, max - consoleTabs.length)), ...consoleTabs].slice(0, max);
};
