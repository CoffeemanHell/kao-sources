// Run: bun run test  (fake fetch, no network)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { forgetHostFailures } from "../plugins/kaos-machine/core/http.ts";
import { tmdb } from "../plugins/kaos-machine/sources/tmdb/index.ts";
import { oscarWins } from "../plugins/kaos-machine/sources/tmdb/oscars.ts";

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
  let searched = [];
  const fetch = async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith("/search/multi")) return searched.push(u.searchParams.get("query")), json({ results: [...people, ...films] });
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
    // The whole text too: it could be a title ("Cast Away").
    assert.deepEqual(searched.splice(0).slice(-2), ["Şener Şen", raw]);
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

test("a famous person and a film of that name share the card, the more popular first", async () => {
  tmdb.init(memory());
  tmdb.configure({ apiKey: "k" });
  const film = { id: 3, media_type: "movie", title: "John Carter", popularity: 40, vote_count: 9000 };
  const loose = { id: 4, media_type: "movie", title: "John Carter Begins", popularity: 90, vote_count: 9000 };
  const labels = async (raw, popularity) => {
    const people = [{ id: 7, media_type: "person", name: "John Carpenter", popularity: 50 }, { id: 9, media_type: "person", name: "John Carter", popularity }];
    const fetch = async (url) => {
      const p = new URL(url).pathname;
      if (p.endsWith("/search/multi")) return json({ results: [...people, film, loose] });
      return json(p.includes("/person/") ? { movie_credits: { cast: [{ id: 5, title: "A Film", release_date: "2001-01-01", vote_count: 900 }] } } : { ...film, credits: { cast: [] } });
    };
    return (await tmdb.tabs({ raw, isbn: null, bookTitle: null }, { fetch })).map((t) => t.label);
  };
  assert.deepEqual(await labels("john carter", 6), ["John Carter (Movie)", "John Carter"]);
  assert.deepEqual(await labels("John Carter", 60), ["John Carter", "John Carter (Movie)"]);
  assert.deepEqual(await labels("john carter movies", 60), ["John Carter", "John Carter (Movie)"], "no film that only starts with the name");
});

test("a famous person is weighed against the film whose card is there, not one whose details failed", async () => {
  tmdb.init(memory());
  tmdb.configure({ apiKey: "k" });
  const person = { id: 9, media_type: "person", name: "John Carter", popularity: 60 };
  const films = [80, 40].map((popularity, i) => ({ id: i + 1, media_type: "movie", title: "John Carter", popularity, vote_count: 9000 }));
  const refs = async (failed) => {
    const fetch = async (url) => {
      const p = new URL(url).pathname;
      if (p.endsWith("/search/multi")) return json({ results: [person, ...films] });
      if (p.includes("/person/")) return json({ movie_credits: { cast: [{ id: 5, title: "A Film", release_date: "2001-01-01", vote_count: 900 }] } });
      return p.endsWith(`/movie/${failed}`) ? new Response("busy", { status: 503 }) : json({ title: "John Carter", credits: { cast: [] } });
    };
    return (await tmdb.tabs({ raw: "john carter", isbn: null, bookTitle: null }, { fetch })).map((t) => `${t.ref.type}/${t.ref.id}`);
  };
  assert.deepEqual(await refs(1), ["person/9", "movie/2"], "60 against 40");
  assert.deepEqual(await refs(0), ["movie/1", "movie/2", "person/9"], "60 against 80");
  forgetHostFailures();
});

test("a person's card does not wait for a late film of that name", async (t) => {
  tmdb.init(memory());
  tmdb.configure({ apiKey: "k" });
  const person = { id: 9, media_type: "person", name: "John Carter", popularity: 60 };
  const film = { id: 3, media_type: "movie", title: "John Carter", popularity: 40, vote_count: 9000 };
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const after = (ms, body) => new Promise((resolve) => setTimeout(() => resolve(json(body)), ms));
  // 4.5 s, then the person at 5.5 s and the film at 9.3 s: past the 9 s the whole card has.
  const fetch = (url) => {
    const p = new URL(url).pathname;
    if (p.endsWith("/search/multi")) return after(4500, { results: [person, film] });
    if (p.includes("/person/")) return after(1000, { movie_credits: { cast: [{ id: 5, title: "A Film", release_date: "2001-01-01", vote_count: 900 }] } });
    return after(4800, { ...film, credits: { cast: [] } });
  };
  let tabs = null;
  tmdb.tabs({ raw: "john carter", isbn: null, bookTitle: null }, { fetch }).then((found) => (tabs = found));
  let ms = 0;
  for (; ms < 10_000 && !tabs; ms += 100) {
    for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(100);
  }
  assert.deepEqual(tabs?.map((tab) => tab.label), ["John Carter"]);
  assert.ok(ms <= 7700, `the person waited ${ms} ms`);
});

test("a film does not wait for the person of that name", { timeout: 3000 }, async () => {
  tmdb.init(memory());
  tmdb.configure({ apiKey: "k" });
  const person = { id: 9, media_type: "person", name: "John Carter", popularity: 1 };
  const movie = { id: 3, media_type: "movie", title: "John Carter", popularity: 40, vote_count: 9000 };
  let filmAsked;
  const asked = new Promise((resolve) => (filmAsked = resolve));
  const fetch = async (url) => {
    const p = new URL(url).pathname;
    if (p.endsWith("/search/multi")) return json({ results: [person, movie] });
    if (p.includes("/person/")) return asked.then(() => new Response("busy", { status: 503 }));
    filmAsked();
    return json({ ...movie, credits: { cast: [] } });
  };
  const tabs = await tmdb.tabs({ raw: "john carter", isbn: null, bookTitle: null }, { fetch });
  assert.deepEqual(tabs.map((t) => t.label), ["John Carter (Movie)"]);
});

test("the Oscar lookup's two requests share one timeout", async () => {
  const fetcher = async (url) => {
    if (!url.includes("wbgetclaims")) return new Promise(() => {});
    await new Promise((resolve) => setTimeout(resolve, 400));
    return json({ claims: { P166: [{ mainsnak: { datavalue: { value: { id: "Q1" } } } }] } });
  };
  const started = Date.now();
  await assert.rejects(oscarWins("Q65932", { fetcher, timeoutMs: 600 }));
  assert.ok(Date.now() - started < 850, "the second request got only what the first left");
  forgetHostFailures();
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
    assert.equal(keys.length, 3, `${dept}: the department, the film count and the heading`);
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

test("a person card counts age, titles and Oscars", async () => {
  tmdb.init(memory());
  tmdb.configure({ apiKey: "k" });
  const film = (id, release_date, character = "Hannibal") => ({ id, title: `Film ${id}`, release_date, vote_count: 900, character });
  const show = (id, first_air_date, character) => ({ id, name: `Show ${id}`, first_air_date, vote_count: 900, character });
  const claim = (id, rank = "normal") => ({ rank, mainsnak: { datavalue: { value: { id } } } });
  const names = { Q1: "Academy Award for Best Actor", Q2: "Academy Awards", Q3: "Academy Honorary Award", Q4: "BAFTA Award for Best Actor" };
  let info;
  let awards = [];
  let wikidataDown = "";
  const fetch = async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith("/search/multi")) return json({ results: [{ id: 4173, media_type: "person", name: "Anthony Hopkins", popularity: 20 }] });
    if (u.hostname !== "www.wikidata.org") return json(info);
    if (wikidataDown === "all") return new Response("busy", { status: 400 });
    // Wikidata reports its own errors with status 200.
    if (wikidataDown === u.searchParams.get("action")) return json({ error: { code: "internal_api_error" } });
    if (u.searchParams.get("action") === "wbgetclaims") return json({ claims: { P166: awards } });
    const ids = u.searchParams.get("ids").split("|");
    assert.ok(ids.length <= 50, "Wikidata takes 50 ids at most");
    return json({ entities: Object.fromEntries(ids.map((id) => [id, { labels: { en: { value: names[id] ?? `Prize ${id}` } } }])) });
  };
  const lines = async (raw = "anthony hopkins") =>
    [...(await tmdb.tabs({ raw, isbn: null, bookTitle: null }, { fetch, locale: "en" }))[0].html.matchAll(/<div class="media-line">(.*?)<\/div>/g)]
      .map((m) => m[1].replaceAll('<span class="media-label">', "").replaceAll("</span>", "").replaceAll(/{{ t:kaos-machine-slot\.template\.(\w+) }}/g, "$1"));

  const now = new Date();
  const iso = (years, days) => new Date(Date.UTC(now.getUTCFullYear() + years, now.getUTCMonth(), now.getUTCDate() + days)).toISOString().slice(0, 10);
  info = {
    birthday: iso(-50, 1), place_of_birth: "Port <Talbot>", external_ids: { wikidata_id: "Q65932" },
    movie_credits: { cast: [film(1, "1968-10-26"), film(2, "1991-02-14"), film(3, "1950-01-01", "Self"), film(4, "1951-01-01", "Hannibal (archive footage)"), film(5, iso(2, 0))] },
    tv_credits: { cast: [show(6, "2016-10-02", "Ford"), show(7, "1960-01-01", "Himself - Guest"), show(8, "1951-12-24", "Quasimodo")] },
  };
  // As on Wikidata: the 1992 win twice, once without its category. 60 other prizes need a second batch.
  awards = [...Array.from({ length: 60 }, (_, i) => claim(`Q${100 + i}`)), claim("Q1"), claim("Q1"), claim("Q1", "deprecated"), claim("Q2"), claim("Q3"), claim("Q4")];

  for (wikidataDown of ["all", "wbgetclaims", "wbgetentities"]) {
    assert.deepEqual((await lines()).slice(1), ["2 films · 2 shows"], `no Oscars while Wikidata is down: ${wikidataDown}`);
  }
  wikidataDown = "";
  const [life, ...rest] = await lines();
  assert.match(life, /^born .*\(49 yearsOld\), Port &lt;Talbot&gt;$/, "the birthday is tomorrow");
  assert.deepEqual(rest, ["2 films · 2 shows · 2 oscars"], "the answer without Oscars was not cached");

  info = { birthday: "1929-05-04", deathday: "1993-05-04", movie_credits: { cast: [film(1, "1953-08-27"), film(2, "2001-01-01")] } };
  const [dead, ...career] = await lines("Anthony  Hopkins");
  assert.match(dead, /^born [^(]* · died .*\(64 yearsOld\)$/, "the age at death, on the birthday itself");
  assert.deepEqual(career, ["2 films"]);
});

test("an older film many people rated shows for its exact name, however few look at it now", async () => {
  const film = (title, popularity, vote_count) => ({ id: 1, media_type: "movie", title, popularity, vote_count });
  const labels = async (raw, item) => {
    tmdb.init(memory());
    tmdb.configure({ apiKey: "k" });
    const fetch = async (url) => (new URL(url).pathname.includes("/search/") ? json({ results: [item] }) : json({ ...item, credits: { cast: [] } }));
    return (await tmdb.tabs({ raw, isbn: null, bookTitle: null }, { fetch })).map((t) => t.label);
  };
  // Votes as on TMDB.
  assert.deepEqual(await labels("red dragon", film("Red Dragon", 3.9, 5019)), ["Red Dragon (Movie)"]);
  assert.deepEqual(await labels("python", film("Python", 2, 160)), [], "a little-known film named like a plain word stays out");
  assert.deepEqual(await labels("dragon", film("Red Dragon", 3.9, 5019)), [], "only the exact name");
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

test("a show's status is English on every page", async () => {
  tmdb.init(memory());
  tmdb.configure({ apiKey: "k" });
  const show = { id: 1, media_type: "tv", name: "Dark", popularity: 90, vote_count: 9000, status: "Returning Series", genres: [{ name: "Dram" }] };
  const fetch = async (url) => (new URL(url).pathname.endsWith("/search/multi") ? json({ results: [show] }) : json({ ...show, credits: { cast: [] } }));
  const [tab] = await tmdb.tabs({ raw: "dark", isbn: null, bookTitle: null }, { fetch, locale: "tr-TR" });
  assert.match(tab.html, /<span lang="en">Returning Series<\/span> · Dram</);
});

test("a card names the original title once, a season's year, and only the page's language or English", async () => {
  tmdb.configure({ apiKey: "k" });
  const cardIn = async (locale, extra) => {
    tmdb.init(memory());
    const show = { id: 1, media_type: "tv", name: "Dark", popularity: 90, vote_count: 9000 };
    const details = {
      ...show, overview: "English text.", credits: { cast: [] }, ...extra,
      seasons: [{ season_number: 1, name: "Season 1", episode_count: 1, air_date: "2017-12-01" }],
      translations: { translations: [
        { iso_639_1: "fr", iso_3166_1: "FR", data: { overview: "Texte français." } },
        { iso_639_1: "tr", iso_3166_1: "TR", data: { overview: "" } },
        { iso_639_1: "pt", iso_3166_1: "BR", data: { overview: "" } },
        { iso_639_1: "pt", iso_3166_1: "PT", data: { overview: "Texto português." } },
        { iso_639_1: "de", iso_3166_1: "AT", data: { overview: "Aus Österreich." } },
        { iso_639_1: "de", iso_3166_1: "DE", data: { overview: "Aus Deutschland." } },
      ] },
    };
    const fetch = async (url) => (new URL(url).pathname.endsWith("/search/multi") ? json({ results: [{ ...show, ...extra }] }) : json(details));
    return (await tmdb.tabs({ raw: "dark", isbn: null, bookTitle: null }, { fetch, locale }))[0].html;
  };
  assert.match(await cardIn("en", {}), />2017 · 1 episode</);
  assert.match(await cardIn("en", { original_name: "Dunkel" }), /media-sub">Dunkel</);
  assert.doesNotMatch(await cardIn("en", { original_name: "Dark" }), /media-sub/);
  assert.doesNotMatch(await cardIn("en", {}), /media-sub/, "no original title, no line");
  assert.match(await cardIn("de-DE", {}), /Aus Deutschland\./, "the visitor's country first");
  assert.match(await cardIn("de-CH", {}), /Aus Österreich\./, "else the first of that language");
  assert.match(await cardIn("tr-TR", {}), /English text\./, "an empty translation is none");
  assert.match(await cardIn("pt-BR", {}), /Texto português\./, "nor is an empty one of the visitor's country");
});

test("numbers from TMDB are escaped like its texts", async () => {
  tmdb.init(memory());
  tmdb.configure({ apiKey: "k" });
  const bad = "<img src=x>";
  const cardOf = async (media_type, details) => {
    const item = { id: 1, media_type, title: "Dark", name: "Dark", popularity: 90, vote_count: 9000 };
    const fetch = async (url) => (new URL(url).pathname.endsWith("/search/multi") ? json({ results: [item] }) : json({ ...item, ...details, credits: { cast: [] } }));
    tmdb.init(memory());
    return (await tmdb.tabs({ raw: "dark", isbn: null, bookTitle: null }, { fetch }))[0].html;
  };
  const show = await cardOf("tv", { number_of_seasons: bad, number_of_episodes: bad });
  assert.ok(show.includes("&lt;img src=x&gt;"), "the counts are shown");
  assert.ok(!show.includes(bad));
  assert.ok(!(await cardOf("movie", { runtime: bad })).includes(bad));
});

/** TMDB answers by search text; every details request gives a cast list. */
const bySearch = (answers, asked = []) => async (url) => {
  const u = new URL(url);
  asked.push(u.pathname);
  if (u.pathname.endsWith("/search/multi")) return json({ results: answers[u.searchParams.get("query").toLowerCase()] ?? [] });
  return json({ credits: { cast: [] }, cast: [{ id: 5, name: "An Actor", character: "Lead" }] });
};
const labelsFor = async (raw, fetch) => (await tmdb.tabs({ raw, isbn: null, bookTitle: null }, { fetch })).map((t) => t.label);

test("a helper word that is part of the name stays in the search", async () => {
  tmdb.init(memory());
  tmdb.configure({ apiKey: "k" });
  const item = (id, media_type, title, popularity, vote_count, extra) => ({ id, media_type, [media_type === "tv" ? "name" : "title"]: title, popularity, vote_count, ...extra });
  const castAway = item(1, "movie", "Cast Away", 20, 12000);
  const fetch = bySearch({
    "cast away": [castAway], away: [item(2, "tv", "Away", 12, 700)],
    "trailer park boys": [item(3, "tv", "Trailer Park Boys", 30, 600)],
    "truman show": [item(4, "movie", "The Truman Show", 40, 19000)],
    "dune movie": [item(5, "movie", "Dune Movie", 0.1, 2), item(6, "movie", "Dune", 90, 13000)], dune: [item(6, "movie", "Dune", 90, 13000)],
  });
  assert.deepEqual(await labelsFor("cast away", fetch), ["Cast Away (Movie)"]);
  assert.deepEqual(await labelsFor("trailer park boys", fetch), ["Trailer Park Boys (TV)"]);
  assert.deepEqual(await labelsFor("truman show", fetch), ["The Truman Show (Movie)"], "typed without its article");
  assert.deepEqual(await labelsFor("dune movie", fetch), ["Dune (Movie)"], "an unknown film of the whole text does not hide the one asked for");
});

test("a season or episode number goes with its word, not with the title", async () => {
  tmdb.init(memory());
  tmdb.configure({ apiKey: "k" });
  const show = (id, name) => ({ id, media_type: "tv", name, popularity: 90, vote_count: 9000 });
  const fetch = bySearch({ "stranger things": [show(1, "Stranger Things")], 24: [show(2, "24")], "movie 43": [{ id: 3, media_type: "movie", title: "Movie 43", popularity: 20, vote_count: 3000 }], room: [{ id: 4, media_type: "movie", title: "Room", popularity: 40, vote_count: 9000 }], "room 104": [show(5, "Room 104")] });
  const t = { translations: { tr: { "kaos-machine-slot": { keywords: "sezon, bölüm" } } } };
  const labels = async (raw) => (await tmdb.tabs({ raw, isbn: null, bookTitle: null }, { fetch }, t)).map((tab) => tab.label);
  for (const raw of ["stranger things season 5", "stranger things season 5 episode 3", "stranger things 5. sezon 3. bölüm", "stranger things 5 sezon"]) {
    assert.deepEqual(await labels(raw), ["Stranger Things (TV)"], raw);
  }
  assert.deepEqual(await labels("24 season 3"), ["24 (TV)"]);
  assert.deepEqual(await labels("movie 43"), ["Movie 43 (Movie)"]);
  // The number is the title's when a title has it.
  assert.deepEqual(await labels("room 104 season"), ["Room 104 (TV)"]);
  assert.deepEqual(await labels("room 104 season 2"), ["Room 104 (TV)"]);
});

test("one of a search's two requests failing leaves the other's answer", async () => {
  const film = (id, title, vote_count) => ({ id, media_type: "movie", title, popularity: 90, vote_count });
  let failing = [];
  const answers = bySearch({ "dune movie": [film(6, "Dune", 13000)], dune: [film(6, "Dune", 13000)], "cast away": [film(1, "Cast Away", 12000)], away: [film(2, "Away", 900)] });
  const fetch = async (url) => {
    const { pathname, searchParams } = new URL(url);
    return failing.includes(searchParams.get("query") ?? pathname) ? new Response("", { status: 503 }) : answers(url);
  };
  const labels = async (raw, ...down) => {
    const entries = new Map();
    tmdb.init({ useCache: () => ({ get: async (k) => entries.get(k) ?? null, set: async (k, v) => void entries.set(k, v) }) });
    tmdb.configure({ apiKey: "k" });
    failing = down;
    return [await labelsFor(raw, fetch), entries.size ? "kept" : "asked again"];
  };
  assert.deepEqual(await labels("dune movie", "dune movie"), [["Dune (Movie)"], "asked again"]);
  assert.deepEqual(await labels("cast away", "away"), [["Cast Away (Movie)"], "asked again"]);
  assert.deepEqual(await labels("dune movie", "dune"), [["Dune (Movie)"], "asked again"], "the whole text's answer has the film too");
  assert.deepEqual(await labels("dune movie cast", "dune"), [["Dune"], "asked again"]);
  assert.deepEqual(await labels("dune movie", "dune", "dune movie"), [[], "asked again"], "no answer is not \"no such film\"");
  assert.deepEqual(await labels("dune movie"), [["Dune (Movie)"], "kept"]);
  assert.deepEqual(await labels("cast away", "/3/movie/1"), [[], "asked again"], "the film asked for has no card for now: Away is another one");
  assert.deepEqual(await labels("cast away cast", "/3/movie/1/credits"), [[], "asked again"], "nor is the cast of Away an answer");
});

test("'X cast' finds a title that holds a helper word itself", async () => {
  tmdb.init(memory());
  tmdb.configure({ apiKey: "k" });
  const fetch = bySearch({
    "truman show": [{ id: 4, media_type: "movie", title: "The Truman Show", popularity: 40, vote_count: 19000 }],
    truman: [{ id: 9, media_type: "movie", title: "Truman", popularity: 20, vote_count: 900 }],
    "dune movie": [{ id: 5, media_type: "movie", title: "Dune Movie", popularity: 0.1, vote_count: 2 }],
    dune: [{ id: 6, media_type: "movie", title: "Dune", popularity: 90, vote_count: 13000 }],
  });
  assert.deepEqual(await labelsFor("truman show cast", fetch), ["The Truman Show"]);
  assert.deepEqual(await labelsFor("truman cast", fetch), ["Truman"]);
  assert.deepEqual(await labelsFor("dune movie cast", fetch), ["Dune"], "an unknown film of the whole text does not hide the one asked for");
  tmdb.init(memory());
  const gone = async (url) => (url.includes("/movie/4/") ? new Response("", { status: 404 }) : fetch(url));
  assert.deepEqual(await labelsFor("truman show cast", gone), ["Truman"], "a film TMDB no longer has gives no empty card");
});

test("'X cast' shows the cast of a film or show of that name only", async () => {
  tmdb.init(memory());
  tmdb.configure({ apiKey: "k" });
  const asked = [];
  const fetch = bySearch({
    static: [{ id: 1, media_type: "tv", name: "Static Shock 1981", popularity: 1, vote_count: 1 }],
    "tom hanks": [{ id: 31, media_type: "person", name: "Tom Hanks", popularity: 80 }],
    eşkıya: [{ id: 2, media_type: "movie", title: "Eşkıya", popularity: 2, vote_count: 400 }],
    obscure: [{ id: 3, media_type: "movie", title: "Obscure", popularity: 2, vote_count: 4 }],
  }, asked);
  assert.deepEqual(await labelsFor("static cast", fetch), [], "another name");
  assert.deepEqual(await labelsFor("tom hanks cast", fetch), [], "a person has no cast");
  assert.deepEqual(await labelsFor("obscure cast", fetch), [], "too few votes");
  assert.deepEqual(asked.filter((path) => !path.endsWith("/search/multi")), [], "nothing else was asked for");
  assert.deepEqual(await labelsFor("eşkıya cast", fetch), ["Eşkıya"], "its exact name and enough votes: popularity does not matter");
});

test("keyword patterns are built once per translator and again when a locale loads", async () => {
  const { keywordPatterns } = await import("../plugins/kaos-machine/sources/tmdb/match.ts");
  const t = { translations: { tr: { "kaos-machine-slot": { keywords: "dizi" } } } };
  const first = keywordPatterns(t);
  assert.equal(keywordPatterns(t), first, "same translator, same patterns");
  t.translations.it = { "kaos-machine-slot": { keywords: "serie" } };
  assert.ok(keywordPatterns(t)[0].test("una serie"), "a new locale's words count");
});
