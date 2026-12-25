// itch.io games, from its public browse lists (robots.txt keeps /search off limits; it has no search API).
// The lists are read once a day, kept small (one array per game, no field names) and stored on disk with zstd.
import { httpGet } from "../../../core/http.ts";
import { decode } from "../../../core/html.ts";
import { HOUR_MS, sleep } from "../../../core/time.ts";
import type { Fetch } from "../types.ts";
import { createList } from "../util/remote-db.ts";
import { safeUrl } from "../util/url.ts";
import { pcMatchKey } from "./steam.ts";

/** The best-rated list: the only browse list that shows how many ratings a game has (best-selling shows none). */
const LIST = "top-rated";
// itch.io stops at page 200 (36 games each).
const MAX_PAGES = 200;
const PAGE_DELAY_MS = 250;
const PAGE_TIMEOUT_MS = 15 * 1000;
/** A read that fails begins again at page 1: up to 200 requests. */
const RETRY_MS = 3 * HOUR_MS;
/** Fewer ratings than this is never a card; such games are not kept. */
const KEEP_MIN_RATINGS = 10;
const TEXT_LENGTH = 160;

const PLATFORMS = ["Windows", "macOS", "Linux", "Android", "Web"] as const;

export type ItchGame = {
  title: string;
  url: string;
  author: string;
  ratings: number;
  /** Average rating out of 5, two decimals; 0 when unknown. */
  rating: number;
  price: string;
  platforms: string[];
  genre: string;
  cover: string;
  text: string;
};

/** One game as stored: [title, page, author, ratings, rating×100, price, platform bits, genre, cover, text]. */
type Row = [string, string, string, number, number, string, number, string, string, string];

// itch.io writes the cell's attributes in either order.
const CELL_START = /(?=<div[^>]*\sclass="game_cell[\s"])/;
const ITCH_PAGE = /^https:\/\/([a-z0-9-]+)\.itch\.io\/([^/?#]+)$/i;
const COVER_HOST = "https://img.itch.zone/";

const first = (cell: string, pattern: RegExp) => decode(pattern.exec(cell)?.[1] ?? "");

const platformMark = (name: (typeof PLATFORMS)[number]) => (name === "Web" ? 'class="web_flag"' : `title="Download for ${name}"`);

const toRow = (cell: string): Row | null => {
  const url = safeUrl(first(cell, /class="title game_link"[^>]*href="([^"]+)"/), "itch.io").replace(/\/$/, "");
  const title = first(cell, /class="title game_link"[^>]*>([^<]*)</);
  const ratings = Number((/class="rating_count">\(([\d,]+)/.exec(cell)?.[1] ?? "0").replaceAll(",", ""));
  if (!url || !title || ratings < KEEP_MIN_RATINGS) return null;
  const page = ITCH_PAGE.exec(url);
  const cover = first(cell, /data-lazy_src="([^"]+)"/);
  const platforms = PLATFORMS.reduce((bits, name, i) => (cell.includes(platformMark(name)) ? bits | (1 << i) : bits), 0);
  return [
    title,
    page ? `${page[1]}/${page[2]}` : url,
    first(cell, /class="game_author"><a[^>]*>([^<]*)</),
    ratings,
    Math.round(Number(/data-tooltip="([\d.]+) average rating/.exec(cell)?.[1] ?? 0) * 100),
    first(cell, /class="price_value">([^<]*)</),
    platforms,
    first(cell, /class="game_genre">([^<]*)</),
    cover.startsWith(COVER_HOST) ? cover.slice(COVER_HOST.length) : "",
    first(cell, /class="game_text"[^>]*>([^<]*)</).slice(0, TEXT_LENGTH),
  ];
};

/** The games in one browse page's HTML. */
export const parseItchPage = (html: string): Row[] =>
  html
    .split(CELL_START)
    .map(toRow)
    .filter((row): row is Row => row !== null);

const fromRow = ([title, page, author, ratings, rating, price, bits, genre, cover, text]: Row): ItchGame => ({
  title,
  url: page.startsWith("https://") ? page : `https://${page.replace("/", ".itch.io/")}`,
  author,
  ratings,
  rating: rating / 100,
  price,
  platforms: PLATFORMS.filter((_, i) => bits & (1 << i)),
  genre,
  cover: cover ? COVER_HOST + cover : "",
  text,
});

type Index = Map<string, ItchGame[]>;

const toIndex = (rows: Row[]): Index => {
  const index: Index = new Map();
  for (const row of rows) {
    const game = fromRow(row);
    const key = pcMatchKey(game.title);
    if (key) index.set(key, [...(index.get(key) ?? []), game]);
  }
  for (const games of index.values()) games.sort((a, b) => b.ratings - a.ratings);
  return index;
};

/** Every page of one list until it ends (or fails): one request at a time, with a pause between. */
const readList = async (name: string, fetcher: Fetch | null): Promise<Row[]> => {
  const rows: Row[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    if (page > 1) await sleep(PAGE_DELAY_MS);
    // A page that fails throws: half a list must not replace a whole one.
    const response = await httpGet(`https://itch.io/games/${name}?page=${page}&format=json`, {
      fetcher,
      timeoutMs: PAGE_TIMEOUT_MS,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) throw new Error(`itch.io ${name} page ${page}: HTTP ${response.status}`);
    const content = (JSON.parse(response.text) as { content?: unknown }).content;
    // A page with no game is past the list's end.
    if (typeof content !== "string" || !/class="game_cell[\s"]/.test(content)) break;
    rows.push(...parseItchPage(content));
  }
  return rows;
};

const list = createList<Index>({
  name: "itch-games",
  download: async (fetcher) => {
    // One row per game: a game that moved up a page while the list was read is kept once.
    const rows = [...new Map((await readList(LIST, fetcher)).map((row) => [row[1], row])).values()];
    return rows.length ? { text: JSON.stringify(rows), value: toIndex(rows) } : null;
  },
  parse: (text) => toIndex(JSON.parse(text) as Row[]),
  retryMs: RETRY_MS,
});

/** The itch.io games by match key, or null before the first list is in: it takes minutes, so no search waits for it. */
export const itchIndex = (fetcher: Fetch | null) => list.current(fetcher);

/** The itch.io games named exactly `title`, most rated first. */
export const itchGames = async (title: string, fetcher: Fetch | null): Promise<ItchGame[]> =>
  (await itchIndex(fetcher))?.get(pcMatchKey(title)) ?? [];

/** Company words and punctuation do not tell two names apart ("Coolom Games" is "CoolomGames"). */
const COMPANY_WORDS = /\b(?:inc|llc|ltd|gmbh|co|corp|studios?|games|team|interactive|entertainment|productions?)\b\.?/g;
const personKey = (name: string) =>
  name
    .toLowerCase()
    .replaceAll(COMPANY_WORDS, "")
    .replaceAll(/[^\p{L}\p{N}]/gu, "");
// A short name inside a longer one ("niv" in "nivida") is no proof; four letters or more is.
const MIN_PART = 4;

/** Whether an itch.io author is one of a store's developers or publishers ("Anuke" and "AnukenDev"). */
export const sameMaker = (author: string, makers: string[]) => {
  const a = personKey(author);
  return (
    a !== "" &&
    makers.some((maker) => {
      const m = personKey(maker);
      if (!m) return false;
      if (a === m) return true;
      const [short, long] = a.length < m.length ? [a, m] : [m, a];
      return short.length >= MIN_PART && long.includes(short);
    })
  );
};

/** The itch.io page of the same game as a Steam or GOG one: same name and same maker. */
export const itchPageOf = async (title: string, makers: string[], fetcher: Fetch | null) =>
  (await itchGames(title, fetcher)).find((game) => sameMaker(game.author, makers))?.url ?? "";

/** Resolves once a background download (if any) is over. */
export const itchDownloaded = () => list.settled();

/** Forgets the list, so tests start from nothing. */
export const resetItch = () => list.reset();
