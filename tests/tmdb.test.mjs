// Run: bun run test  (fake fetch, no network)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { tmdb } from "../plugins/kaos-machine/sources/tmdb/index.ts";

const json = (d) => new Response(JSON.stringify(d));

test("tmdb.tabs gives refs and exact-first order", async () => {
  tmdb.init({});
  tmdb.configure({ apiKey: "k" });
  const exact = { id: 1, media_type: "movie", title: "Dune", popularity: 6, vote_count: 900 };
  const partial = { id: 2, media_type: "movie", title: "Dune Part Two", popularity: 99, vote_count: 9000 };
  const fetch = async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith("/search/multi")) return json({ results: [partial, exact] });
    const id = Number(u.pathname.split("/")[3]);
    return json({ ...(id === 1 ? exact : partial), credits: { cast: [] } });
  };
  tmdb.configure({ apiKey: "k", exactTitle: "false" });
  const tabs = await tmdb.tabs({ raw: "dune", isbn: null, bookTitle: null }, { fetch });
  assert.deepEqual(tabs.map((t) => t.ref), [{ type: "movie", id: "1" }, { type: "movie", id: "2" }]);
  assert.ok(tabs[0].score > tabs[1].score);
  assert.equal(tabs[0].label, "Dune (Movie)");
  assert.equal(tmdb.wants({ raw: "dune", isbn: null, bookTitle: null }), true);
  assert.equal(tmdb.wants({ raw: "9780451524935", isbn: "9780451524935", bookTitle: null }), false);
  tmdb.configure({});
  assert.equal(tmdb.wants({ raw: "dune", isbn: null, bookTitle: null }), false, "no key, no TMDB");
});

test("a failed details request is not cached as a thin card", async () => {
  const kept = new Map();
  tmdb.init({ useCache: () => ({ get: async (k) => kept.get(k) ?? null, set: async (k, v) => void kept.set(k, v) }) });
  tmdb.configure({ apiKey: "k" });
  const film = { id: 1, media_type: "movie", title: "Dune", popularity: 90, vote_count: 9000 };
  let detailsUp = false;
  let searches = 0;
  const fetch = async (url) => {
    if (new URL(url).pathname.endsWith("/search/multi")) return (searches++, json({ results: [film] }));
    return detailsUp ? json({ ...film, overview: "Spice.", credits: { cast: [] } }) : new Response("busy", { status: 503 });
  };
  const q = { raw: "dune", isbn: null, bookTitle: null };
  assert.deepEqual(await tmdb.tabs(q, { fetch }), []);
  detailsUp = true;
  assert.match((await tmdb.tabs(q, { fetch }))[0].html, /Spice\./);
  assert.equal(searches, 2);
});

const memory = () => {
  const m = new Map();
  return { useCache: () => ({ get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v) }) };
};

test("one failed details request keeps the other tabs and is retried", async () => {
  tmdb.init(memory());
  tmdb.configure({ apiKey: "k", exactTitle: "false" });
  const a = { id: 1, media_type: "movie", title: "Dune", popularity: 90, vote_count: 9000 };
  const b = { id: 2, media_type: "movie", title: "Dune", popularity: 50, vote_count: 9000, release_date: "1984-12-14" };
  let bUp = false;
  let searches = 0;
  const fetch = async (url) => {
    const p = new URL(url).pathname;
    if (p.endsWith("/search/multi")) return (searches++, json({ results: [a, b] }));
    if (p.endsWith("/movie/2") && !bUp) return new Response("busy", { status: 503 });
    return json({ ...(p.endsWith("/movie/1") ? a : b), credits: { cast: [] } });
  };
  const q = { raw: "dune", isbn: null, bookTitle: null };
  assert.equal((await tmdb.tabs(q, { fetch })).length, 1);
  bUp = true;
  assert.equal((await tmdb.tabs(q, { fetch })).length, 2);
  assert.equal(searches, 2, "the incomplete answer was not cached");
});

test("a failed person request still shows the movie", async () => {
  tmdb.init(memory());
  tmdb.configure({ apiKey: "k" });
  const person = { id: 9, media_type: "person", name: "John Carter", popularity: 50 };
  const movie = { id: 3, media_type: "movie", title: "John Carter", popularity: 40, vote_count: 9000 };
  const fetch = async (url) => {
    const p = new URL(url).pathname;
    if (p.endsWith("/search/multi")) return json({ results: [person, movie] });
    if (p.includes("/person/")) return new Response("busy", { status: 503 });
    return json({ ...movie, credits: { cast: [] } });
  };
  const tabs = await tmdb.tabs({ raw: "john carter", isbn: null, bookTitle: null }, { fetch });
  assert.deepEqual(tabs.map((t) => t.ref), [{ type: "movie", id: "3" }]);
});

test("a less famous actor gets a card for a full name and a known title, after the films of that name", async () => {
  tmdb.init(memory());
  tmdb.configure({ apiKey: "k" });
  let people = [];
  let films = [];
  let votes = 400;
  let up = true;
  let searched = "";
  const fetch = async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith("/search/multi")) return (searched = u.searchParams.get("query")), json({ results: [...people, ...films] });
    if (u.pathname.includes("/search/")) return json({ results: [] });
    if (!u.pathname.includes("/person/")) return json({ ...films[0], credits: { cast: [] } });
    return up ? json({ movie_credits: { cast: [{ id: 5, title: "Eşkıya", release_date: "1996-11-29", vote_count: votes }] } }) : new Response("busy", { status: 503 });
  };
  const translations = { tr: { "kaos-machine-slot": { keywords: JSON.parse(readFileSync(new URL("../plugins/kaos-machine/locales/tr.json", import.meta.url), "utf8"))["kaos-machine-slot"].keywords } } };
  const labels = async (raw) => (await tmdb.tabs({ raw, isbn: null, bookTitle: null }, { fetch }, { translations })).map((t) => t.label);

  people = [{ id: 7, media_type: "person", name: "Şener Şenol", popularity: 2 }, { id: 8, media_type: "person", name: "Şener Şen", popularity: 1.2 }];
  up = false;
  assert.deepEqual(await labels("şener şen"), []);
  up = true;
  assert.deepEqual(await labels("şener şen"), ["Şener Şen"], "a failed request was not cached as no card");
  assert.deepEqual(await labels("Sener Sen"), ["Şener Şen"], "typed without Turkish letters");
  assert.deepEqual(await labels("Şener"), [], "one word is not a full name");
  for (const raw of ["Şener Şen filmleri", "Şener Şen movies", "Şener Şen filmografisi"]) {
    assert.deepEqual(await labels(raw), ["Şener Şen"], raw);
    assert.equal(searched, "Şener Şen", raw);
  }

  votes = 3;
  assert.deepEqual(await labels("ŞENER ŞEN"), [], "known from nothing");
  assert.deepEqual(await labels("Şener Şen oyuncu"), ["Şener Şen"], "unless films or actors were asked for");

  votes = 400;
  people = [{ id: 9, media_type: "person", name: "John Carter", popularity: 1 }];
  films = [{ id: 3, media_type: "movie", title: "John Carter", popularity: 40, vote_count: 9000 }];
  assert.deepEqual(await labels("john carter"), ["John Carter (Movie)", "John Carter"], "the film stays first");
  votes = 3;
  assert.deepEqual(await labels("john carter film"), ["John Carter (Movie)"], "an unknown namesake stays out");
});

test("a person card's department and heading are translated in every language", async () => {
  const locale = (lang) => JSON.parse(readFileSync(new URL(`../plugins/kaos-machine/locales/${lang}.json`, import.meta.url), "utf8"));
  const label = (lang, key) => key.split(".").reduce((node, part) => node?.[part], locale(lang));
  const card = async (dept) => {
    tmdb.init(memory());
    tmdb.configure({ apiKey: "k" });
    const person = { id: 8, media_type: "person", name: "Şener Şen", popularity: 20, known_for_department: dept };
    const fetch = async (url) =>
      new URL(url).pathname.endsWith("/search/multi") ? json({ results: [person] }) : json({ movie_credits: { cast: [{ id: 5, title: "Eşkıya", release_date: "1996-11-29" }] } });
    return (await tmdb.tabs({ raw: "şener şen", isbn: null, bookTitle: null }, { fetch }))[0].html;
  };
  const departments = ["Acting", "Directing", "Writing", "Production", "Camera", "Editing", "Art", "Sound", "Lighting", "Costume & Make-Up", "Visual Effects", "Crew"];
  for (const dept of departments) {
    const keys = [...(await card(dept)).matchAll(/{{ t:([\w.-]+) }}/g)].map((m) => m[1]);
    assert.equal(keys.length, 2, `${dept}: the department and the heading`);
    assert.equal(label("en", keys[0]), dept);
    for (const lang of ["en", "tr", "it"]) for (const key of keys) assert.equal(typeof label(lang, key), "string", `${lang}: ${key}`);
  }
  assert.match(await card("Stunts & <b>"), /Stunts &amp; &lt;b&gt;/, "an unknown department shows as TMDB writes it");
});

test("a filmography starts with what the person is best known for", async () => {
  tmdb.init(memory());
  tmdb.configure({ apiKey: "k" });
  const film = (id, title, release_date, vote_count, order) => ({ id, title, release_date, vote_count, order });
  const show = (id, name, first_air_date, vote_count, episode_count) => ({ id, name, first_air_date, vote_count, episode_count });
  const credits = {
    // Votes and places in the cast as on TMDB: Thor: Ragnarok has more votes than The Silence of the Lambs, in a small part.
    movie_credits: { cast: [film(1, "Wife & Dog", "2027-01-01", 0, 0), film(2, "Avengers: Doomsday", "2026-12-18", 0, 40), film(3, "Thor: Ragnarok", "2017-10-02", 22983, 8), film(4, "Hannibal", "2001-02-08", 5500, 0), film(5, "Thor", "2011-04-21", 23259, 3), film(6, "The Silence of the Lambs", "1991-02-14", 19081, 1)] },
    tv_credits: { cast: [show(7, "Westworld", "2016-10-02", 5400, 16), show(8, "A Talk Show", "2014-02-17", 9000, 1)] },
  };
  const person = { id: 4173, media_type: "person", name: "Anthony Hopkins", popularity: 20 };
  const fetch = async (url) => (new URL(url).pathname.endsWith("/search/multi") ? json({ results: [person] }) : json(credits));
  const [tab] = await tmdb.tabs({ raw: "anthony hopkins", isbn: null, bookTitle: null }, { fetch });
  assert.deepEqual([...tab.html.matchAll(/imdb-movie-title">([^<]*)/g)].map((m) => m[1]), [
    "The Silence of the Lambs", "Thor", "Hannibal", "Westworld", "Thor: Ragnarok", "A Talk Show", "Wife &amp; Dog", "Avengers: Doomsday",
  ]);
  assert.deepEqual(tab.ref, { type: "person", id: "4173" });
});

test("a TMDB id cannot break out of the season link", async () => {
  tmdb.init(memory());
  tmdb.configure({ apiKey: "k" });
  const show = { id: '1?x=" onmouseover="alert(1)', media_type: "tv", name: "Dark", popularity: 90, vote_count: 9000 };
  const fetch = async (url) =>
    new URL(url).pathname.endsWith("/search/multi")
      ? json({ results: [show] })
      : json({ ...show, seasons: [{ season_number: 1, name: "Season 1", episode_count: 10 }] });
  const [tab] = await tmdb.tabs({ raw: "dark", isbn: null, bookTitle: null }, { fetch });
  assert.match(tab.html, /tmdb-season-link/);
  assert.doesNotMatch(tab.html, /" onmouseover="/);
});

test("keyword patterns are built once per translator and again when a locale loads", async () => {
  const { keywordPatterns } = await import("../plugins/kaos-machine/sources/tmdb/match.ts");
  const t = { translations: { tr: { "kaos-machine-slot": { keywords: "dizi" } } } };
  const first = keywordPatterns(t);
  assert.equal(keywordPatterns(t), first, "same translator, same patterns");
  t.translations.it = { "kaos-machine-slot": { keywords: "serie" } };
  assert.ok(keywordPatterns(t)[0].test("una serie"), "a new locale's words count");
});
