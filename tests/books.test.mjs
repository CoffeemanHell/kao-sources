// Run: bun run test  (fake fetch, no network)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { authors, parseIsbn, parseKeywordTitle, confidentMatch, earliestYear, spell, books } from "../plugins/kaos-machine/sources/books/index.ts";
import { similarity as titleSimilarity } from "../plugins/kaos-machine/core/match.ts";
import { resetMusicbrainzGate } from "../plugins/kaos-machine/core/http.ts";
import { slot } from "../plugins/kaos-machine/index.ts";
import test from "node:test";

test("books: parsing, title match, locales, caching", async () => {

  assert.ok(spell("Dmitri Gluhovski'nin").includes(spell("Glukhovsky").slice(0, 5)));
  assert.equal(spell("Dostojevski").slice(0, 5), spell("Dostoyevsky").slice(0, 5));

  const p577 = (...times) => times.map((time) => ({ mainsnak: { datavalue: { value: { time } } } }));
  assert.equal(earliestYear(p577("+1972-00-00T00:00:00Z", "+1971-01-01T00:00:00Z")), "1971");
  assert.equal(earliestYear(p577("bad")), "");
  assert.equal(earliestYear(undefined), "");

  // Locales: same keys in every language; render() resolves tags like degoog and fails on a missing key.
  const locales = Object.fromEntries(
    ["en", "tr", "it"].map((l) => [l, JSON.parse(readFileSync(new URL(`../plugins/kaos-machine/locales/${l}.json`, import.meta.url), "utf8"))]),
  );
  const keys = (o, p = "") => Object.entries(o).flatMap(([k, v]) => (typeof v === "object" ? keys(v, `${p}${k}.`) : [`${p}${k}`]));
  // kaos-machine-slot.keywords: extra media words per language; English ones are built into sources/tmdb.
  const shared = (l) => keys(locales[l]).filter((k) => k !== "kaos-machine-slot.keywords").sort();
  assert.deepEqual(shared("tr"), shared("en"));
  assert.deepEqual(shared("it"), shared("en"));
  const render = (html, lang) =>
    html.replace(/\{\{\s*t:([^\s}]+)\s*\}\}/g, (_, key) => {
      const text = key.split(".").reduce((n, k) => n?.[k], locales[lang]);
      assert.equal(typeof text, "string", `missing ${lang} key ${key}`);
      return text;
    });

  assert.equal(parseIsbn("978-0-451-52493-5"), "9780451524935");
  assert.equal(parseIsbn("ISBN 0451524934"), "0451524934");
  assert.equal(parseIsbn("080442957X"), "080442957X");
  assert.equal(parseIsbn("9780451524936"), null); // bad checksum
  assert.equal(parseIsbn("1984"), null);
  assert.equal(parseIsbn("sefiller"), null);
  assert.equal(parseKeywordTitle("hello world"), null);
  assert.equal(parseKeywordTitle("kitap sefiller"), "sefiller");
  assert.equal(parseKeywordTitle("KİTAP Sefiller"), "sefiller");
  assert.equal(parseKeywordTitle("suç ve ceza kitabı"), "suç ve ceza");
  assert.equal(parseKeywordTitle("1984 book"), "1984");
  assert.equal(parseKeywordTitle("kitap"), null);
  assert.equal(parseKeywordTitle("kitapçı ankara"), null);
  assert.equal(parseKeywordTitle("facebook login"), null);
  assert.equal(parseKeywordTitle("!kitap sefiller"), null);
  assert.equal(parseKeywordTitle("it book"), null, "Open Library rejects queries under 3 characters");

  /* ---------- offline: title match rule ---------- */
  assert.equal(titleSimilarity("savaş ve barış", "Savas ve baris"), 1, "accents and dotless ı ignored");
  assert.equal(titleSimilarity("harry potter", "Harry Potter and the Philosopher's Stone"), 0.9);
  assert.equal(titleSimilarity("python", "Learning Python"), 0.5);
  const doc = (title, edition_count) => ({ title, edition_count });
  assert.equal(confidentMatch("dune", doc("Dune", 155), null), true);
  assert.equal(confidentMatch("harry potter", doc("Harry Potter and the Philosopher's Stone", 400), null), true);
  assert.equal(confidentMatch("how to write a", doc("How to Write a Movie in 21 Days", 11), null), false);
  assert.equal(confidentMatch("python", doc("Learning Python", 23), null), false);
  assert.equal(confidentMatch("1984", doc("Nineteen Eighty-Four", 727), { qid: "Q208460" }), true, "Wikidata found it");

  /* ---------- offline: failures are cached briefly, parallel lookups share one request ---------- */
  const template = "{{content}}";
  const memoryCache = () => {
    const m = new Map();
    return { get: async (k) => (m.has(k) ? m.get(k) : null), set: async (k, v) => void m.set(k, v) };
  };
  const fakeFetch = (title, edition_count = 3) => {
    const calls = { wikidata: 0 };
    const json = (d) => new Response(JSON.stringify(d), { headers: { "content-type": "application/json" } });
    const fetch = async (url) => {
      const { hostname, pathname } = new URL(url);
      if (hostname === "www.wikidata.org") { calls.wikidata++; return new Response("slow down", { status: 429 }); }
      if (pathname === "/search.json") return json({ docs: [{ key: "/works/OL1W", title, author_name: ["Jane Doe"], edition_count }] });
      return json({});
    };
    return { fetch, calls };
  };
  {
    slot.init({ template, useCache: memoryCache });
    const f = fakeFetch("Test Book");
    assert.match((await slot.execute("kitap test book", { fetch: f.fetch })).html, /Test Book/);
    assert.equal(f.calls.wikidata, 1);
    await slot.execute("kitap test book", { fetch: f.fetch });
    assert.equal(f.calls.wikidata, 1, "a 429 is cached for a few minutes, not retried on every search");

    slot.init({ template, useCache: memoryCache });
    const g = fakeFetch("Other Book");
    await Promise.all([slot.execute("kitap other book", { fetch: g.fetch }), slot.execute("kitap other book", { fetch: g.fetch })]);
    assert.equal(g.calls.wikidata, 1, "two searches at once share one Wikidata request");

    slot.init({ template, useCache: memoryCache });
    const h = fakeFetch("How to Write a Movie in 21 Days", 11);
    assert.equal((await slot.execute("how to write a book", { fetch: h.fetch })).html, "", "keyword guess too weak");
  }
});

test("books.tabs returns a book tab with ref", async () => {
  const json = (d) => new Response(JSON.stringify(d));
  const fetch = async (url) => {
    const { hostname, pathname } = new URL(url);
    if (hostname === "openlibrary.org" && pathname === "/search.json") {
      return json({ docs: [{ key: "/works/OL1W", title: "Nineteen Eighty-Four", first_publish_year: 1949, author_name: ["George Orwell"], number_of_pages_median: 328 }] });
    }
    return json({});
  };
  books.init({});
  const tabs = await books.tabs({ raw: "9780451524935", isbn: "9780451524935", bookTitle: null }, { fetch });
  assert.equal(tabs.length, 1);
  assert.equal(tabs[0].score, 1);
  assert.deepEqual(tabs[0].ref, { type: "book", id: "/works/OL1W" });
  assert.equal(tabs[0].label, "Nineteen Eighty-Four (Book, 1949)");
  assert.match(tabs[0].html, /openlibrary\.org\/works/);
  // Same layout as a film card: shared media-* classes, a "year · pages" line (the tab already says Book), the author as a labelled line.
  assert.match(tabs[0].html, /<div class="media-hero"><div class="media-hero-text"><div class="media-meta">1949 · 328 \{\{ t:plugin-media\.labels\.pages \}\}<\/div>/);
  assert.match(tabs[0].html, /<h3 class="media-title">Nineteen Eighty-Four<\/h3>/);
  assert.match(tabs[0].html, /<div class="media-line"><span class="media-label">\{\{ t:plugin-media\.labels\.author \}\}<\/span> George Orwell<\/div>/);
  assert.doesNotMatch(tabs[0].html, /ol-|&#123;/, "no old classes, no escaped translation tag");
  assert.deepEqual(await books.tabs({ raw: "x", isbn: null, bookTitle: "zzz" }, { fetch: async () => json({ docs: [] }) }), []);
});

test("a page count from Open Library is escaped like its texts", async () => {
  const docs = [{ key: "/works/OL1W", title: "Nineteen Eighty-Four", author_name: ["George Orwell"], number_of_pages_median: "<img src=x>" }];
  const fetch = async (url) => new Response(JSON.stringify(new URL(url).pathname === "/search.json" ? { docs } : {}));
  books.init({});
  const [tab] = await books.tabs({ raw: "9780451524935", isbn: "9780451524935", bookTitle: null }, { fetch });
  assert.match(tab.html, /&lt;img src=x&gt;/);
  assert.doesNotMatch(tab.html, /<img src=x>/);
});

test("a title ending in 'book' is looked up whole first", async () => {
  const json = (d) => new Response(JSON.stringify(d));
  const doc = (key, title) => ({ key, title, author_name: ["A"], first_publish_year: 1900 });
  const fetch = async (url) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname !== "/search.json") return json({});
    const q = searchParams.get("q");
    return json({ docs: [q === "The Jungle Book" ? doc("/works/OL2W", "The Jungle Book") : doc("/works/OL3W", "The Jungle")] });
  };
  books.init({});
  const [tab] = await books.tabs({ raw: "The Jungle Book", isbn: null, bookTitle: "the jungle" }, { fetch });
  assert.equal(tab?.ref.id, "/works/OL2W");
  const [dune] = await books.tabs({ raw: "the jungle kitabı", isbn: null, bookTitle: "the jungle" }, { fetch });
  assert.equal(dune?.ref.id, "/works/OL3W", "a Turkish keyword is never part of the title");
  const shuffled = async (url) => {
    const q = new URL(url).searchParams.get("q");
    if (!q) return json({});
    return json({ docs: [q === "The Jungle Book" ? doc("/works/OL4W", "The Book Jungle") : doc("/works/OL3W", "The Jungle")] });
  };
  books.init({}); // fresh cache: the same query again
  const [ordered] = await books.tabs({ raw: "The Jungle Book", isbn: null, bookTitle: "the jungle" }, { fetch: shuffled });
  assert.equal(ordered?.ref.id, "/works/OL3W", "the same words in another order are not the title");
});

test("a book without a Wikipedia summary is a miss, not a day-long hit", async () => {
  const ttls = new Map();
  books.init({ useCache: () => ({ get: async () => null, set: async (k, v, ttl) => void ttls.set(k, ttl) }) });
  const fetch = async (url) => {
    const { hostname, pathname } = new URL(url);
    if (hostname === "openlibrary.org" && pathname === "/search.json") return new Response(JSON.stringify({ docs: [{ key: "/works/OL5W", title: "Dune", edition_count: 155 }] }));
    if (hostname === "www.wikidata.org") return new Response(JSON.stringify({ query: { search: [] } }));
    return new Response("{}");
  };
  await books.tabs({ raw: "dune book", isbn: null, bookTitle: "dune" }, { fetch });
  const work = [...ttls].find(([k]) => k.startsWith("work:"));
  assert.ok(work, "summary lookup was cached");
  assert.equal(work[1], 6 * 60 * 60 * 1000);
});

test("a book's cover or text service that hangs costs its part, not the card", async () => {
  const json = (d) => new Response(JSON.stringify(d));
  const bookFetch = (hanging) => async (url) => {
    const { hostname, pathname, searchParams } = new URL(url);
    if (hostname === hanging) return new Promise(() => {});
    if (hostname === "openlibrary.org" && pathname === "/search.json") return json({ docs: [{ key: "/works/OL9W", title: "Nineteen Eighty-Four", author_name: ["George Orwell"], cover_i: 5 }] });
    if (hostname === "openlibrary.org") return json({ description: "Big Brother is watching." });
    if (searchParams.get("list") === "search") return json({ query: { search: [{ title: "Q208460" }] } });
    if (searchParams.get("props") === "sitelinks") return json({ entities: { Q208460: { sitelinks: { enwiki: { title: "Nineteen Eighty-Four" } } } } });
    if (hostname === "www.wikidata.org") return json({ entities: { Q208460: { descriptions: { en: { value: "1949 novel" } } } } });
    if (hostname === "en.wikipedia.org") return json({ type: "standard", extract: "A novel by George Orwell." });
    return json({});
  };
  const q = { raw: "9780451524935", isbn: "9780451524935", bookTitle: null };
  for (const hanging of ["inventaire.io", "www.wikidata.org"]) {
    books.init({});
    const started = Date.now();
    const [tab] = await books.tabs(q, { fetch: bookFetch(hanging), locale: "en-US" }, undefined, 1000);
    assert.ok(Date.now() - started < 1100, `${hanging}: ${Date.now() - started} ms`);
    assert.match(tab?.html ?? "", /Big Brother is watching/, hanging);
    if (hanging === "inventaire.io") assert.match(tab.html, /1949 novel/, "the facts still had their time");
  }
  // The slot tells the books, a fallback, what the other sources left of its nine seconds.
  const { slot } = await import("../plugins/kaos-machine/index.ts");
  slot.init({ template: "{{content}}" });
  slot.configure({});
  const { tabs } = books;
  let given;
  books.tabs = async (_q, _ctx, _t, ms) => ((given = ms), []);
  try {
    await slot.execute("9780451524935", { fetch: async () => json({}) });
  } finally {
    books.tabs = tabs;
  }
  assert.ok(given > 5000 && given < 9000, `${given} ms`);
});

test("a title only Wikidata can confirm waits for Wikidata", async () => {
  const json = (d) => new Response(JSON.stringify(d));
  const fetch = async (url) => {
    const { hostname, pathname, searchParams } = new URL(url);
    if (pathname === "/search.json") return json({ docs: [{ key: "/works/OL9W", title: "Nineteen Eighty-Four", author_name: ["George Orwell"], cover_i: 5 }] });
    if (hostname === "en.wikipedia.org") return json({ type: "standard", extract: "A novel by George Orwell." });
    if (hostname !== "www.wikidata.org") return json({});
    await new Promise((resolve) => setTimeout(resolve, 350));
    return json(searchParams.get("list") === "search"
      ? { query: { search: [{ title: "Q208460" }] } }
      : { entities: { Q208460: { sitelinks: { enwiki: { title: "Nineteen Eighty-Four" } } } } });
  };
  books.init({});
  const started = Date.now();
  const [tab] = await books.tabs({ raw: "1984 book", isbn: null, bookTitle: "1984" }, { fetch, locale: "en-US" }, undefined, 1200);
  assert.equal(tab?.ref.id, "/works/OL9W", "the name alone does not say it is this book");
  assert.ok(Date.now() - started < 1300, `${Date.now() - started} ms`);
});

test("a book beside its film does not wait for a hanging cover service", async () => {
  const json = (d) => new Response(JSON.stringify(d));
  const fetch = async (url) => {
    const { hostname, pathname, searchParams } = new URL(url);
    if (hostname === "inventaire.io") return new Promise(() => {});
    if (pathname === "/works/OL8W.json") return Bun.sleep(100).then(() => json({ description: "A cannibal helps the FBI." }));
    if (hostname === "openlibrary.org" && pathname === "/search.json") return json({ docs: [{ key: "/works/OL8W", title: "The Silence of the Lambs", author_name: ["Thomas Harris"], isbn: ["9780312924584"] }] });
    if (searchParams.get("srsearch") === "haswbstatement:P4947=274") return json({ query: { search: [{ title: "Q133654" }] } });
    if (searchParams.get("action") === "wbgetclaims") return json({ claims: { P144: [{ mainsnak: { datavalue: { value: { id: "Q897685" } } } }] } });
    if (hostname === "www.wikidata.org") return json({ entities: { Q897685: { labels: { en: { value: "The Silence of the Lambs" } }, claims: { P50: [{ mainsnak: { datavalue: { value: { id: "Q1" } } } }], P648: [{ mainsnak: { datavalue: { value: "OL24376962M" } } }] } } } });
    return json({});
  };
  books.init({});
  const started = Date.now();
  const tab = await books.extend({ label: "", html: "", score: 1, ref: { type: "movie", id: "274" } }, { fetch });
  assert.equal(tab?.ref.id, "/works/OL8W");
  assert.ok(Date.now() - started < 3000, "the slot waits three seconds for it");
  assert.match(tab.html, /A cannibal helps the FBI\./, "but its text has its time");
});

test("a book's meta line uses its Wikidata description in the page's language", async () => {
  const json = (d) => new Response(JSON.stringify(d));
  const fetch = async (url) => {
    const { hostname, pathname, searchParams } = new URL(url);
    if (hostname === "openlibrary.org" && pathname === "/search.json") {
      return json({ docs: [{ key: "/works/OL2W", title: "Nineteen Eighty-Four", first_publish_year: 1949, author_name: ["George Orwell"], number_of_pages_median: 328, subject: ["Dystopia"] }] });
    }
    if (hostname === "www.wikidata.org" && searchParams.get("list") === "search") return json({ query: { search: [{ title: "Q208460" }] } });
    if (hostname === "www.wikidata.org" && searchParams.get("action") === "wbgetentities") {
      if (searchParams.get("props") === "sitelinks") return json({ entities: { Q208460: { sitelinks: { enwiki: { title: "Nineteen Eighty-Four" } } } } });
      return json({ entities: { Q208460: {
        descriptions: { en: { value: "1949 dystopian novel by George Orwell" } },
        claims: { P577: [{ mainsnak: { datavalue: { value: { time: "+1949-06-08T00:00:00Z" } } } }] },
      } } });
    }
    if (hostname === "en.wikipedia.org") return json({ type: "standard", extract: "Nineteen Eighty-Four is a novel by George Orwell." });
    return json({});
  };
  books.init({});
  const [tab] = await books.tabs({ raw: "9780451524935", isbn: "9780451524935", bookTitle: null }, { fetch, locale: "en-US" });
  assert.match(tab.html, /media-meta">328 \{\{ t:plugin-media\.labels\.pages \}\} · 1949 dystopian novel by George Orwell</);
  assert.doesNotMatch(tab.html, /Dystopia</);
});

test("a book's genres with no name in the page's language are marked as English", async () => {
  const json = (d) => new Response(JSON.stringify(d));
  const genreIds = ["Q1", "Q2"].map((id) => ({ mainsnak: { datavalue: { value: { id } } } }));
  const metaWith = async (wikidata) => {
    const fetch = async (url) => {
      const { hostname, pathname, searchParams } = new URL(url);
      if (pathname === "/search.json") return json({ docs: [{ key: "/works/OL2W", title: "Nineteen Eighty-Four", author_name: ["George Orwell"], subject: ["Dystopia", "Fiction"] }] });
      if (hostname === "en.wikipedia.org") return json({ type: "standard", extract: "Nineteen Eighty-Four is a novel by George Orwell." });
      if (hostname !== "www.wikidata.org" || !wikidata) return json({});
      if (searchParams.get("list") === "search") return json({ query: { search: [{ title: "Q208460" }] } });
      if (searchParams.get("props") === "sitelinks") return json({ entities: { Q208460: { sitelinks: { enwiki: { title: "Nineteen Eighty-Four" } } } } });
      if (searchParams.get("props") === "labels") return json({ entities: { Q1: { labels: { tr: { value: "distopya" }, en: { value: "dystopia" } } }, Q2: { labels: { en: { value: "political fiction" } } } } });
      return json({ entities: { Q208460: { claims: { P136: genreIds } } } });
    };
    books.init({});
    const [tab] = await books.tabs({ raw: "9780451524935", isbn: "9780451524935", bookTitle: null }, { fetch, locale: "tr-TR" });
    return /media-meta">(.*?)<\/div>/.exec(tab.html)[1];
  };
  assert.equal(await metaWith(true), 'distopya, <span lang="en">political fiction</span>');
  assert.equal(await metaWith(false), '<span lang="en">Dystopia, Fiction</span>', "Open Library's subjects");
});

/* ---------- plain titles ---------- */

const work = (names, pages, more = {}) => ({
  labels: Object.fromEntries(Object.entries(names).map(([lang, value]) => [lang, { value }])),
  sitelinks: Object.fromEntries(Object.entries(pages).map(([wiki, title]) => [wiki.endsWith("wikiquote") ? wiki : `${wiki}wiki`, { title }])),
  claims: { P50: [{ mainsnak: { datavalue: { value: { id: "Q9" } } } }], P648: [{ mainsnak: { datavalue: { value: "OL14948354W" } } }] },
  ...more,
});
/** Wikidata with one written work, and Open Library with that work. */
const titleFetch = (found, seen = []) => async (url) => {
  const u = new URL(url);
  seen.push(u);
  const json = (d) => new Response(JSON.stringify(d));
  if (u.hostname === "www.wikidata.org" && u.searchParams.get("list") === "search") {
    const ofBook = u.searchParams.get("srsearch").includes("P31=Q7725634");
    return json({ query: { search: found && ofBook ? [{ title: "Q7" }] : [] } });
  }
  if (u.hostname === "www.wikidata.org") return json({ entities: { Q7: found } });
  if (u.hostname === "openlibrary.org" && u.pathname === "/search.json") return json({ docs: [{ key: "/works/OL14948354W", title: "I'm the King of the Castle", author_name: ["Susan Hill"] }] });
  if (u.hostname === "en.wikipedia.org") return json({ type: "standard", extract: "A 1970 novel by Susan Hill." });
  return json({});
};
const plainBook = (raw, found, seen) => (books.init({}), books.tabs({ raw, isbn: null, bookTitle: null }, { fetch: titleFetch(found, seen), locale: "en-US" }));

test("a plain search of exactly a book's title gives its card", async () => {
  const castle = work({ en: "I'm the King of the Castle" }, { en: "I'm the King of the Castle" });
  for (const raw of ["I'm the King of the Castle", "i’m the king of the castle"]) {
    const [tab] = await plainBook(raw, castle);
    assert.equal(tab?.ref.id, "/works/OL14948354W", raw);
    assert.match(tab.html, /A 1970 novel by Susan Hill\./);
  }
  const seen = [];
  assert.deepEqual(await plainBook("king of the castle", castle, seen), [], "part of a title is not the title");
  assert.ok(!seen.some((u) => u.hostname === "openlibrary.org"), "Open Library is asked only for a book that was found");
  assert.deepEqual(await plainBook("clean code", work({ en: "Clean Code" }, {})), [], "no Wikipedia page: not known enough");
  assert.deepEqual(await plainBook("clean code", work({ en: "Clean Code" }, { enwikiquote: "Clean Code", commons: "Clean Code" })), [], "a page elsewhere is no Wikipedia page");
  assert.deepEqual(await plainBook("docker compose", null), []);
});

test("a single word is a book only when Wikipedia's page of that name is the book", async () => {
  assert.equal((await plainBook("tutunamayanlar", work({ tr: "Tutunamayanlar", en: "The Disconnected" }, { tr: "Tutunamayanlar", en: "The Disconnected" }))).length, 1);
  assert.deepEqual(await plainBook("react", work({ en: "React" }, { en: "React (book)" })), []);
  assert.deepEqual(await plainBook("afterlife", work({ en: "After Life" }, { en: "After Life" })), [], "two words are not that one");
  assert.deepEqual(await plainBook("react", work({ en: "React" }, { en: "React (book)", enwikiquote: "React" })), [], "nor is a page elsewhere");
});

test("a book Open Library knows only by title needs its author in the Wikipedia summary", async () => {
  const unlinked = (author) => async (url) => {
    const { hostname, pathname, searchParams } = new URL(url);
    if (hostname === "openlibrary.org" && pathname === "/search.json") return new Response(JSON.stringify({ docs: searchParams.get("title") ? [{ key: "/works/OL5W", title: "The Castle Game", author_name: [author] }] : [] }));
    return titleFetch({ ...work({ en: "The Castle Game" }, { en: "The Castle Game" }), claims: { P50: [{}] } })(url);
  };
  const find = (author) => (books.init({}), books.tabs({ raw: "the castle game", isbn: null, bookTitle: null }, { fetch: unlinked(author), locale: "en-US" }));
  assert.equal((await find("Susan Hill"))[0]?.ref.id, "/works/OL5W");
  assert.deepEqual(await find("Somebody Else"), [], "another book of that title");
});

test("a plain title is answered within the time given, and a late one is there for the next search", async () => {
  const castle = titleFetch(work({ en: "I'm the King of the Castle" }, { en: "I'm the King of the Castle" }));
  const slow = async (url) => (await Bun.sleep(new URL(url).searchParams.get("list") === "search" ? 150 : 0), castle(url));
  const ask = (ms) => books.tabs({ raw: "I'm the King of the Castle", isbn: null, bookTitle: null }, { fetch: slow, locale: "en-US" }, undefined, ms);
  books.init({});
  const started = Date.now();
  assert.deepEqual(await ask(20), []);
  assert.ok(Date.now() - started < 120, `${Date.now() - started} ms`);
  await Bun.sleep(250);
  assert.equal((await ask(100)).length, 1);
});

test("questions, commands and very long texts are not looked up as titles", () => {
  const wants = (raw) => books.wants({ raw, isbn: null, bookTitle: null });
  assert.equal(wants("I'm the King of the Castle"), true);
  for (const raw of ["how to fix a door", "!w castle", "it", "ps2", "x".repeat(81)]) assert.equal(wants(raw), false, raw);
});

test("slot: a plain title is looked up while the slow sources are still busy, and gives way to any other card", async () => {
  const { tmdb } = await import("../plugins/kaos-machine/sources/tmdb/index.ts");
  const { music } = await import("../plugins/kaos-machine/sources/music/index.ts");
  const kept = [tmdb.wants, tmdb.tabs, music.tabs, books.tabs];
  slot.init({ template: "{{content}}" });
  slot.configure({ showGames: "false", showMusic: "true" });
  const film = { label: "Film", html: "film", score: 1 };
  let films = [];
  let asked = 0;
  let songs = [];
  let musicDone = false;
  tmdb.wants = () => true;
  tmdb.tabs = async () => films;
  music.tabs = async () => (await Bun.sleep(150), (musicDone = true), songs);
  books.tabs = async () => (asked++, assert.equal(musicDone, false, "asked beside the music"), [{ label: "Book", html: "book card", score: 1 }]);
  try {
    const ctx = { fetch: async () => new Response("{}") };
    assert.match((await slot.execute("the secret history", ctx)).html, /book card/);
    assert.equal(musicDone, true, "the music was asked too");
    songs = [{ label: "Artist", html: "music card", score: 1 }];
    musicDone = false;
    const { html } = await slot.execute("the secret history", ctx);
    assert.match(html, /music card/);
    assert.doesNotMatch(html, /book card/, "another source's card replaces the book");
    asked = 0;
    songs = [];
    films = [film];
    musicDone = false;
    assert.doesNotMatch((await slot.execute("the secret history", ctx)).html, /book card/);
    assert.equal(asked, 0, "a film's search asks for no book");
  } finally {
    [tmdb.wants, tmdb.tabs, music.tabs, books.tabs] = kept;
    slot.configure({});
  }
});

/* ---------- author card ---------- */

const item = (id) => ({ mainsnak: { datavalue: { value: { id } } } });
const text = (value) => ({ mainsnak: { datavalue: { value } } });
const day = (time, precision = 11, rank = "normal") => ({ rank, mainsnak: { datavalue: { value: { time: `+${time}T00:00:00Z`, precision } } } });
const wikis = (n, own = {}) => ({ ...Object.fromEntries(Array.from({ length: n }, (_, i) => [`x${i}wiki`, { title: "x" }])), ...own });
const PAMUK = {
  labels: { tr: { value: "Orhan Pamuk" }, en: { value: "Orhan Pamuk" } },
  aliases: { en: [{ value: "Ferit Orhan Pamuk" }] },
  descriptions: { tr: { value: "Nobel ödüllü Türk roman yazarı" }, en: { value: "Turkish novelist" } },
  sitelinks: wikis(3, { trwiki: { title: "Orhan Pamuk" } }),
  claims: { P106: [item("Q6625963")], P569: [day("1952-06-07")], P18: [text("Orhan Pamuk 2009.jpg")], P648: [text("OL96984A")] },
};
const novel = (tr, year, fame, more = {}) => ({
  labels: { tr: { value: tr }, ...more.labels },
  sitelinks: wikis(fame, more.sitelinks),
  claims: { ...(year ? { P577: [day(`${year}-01-01`, 9)] } : {}), ...more.claims },
});
const PAMUK_BOOKS = {
  Q1: novel("Kar", 2002, 5, { claims: { P648: [text("OL16064734W")] } }),
  Q2: novel("Benim Adım Kırmızı", 1998, 9, { sitelinks: { trwiki: { title: "Benim Adım Kırmızı" } } }),
  Q3: novel("Beyaz Kale (roman)", 1985, 4),
  Q4: novel("KAR", 2010, 0),
  Q5: novel("Babamın <Bavulu>", null, 0),
};
/** Wikidata, Wikipedia and Open Library for one author; `fail(url)` answers instead when it returns a response. */
const authorFetch = ({ author = PAMUK, works = PAMUK_BOOKS, fail = () => null, seen = [] } = {}) => async (url) => {
  const u = new URL(url);
  seen.push(u);
  const special = await fail(u);
  if (special) return special;
  const json = (d) => new Response(JSON.stringify(d));
  const p = u.searchParams;
  if (u.hostname === "www.wikidata.org" && p.get("list") === "search") {
    const ids = p.get("srsearch").includes("P50=Q241248") ? Object.keys(works) : p.get("srsearch").includes("P106=") ? ["Q241248"] : [];
    return json({ query: { search: ids.map((title) => ({ title })) } });
  }
  if (u.hostname === "www.wikidata.org") return json({ entities: p.get("ids") === "Q241248" ? { Q241248: author } : works });
  if (u.hostname === "tr.wikipedia.org") return json({ type: "standard", extract: "Orhan Pamuk, Türk yazar.", content_urls: { desktop: { page: "https://tr.wikipedia.org/wiki/Orhan_Pamuk" } } });
  if (u.hostname === "openlibrary.org") return json({ docs: [{ key: "/works/OL16064734W", title: "Snow", cover_i: 11 }, { key: "/works/OL1W", title: "Beyaz kale", cover_i: 22 }, { key: "/works/OL2W", title: "Benim adim kirmizi" }] });
  return json({});
};
const plain = (raw) => ({ raw, isbn: null, bookTitle: null });
const signProxyUrl = (url) => `/proxy?u=${url}`;
const authorTabs = (raw, fetch, ctx = {}, ms) => (authors.init({}), authors.tabs(plain(raw), { fetch, locale: "tr-TR", signProxyUrl, ...ctx }, undefined, ms));

test("an author's name shows their life and books, best known first", async () => {
  const [tab, ...rest] = await authorTabs("orhan pamuk", authorFetch());
  assert.equal(rest.length, 0);
  assert.equal(tab.label, "Orhan Pamuk (Author)");
  assert.deepEqual(tab.ref, { type: "author", id: "Q241248" });
  assert.match(tab.html, /media-meta">Nobel ödüllü Türk roman yazarı</);
  assert.match(tab.html, /href="https:\/\/tr\.wikipedia\.org\/wiki\/Orhan_Pamuk"[^>]*><h3 class="media-title">Orhan Pamuk</);
  assert.match(tab.html, /\{\{ t:kaos-machine-slot\.template\.born \}\}<\/span> 7 Haziran 1952 \(\d+ /);
  assert.match(tab.html, /media-plot">Orhan Pamuk, Türk yazar\.</);
  assert.match(tab.html, /src="\/proxy\?u=https:\/\/commons\.wikimedia\.org\/wiki\/Special:FilePath\/Orhan%20Pamuk%202009\.jpg\?width=500"/);
  const titles = [...tab.html.matchAll(/imdb-movie-title">([^<]*)<\/span><span class="imdb-movie-year">([^<]*)/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(titles, [["Benim Adım Kırmızı", "1998"], ["Kar", "2002"], ["Beyaz Kale", "1985"], ["Babamın &lt;Bavulu&gt;", ""]], "one item per title, no note in brackets");
  // Covers by the Open Library id of the work, else by its title; a book without one shows its first letter.
  assert.deepEqual([...tab.html.matchAll(/covers\.openlibrary\.org\/b\/id\/(\d+)-/g)].map((m) => m[1]), ["11", "22"]);
  assert.match(tab.html, /href="https:\/\/tr\.wikipedia\.org\/wiki\/Benim_Ad%C4%B1m_K%C4%B1rm%C4%B1z%C4%B1"/);
  assert.match(tab.html, /href="https:\/\/openlibrary\.org\/works\/OL16064734W"/, "no Wikipedia page in the page's language");
});

test("an author card needs the exact name of a writer with three known books", async () => {
  const count = async (raw, options) => (await authorTabs(raw, authorFetch(options))).length;
  assert.equal(await count("Ferit Orhan PAMUK"), 1, "an alias counts");
  assert.equal(await count("orhan"), 0, "part of the name");
  assert.equal(await count("orhan pamuk", { works: { Q1: PAMUK_BOOKS.Q1, Q2: PAMUK_BOOKS.Q2, Q4: PAMUK_BOOKS.Q4, Q5: PAMUK_BOOKS.Q5 } }), 0, "two with a Wikipedia page");
  assert.equal(await count("orhan pamuk", { works: {} }), 0);
  const single = (fame) => ({ author: { ...PAMUK, labels: { tr: { value: "Voltaire" } }, sitelinks: wikis(fame) } });
  assert.equal(await count("voltaire", single(29)), 0, "a single word is too often something else");
  assert.equal(await count("voltaire", single(30)), 1);
  // The surname alone, for the most famous only: "dostoyevski", not "king".
  assert.equal(await count("pamuk", { author: { ...PAMUK, sitelinks: wikis(199) } }), 0);
  assert.equal(await count("pamuk", { author: { ...PAMUK, sitelinks: wikis(200) } }), 1);
  assert.equal(await count("orhan", { author: { ...PAMUK, sitelinks: wikis(200) } }), 0, "a first name");
  for (const raw of ["fallout 2", "how to fix a door", "!w orhan pamuk", "a", "one two three four five six"]) assert.equal(authors.wants(plain(raw)), false, raw);
  assert.equal(authors.wants({ raw: "orhan pamuk book", isbn: null, bookTitle: "orhan pamuk" }), false);
  for (const raw of ["J.K. Rowling", "jean-paul sartre", "Flannery O’Connor", "Фёдор Достоевский"]) assert.equal(authors.wants(plain(raw)), true, raw);
});

test("an author card survives a slow or failing part, and asks again for it", async () => {
  const busy = () => new Response("busy", { status: 503 });
  const never = () => new Promise(() => {});
  for (const [host, gone] of [["openlibrary.org", /covers\.openlibrary/], ["tr.wikipedia.org", /media-plot/]]) {
    for (const answer of [busy, never]) {
      const started = Date.now();
      const [tab] = await authorTabs("orhan pamuk", authorFetch({ fail: (u) => (u.hostname === host ? answer() : null) }), {}, 400);
      assert.ok(Date.now() - started < 600, host);
      assert.match(tab?.html ?? "", /Benim Adım Kırmızı/, host);
      assert.doesNotMatch(tab.html, gone);
    }
  }
  // Wikidata down: no card, and not remembered as "no such author".
  const ttls = new Map();
  authors.init({ useCache: () => ({ get: async () => null, set: async (k, v, ttl) => void ttls.set(k, ttl) }) });
  assert.deepEqual(await authors.tabs(plain("orhan pamuk"), { fetch: authorFetch({ fail: (u) => (u.hostname === "www.wikidata.org" ? busy() : null) }), locale: "tr-TR" }), []);
  assert.deepEqual([...ttls.values()], [5 * 60 * 1000]);
});

test("an author's dates: the preferred one, only as exact as Wikidata knows it", async () => {
  const life = async (claims) => {
    const [tab] = await authorTabs("orhan pamuk", authorFetch({ author: { ...PAMUK, claims: { ...PAMUK.claims, ...claims } } }));
    return /<div class="media-line">(.*?)<\/div>/.exec(tab.html)?.[1].replaceAll(/<[^>]+>|\{\{ t:[\w.-]*\.(\w+) \}\}/g, "$1");
  };
  assert.equal(await life({ P569: [day("1906-02-12"), day("1907-02-25", 11, "preferred")], P570: [day("1948-04-02")] }), "born 25 Şubat 1907 · died 2 Nisan 1948 (41 yearsOld)");
  assert.equal(await life({ P569: [day("1564-00-00", 9)], P570: [day("1616-04-23")] }), "born 1564 · died 23 Nisan 1616", "no age from a year alone");
  const julian = (time) => ({ rank: "normal", mainsnak: { datavalue: { value: { time: `+${time}T00:00:00Z`, precision: 11, calendarmodel: "http://www.wikidata.org/entity/Q1985786" } } } });
  assert.equal(await life({ P569: [julian("1821-10-30")], P570: [julian("1910-11-07")] }), "born 11 Kasım 1821 · died 20 Kasım 1910 (89 yearsOld)", "Dostoyevsky's and Tolstoy's days in today's calendar");
  assert.equal(await life({ P569: [julian("1564-04-26")], P570: [julian("1616-04-23")] }), "born 26 Nisan 1564 · died 23 Nisan 1616 (51 yearsOld)", "Shakespeare's days stay as everyone knows them");
  assert.equal(await life({ P569: [{ mainsnak: { datavalue: { value: { time: "-0750-01-01T00:00:00Z", precision: 7 } } } }] }), undefined);
});

test("an author's covers come from every Open Library id Wikidata still holds valid", async () => {
  const seen = [];
  const ids = [{ ...text("OL1A"), rank: "deprecated" }, { ...text("OL2A"), rank: "normal" }, { ...text("OL3A"), rank: "normal" }, text("OL4W"), text("x) OR OL5A")];
  const works = { ...PAMUK_BOOKS, Q3: novel("Beyaz Kale", null, 4), Q4: novel("Beyaz kale", 1985, 0) };
  const [tab] = await authorTabs("orhan pamuk", authorFetch({ seen, works, author: { ...PAMUK, claims: { ...PAMUK.claims, P648: ids } } }));
  assert.equal(seen.find((u) => u.hostname === "openlibrary.org").searchParams.get("q"), "author_key:(OL2A OR OL3A)");
  assert.match(tab.html, /Beyaz Kale<\/span><span class="imdb-movie-year">1985</, "the year only another item of that title has");
});

test("an author's biography that breaks off after a comma gives way to the English one", async () => {
  const page = (extract) => new Response(JSON.stringify({ type: "standard", extract }));
  const fetch = authorFetch({
    author: { ...PAMUK, sitelinks: { ...PAMUK.sitelinks, enwiki: { title: "Orhan Pamuk" } } },
    fail: (u) => (u.hostname === "tr.wikipedia.org" ? page("Orhan Pamuk (Rusça: Орхан Памук,") : u.hostname === "en.wikipedia.org" ? page("Orhan Pamuk is a novelist.") : null),
  });
  const [tab] = await authorTabs("orhan pamuk", fetch);
  assert.match(tab.html, /media-plot">Orhan Pamuk is a novelist\.</);
});

/** TMDB's answers with one person of this name and department, or nobody; null for another host. */
const tmdbPerson = (url, name, department) => {
  const { hostname, pathname } = new URL(url);
  if (hostname !== "api.themoviedb.org") return null;
  if (pathname.endsWith("/search/multi")) return new Response(JSON.stringify({ results: department ? [{ id: 7, media_type: "person", name, popularity: 20, known_for_department: department }] : [] }));
  const credit = { id: 5, title: "Gizli Yüz", release_date: "1991-01-01", vote_count: 900, department, job: "Writer" };
  return new Response(JSON.stringify({ known_for_department: department, movie_credits: { cast: [credit], crew: [credit] } }));
};

test("in the slot a writer's books come before their films; an actor's or a director's card stays alone", async () => {
  const labels = async (department, settings = {}) => {
    slot.init({ template: "{{content}}" });
    slot.configure({ apiKey: "k", showGames: "false", showMusic: "false", ...settings });
    const wikidata = authorFetch();
    const fetch = async (url) => tmdbPerson(url, "Orhan Pamuk", department) ?? wikidata(url);
    const { html } = await slot.execute("orhan pamuk", { fetch, locale: "tr-TR" });
    const tabs = [...html.matchAll(/<label[^>]*>([^<]*)</g)].map((m) => m[1]);
    return tabs.length ? tabs : [/themoviedb\.org\/person/.test(html) ? "films" : /Benim Adım/.test(html) ? "books" : "none"];
  };
  try {
    assert.deepEqual(await labels("Writing"), ["Orhan Pamuk (Author)", "Orhan Pamuk"]);
    assert.deepEqual(await labels("Acting"), ["films"]);
    assert.deepEqual(await labels("Directing"), ["films"]);
    // Zülfü Livaneli: TMDB knows the film composer ("Sound").
    assert.deepEqual(await labels("Sound"), ["Orhan Pamuk", "Orhan Pamuk (Author)"]);
    assert.deepEqual(await labels(null), ["books"]);
    assert.deepEqual(await labels("Writing", { showBooks: "false" }), ["films"], "the book setting turns it off");
  } finally {
    slot.configure({});
  }
});

test("a writer's card does not wait for a busy MusicBrainz, unless they make music too", async () => {
  resetMusicbrainzGate(0, 0);
  slot.init({ template: "{{content}}" });
  slot.configure({ apiKey: "k", showMusic: "true", showGames: "false" });
  const mbid = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  // MusicBrainz takes 0.8 s to name an artist of that name.
  const search = async (name, claims = {}, department = "") => {
    const wikidata = authorFetch({ author: { ...PAMUK, labels: { tr: { value: name } }, claims: { ...PAMUK.claims, ...claims } } });
    const fetch = async (url) => {
      const { hostname, pathname } = new URL(url);
      if (hostname === "api.listenbrainz.org") return new Response(JSON.stringify([{ artist_mbid: mbid, total_user_count: 2100 }]));
      if (hostname !== "musicbrainz.org") return tmdbPerson(url, name, department) ?? wikidata(url);
      if (pathname === `/ws/2/artist/${mbid}`) return new Response(JSON.stringify({ id: mbid, genres: [{ name: "folk", count: 3 }] }));
      if (pathname === "/ws/2/artist") await new Promise((resolve) => setTimeout(resolve, 800));
      return new Response(JSON.stringify(pathname === "/ws/2/artist" ? { artists: [{ id: mbid, name }] } : {}));
    };
    const started = Date.now();
    const { html } = await slot.execute(name.toLowerCase(), { fetch, locale: "tr-TR" });
    return { ms: Date.now() - started, cards: ["Benim Adım", "musicbrainz.org/artist/"].map((part) => html.includes(part)) };
  };
  const id = (qid) => [{ mainsnak: { datavalue: { value: { id: qid } } } }];
  try {
    const writer = await search("Quiet Writer");
    assert.deepEqual(writer.cards, [true, false]);
    assert.ok(writer.ms < 500, `the card waited ${writer.ms} ms`);
    // Zülfü Livaneli, Leonard Cohen: the artist card belongs there.
    assert.deepEqual((await search("Singing Writer", { P264: id("Q1") })).cards, [true, true], "a record label");
    // John Williams: the film composer's artist card is not given up for the novelist of that name.
    assert.deepEqual((await search("Composing Namesake", {}, "Sound")).cards, [true, true], "a composer on TMDB");
    assert.deepEqual((await search("Screen Writer", {}, "Writing")).cards, [true, false], "a writer on TMDB");
  } finally {
    slot.configure({});
    resetMusicbrainzGate();
  }
});
