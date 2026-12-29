// Run: bun run test  (fake fetch, no network)
import assert from "node:assert/strict";
import test from "node:test";
import { byFame, setupFame } from "../plugins/kaos-machine/core/fame.ts";
import { slot } from "../plugins/kaos-machine/index.ts";
import { books } from "../plugins/kaos-machine/sources/books/index.ts";
import { games } from "../plugins/kaos-machine/sources/games/index.ts";
import { music } from "../plugins/kaos-machine/sources/music/index.ts";
import { tmdb } from "../plugins/kaos-machine/sources/tmdb/index.ts";

const json = (d) => new Response(JSON.stringify(d));
const memoryCache = () => {
  const m = new Map();
  return { get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v) };
};
/** A Wikidata item: its name, on how many wikis, and its ids. */
const item = (name, wikis, ids = {}) => ({
  labels: { en: { value: name } },
  sitelinks: Object.fromEntries(Array.from({ length: wikis }, (_, i) => [`x${i}wiki`, { title: name }])),
  claims: Object.fromEntries(Object.entries(ids).map(([p, v]) => [p, [{ mainsnak: { datavalue: { value: v } } }]])),
});
const GAME = { P400: { id: "Q1406" } };
const card = (type, id, label, score = 1) => ({ label, html: `[${label}]`, score, ref: { type, id } });

/** Wikidata with these items. */
const wikidataWith = (items) => async (url) => {
  const p = new URL(url).searchParams;
  if (p.get("list") === "search") {
    const ids = p.get("srsearch").replace("haswbstatement:", "").split("|");
    const found = Object.keys(items).filter((q) => ids.some((id) => items[q].claims[id.split("=")[0]]?.[0].mainsnak.datavalue.value === id.split("=")[1]));
    return json({ query: { search: found.map((title) => ({ title })) } });
  }
  return json({ entities: Object.fromEntries(p.get("ids").split("|").map((q) => [q, items[q]])) });
};

/** Runs one search with these cards and this Wikidata; gives the cards' order, the requests and the time. */
const order = async (query, { screen = [], game = [], songs = [], novel = null, items = {}, wikidata, ctx = {}, times = 1 }) => {
  const kept = [tmdb.wants, tmdb.tabs, games.tabs, music.tabs, books.extend];
  slot.init({ template: "{{content}}", useCache: memoryCache });
  // Authors off: only the cards given here.
  slot.configure({ showMusic: "true", showBooks: novel ? "true" : "false" });
  tmdb.wants = () => true;
  tmdb.tabs = async () => screen;
  games.tabs = async () => game;
  music.tabs = async () => songs;
  books.extend = async (top) => (top.ref?.type === "movie" ? novel : null);
  const asked = [];
  const fetch = async (url) => {
    const u = new URL(url);
    if (u.hostname !== "www.wikidata.org") return json({});
    const p = u.searchParams;
    // The author source asks for people; not what is counted here.
    if (p.get("srsearch")?.includes("P106=")) return json({});
    asked.push(p);
    if (wikidata) return wikidata(p);
    return wikidataWith(items)(url);
  };
  const started = Date.now();
  try {
    let html = "";
    for (let i = 0; i < times; i++) ({ html } = await slot.execute(query, { fetch, ...ctx }));
    return { cards: [...html.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]), asked, ms: Date.now() - started };
  } finally {
    [tmdb.wants, tmdb.tabs, games.tabs, music.tabs, books.extend] = kept;
    slot.configure({});
  }
};

test("the better known of a game and an album of the same name comes first", async () => {
  const disco = {
    songs: [card("album", "mb-1", "Album")], game: [card("game", "Q1", "Final Cut", 0.99)],
    items: { Q1: item("Disco Elysium", 29, GAME) },
  };
  assert.deepEqual((await order("disco elysium", disco)).cards, ["Final Cut", "Album"]);

  const journey = {
    songs: [card("artist", "mb-2", "Artist"), card("album", "mb-3", "Album")], game: [card("game", "Q2", "Game", 0.99)],
    items: { Q2: item("Journey", 28, GAME), Q3: item("Journey", 45, { P434: "mb-2" }), Q4: item("Journey", 3, { P436: "mb-3" }) },
  };
  assert.deepEqual((await order("journey", journey)).cards, ["Artist", "Game", "Album"]);
});

test("cards of one kind stay together, in their own order", async () => {
  const { cards } = await order("prey", {
    screen: [card("movie", "1", "Film 2022"), card("tv", "2", "Series", 0.99)],
    game: [card("game", "Q1", "Prey 2017", 0.99), card("game", "Q2", "Prey 2006", 0.98)],
    items: { Q1: item("Prey", 19, GAME), Q2: item("Prey", 50, GAME), Q3: item("Prey", 31, { P4947: "1" }) },
  });
  assert.deepEqual(cards, ["Prey 2017", "Prey 2006", "Film 2022", "Series"]);
});

test("a game's item that also holds its soundtrack's id says nothing about the album", async () => {
  const { cards } = await order("limbo", {
    songs: [card("album", "mb-1", "Album")], game: [card("game", "Q1", "Game", 0.99)],
    items: { Q1: item("Limbo", 39, { ...GAME, P436: "mb-1" }) },
  });
  assert.deepEqual(cards, ["Game", "Album"]);
});

test("a card of another name does not pass one of the searched name", async () => {
  const { cards } = await order("muse", {
    songs: [card("artist", "mb-1", "Artist")], game: [card("game", "Q1", "Muse Dash", 0.99)],
    items: { Q1: item("Muse Dash", 90, GAME), Q2: item("Muse", 2, { P434: "mb-1" }) },
  });
  assert.deepEqual(cards, ["Artist", "Muse Dash"]);
});

test("the order stays as it was when Wikidata fails, is late or knows none of them", async () => {
  const cards = { songs: [card("album", "mb-1", "Album")], game: [card("game", "Q1", "Game", 0.99)] };
  assert.deepEqual((await order("bastion", { ...cards, wikidata: () => new Response("busy", { status: 429 }) })).cards, ["Album", "Game"]);
  assert.deepEqual((await order("bastion", { ...cards, items: { Q1: item("Other", 9, GAME) } })).cards, ["Album", "Game"]);
  const late = await order("bastion", { ...cards, wikidata: () => new Promise(() => {}) });
  assert.deepEqual(late.cards, ["Album", "Game"]);
  assert.ok(late.ms < 2600, `${late.ms} ms`);
});

test("Wikidata is asked only for cards of different kinds, once per search, and never beside a person", async () => {
  const items = { Q1: item("Hades", 32, GAME) };
  const game = [card("game", "Q1", "Hades", 0.99), card("game", "Q2", "Hades II", 0.98)];
  assert.equal((await order("hades", { game, items })).asked.length, 0);
  assert.equal((await order("hades", { game, songs: [card("album", "mb-1", "Album")], items, times: 2 })).asked.length, 2, "a search and the items, then the cache");
  const person = await order("john carter", { screen: [card("person", "1", "Person"), card("movie", "2", "Film", 0.99)], game: [card("game", "Q1", "Game", 0.9)], items });
  assert.equal(person.asked.length, 0);
  assert.deepEqual(person.cards, ["Person", "Film", "Game"]);
});

test("a film's novel stays beside the film when the game comes first", async () => {
  const { cards } = await order("doom", {
    screen: [card("movie", "1", "Film"), card("movie", "2", "Old film", 0.98)], game: [card("game", "Q1", "Game", 0.97)], novel: { label: "Novel", html: "[Novel]", score: 1 },
    items: { Q1: item("Doom", 56, GAME), Q2: item("Doom", 20, { P4947: "1" }) },
  });
  assert.deepEqual(cards, ["Game", "Film", "Novel", "Old film"]);
});

test("the same cards are shown as before: more games do not push the album out", async () => {
  const { cards } = await order("mafia", {
    songs: [card("artist", "mb-1", "Artist"), card("album", "mb-2", "Album")],
    game: [1, 2, 3, 4, 5].map((n) => card("game", `Q${n}`, `Game ${n}`, 1 - n / 100)),
    items: Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`Q${n}`, item("Mafia", 60 - n, GAME)])),
  });
  assert.deepEqual(cards, ["Game 1", "Game 2", "Game 3", "Game 4", "Artist", "Album"]);
});

test("a film and a series with the same number are asked for on their own", async () => {
  setupFame({});
  const items = { Q1: item("Dark", 20, GAME), Q2: item("Dark", 50, { P4947: "12" }), Q3: item("Dark", 2, { P4983: "12" }) };
  const game = card("game", "Q1", "Game");
  const names = async (screen) => (await byFame("dark", [screen, game], wikidataWith(items))).map((tab) => tab.label);
  assert.deepEqual(await names(card("movie", "12", "Film")), ["Film", "Game"]);
  assert.deepEqual(await names(card("tv", "12", "Series")), ["Game", "Series"]);
});

test("the fetch degoog gives at the start is used when a search brings none", async () => {
  setupFame({ fetch: wikidataWith({ Q1: item("Bastion", 20, GAME) }) });
  const tabs = await byFame("bastion", [card("album", "mb-1", "Album"), card("game", "Q1", "Game")]);
  assert.deepEqual(tabs.map((tab) => tab.label), ["Game", "Album"]);
});
