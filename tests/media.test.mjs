// Run: bun run test  (fake fetch, no network)
import assert from "node:assert/strict";
import test from "node:test";
import { forgetHostFailures, resetMusicbrainzGate } from "../plugins/kaos-machine/core/http.ts";
import { slot } from "../plugins/kaos-machine/index.ts";
import { state as musicState } from "../plugins/kaos-machine/sources/music/state.ts";

const memoryCache = () => {
  const m = new Map();
  return { get: async (k) => (m.has(k) ? m.get(k) : null), set: async (k, v) => void m.set(k, v) };
};

const fakeFetch = () => {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, signal: init?.signal });
    const { pathname } = new URL(url);
    const body = pathname.endsWith("/search/multi")
      ? { results: [{ id: 1, media_type: "movie", title: "Dune", popularity: 90, vote_count: 9000 }] }
      : { id: 1, title: "Dune", credits: { cast: [] } };
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  };
  return { fetch, calls };
};

test("TMDB answers are cached and every request has a timeout", async () => {
  slot.init({ template: "{{content}}", useCache: memoryCache });
  slot.configure({ apiKey: "test-key" });
  const f = fakeFetch();
  const context = { fetch: f.fetch };

  assert.match((await slot.execute("dune", context)).html, /Dune/);
  const first = f.calls.length;
  assert.ok(first >= 2, "search plus details");
  assert.ok(f.calls.every((c) => c.signal instanceof AbortSignal));

  assert.match((await slot.execute("dune", context)).html, /Dune/);
  assert.equal(f.calls.length, first, "the same search again makes no request");

  slot.configure({ apiKey: "test-key", exactTitle: "false" });
  await slot.execute("dune", context);
  assert.ok(f.calls.length > first, "changed settings render again");
});

test("an empty answer is not cached (it may be a TMDB failure)", async () => {
  slot.init({ template: "{{content}}", useCache: memoryCache });
  // PC game search and books (authors) off: only TMDB is asked.
  slot.configure({ apiKey: "test-key", pcPlainSearch: "false", showBooks: "false" });
  let calls = 0;
  const fetch = async () => (calls++, new Response("rate limited", { status: 429 }));
  assert.equal((await slot.execute("dune", { fetch })).html, "");
  await slot.execute("dune", { fetch });
  assert.equal(calls, 2);
});

/** TMDB finds the film; Wikidata links it (P4947 → P144 → P648) to a book Open Library has. */
const adaptationFetch = ({ basedOn = true } = {}) => {
  const json = (d) => new Response(JSON.stringify(d), { headers: { "content-type": "application/json" } });
  const item = { id: 274, media_type: "movie", title: "The Silence of the Lambs", popularity: 60, vote_count: 9000 };
  return async (url) => {
    const u = new URL(url);
    const q = u.searchParams;
    if (u.hostname === "api.themoviedb.org") return json(u.pathname.endsWith("/search/multi") ? { results: [item] } : { ...item, credits: { cast: [] } });
    if (u.hostname === "www.wikidata.org") {
      assert.ok(!q.get("srsearch")?.startsWith("haswbstatement:P50"), "the book's Wikidata id is known: no title search");
      if (q.get("srsearch") === "haswbstatement:P4947=274") return json({ query: { search: [{ title: "Q133654" }] } });
      if (q.get("action") === "wbgetclaims" && q.get("property") === "P144") {
        return json({ claims: basedOn ? { P144: [{ mainsnak: { datavalue: { value: { id: "Q897685" } } } }] } : {} });
      }
      if (q.get("action") === "wbgetentities" && q.get("ids") === "Q897685") {
        return json({ entities: { Q897685: { labels: { en: { value: "The Silence of the Lambs" } }, claims: {
          P50: [{ mainsnak: { datavalue: { value: { id: "Q313377" } } } }],
          P648: [{ mainsnak: { datavalue: { value: "OL24376962M" } } }],
        } } } });
      }
      return json({});
    }
    if (u.hostname === "openlibrary.org" && u.pathname === "/search.json") {
      assert.equal(q.get("q"), "edition_key:OL24376962M", "linked by Open Library id, not by title");
      return json({ docs: [{ key: "/works/OL23481W", title: "The Silence of the Lambs", author_name: ["Thomas Harris"], first_publish_year: 1988 }] });
    }
    return json({});
  };
};

test("a film based on a novel gets the book as a second tab", async () => {
  slot.init({ template: "{{content}}", useCache: memoryCache });
  slot.configure({ apiKey: "test-key" });
  const { html } = await slot.execute("the silence of the lambs", { fetch: adaptationFetch() });
  const film = html.indexOf(">The Silence of the Lambs (Movie)</label>");
  const book = html.indexOf(">The Silence of the Lambs (Book, 1988)</label>");
  assert.ok(film >= 0 && book > film, "film tab first, book tab next");
  assert.match(html, /Thomas Harris/);
  assert.doesNotMatch(html, /media-meta">(?:Movie|TV Series|Book) /, "the tab label already names the type");
  assertNoInlineScript(html);
  // Tabs work without JavaScript: one radio per tab, first checked, each label points at its radio.
  const radios = [...html.matchAll(/<input type="radio" class="media-tab-input" name="([^"]+)" id="([^"]+)"( checked)?>/g)];
  assert.equal(radios.length, 2);
  assert.equal(radios[0][1], radios[1][1], "one radio group");
  assert.deepEqual(radios.map((r) => Boolean(r[3])), [true, false]);
  for (const [, , id] of radios) assert.ok(html.includes(`<label class="media-tab-label" for="${id}">`), id);
});

/** No inline event handlers or inline display toggles: they break under a strict CSP and without JS. */
function assertNoInlineScript(html) {
  assert.doesNotMatch(html, /\son[a-z]+=/i);
  assert.doesNotMatch(html, /style="[^"]*display\s*:\s*none/);
}

test("an Open Library failure is not kept as 'this film has no book'", async () => {
  // Records how long each entry is kept.
  const kept = new Map();
  slot.init({ template: "{{content}}", useCache: () => ({ get: async () => null, set: async (k, v, ms) => void kept.set(k, ms) }) });
  slot.configure({ apiKey: "test-key" });
  const working = adaptationFetch();
  const fetch = async (url) => (new URL(url).hostname === "openlibrary.org" ? new Response("busy", { status: 503 }) : working(url));
  await slot.execute("the silence of the lambs", { fetch });
  const source = [...kept].find(([key]) => key.includes("based-on:P4947:274"));
  assert.ok(source, "the lookup's answer is cached");
  assert.ok(source[1] <= 5 * 60 * 1000, `kept for ${source[1]} ms: an error, retried in minutes, not a 6-hour miss`);
});

test("no 'based on' link means no book tab", async () => {
  slot.init({ template: "{{content}}", useCache: memoryCache });
  slot.configure({ apiKey: "test-key" });
  const { html } = await slot.execute("the silence of the lambs", { fetch: adaptationFetch({ basedOn: false }) });
  assert.match(html, /media-title/);
  assert.doesNotMatch(html, /media-tab-label|openlibrary\.org/);
});

test("book queries work without a TMDB key", async () => {
  slot.init({ template: "{{content}}", useCache: memoryCache });
  slot.configure({});
  const fetch = async (url) => {
    assert.notEqual(new URL(url).hostname, "api.themoviedb.org");
    const docs = new URL(url).pathname === "/search.json" ? [{ key: "/works/OL1W", title: "Dune", edition_count: 155 }] : undefined;
    return new Response(JSON.stringify(docs ? { docs } : {}), { headers: { "content-type": "application/json" } });
  };
  assert.match((await slot.execute("dune book", { fetch })).html, /openlibrary\.org\/works/);
});

test("a film whose title ends in 'book' shows the film, not a book named after the rest", async () => {
  slot.init({ template: "{{content}}", useCache: memoryCache });
  slot.configure({ apiKey: "test-key" });
  const json = (d) => new Response(JSON.stringify(d), { headers: { "content-type": "application/json" } });
  const film = { id: 9325, media_type: "movie", title: "The Jungle Book", popularity: 50, vote_count: 3000 };
  const fetch = async (url) => {
    const u = new URL(url);
    if (u.hostname === "api.themoviedb.org") return json(u.pathname.endsWith("/search/multi") ? { results: [film] } : { ...film, credits: { cast: [] } });
    if (u.pathname === "/search.json") return json({ docs: [{ key: "/works/OL2W", title: "The Jungle", author_name: ["Upton Sinclair"] }] });
    return json({});
  };
  const { html } = await slot.execute("the jungle book", { fetch });
  assert.match(html, /media-title">The Jungle Book/);
  assert.doesNotMatch(html, /Upton Sinclair/);
});

test("a Wikidata failure does not hide the book tab for hours", async () => {
  const kept = memoryCache(); // the TMDB cache survives; the books cache is fresh on each init
  slot.init({ template: "{{content}}", useCache: (ns) => (ns === "ext:media" ? kept : memoryCache()) });
  slot.configure({ apiKey: "test-key" });
  const working = adaptationFetch();
  let down = true;
  const fetch = (url) => (down && new URL(url).hostname === "www.wikidata.org" ? new Response("slow down", { status: 429 }) : working(url));
  assert.doesNotMatch((await slot.execute("the silence of the lambs", { fetch })).html, /\(Book, 1988\)/);
  down = false;
  // The books cache keeps the failure 5 minutes; skip that by starting a fresh one.
  slot.init({ template: "{{content}}", useCache: (ns) => (ns === "ext:media" ? kept : memoryCache()) });
  assert.match((await slot.execute("the silence of the lambs", { fetch })).html, /\(Book, 1988\)/);
});

test("a hanging Wikidata does not hold back the film card", async () => {
  slot.init({ template: "{{content}}", useCache: memoryCache });
  slot.configure({ apiKey: "test-key" });
  const working = adaptationFetch();
  const fetch = (url) => (new URL(url).hostname === "www.wikidata.org" ? new Promise(() => {}) : working(url));
  const started = Date.now();
  const { html } = await slot.execute("the silence of the lambs", { fetch });
  assert.match(html, /media-title/);
  assert.ok(Date.now() - started < 5000, "well under degoog's 10 s slot timeout");
});

test("an explicit book query needs an exact film title, even with exactTitle off", async () => {
  slot.init({ template: "{{content}}", useCache: memoryCache });
  slot.configure({ apiKey: "test-key", exactTitle: "false" });
  const json = (d) => new Response(JSON.stringify(d), { headers: { "content-type": "application/json" } });
  const film = { id: 438631, media_type: "movie", title: "Dune", popularity: 90, vote_count: 9000 };
  const fetch = async (url) => {
    const u = new URL(url);
    if (u.hostname === "api.themoviedb.org") return json(u.pathname.endsWith("/search/multi") ? { results: [film] } : { ...film, credits: { cast: [] } });
    if (u.pathname === "/search.json") return json({ docs: [{ key: "/works/OL3W", title: "Dune", author_name: ["Frank Herbert"], edition_count: 155 }] });
    return json({});
  };
  const { html } = await slot.execute("dune book", { fetch });
  assert.match(html, /openlibrary\.org\/works/);
  assert.doesNotMatch(html, /themoviedb\.org/);
});

test("an id from a TMDB answer cannot change the request path", async () => {
  slot.init({ template: "{{content}}", useCache: memoryCache });
  slot.configure({ apiKey: "test-key" });
  const urls = [];
  const fetch = async (url) => {
    urls.push(url);
    const body = new URL(url).pathname.endsWith("/search/multi")
      ? { results: [{ id: "1/../../account", media_type: "movie", title: "Dune", popularity: 90, vote_count: 9000 }] }
      : {};
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  };
  await slot.execute("dune", { fetch });
  assert.ok(urls.every((u) => !u.includes("account")), urls.join("\n"));
});

test("a person shows their filmography, 'X cast' shows the cast", async () => {
  slot.init({ template: "{{content}}", useCache: memoryCache });
  slot.configure({ apiKey: "test-key" });
  const json = (d) => new Response(JSON.stringify(d), { headers: { "content-type": "application/json" } });
  const person = { id: 31, media_type: "person", name: "Tom Hanks", popularity: 80 };
  const movie = { id: 13, media_type: "movie", title: "Forrest Gump", popularity: 70, vote_count: 9000 };
  const fetch = async (url) => {
    const p = new URL(url).pathname;
    if (p.endsWith("/search/multi")) return json({ results: [person, movie] });
    if (p.includes("/person/")) return json({ biography: "Actor.", movie_credits: { cast: [{ id: 13, title: "Forrest Gump", release_date: "1994-06-23" }] } });
    return json({ cast: [{ id: 31, name: "Tom Hanks", character: "Forrest", profile_path: "/hanks.jpg" }] });
  };
  const personCard = (await slot.execute("tom hanks", { fetch })).html;
  assert.match(personCard, /media-title">Tom Hanks/);
  assert.match(personCard, /imdb-movie-title">Forrest Gump/);
  assert.match(personCard, /tmdb-bio">Actor\./);
  slot.init({ template: "{{content}}", useCache: memoryCache, signProxyUrl: (url) => url });
  const castCard = (await slot.execute("forrest gump cast", { fetch })).html;
  assert.match(castCard, /media-title">Forrest Gump/);
  assert.match(castCard, /imdb-cast-character">Forrest/);
  // The initial is its own element under the photo: it shows when the photo fails in every engine (Safari draws no ::after on a broken img).
  assert.match(castCard, /<div class="imdb-cast-photo-wrap"><span class="imdb-cast-initial">T<\/span><img [^>]*class="imdb-cast-photo"/);
  // The best image TMDB has: its sized files are heavily compressed.
  assert.match(castCard, /image\.tmdb\.org\/t\/p\/original\/hanks\.jpg/);
  assertNoInlineScript(castCard);
});

test("an actor who is no musician gets no artist tab beside the filmography", async () => {
  const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { "content-type": "application/json" } });
  const claim = (qid) => ({ mainsnak: { datavalue: { value: { id: qid } } } });
  // The gap itself is tested in core.test.mjs.
  resetMusicbrainzGate(0, 0);
  // A name of its own for each case: MusicBrainz searches are cached on disk.
  const cards = async ({ name, mbid, tags = [], genres = [], person = true, detailsUp = true, jobs = [], labels = [], more = {} }) => {
    slot.init({ template: "{{content}}", useCache: memoryCache });
    slot.configure({ apiKey: "test-key", showMusic: "true", showGames: "false", showBooks: "false" });
    const fetch = async (url) => {
      const u = String(url);
      if (u.includes("/search/multi")) return json({ results: person ? [{ id: 9, media_type: "person", name, popularity: 50 }] : [] });
      if (u.includes("/person/9")) return json({ movie_credits: { cast: [{ id: 1, title: "A Film", release_date: "2001-01-01", vote_count: 900 }] } });
      if (u.includes("/ws/2/artist?")) return json({ artists: [{ id: mbid, name, tags: tags.map((tag) => ({ name: tag, count: 1 })) }] });
      if (u.includes(`/ws/2/artist/${mbid}`)) return detailsUp ? json({ genres: genres.map((genre) => ({ name: genre, count: 1 })), relations: [] }) : json({}, 404);
      if (u.includes("list=search")) return json({ query: { search: jobs.length || labels.length ? [{ title: "Q9" }] : [] } });
      if (u.includes("action=wbgetentities")) {
        const extra = Object.fromEntries(Object.entries(more).map(([property, items]) => [property, items.map(claim)]));
        return json({ entities: { Q9: { claims: { P106: jobs.map(claim), P264: labels.map(claim), ...extra } } } });
      }
      if (u.includes("/popularity/artist")) return json([{ artist_mbid: mbid, total_user_count: 2100 }]);
      return json({});
    };
    const { html } = await slot.execute(name, { fetch });
    return Object.entries({ person: "themoviedb.org/person/9", artist: "musicbrainz.org/artist/" }).filter(([, link]) => html.includes(link)).map(([card]) => card);
  };
  const [singer, actor, composer, musician] = ["Q177220", "Q33999", "Q36834", "Q639669"];
  const id = (digit) => `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`;
  assert.deepEqual(await cards({ name: "Sam Player", mbid: id("1"), tags: ["actor"] }), ["person"], "a tag that is no genre does not count");
  assert.deepEqual(await cards({ name: "Sam Singer", mbid: id("2"), tags: ["arabesk"], genres: ["arabesk"] }), ["person", "artist"], "a singer who acts keeps both");
  assert.deepEqual(await cards({ name: "Sam Alone", mbid: id("3"), person: false }), ["artist"], "without a person card the artist card stays");
  assert.deepEqual(await cards({ name: "Sam Unsure", mbid: id("4"), tags: ["arabesk"], detailsUp: false }), ["person"], "no answer in time: nothing says this is a musician");
  // What the live server meets most: MusicBrainz busy, Wikidata there.
  assert.deepEqual(await cards({ name: "Sam Busy", mbid: id("5"), tags: ["actor"], detailsUp: false, jobs: [actor, composer, musician] }), ["person"], "Wikidata calls many actors a musician or composer");
  assert.deepEqual(await cards({ name: "Sam Sings", mbid: id("6"), detailsUp: false, jobs: [actor, singer] }), ["person"], "a singer without a genre, discography or label sang in a film (Meryl Streep)");
  assert.deepEqual(await cards({ name: "Sam Genre", mbid: id("a"), detailsUp: false, jobs: [actor, singer], more: { P136: ["Q6"] } }), ["person", "artist"], "Wikidata knows a singer by the genre");
  assert.deepEqual(await cards({ name: "Sam Records", mbid: id("b"), detailsUp: false, jobs: [actor, singer], more: { P358: ["Q7"] } }), ["person", "artist"], "or the discography");
  assert.deepEqual(await cards({ name: "Sam Fan", mbid: id("c"), detailsUp: false, jobs: [actor], more: { P136: ["Q6"] } }), ["person"], "a genre alone can be a film's");
  assert.deepEqual(await cards({ name: "Sam Label", mbid: id("7"), jobs: [composer], labels: ["Q5"] }), ["person", "artist"], "a record label is enough");
  assert.deepEqual(await cards({ name: "Sam Signed", mbid: id("9"), labels: ["Q5"] }), ["person", "artist"], "also without any occupation on Wikidata");
  assert.deepEqual(await cards({ name: "Sam Score", mbid: id("8"), genres: ["soundtrack"], jobs: [composer] }), ["person", "artist"], "so is a genre on MusicBrainz");
});

test("a failing source does not hide the others", async () => {
  slot.init({ template: "{{content}}", useCache: memoryCache });
  slot.configure({ apiKey: "test-key" });
  const fetch = async (url) => {
    const u = new URL(url);
    if (u.hostname === "api.themoviedb.org") throw new Error("down");
    const docs = u.pathname === "/search.json" ? [{ key: "/works/OL1W", title: "Dune", edition_count: 155 }] : undefined;
    return new Response(JSON.stringify(docs ? { docs } : {}));
  };
  assert.match((await slot.execute("dune book", { fetch })).html, /openlibrary\.org\/works/);
});

test("without a TMDB key, PC game search and books a plain query asks nothing", async () => {
  slot.init({ template: "{{content}}", useCache: memoryCache });
  slot.configure({ pcPlainSearch: "false", showBooks: "false" });
  let calls = 0;
  const fetch = async () => (calls++, new Response("{}"));
  assert.equal(slot.trigger("dune"), false);
  assert.equal((await slot.execute("dune", { fetch })).html, "");
  assert.equal(calls, 0);
});

const jsonResponse = (d) => new Response(JSON.stringify(d), { headers: { "content-type": "application/json" } });

test("a slow source and a slow extend stay inside the slot budget together", async (t) => {
  slot.init({ template: "{{content}}", useCache: memoryCache });
  slot.configure({ apiKey: "test-key" }); // PC plain search on: Steam is asked and never answers
  const film = adaptationFetch();
  const fetch = (url) => {
    const { hostname, pathname } = new URL(url);
    // Steam finds the name after 4 s, then its details never come: the game source uses its full 8 s.
    if (pathname === "/api/storesearch/") {
      const items = [{ type: "app", id: 1, name: "The Silence of the Lambs" }];
      return new Promise((resolve) => setTimeout(() => resolve(jsonResponse({ total: 1, items })), 4000));
    }
    if (["store.steampowered.com", "api.steampowered.com", "www.wikidata.org"].includes(hostname)) return new Promise(() => {});
    return film(url);
  };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let result = null;
  slot.execute("the silence of the lambs", { fetch }).then((r) => (result = r));
  for (let ms = 0; ms < 9500 && !result; ms += 100) {
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(100);
  }
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(result, "answered within 9.5 s");
  assert.match(result.html, /The Silence of the Lambs/);
  // The requests still open time out on this clock, else they keep their Wikimedia slots from the next tests.
  for (let ms = 0; ms < 10_000; ms += 100) {
    t.mock.timers.tick(100);
    await new Promise((resolve) => setImmediate(resolve));
  }
});

test("a slow TMDB chain is cut at the slot budget, not at degoog's timeout", async (t) => {
  slot.init({ template: "{{content}}", useCache: memoryCache });
  slot.configure({ apiKey: "test-key", pcPlainSearch: "false" });
  const film = adaptationFetch();
  // Search and details each take 4.9 s: together past the 9 s budget.
  const fetch = (url) =>
    new URL(url).hostname === "api.themoviedb.org"
      ? new Promise((resolve) => setTimeout(() => resolve(film(url)), 4900))
      : film(url);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let result = null;
  slot.execute("the silence of the lambs", { fetch }).then((r) => (result = r));
  for (let ms = 0; ms < 9500 && !result; ms += 100) {
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(100);
  }
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(result, "answered within 9.5 s");
});

test("a card that is already there waits three seconds for a busy MusicBrainz, a search without one waits it out", async (t) => {
  resetMusicbrainzGate(0, 0);
  slot.init({ template: "{{content}}", useCache: memoryCache });
  slot.configure({ apiKey: "test-key", showMusic: "true", showGames: "false", showBooks: "false" });
  // The disk cache reads its file first: done before the clock is mocked.
  await musicState.disk.get("ready");
  const mbid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  // The mocked clock moves only once the music cache's real file reads had time to finish.
  const realTimeout = setTimeout;
  const tick = async () => {
    await new Promise((resolve) => realTimeout(resolve, 3));
    t.mock.timers.tick(100);
  };
  const late = (body, ms = 4000) => new Promise((resolve) => setTimeout(() => resolve(jsonResponse(body)), ms));
  // Milliseconds until the answer, and which cards it has; MusicBrainz's searches take 4 s, Wikidata half a second a request.
  const search = async (query, { name, film, filmMs = 0, onWikidata = false }) => {
    const asked = [];
    const fetch = async (url) => {
      const u = String(url);
      asked.push(u);
      if (onWikidata && u.includes("action=wbsearchentities")) return late({ search: [{ id: "Q1", label: name }] }, 500);
      if (onWikidata && u.includes("action=wbgetentities")) {
        return late({ entities: { Q1: { labels: { en: { value: name } }, claims: { P434: [{ mainsnak: { datavalue: { value: mbid } } }] } } } }, 500);
      }
      if (u.includes("/search/multi")) return late({ results: film ? [{ id: 7, media_type: "movie", title: film, popularity: 90, vote_count: 9000 }] : [] }, filmMs);
      if (new URL(u).hostname === "api.themoviedb.org") return jsonResponse({ id: 7, title: film, credits: { cast: [] } });
      if (u.includes("/ws/2/artist?")) return late({ artists: [{ id: mbid, name, tags: [{ name: "rock", count: 1 }] }] });
      if (u.includes("/ws/2/recording?")) return late({ recordings: [{ id: mbid, title: name, "artist-credit": [{ name: "Someone", artist: { id: mbid } }] }] });
      if (u.includes("/popularity/artist")) return jsonResponse([{ artist_mbid: mbid, total_user_count: 2100 }]);
      return jsonResponse({});
    };
    let result = null;
    slot.execute(query, { fetch }).then((r) => (result = r));
    let ms = 0;
    for (; ms < 9500 && !result; ms += 100) await tick();
    const links = { film: "themoviedb.org/movie/7", artist: "musicbrainz.org/artist/", song: "musicbrainz.org/recording/" };
    assert.deepEqual(asked.filter((u, i) => asked.indexOf(u) !== i), [], "nothing is asked twice");
    return { ms, cards: Object.keys(links).filter((card) => result?.html.includes(links[card])) };
  };
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });

  const both = { name: "Slow Band", film: "Slow Band" };
  const first = await search("slow band", both);
  assert.deepEqual(first.cards, ["film"]);
  assert.ok(first.ms <= 3300, `the film card waited ${first.ms} ms`);
  // The dropped lookup goes on: once it is answered, the next search has the artist too, without waiting.
  for (let i = 0; i < 30; i++) await tick();
  const second = await search("slow band", both);
  assert.deepEqual(second.cards, ["film", "artist"]);
  assert.ok(second.ms <= 300, `the cached artist took ${second.ms} ms`);

  // What the live server meets most: MusicBrainz too busy to name the artist, Wikidata there.
  const known = await search("known band", { name: "Known Band", film: "Known Band", onWikidata: true });
  assert.deepEqual(known.cards, ["film", "artist"], "Wikidata names the artist in time");
  assert.ok(known.ms <= 3300, `the film card waited ${known.ms} ms`);

  assert.deepEqual((await search("early band", { name: "Early Band", film: "Early Band", filmMs: 4500 })).cards, ["film", "artist"], "the film took longer than the full music lookup: that one counts");

  assert.deepEqual((await search("lone band", { name: "Lone Band" })).cards, ["artist"], "nothing else to show: the artist is waited for");
  assert.deepEqual((await search("slow tune song", { name: "Slow Tune", film: "Slow Tune Song" })).cards, ["film", "song"], "a music word asks for the song: it is waited for");
});

test("a title with its year finds the film of that year", async () => {
  slot.init({ template: "{{content}}", useCache: memoryCache, signProxyUrl: (url) => url });
  slot.configure({ apiKey: "test-key", pcPlainSearch: "false" });
  const json = (d) => new Response(JSON.stringify(d), { headers: { "content-type": "application/json" } });
  // A plain "redline" search does not list the 2009 anime on page one. TMDB's year filter also gives the 2007
  // film (it looks at every release date): only the film dated that year is kept.
  // Little known: below the popularity a bare "redline" needs; the year shows what the query is about.
  const anime = { id: 71883, title: "Redline", release_date: "2009-08-14", popularity: 2, vote_count: 30, poster_path: "/redline.jpg" };
  const live = { id: 16392, media_type: "movie", title: "Redline", release_date: "2007-04-13", popularity: 9, vote_count: 400 };
  const fetch = async (url) => {
    const u = new URL(url);
    const q = u.searchParams;
    if (u.pathname.endsWith("/search/multi")) return json({ results: q.get("query") === "redline" ? [live] : [] });
    if (u.pathname.endsWith("/search/movie")) return json({ results: q.get("query") === "redline" && q.get("year") === "2009" ? [live, anime] : [] });
    if (u.pathname.endsWith("/search/tv")) return json({ results: [] });
    if (u.pathname.endsWith("/movie/71883")) return json({ ...anime, credits: { cast: [] } });
    return json({});
  };
  const { html } = await slot.execute("redline 2009", { fetch });
  assert.match(html, /media-title">Redline/);
  assert.match(html, /image\.tmdb\.org\/t\/p\/original\/redline\.jpg/, "the 2009 film, with a sharp poster");
  assert.doesNotMatch(html, /media-tab-label/, "only the film of that year");
});

test("each category can be turned off on its own", async () => {
  slot.init({ template: "{{content}}", useCache: memoryCache });
  slot.configure({ apiKey: "test-key", showBooks: "false" });
  const { html } = await slot.execute("the silence of the lambs", { fetch: adaptationFetch() });
  assert.match(html, /media-title/);
  assert.doesNotMatch(html, /\(Book/, "books off: no book tab under the film");
  slot.configure({ showBooks: "false", pcPlainSearch: "false" });
  assert.equal(slot.trigger("1984 book"), false);

  slot.configure({ showGames: "false" });
  assert.equal(slot.trigger("BLUS30464"), false);
  assert.equal(slot.trigger("1984 book"), true);

  slot.configure({ apiKey: "test-key", showMovies: "false", pcPlainSearch: "false" });
  assert.equal(slot.trigger("dune"), true, "books on: a plain name can be an author's");
  slot.configure({ apiKey: "test-key", showMovies: "false", showBooks: "false", pcPlainSearch: "false" });
  assert.equal(slot.trigger("dune"), false);
  slot.configure({ showMusic: "true", pcPlainSearch: "false" });
  assert.equal(slot.trigger("radiohead"), true, "music on: a plain name triggers");
  slot.configure({});
});

test("settings come in groups: general, movies and TV, books, games, music", () => {
  const groups = new Set(["General", "Movies & TV", "Books", "Games", "Games · PC", "Music"]);
  const toggles = { "Movies & TV": "showMovies", Books: "showBooks", Games: "showGames", "Games · PC": "showGames", Music: "showMusic" };
  for (const field of slot.settingsSchema) {
    assert.ok(groups.has(field.fieldset), `${field.key} has a group`);
    const toggle = toggles[field.fieldset];
    if (!toggle || field.key === toggle) continue;
    const rules = [field.visibleWhen].flat();
    assert.ok(rules.some((rule) => rule?.key === toggle && rule.equals === "true"), `${field.key} hides with ${toggle}`);
  }
  for (const key of ["showMovies", "showBooks", "showGames", "showMusic"]) {
    assert.equal(slot.settingsSchema.find((field) => field.key === key)?.default, "true", key);
  }
});

test("every key, token and password is a secret setting, so degoog never sends it to a page", () => {
  const isSecret = (field) => /(?:Key|Token|Password)$/.test(field.key) || field.type === "password";
  const fields = slot.settingsSchema.filter(isSecret);
  assert.deepEqual(fields.map((field) => field.key), ["apiKey", "steamGridDbApiKey", "listenbrainzToken", "navidromePassword"]);
  for (const field of fields) assert.deepEqual([field.type, field.secret], ["password", true], field.key);
});

test("degoog's page without JavaScript gets the cards with their style sheet, and waits three seconds at most", async (t) => {
  assert.equal(slot.supportsNojs, true, "without it degoog skips the slot there");
  slot.init({ template: "{{content}}", useCache: memoryCache });
  slot.configure({ apiKey: "test-key", showGames: "false", showBooks: "false" });
  const { fetch } = fakeFetch();
  const sheet = /^<link rel="stylesheet" href="\/api\/plugins\/styles\.css">/;
  const { html } = await slot.execute("dune", { fetch, nojs: true });
  assert.match(html, sheet);
  assert.match(html, /themoviedb\.org\/movie\/1/);
  assert.doesNotMatch((await slot.execute("dune", { fetch })).html, /<link/, "elsewhere degoog loads it");

  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const wait = async (ctx) => {
    let result = null;
    slot.execute("stalled film", { fetch: () => new Promise(() => {}), ...ctx }).then((r) => (result = r));
    let ms = 0;
    for (; ms < 9500 && !result; ms += 100) {
      await new Promise((resolve) => setImmediate(resolve));
      t.mock.timers.tick(100);
    }
    assert.equal(result?.html, "", "no card, no style sheet");
    return ms;
  };
  assert.ok((await wait({ nojs: true })) <= 3200);
});

test("a film's meta line uses its Wikidata description in the page's language", async () => {
  const json = (d) => new Response(JSON.stringify(d), { headers: { "content-type": "application/json" } });
  const item = { id: 27205, media_type: "movie", title: "Inception", release_date: "2010-07-15", popularity: 90, vote_count: 9000 };
  const fetch = async (url) => {
    const u = new URL(url);
    if (u.hostname === "api.themoviedb.org") {
      if (u.pathname.endsWith("/search/multi")) return json({ results: [item] });
      assert.match(u.searchParams.get("append_to_response"), /external_ids/);
      return json({ ...item, runtime: 148, genres: [{ name: "Action" }], credits: { cast: [] }, external_ids: { wikidata_id: "Q25188" } });
    }
    if (u.hostname === "www.wikidata.org" && u.searchParams.get("action") === "wbgetentities") {
      assert.equal(u.searchParams.get("ids"), "Q25188");
      const language = u.searchParams.get("languages");
      return json({ entities: { Q25188: { descriptions: language === "en" ? { en: { value: "2010 film directed by Christopher Nolan" } } : {} } } });
    }
    return json({});
  };
  slot.init({ template: "{{content}}", useCache: memoryCache });
  slot.configure({ apiKey: "test-key", pcPlainSearch: "false" });
  let { html } = await slot.execute("inception", { fetch, locale: "en-US" });
  assert.match(html, /media-meta">2\{\{ t:kaos-machine-slot\.template\.hoursShort \}\} 28\{\{ t:kaos-machine-slot\.template\.minutesShort \}\} · 2010 film directed by Christopher Nolan</);
  assert.doesNotMatch(html, /Action/);

  ({ html } = await slot.execute("inception", { fetch, locale: "tr-TR" }));
  assert.match(html, /media-meta">2010 · 2\{\{ t:kaos-machine-slot\.template\.hoursShort \}\} 28\{\{ t:kaos-machine-slot\.template\.minutesShort \}\} · Action</, "no Turkish description: year and genres stay");
  slot.configure({});
});

test("a slow Wikidata description does not cost the film its card", { timeout: 25000 }, async () => {
  forgetHostFailures(); // the lookups an earlier test left hanging count against Wikidata too
  let wikidataDown = true;
  const json = (d) => new Response(JSON.stringify(d), { headers: { "content-type": "application/json" } });
  const item = { id: 27205, media_type: "movie", title: "Inception", release_date: "2010-07-15", popularity: 90, vote_count: 9000 };
  const fetch = async (url) => {
    const u = new URL(url);
    if (u.hostname === "www.wikidata.org") {
      return wikidataDown ? new Promise(() => {}) : json({ entities: { Q25188: { descriptions: { en: { value: "2010 film directed by Christopher Nolan" } } } } });
    }
    if (u.pathname.endsWith("/search/multi")) return json({ results: [item] });
    // Details take most of the time, so a full wait for Wikidata would pass the 9 s budget.
    await new Promise((resolve) => setTimeout(resolve, 4500));
    return json({ ...item, runtime: 148, genres: [{ name: "Action" }], credits: { cast: [] }, external_ids: { wikidata_id: "Q25188" } });
  };
  slot.init({ template: "{{content}}", useCache: memoryCache });
  slot.configure({ apiKey: "test-key", pcPlainSearch: "false" });
  try {
    const { html } = await slot.execute("inception", { fetch, locale: "en-US" });
    assert.match(html, /Inception/);
    assert.match(html, /media-meta">2010 · /, "year and genres stand in for the description");
    wikidataDown = false;
    forgetHostFailures();
    assert.match((await slot.execute("inception", { fetch, locale: "en-US" })).html, /directed by Christopher Nolan/, "the card without it was not kept");
  } finally {
    slot.configure({});
  }
});
