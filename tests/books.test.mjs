// Run: bun run test  (fake fetch, no network)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isBookQuery, parseIsbn, parseKeywordTitle, confidentMatch, earliestYear, spell, books } from "../plugins/kaos-machine/sources/books/index.ts";
import { similarity as titleSimilarity } from "../plugins/kaos-machine/core/match.ts";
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
  assert.equal(isBookQuery("hello world"), false);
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
