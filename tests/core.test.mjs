// Run: bun run test
import assert from "node:assert/strict";
import test from "node:test";
import { readFile, unlink, utimes } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { inspect } from "node:util";
import { entities, searchItems } from "../plugins/kaos-machine/core/wikidata.ts";
import { esc, fill } from "../plugins/kaos-machine/core/html.ts";
import { renderTabs } from "../plugins/kaos-machine/core/tabs.ts";
import { sameWords, similarity } from "../plugins/kaos-machine/core/match.ts";
import { slot } from "../plugins/kaos-machine/index.ts";
import { createCache } from "../plugins/kaos-machine/core/cache.ts";
import { VERSION } from "../plugins/kaos-machine/core/version.ts";
import { forgetHostFailures, getJson, MUSICBRAINZ_GAP_MS, resetMusicbrainzGate, USER_AGENT } from "../plugins/kaos-machine/core/http.ts";

test("the plugin's version is the one the Store shows, so an update starts with empty caches", async () => {
  const { plugins } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(VERSION, plugins.find(({ path }) => path === "plugins/kaos-machine").version);
});

test("esc escapes markup and template braces", () => {
  assert.equal(esc('<a href="x">{{t}}</a>\''), "&lt;a href=&quot;x&quot;&gt;&#123;&#123;t}}&lt;/a&gt;&#39;");
  assert.equal(esc(null), "");
  assert.equal(fill("<p>{{a}}{{b}}</p>", { a: "1" }), "<p>1</p>");
});

test("renderTabs escapes labels and needs no script", () => {
  const html = renderTabs([
    { label: "<b>", html: "<p>one</p>", score: 1 },
    { label: "two", html: "<p>two</p>", score: 0.5 },
  ]);
  assert.match(html, /&lt;b&gt;/);
  assert.equal(html.match(/type="radio"/g).length, 2);
  assert.match(html, /class="media-tab-input"[^>]*checked/);
  assert.doesNotMatch(html, /onclick|<script/);
  assert.equal(renderTabs([{ label: "x", html: "<p>only</p>", score: 1 }]), "<p>only</p>");
});

test("similarity folds case and accents, weights are per caller", () => {
  assert.equal(similarity("Amélie", "amelie"), 1);
  assert.equal(similarity("the matrix", "The Matrix Reloaded"), 0.9);
  assert.equal(similarity("savas ve baris", "Savaş ve Barış"), 1);
  assert.ok(Math.abs(similarity("a b c", "a x y") - 1 / 3) < 1e-9);
  assert.equal(similarity("", "x"), 0);
  assert.equal(similarity("a b", "a b c d", { exact: 1, prefix: 0.5, partialMax: 1 }), 0.5);
  assert.equal(similarity("a b c d e", "a b c d x", { exact: 1, prefix: 0.9, partialMax: 0.7 }), 0.7);
});

test("a name typed without its marks is the same name", () => {
  for (const [typed, name] of [
    ["oceans eleven", "Ocean's Eleven"], ["destinys child", "Destiny’s Child"], ["acdc", "AC/DC"], ["spiderman", "Spider-Man"],
    ["deadpool and wolverine", "Deadpool & Wolverine"], ["deadpool wolverine", "Deadpool & Wolverine"],
    ["guns n roses", "Guns N’ Roses"], ["guns and roses", "Guns N' Roses"],
  ]) {
    assert.ok(sameWords(typed, name), `${typed} is ${name}`);
    assert.equal(similarity(typed, name), 1, typed);
  }
  for (const [a, b] of [["", ""], ["'", "'"], ["&", "&"], ["and", "&"], ["war", "war and peace"]]) assert.ok(!sameWords(a, b), `${a} / ${b}`);
});

test("a search for a font starts no source", () => {
  slot.configure({});
  for (const query of ["inter font", "Lobster FONTS", "inter yazı tipi", "INTER YAZI TİPİ"]) assert.equal(slot.trigger(query), false, `${query}: a font, not a title`);
  for (const query of ["font", "font inter", "fontaine"]) assert.ok(slot.trigger(query), query);
});

test("a very long search is refused before any pattern reads it", () => {
  slot.configure({});
  assert.ok(slot.trigger("elden ring"));
  const start = performance.now();
  assert.equal(slot.trigger(`a${" ".repeat(100_000)}b`), false);
  assert.ok(performance.now() - start < 100);
});

const store = () => {
  const m = new Map();
  const writes = [];
  return {
    writes,
    useCache: () => ({
      get: async (k) => (m.has(k) ? m.get(k) : null),
      set: async (k, v, ttl) => {
        writes.push({ k, v, ttl });
        m.set(k, v);
      },
    }),
  };
};

test("cached shares one load per key and stores failures briefly", async () => {
  const s = store();
  const { cached } = createCache(s.useCache, "t", { hit: 100, miss: 50, error: 5 });
  let loads = 0;
  const load = async () => (++loads, "v");
  assert.deepEqual(await Promise.all([cached("k", load, ""), cached("k", load, "")]), ["v", "v"]);
  assert.equal(loads, 1);
  assert.equal(await cached("k", load, ""), "v");
  assert.equal(loads, 1);
  assert.equal(await cached("bad", async () => { throw new Error("x"); }, "fb"), "fb");
  assert.equal(s.writes.find((w) => w.k === "bad").ttl, 5);
  await cached("none", async () => [], []);
  assert.equal(s.writes.find((w) => w.k === "none").ttl, 50);
});

test("cached skips the write when the error ttl is 0", async () => {
  const s = store();
  const { cached } = createCache(s.useCache, "t", { hit: 100, miss: 50, error: 0 });
  await cached("bad", async () => { throw new Error("x"); }, null);
  assert.equal(s.writes.length, 0);
});

test("getJson: 404 is nothing found, other bad statuses and oversized bodies reject", async () => {
  const status = (code) => async () => new Response("no", { status: code });
  assert.equal(await getJson("https://x.test/a", { fetcher: status(404), timeoutMs: 100 }), null);
  await assert.rejects(getJson("https://x.test/a", { fetcher: status(500), timeoutMs: 100 }));
  const big = async () => new Response("x".repeat(20));
  await assert.rejects(getJson("https://x.test/a", { fetcher: big, timeoutMs: 100, maxBytes: 10 }));
  const ok = async () => new Response('{"a":1}');
  assert.deepEqual(await getJson("https://x.test/a", { fetcher: ok, timeoutMs: 100 }), { a: 1 });
  await assert.rejects(getJson("https://api.x.test/a?api_key=SECRET", { fetcher: status(429), timeoutMs: 100 }), (error) => !error.message.includes("SECRET"));
  const hang = () => new Promise(() => {});
  await assert.rejects(getJson("https://x.test/a", { fetcher: hang, timeoutMs: 50 }), "a fetch that ignores its signal still times out");
});

test("books weights split on apostrophes like the old book matcher", async () => {
  const { BOOK_WEIGHTS } = await import("../plugins/kaos-machine/sources/books/openlibrary.ts");
  assert.equal(similarity("alice s adventures in wonderland", "Alice's Adventures in Wonderland", BOOK_WEIGHTS), 1);
  assert.equal(similarity("alice adventures", "Alice's Adventures in Wonderland", BOOK_WEIGHTS), 0.4, "Alice and s are two words");
  assert.equal(similarity("alice adventures", "Alice's Adventures in Wonderland"), 0.25, "TMDB-style default keeps apostrophes");
});

test("one browser-language setting drives every source's language and labels", async () => {
  const { slot } = await import("../plugins/kaos-machine/index.ts");
  const { contentLanguage, wikiLanguage } = await import("../plugins/kaos-machine/core/locale.ts");
  const { t: bookT } = await import("../plugins/kaos-machine/sources/books/render.ts");
  assert.equal(wikiLanguage("zh-Hant-TW"), "zh", "every source reads a long locale the same way");
  slot.configure({ browserLanguage: "false" });
  assert.equal(contentLanguage("tr-TR"), "en", "books follow the setting like films and games");
  assert.doesNotMatch(bookT("more"), /\{\{/, "English label right away");
  slot.configure({ browserLanguage: " FALSE " });
  assert.equal(contentLanguage("tr-TR"), "en", "padded and upper-case false is off too");
  slot.configure({});
  assert.equal(contentLanguage("tr-TR"), "tr");
  assert.equal(bookT("more"), "{{ t:plugin-media.more }}");
});

test("every source reads a long, underscored or malformed locale the same way", async () => {
  const { parseLocale, wikiLanguage } = await import("../plugins/kaos-machine/core/locale.ts");
  const { localeInfo } = await import("../plugins/kaos-machine/sources/tmdb/render.ts");
  const { steamLanguage } = await import("../plugins/kaos-machine/sources/games/pc/steam.ts");
  const cases = [
    ["zh-Hant-TW", "zh", { lang: "zh", region: "TW" }, "tchinese"],
    ["zh-Hans-CN", "zh", { lang: "zh", region: "CN" }, "schinese"],
    ["zh-Hant", "zh", { lang: "zh", region: "US" }, "tchinese"],
    ["es-419", "es", { lang: "es", region: "US" }, "latam"],
    ["tr_TR", "tr", { lang: "tr", region: "TR" }, "turkish"],
    ["en-GB", "en", { lang: null, region: "GB" }, "english"],
    ["../x", "en", { lang: null, region: "US" }, "english"],
    [undefined, "en", { lang: null, region: "US" }, "english"],
  ];
  for (const [locale, wiki, tmdb, steam] of cases) {
    assert.deepEqual([wikiLanguage(locale), localeInfo(locale), steamLanguage(locale)], [wiki, tmdb, steam], String(locale));
  }
  assert.equal(parseLocale("not a locale").toString(), "en-US");
  const { wikisFor } = await import("../plugins/kaos-machine/core/wikidata.ts");
  for (const locale of ["fil-PH", "tl-PH"]) assert.deepEqual(wikisFor(wikiLanguage(locale)), ["tl", "en"], locale);
  assert.deepEqual(wikisFor("nb"), ["no", "en"]);
});

test("a question reaches no source; a title that starts like one does", async () => {
  const { isQuestion } = await import("../plugins/kaos-machine/core/match.ts");
  const { analyzeQuery } = await import("../plugins/kaos-machine/sources/games/query.ts");
  const { parseMusicQuery } = await import("../plugins/kaos-machine/sources/music/query.ts");
  const questions = [
    "how to install docker", "how much is a tesla", "why is the sky blue", "what is the meaning of life", "where can i park", "should i invest",
    "fix wifi", "define irony", "error 404", "weather", "weather istanbul", "weather report istanbul", "recipe for pancakes", "https://example.com",
  ];
  for (const query of questions) assert.deepEqual([isQuestion(query), analyzeQuery(query), parseMusicQuery(query)], [true, null, null], query);
  const titles = [
    "How to Train Your Dragon", "How I Met Your Mother", "Why Him?", "Why Women Kill", "Code Geass", "Code Vein", "Fix It Felix",
    "Weathering with You", "Weather Report", "Whatever Works", "Download",
  ];
  for (const query of titles) assert.equal(isQuestion(query), false, query);
  assert.deepEqual(parseMusicQuery("Weather Report album"), { kind: "plain", title: "Weather Report" });
  assert.deepEqual(parseMusicQuery("album Weather"), { kind: "plain", title: "Weather" });
  assert.equal(parseMusicQuery("how to install docker album"), null);
  assert.deepEqual(parseMusicQuery("why can't we be friends music"), { kind: "track", title: "why can't we be friends" }, "a music word asks for a song, whatever its name");
});

test("a toggle and a minimum are read the same way for every source", async () => {
  const { minimum, toggle } = await import("../plugins/kaos-machine/core/settings.ts");
  assert.deepEqual([true, "true", " TRUE ", undefined, null, ""].map((v) => toggle(v)), [true, true, true, true, true, true]);
  assert.deepEqual([false, "false", " FALSE "].map((v) => toggle(v)), [false, false, false]);
  assert.equal(toggle("?", false), false, "unreadable: the default");
  assert.deepEqual(["0", "12", 7, "-1", "abc", undefined].map((v) => minimum(v, 50)), [0, 12, 7, 50, 50, 50]);
});

test("one cache for every source: shared in-flight loads, null is a miss, the memory store stays bounded", async () => {
  const { cachedIn, createStore } = await import("../plugins/kaos-machine/core/cache.ts");
  const store = createStore(null, "t", 1000);
  const ttl = { hit: 1000, miss: 1000, error: 0 };
  let loads = 0;
  const load = async () => (loads++, "x");
  assert.deepEqual(await Promise.all([cachedIn(store, "k", load, ttl), cachedIn(store, "k", load, ttl)]), ["x", "x"]);
  assert.equal(loads, 1, "two callers, one load");
  assert.equal(await cachedIn(store, "none", async () => null, ttl), null);
  assert.equal(await cachedIn(store, "none", async () => "late", ttl), null, "nothing found is cached too");
  for (let i = 0; i < 600; i++) await store.set(`n${i}`, { value: i });
  assert.equal(await store.get("n0"), null, "the oldest entry is dropped past 500");
  assert.deepEqual(await store.get("n599"), { value: 599 });
});

test("when a source is down, the last answer it gave stands in", async () => {
  const { cachedIn, createStore } = await import("../plugins/kaos-machine/core/cache.ts");
  const store = createStore(null, "stale", 1000);
  const ttl = { hit: 20, miss: 1000, error: 1000 };
  const down = async () => {
    throw new Error("down");
  };
  assert.equal(await cachedIn(store, "k", async () => "old", ttl), "old");
  await new Promise((resolve) => setTimeout(resolve, 30)); // past its hit TTL: stale
  assert.equal(await cachedIn(store, "k", down, ttl), "old", "the source failed: the stale answer");
  let loads = 0;
  assert.equal(await cachedIn(store, "k", async () => (loads++, "new"), ttl), "old", "not asked again before the error TTL");
  assert.equal(loads, 0);
  assert.equal(await cachedIn(store, "never", down, ttl), null, "nothing stored: nothing to stand in");
  const fresh = createStore(null, "refresh", 1000);
  await cachedIn(fresh, "k", async () => "old", ttl);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(await cachedIn(fresh, "k", async () => "new", ttl), "new", "a working source replaces a stale answer");
  const kept = createStore(null, "deadline", 1000);
  await cachedIn(kept, "k", async () => "old", ttl);
  const { staleUntil } = await kept.get("k");
  assert.equal(typeof staleUntil, "number", "a found answer carries its last day as a stand-in");
  await new Promise((resolve) => setTimeout(resolve, 30));
  await cachedIn(kept, "k", down, ttl);
  assert.equal((await kept.get("k")).staleUntil, staleUntil, "a failed refresh does not keep the stale answer longer");
});

test("a host that keeps failing is skipped for a while; one answer clears it", async () => {
  let calls = 0;
  const failing = async () => {
    calls++;
    throw new Error("down");
  };
  for (let i = 0; i < 3; i++) await assert.rejects(getJson("https://down.example/a", { fetcher: failing }));
  await assert.rejects(getJson("https://down.example/b", { fetcher: failing }), /skipped/);
  assert.equal(calls, 3, "the fourth request never left");
  const json = async () => new Response("{}", { status: 200 });
  assert.deepEqual(await getJson("https://up.example/", { fetcher: json }), {}, "other hosts are not affected");
  const flaky = async (url) => (url.endsWith("/ok") ? json() : failing());
  await assert.rejects(getJson("https://flaky.example/x", { fetcher: flaky }));
  await assert.rejects(getJson("https://flaky.example/x", { fetcher: flaky }));
  await getJson("https://flaky.example/ok", { fetcher: flaky });
  await assert.rejects(getJson("https://flaky.example/x", { fetcher: flaky }));
  await assert.rejects(getJson("https://flaky.example/x", { fetcher: flaky }), /down/, "an answer in between starts the count again");
});

test("a cache reset drops in-flight loads, so the next lookup runs fresh", async () => {
  const { cachedIn, createStore, forgetInflight } = await import("../plugins/kaos-machine/core/cache.ts");
  const store = createStore(null, "r", 1000);
  const ttl = { hit: 1000, miss: 1000, error: 0 };
  void cachedIn(store, "k", () => new Promise(() => {}), ttl);
  await new Promise((resolve) => setTimeout(resolve, 0)); // the stalled load is now in flight
  forgetInflight(store);
  assert.equal(await cachedIn(store, "k", async () => "fresh", ttl), "fresh");
});

test("a load begun before a cache reset never writes its answer into the cleared store", async () => {
  const { cachedIn, createStore, forgetInflight } = await import("../plugins/kaos-machine/core/cache.ts");
  const store = createStore(null, "g", 1000);
  const ttl = { hit: 1000, miss: 1000, error: 0 };
  let release;
  const old = cachedIn(store, "k", () => new Promise((resolve) => { release = resolve; }), ttl);
  await new Promise((resolve) => setTimeout(resolve, 0));
  forgetInflight(store);
  release("before the clear");
  assert.equal(await old, "before the clear", "its waiting caller still gets it");
  assert.equal(await cachedIn(store, "k", async () => "after", ttl), "after", "but the next lookup runs fresh");
});

test("Wikimedia requests run at most four at a time; other hosts are not held back", async () => {
  let active = 0;
  let most = 0;
  const fetcher = async () => {
    active++;
    most = Math.max(most, active);
    await new Promise((resolve) => setTimeout(resolve, 10));
    active--;
    return new Response("{}", { status: 200 });
  };
  const urls = (host) => Array.from({ length: 12 }, (_, i) => `https://${host}/w/api.php?i=${i}`);
  await Promise.all([...urls("www.wikidata.org"), ...urls("en.wikipedia.org")].map((url) => getJson(url, { fetcher })));
  // At most: requests other tests left running share the same four slots.
  assert.ok(most >= 1 && most <= 4, `${most} at once`);
  most = 0;
  await Promise.all(urls("api.example.test").map((url) => getJson(url, { fetcher })));
  assert.equal(most, 12);
});

test("a Wikimedia request that never answers gives its slot back at its timeout", async () => {
  const hang = () => new Promise(() => {});
  const stuck = Array.from({ length: 4 }, (_, i) =>
    getJson(`https://www.wikidata.org/w/api.php?stuck=${i}`, { fetcher: hang, timeoutMs: 50 }).catch(() => null),
  );
  const ok = async () => new Response("{}", { status: 200 });
  assert.deepEqual(await getJson("https://www.wikidata.org/w/api.php?after", { fetcher: ok, timeoutMs: 1000 }), {});
  await Promise.all(stuck);
});

test("waiting for a Wikimedia slot counts toward the request's timeout", async () => {
  const hang = () => new Promise(() => {});
  const stuck = Array.from({ length: 4 }, (_, i) =>
    getJson(`https://www.wikidata.org/w/api.php?hold=${i}`, { fetcher: hang, timeoutMs: 400 }).catch(() => null),
  );
  const ok = async () => new Response("{}", { status: 200 });
  const started = Date.now();
  await assert.rejects(getJson("https://www.wikidata.org/w/api.php?late", { fetcher: ok, timeoutMs: 100 }));
  assert.ok(Date.now() - started < 300, `${Date.now() - started} ms`);
  await Promise.all(stuck);
  forgetHostFailures(); // four timeouts in a row mark the host as down; this checks the slots were given back
  assert.deepEqual(await getJson("https://www.wikidata.org/w/api.php?after", { fetcher: ok, timeoutMs: 100 }), {});
});

test("MusicBrainz requests are spaced, a full queue rejects early, and a 503 pauses the host", async () => {
  resetMusicbrainzGate();
  const times = [];
  const ok = async () => {
    times.push(Date.now());
    return new Response("{}", { status: 200 });
  };
  const url = (i) => `https://musicbrainz.org/ws/2/artist?query=${i}&fmt=json`;
  await Promise.all([getJson(url(1), { fetcher: ok }), getJson(url(2), { fetcher: ok })]);
  assert.ok(times[1] - times[0] >= MUSICBRAINZ_GAP_MS - 20, `${times[1] - times[0]} ms apart`);
  // A turn further away than the request's timeout is refused at once, without reaching the host.
  const started = Date.now();
  await assert.rejects(getJson(url(3), { fetcher: ok, timeoutMs: 100 }));
  assert.ok(Date.now() - started < 300 && times.length === 2);

  resetMusicbrainzGate();
  let calls = 0;
  const busy = async () => {
    calls++;
    return new Response("busy", { status: 503 });
  };
  await assert.rejects(getJson(url(4), { fetcher: busy }));
  await assert.rejects(getJson(url(5), { fetcher: ok }), /paused/);
  assert.equal(calls, 1);
  assert.equal(times.length, 2, "nothing is sent while paused");
  resetMusicbrainzGate();
});

test("MusicBrainz requests stay apart even when a stalled event loop wakes every waiter at once", async () => {
  resetMusicbrainzGate(200, 200);
  const times = [];
  const ok = async () => {
    times.push(Date.now());
    return new Response("{}", { status: 200 });
  };
  const url = (i) => `https://musicbrainz.org/ws/2/artist?query=stall${i}&fmt=json`;
  await getJson(url(1), { fetcher: ok });
  const requests = [2, 3].map((i) => getJson(url(i), { fetcher: ok }));
  const until = Date.now() + 700;
  while (Date.now() < until); // every reserved turn is now in the past
  await Promise.all(requests);
  times.sort((a, b) => a - b);
  assert.ok(times[1] - times[0] >= 190 && times[2] - times[1] >= 190, JSON.stringify(times.map((t) => t - times[0])));
  resetMusicbrainzGate();
});

test("a MusicBrainz request woken after its timeout by a stall is never sent", async () => {
  resetMusicbrainzGate(200, 200);
  let sent = 0;
  const ok = async () => {
    sent++;
    return new Response("{}", { status: 200 });
  };
  await getJson("https://musicbrainz.org/ws/2/artist?query=late1&fmt=json", { fetcher: ok });
  const late = getJson("https://musicbrainz.org/ws/2/artist?query=late2&fmt=json", { fetcher: ok, timeoutMs: 300 });
  const until = Date.now() + 400;
  while (Date.now() < until);
  await assert.rejects(late);
  assert.equal(sent, 1);
  resetMusicbrainzGate();
});

test("the user agent names the plugin and how to reach its maintainer; POST sends a body", async () => {
  assert.match(USER_AGENT, /^kaos-machine\/\d+\.\d+\.\d+ \(\+https:\/\/github\.com\/CoffeemanHell\/kao-sources\/issues\)$/);
  let seen;
  const fetcher = async (_url, init) => {
    seen = init;
    return new Response("[]", { status: 200 });
  };
  await getJson("https://api.example.test/p", { fetcher, method: "POST", body: '{"a":1}', headers: { "Content-Type": "application/json" } });
  assert.equal(seen.method, "POST");
  assert.equal(seen.body, '{"a":1}');
  assert.equal(seen.headers["User-Agent"], USER_AGENT);
});

test("waiting in the Wikimedia queue is not a failure of the host", async () => {
  const hang = () => new Promise(() => {});
  const stuck = Array.from({ length: 4 }, (_, i) =>
    getJson(`https://www.wikidata.org/w/api.php?busy=${i}`, { fetcher: hang, timeoutMs: 300 }).catch(() => null),
  );
  const ok = async () => new Response("{}", { status: 200 });
  for (let i = 0; i < 3; i++) await assert.rejects(getJson(`https://en.wikipedia.org/w?${i}`, { fetcher: ok, timeoutMs: 20 }));
  await Promise.all(stuck);
  assert.deepEqual(await getJson("https://en.wikipedia.org/w?after", { fetcher: ok, timeoutMs: 100 }), {}, "Wikipedia itself never failed");
});

test("a connection error reaches the caller and the log without the request's URL or key", async () => {
  // As Bun reports it: the whole URL in `path`.
  const refused = async (url) => {
    throw Object.assign(new Error("Unable to connect. Is the computer able to access the url?"), { code: "ConnectionRefused", path: url });
  };
  const inMessage = async (url) => {
    throw new Error(`could not fetch ${url}`);
  };
  for (const fetcher of [refused, inMessage]) {
    const error = await getJson("https://api.key.test/3/search?api_key=SECRET", { fetcher }).catch((e) => e);
    assert.doesNotMatch(inspect(error, { depth: 9 }), /SECRET/);
    assert.match(error.message, /api\.key\.test/, "the host is still named");
  }
  assert.match((await getJson("https://api.key.test/a", { fetcher: refused }).catch((e) => e)).message, /ConnectionRefused/);
});

test("a request cut before the host had a fair time to answer is not the host's failure", async () => {
  const slow = () => new Promise((resolve) => setTimeout(() => resolve(new Response("{}", { status: 200 })), 150));
  for (let i = 0; i < 4; i++) await assert.rejects(getJson("https://www.wikidata.org/w/api.php?short", { fetcher: slow, timeoutMs: 30 }), /timed out/);
  assert.deepEqual(await getJson("https://www.wikidata.org/w/api.php?long", { fetcher: slow }), {});
  // A host that refuses is down, however little time the request had.
  const refused = async () => { throw new Error("refused"); };
  for (let i = 0; i < 3; i++) await assert.rejects(getJson("https://down.example/a", { fetcher: refused, timeoutMs: 1000 }));
  await assert.rejects(getJson("https://down.example/a", { fetcher: refused }), /skipped/);
  // Even one that refuses in the last moment: its own error, not our timer.
  const lastMoment = async () => {
    const started = Date.now();
    while (Date.now() - started < 25);
    throw new Error("refused");
  };
  for (let i = 0; i < 3; i++) await assert.rejects(getJson("https://late.example/a", { fetcher: lastMoment, timeoutMs: 20 }), /refused/);
  await assert.rejects(getJson("https://late.example/a", { fetcher: refused }), /skipped/);
});

test("a MusicBrainz request whose turn leaves the host no time is not sent", async () => {
  resetMusicbrainzGate(600, 600);
  let sent = 0;
  const ok = async () => (sent++, new Response("{}", { status: 200 }));
  const url = (i) => `https://musicbrainz.org/ws/2/artist?query=left${i}&fmt=json`;
  await getJson(url(1), { fetcher: ok });
  const started = Date.now();
  await assert.rejects(getJson(url(2), { fetcher: ok, timeoutMs: 1000 }), /queue is full/);
  assert.ok(Date.now() - started < 300 && sent === 1, "refused at once: 400 ms would be left");
  await getJson(url(3), { fetcher: ok, timeoutMs: 3000 });
  assert.equal(sent, 2, "the refused request took no turn");
  resetMusicbrainzGate();
});

test("an error Wikidata reports with status 200 is a failure, not an empty answer", async () => {
  const error = (code) => async () => new Response(JSON.stringify({ error: { code } }), { status: 200 });
  await assert.rejects(searchItems("Hades", 1, { fetcher: error("ratelimited") }), /ratelimited/);
  await assert.rejects(entities(["Q1"], {}, { fetcher: error("internal_api_error") }));
  assert.deepEqual(await entities(["Q1"], {}, { fetcher: error("no-such-entity") }), {}, "a deleted item is simply not there");
});

test("a Wikidata search that is busy for a moment is asked once more, when there is time", async () => {
  let asked = 0;
  const busyFor = (times) => {
    asked = 0;
    return async () => new Response(JSON.stringify(++asked > times ? { query: { search: [{ title: "Q1" }] } } : { error: { code: "cirrussearch-too-busy-error" } }));
  };
  assert.deepEqual(await searchItems("Hades", 1, { fetcher: busyFor(1) }), ["Q1"]);
  await assert.rejects(searchItems("Hades", 1, { fetcher: busyFor(9) }), /too-busy/);
  assert.equal(asked, 2, "once more, no longer");
  await assert.rejects(searchItems("Hades", 1, { fetcher: busyFor(1), timeoutMs: 300 }), /too-busy/);
  assert.equal(asked, 1, "no time left for another try");
  const answer = busyFor(1);
  const stalling = () => {
    setTimeout(() => {
      for (const end = Date.now() + 400; Date.now() < end; );
    }, 400);
    return answer();
  };
  await assert.rejects(searchItems("Hades", 1, { fetcher: stalling, timeoutMs: 700 }), /too-busy/);
  assert.equal(asked, 1, "a pause that a stall made too long leaves no time either");
});

test("a maintenance page answered with status 200 does not replace a good list", async () => {
  const { createRemoteDb, clearCaches } = await import("../plugins/kaos-machine/sources/games/util/remote-db.ts");
  const { storedPath } = await import("../plugins/kaos-machine/core/disk-store.ts");
  await clearCaches();
  const lines = (text) => text.split("\n").filter((line) => line.includes(" = ")).map((line) => line.split(" = "));
  const kinds = {
    map: { parse: (text) => new Map(lines(text)), empty: () => new Map() },
    object: { parse: (text) => Object.fromEntries(lines(text)), empty: () => ({}) },
    array: { parse: lines, empty: () => [] },
  };
  for (const [kind, { parse, empty }] of Object.entries(kinds)) {
    const db = createRemoteDb({ name: `bad-page-${kind}`, urls: ["https://example.test/list.txt"], parse, empty });
    const good = await db.load(async () => new Response("A1 = Game"));
    const old = new Date(Date.now() - 2 * 24 * 3600 * 1000);
    await utimes(storedPath(`bad-page-${kind}`), old, old);
    db.reset();
    await db.load(async () => new Response("<html>Site under maintenance</html>"));
    await db.settled();
    assert.deepEqual(db.known(), good, kind);
    db.reset();
    assert.deepEqual(await db.load(async () => { throw new Error("offline"); }), good, `${kind}: the file on disk is still the good one`);
  }
});

test("a stored list is zstd on disk and reads back as the same text", async () => {
  const { readStored, writeStored, storedPath } = await import("../plugins/kaos-machine/core/disk-store.ts");
  const text = "SLUS-21621:\n  name: Persona 3\n".repeat(500);
  await writeStored("roundtrip", text);
  const bytes = await readFile(storedPath("roundtrip"));
  assert.deepEqual([...bytes.subarray(0, 4)], [0x28, 0xb5, 0x2f, 0xfd], "zstd frame");
  assert.ok(bytes.length < text.length / 10, "compressed");
  const stored = await readStored("roundtrip");
  assert.equal(stored.text, text);
  assert.ok(Date.now() - stored.savedAt < 60_000);
  assert.equal(await readStored("never-written"), null);
  assert.ok(storedPath("../x").startsWith(join(tmpdir(), "degoog-media-test-")) && !storedPath("../x").includes(".."), "a name cannot leave the folder");
});

test("a downloaded list is kept on disk: after a restart it loads without the network", async () => {
  const { createRemoteDb, clearCaches } = await import("../plugins/kaos-machine/sources/games/util/remote-db.ts");
  await clearCaches();
  const db = createRemoteDb({ name: "disk-test", urls: ["https://example.test/list.txt"], parse: (t) => t.split("\n"), empty: () => [] });
  let calls = 0;
  const online = async () => (calls++, new Response("a\nb"));
  assert.deepEqual(await db.load(online), ["a", "b"]);
  assert.equal(calls, 1);
  db.reset(); // a restart: memory is gone, the disk is not
  const offline = async () => { throw new Error("no network"); };
  assert.deepEqual(await db.load(offline), ["a", "b"]);
});

test("a shared list missing on disk comes from degoog's cache, which is not asked for one that is there", async () => {
  const { createRemoteDb, clearCaches } = await import("../plugins/kaos-machine/sources/games/util/remote-db.ts");
  const { storedPath } = await import("../plugins/kaos-machine/core/disk-store.ts");
  await clearCaches();
  const kept = new Map();
  let asked = 0;
  slot.init({ template: "{{content}}", useCache: () => ({ get: async (key) => (asked++, kept.get(key) ?? null), set: async (key, value) => void kept.set(key, value) }) });
  const db = createRemoteDb({ name: "shared-test", urls: ["https://example.test/list.txt"], parse: (t) => t.split("\n"), empty: () => [], shared: true });
  const offline = async () => { throw new Error("no network"); };
  assert.deepEqual(await db.load(async () => new Response("a\nb")), ["a", "b"]);
  asked = 0;
  db.reset();
  assert.deepEqual(await db.load(offline), ["a", "b"]);
  assert.equal(asked, 0, "the copy on disk is a day's");
  await unlink(storedPath("shared-test"));
  db.reset();
  assert.deepEqual(await db.load(offline), ["a", "b"], "another degoog downloaded it");
  slot.init({ template: "{{content}}" });
  await clearCaches();
});

test("a game answer is kept for its whole time, an empty one too, one that is not whole as briefly as an error", async () => {
  const { cached, clearStores } = await import("../plugins/kaos-machine/sources/games/util/cache.ts");
  const kept = new Map();
  await clearStores();
  slot.init({ template: "{{content}}", useCache: () => ({ get: async () => null, set: async (key, { freshUntil }) => void kept.set(key, Math.round((freshUntil - Date.now()) / 1000)) }) });
  const ttl = { hit: 3_000_000, miss: 200_000, error: 10_000 };
  await cached("ttl-test", "found", async () => "x", ttl);
  await cached("ttl-test", "empty", async () => [], ttl);
  await cached("ttl-test", "nothing", async () => null, ttl);
  await cached("ttl-test", "partial", async () => "x", ttl, () => false);
  assert.deepEqual(Object.fromEntries(["found", "empty", "nothing", "partial"].map((key) => [key, kept.get(key)])), { found: 3000, empty: 3000, nothing: 200, partial: 10 });
  slot.init({ template: "{{content}}" });
  await clearStores();
});

test("a day-old list answers at once while the new one is downloaded, and stays when that fails", async () => {
  const { createRemoteDb, clearCaches } = await import("../plugins/kaos-machine/sources/games/util/remote-db.ts");
  const { storedPath } = await import("../plugins/kaos-machine/core/disk-store.ts");
  await clearCaches();
  const db = createRemoteDb({ name: "stale-test", urls: ["https://example.test/list.txt"], parse: (t) => t.split("\n"), empty: () => [] });
  await db.load(async () => new Response("old"));
  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 3600 * 1000);
  await utimes(storedPath("stale-test"), twoDaysAgo, twoDaysAgo);
  db.reset();
  let answer;
  const slow = () => new Promise((resolve) => (answer = resolve));
  assert.deepEqual(await db.load(slow), ["old"], "the search does not wait for the download");
  answer(new Response("new"));
  await db.settled();
  let again = 0;
  assert.deepEqual(await db.load(async () => (again++, new Response("newer"))), ["new"], "the next search has the new list");
  await db.settled();
  assert.equal(again, 0, "a fresh list is not downloaded again");
  await utimes(storedPath("stale-test"), twoDaysAgo, twoDaysAgo);
  db.reset();
  assert.deepEqual(await db.load(async () => new Response("down", { status: 503 })), ["new"], "download failed: the old list beats nothing");
  await db.settled();
  let calls = 0;
  assert.deepEqual(await db.load(async () => (calls++, new Response("again"))), ["new"]);
  assert.equal(calls, 0, "a failed download is not tried again right away");
});

test("a search that was reading the disk when the caches were cleared downloads nothing", async () => {
  const { createRemoteDb, clearCaches } = await import("../plugins/kaos-machine/sources/games/util/remote-db.ts");
  await clearCaches();
  const db = createRemoteDb({ name: "epoch-test", urls: ["https://example.test/list.txt"], parse: (t) => t.split("\n"), empty: () => [] });
  let calls = 0;
  const fetcher = async () => (calls++, new Response("a"));
  const reading = db.load(fetcher);
  db.reset();
  assert.deepEqual(await reading, []);
  assert.equal(calls, 0);
  assert.deepEqual(await db.load(fetcher), ["a"], "the next search loads it");
});

test("a list still downloading when the caches are cleared does not come back", async () => {
  const { createRemoteDb, clearCaches } = await import("../plugins/kaos-machine/sources/games/util/remote-db.ts");
  const { readStored } = await import("../plugins/kaos-machine/core/disk-store.ts");
  await clearCaches();
  const db = createRemoteDb({ name: "race-test", urls: ["https://example.test/list.txt"], parse: (t) => t.split("\n"), empty: () => [] });
  let answer;
  let started;
  const begun = new Promise((resolve) => (started = resolve));
  const slow = () =>
    new Promise((resolve) => {
      answer = resolve;
      started();
    });
  const loading = db.load(slow);
  await begun;
  const clearing = clearCaches();
  answer(new Response("old"));
  await loading;
  await clearing;
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(await readStored("race-test"), null, "nothing written after the clear");
  assert.deepEqual(await db.load(async () => new Response("new")), ["new"], "the old list is not in memory either");
});
