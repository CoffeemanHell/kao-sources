// Run: bun run test
import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApi } from "../plugins/ToS;DR-Badges/tosdr-badges/api.ts";
import { esc, renderCard } from "../plugins/ToS;DR-Badges/tosdr-badges/card.ts";
import { toDetails } from "../plugins/ToS;DR-Badges/tosdr-badges/details.ts";
import { createList, findSite, toIndex } from "../plugins/ToS;DR-Badges/tosdr-badges/list.ts";
import { label, pickLanguage, TEXT } from "../plugins/ToS;DR-Badges/tosdr-badges/text.ts";

const raw = (id, name, rating, urls, extra = {}) =>
  ({ id, name, rating, urls, is_comprehensively_reviewed: true, updated_at: "2026-01-01T00:00:00", ...extra });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
/** What `run` logs with console.warn, kept out of the test output. */
const warnings = async (run) => {
  const { warn } = console;
  const lines = [];
  console.warn = (...parts) => lines.push(parts.join(" "));
  try {
    await run();
  } finally {
    console.warn = warn;
  }
  return lines;
};
const tempDir = () => mkdtempSync(join(tmpdir(), "tosdr-"));

test("the nearest listed host gives the grade", () => {
  const index = toIndex([
    raw(1, "Google", "E", ["google.com"]), raw(2, "Google Pay", "D", ["pay.google.com"]),
    raw(3, "Google Fiber", "N/A", ["fiber.google.com"]), raw(4, "Reddit", "D", ["https://Reddit.com/"]),
  ]);
  assert.equal(findSite(index, "pay.google.com").name, "Google Pay");
  assert.equal(findSite(index, "docs.google.com").grade, "E");
  assert.equal(findSite(index, "fiber.google.com").grade, null);
  assert.equal(findSite(index, "WWW.reddit.com.").id, 4);
  assert.equal(findSite(index, "notreddit.com"), null);
  // Longer than any host: the lookup would freeze the server on a very long one.
  assert.equal(findSite(index, `${"a.".repeat(200)}reddit.com`), null);
});

test("somebody else's site under a shared domain has no grade of its host", () => {
  const index = toIndex([raw(1, "GOV.UK", "D", ["gov.uk"]), raw(2, "GitHub", "D", ["github.io"]), raw(3, "Bristol", "B", ["bristol.gov.uk"])]);
  assert.equal(findSite(index, "www.gov.uk").name, "GOV.UK");
  assert.equal(findSite(index, "www.bristol.gov.uk").name, "Bristol");
  assert.equal(findSite(index, "leeds.gov.uk"), null);
  assert.equal(findSite(index, "someone.github.io"), null);
});

test("entries that are no host are skipped", () => {
  const index = toIndex([raw(1, "Mess", "C", ["", "flux", "localhost", "google.com/chrome", "a.i2p:80", "ok.example"])]);
  assert.deepEqual([...index.keys()], ["ok.example"]);
});

test("a service whose id is no number is left out: the id goes into the page's links", () => {
  assert.equal(toIndex([raw('1"><script>', "Bad", "A", ["bad.example"])]).size, 0);
});

test("two services for one host: graded, then fewer hosts, then newer", () => {
  const index = toIndex([
    raw(1, "Unrated", "N/A", ["a.example"]), raw(2, "Rated", "C", ["a.example", "x.example"]),
    raw(3, "Owner", "E", ["b.example", "y.example"]), raw(4, "Itself", "D", ["b.example"]),
    raw(5, "Old", "B", ["c.example"], { updated_at: "2023-01-01" }), raw(6, "New", "C", ["c.example"], { updated_at: "2026-01-01" }),
  ]);
  assert.deepEqual(["a", "b", "c"].map((h) => index.get(`${h}.example`).id), [2, 4, 6]);
});

test("requests are spaced and one that would wait too long is refused unsent", async () => {
  const sent = [];
  const get = createApi(async (url) => (sent.push([url, Date.now()]), json({})), 50);
  await Promise.all([get("/a"), get("/b"), assert.rejects(get("/c", 10), /busy/)]);
  assert.equal(sent.length, 2);
  assert.ok(sent[1][1] - sent[0][1] >= 45);
  assert.equal(sent[0][0], "https://api.tosdr.org/a");
  await assert.rejects(createApi(async () => json({}, 429), 0)("/x"), /429/);
});

test("five clicks go at once, the sixth when the first is five gaps old", async () => {
  const sent = [];
  const get = createApi(async () => (sent.push(Date.now()), json({})), 50);
  const clicks = Array.from({ length: 6 }, () => get("/card", 1000));
  await Promise.all([...clicks, assert.rejects(get("/card", 200), /busy/)]);
  assert.equal(sent.length, 6);
  assert.ok(sent[4] - sent[0] < 45, `the fifth waited ${sent[4] - sent[0]} ms`);
  assert.ok(sent[5] - sent[0] >= 245, `the sixth waited ${sent[5] - sent[0]} ms`);
});

test("the list's pages keep their distance, so a click among them waits one gap", async () => {
  const get = createApi(async () => json({}), 50);
  for (let page = 1; page <= 6; page++) await get("/page");
  const clicked = Date.now();
  await get("/card", 1000);
  assert.ok(Date.now() - clicked < 90, `the click waited ${Date.now() - clicked} ms`);
});

// pages: { 1: services, 2: services }; a missing page fails
const listGet = (pages, calls = []) => async (path) => {
  const n = Number(new URLSearchParams(path.split("?")[1]).get("page"));
  calls.push(n);
  if (!pages[n]) throw new Error("api.tosdr.org 500");
  return { services: pages[n], page: { end: 2 } };
};
const twoPages = () => ({ 1: [raw(1, "One", "A", ["one.example"])], 2: [raw(2, "Two", "E", ["two.example"])] });
const DAY = 24 * 60 * 60 * 1000;

test("the list is downloaded once a day and survives a restart", async () => {
  // Neither folder is there on a new degoog.
  const file = join(tempDir(), "cache", "tosdr-badges", "list.json");
  let time = 1_000_000;
  const calls = [];
  const list = createList({ get: listGet(twoPages(), calls), file, now: () => time });
  await list.load();
  assert.equal(list.find("one.example"), null);
  await Promise.all([list.refreshIfStale(), list.refreshIfStale()]);
  assert.deepEqual(calls, [1, 2]);
  assert.equal(list.find("two.example").grade, "E");
  assert.equal(list.byId(1).name, "One");

  const later = [];
  const restarted = createList({ get: listGet(twoPages(), later), file, now: () => time });
  await restarted.load();
  await restarted.refreshIfStale();
  assert.equal(restarted.find("one.example").grade, "A");
  assert.deepEqual(later, []);
  time += DAY;
  await restarted.refreshIfStale();
  assert.deepEqual(later, [1, 2]);
});

test("a failed download keeps the old list and waits ten minutes", async () => {
  const pages = twoPages();
  let time = 1_000_000;
  const calls = [];
  const list = createList({ get: listGet(pages, calls), file: join(tempDir(), "list.json"), now: () => time });
  await list.refreshIfStale();
  delete pages[2];
  time += DAY;
  const logged = await warnings(async () => {
    await list.refreshIfStale();
    await list.refreshIfStale();
    assert.deepEqual(calls, [1, 2, 1, 2]);
    assert.equal(list.find("two.example").grade, "E");
    time += 10 * 60 * 1000;
    await list.refreshIfStale();
    assert.equal(calls.length, 6);
  });
  assert.equal(logged.length, 2);
});

test("a broken file on disk counts as no list", async () => {
  const file = join(tempDir(), "list.json");
  writeFileSync(file, "{ half");
  const list = createList({ get: listGet({}), file });
  assert.match((await warnings(() => list.load()))[0], /could not read the list/);
  assert.equal(list.find("one.example"), null);
});

const point = (id, classification, extra = {}) => ({
  title: `point ${id}`, status: "approved", ...extra,
  case: { id, title: `case ${id}`, localized_title: null, classification, weight: 50, ...extra.case },
});

test("points: approved only, worst first, one per case, five at most", () => {
  const details = toDetails({ points: [
    point(1, "good"), point(2, "neutral"), point(3, "bad"), point(4, "blocker"), point(4, "blocker"),
    point(5, "bad", { status: "pending" }), point(6, "bad", { case: { weight: 90 } }),
    point(7, "good", { case: { localized_title: "Gut" } }), point(8, "good"), { title: "x", status: "approved", case: null },
    point(9, "bad", { case: { title: "[DEPRECATED] very broad", weight: 99 } }),
  ] });
  assert.deepEqual(details.points.map((p) => p.title), ["case 4", "case 6", "case 3", "case 1", "Gut"]);
  assert.deepEqual(details.counts, { blocker: 2, bad: 3, good: 3 });
  assert.deepEqual(toDetails({}).points, []);
});

test("the first supported browser language wins, else English", () => {
  const cases = {
    "de-AT,de;q=0.9,en;q=0.8": "de", "tr-TR,tr;q=0.9,nl;q=0.7": "nl", "en;q=0.5, fr;q=0.9": "fr", "de;q=0,es;q=0.1": "es",
    tr: "en", "*": "en", "": "en",
  };
  for (const [header, lang] of Object.entries(cases)) assert.equal(pickLanguage(header), lang, header);
  assert.equal(pickLanguage(null), "en");
});

test("every language has every text", () => {
  for (const [lang, text] of Object.entries(TEXT)) {
    assert.deepEqual(Object.keys(text).sort(), Object.keys(TEXT.en).sort(), lang);
    assert.ok(Object.values(text).every((value) => value.trim()), lang);
  }
});

test("the card escapes names and titles and warns only when not reviewed", () => {
  const site = { id: 194, name: "<img src=x onerror=alert(1)>", grade: "D", reviewed: false };
  const details = { points: [{ title: "<b>raw</b>", tone: "bad" }], counts: { blocker: 0, bad: 1, good: 0 } };
  const html = renderCard(site, details, "de");
  assert.doesNotMatch(html, /<img|<b>/);
  assert.match(html, /&lt;b&gt;raw/);
  assert.ok(html.includes(esc(TEXT.de.unreviewed)));
  assert.ok(html.includes('href="https://tosdr.org/en/service/194"'));
  // degoog's own icon font, named for screen readers.
  assert.ok(html.includes(`<li><i class="fa-solid fa-thumbs-down" role="img" aria-label="${TEXT.de.bad}"></i>`));
  assert.doesNotMatch(html, /\p{Emoji_Presentation}/u);
  assert.ok(!renderCard({ ...site, reviewed: true }, details, "de").includes(esc(TEXT.de.unreviewed)));
});

test("a card without details keeps grade and link", () => {
  const bare = renderCard({ id: 194, name: "Reddit", grade: "D", reviewed: true }, null, "en");
  assert.ok(bare.includes(TEXT.en.unavailable) && bare.includes(TEXT.en.D) && bare.includes("/service/194"));
});

let loaded = 0;
/** The plugin as degoog loads it, with its own state. */
const fresh = () => import(`../plugins/ToS;DR-Badges/tosdr-badges/index.ts?${++loaded}`);

const SERVICES = [raw(194, "Reddit", "D", ["reddit.com"]), raw(495, "Google Fiber", "N/A", ["fiber.google.com"])];

/** A started plugin: its list on disk unless `stored` is false, ToS;DR faked, every URL it asks for in `urls`. */
const started = async ({ stored = true, services = SERVICES, detailStatus = 200, gate } = {}) => {
  const root = tempDir();
  const cacheDir = join(root, "cache", "tosdr-badges");
  if (stored) {
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(join(cacheDir, "list.json"), JSON.stringify({ savedAt: Date.now(), services }));
  }
  const urls = [];
  const fetch = async (url) => {
    urls.push(url);
    await gate;
    if (url.includes("page=")) return json({ services, page: { end: 1 } });
    return json({ points: [point(320, "good")] }, detailStatus);
  };
  const entries = new Map();
  const useCache = () => ({ get: async (key) => entries.get(key) ?? null, set: async (key, value) => entries.set(key, value) });
  const mod = await fresh();
  await mod.slot.init({ dir: join(root, "plugins", "tosdr-badges"), fetch, useCache }, 0);
  return { mod, urls };
};

const call = (mod, method, path, { body, lang } = {}) =>
  mod.routes.find((route) => route.method === method && route.path === path.split("?")[0])
    .handler(new Request(`http://localhost${path}`, { method, body, headers: lang ? { "accept-language": lang } : {} }), {});
const grades = async (mod, body, lang) => (await call(mod, "post", "/grades", { body, lang })).json();

test("degoog runs the slot on every search, also without JavaScript, and limits the cards", async () => {
  const { slot, routes } = await fresh();
  assert.deepEqual([slot.trigger(), slot.supportsNojs, slot.waitForResults, slot.isClientExposed], [true, true, true, false]);
  assert.equal(routes.find(({ path }) => path === "/card").rateLimit, true, "each new card is a request to ToS;DR");
});

test("not started: the page is told to ask again, no card, no error", async () => {
  const mod = await fresh();
  assert.equal((await call(mod, "post", "/grades", { body: "reddit.com" })).status, 503);
  assert.equal((await call(mod, "get", "/card?id=194")).status, 404);
  assert.equal((await mod.slot.execute("reddit", { nojs: true, results: [{ url: "https://reddit.com/" }] })).html, "");
});

test("a first start does not wait for the list; grades come once it is there", async () => {
  let open;
  const { mod } = await started({ stored: false, gate: new Promise((resolve) => (open = resolve)) });
  const ask = () => call(mod, "post", "/grades", { body: "reddit.com" });
  assert.equal((await ask()).status, 503);
  open();
  let res;
  for (let i = 0; i < 100 && !res?.ok; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    res = await ask();
  }
  assert.equal((await res.json())["reddit.com"].grade, "D");
});

test("grades answer only rated sites, in the visitor's language", async () => {
  const { mod, urls } = await started();
  assert.deepEqual(await grades(mod, "www.reddit.com\nunknown.example\nfiber.google.com\n__proto__\n", "de"), {
    "www.reddit.com": { id: 194, grade: "D", label: "Reddit: ToS;DR-Note D", reviewed: true, lang: "de" },
  });
  assert.deepEqual(await grades(mod, `${"a.example\n".repeat(200)}reddit.com`), {});
  assert.deepEqual(urls, []);
});

test("a grade that is not final says so without opening the card", async () => {
  const { mod } = await started({ services: [raw(1, "GitHub", "D", ["github.com"], { is_comprehensively_reviewed: false })] });
  const site = (await grades(mod, "github.com", "de"))["github.com"];
  assert.equal(site.reviewed, false);
  assert.equal(site.label, "GitHub: ToS;DR-Note D. Noch nicht vollständig geprüft, die Note kann sich ändern.");
  assert.equal(label({ id: 1, name: "GitHub", grade: "D", reviewed: true }, "de"), "GitHub: ToS;DR-Note D");
});

test("the page without JavaScript lists each graded site once; other pages get nothing", async () => {
  const { mod, urls } = await started();
  const results = ["https://www.reddit.com/r/a", "https://old.reddit.com/", "https://fiber.google.com/", "not a url"].map((url) => ({ url }));
  const { html } = await mod.slot.execute("x", { nojs: true, locale: "de-DE", results });
  assert.equal(html.match(/<li>/g).length, 1);
  assert.ok(html.includes('href="https://tosdr.org/en/service/194"') && html.includes("Reddit: ToS;DR-Note D") && html.includes(esc(TEXT.de.D)));
  assert.equal((await mod.slot.execute("x", { locale: "de-DE", results })).html, "");
  assert.equal((await mod.slot.execute("x", { nojs: true, results: [{ url: "https://unknown.example/" }] })).html, "");
  assert.deepEqual(urls, []);
});

test("searches without JavaScript keep the list fresh too", async () => {
  const { now } = Date;
  let ahead = 0;
  Date.now = () => now() + ahead;
  try {
    const { mod, urls } = await started();
    ahead = 2 * DAY;
    await mod.slot.execute("x", { results: [] });
    assert.deepEqual(urls, [], "with JavaScript the badges' request does it");
    await mod.slot.execute("x", { nojs: true, results: [] });
    assert.equal(urls.length, 1);
    assert.match(urls[0], /page=1$/);
  } finally {
    Date.now = now;
  }
});

test("a list of hosts too long for any page is not read to its end", async () => {
  const { mod } = await started();
  let sent = 0;
  const body = new ReadableStream({ pull: (stream) => (++sent > 1000 ? stream.close() : stream.enqueue(new Uint8Array(10_000).fill(97))) });
  assert.equal((await call(mod, "post", "/grades", { body })).status, 413);
  assert.ok(sent < 20, `${sent} parts read`);
});

test("the page gets the view set in the settings, and badges for anything else", async () => {
  const mod = await fresh();
  const view = async () => (await call(mod, "get", "/view")).text();
  assert.equal(await view(), "badge");
  const [field] = mod.slot.settingsSchema;
  assert.equal(field.default, "badge");
  assert.equal(field.optionLabels.length, field.options.length);
  for (const option of field.options) {
    mod.slot.configure({ [field.key]: option });
    assert.equal(await view(), option);
  }
  mod.slot.configure({ [field.key]: "<b>" });
  assert.equal(await view(), "badge");
});

test("a card asks ToS;DR once a day per language", async () => {
  const { mod, urls } = await started();
  for (const [lang, text] of [["tr", "case 320"], ["en", "case 320"], ["de", "case 320"], ["de", "case 320"]]) {
    const res = await call(mod, "get", "/card?id=194", { lang });
    assert.match(res.headers.get("content-type"), /text\/html/);
    assert.ok((await res.text()).includes(text), lang);
  }
  assert.deepEqual(urls.map((url) => new URL(url).searchParams.get("lang")), ["en", "de"]);
  for (const path of ["/card?id=1e9", "/card?id=495", "/card"]) assert.equal((await call(mod, "get", path)).status, 404, path);
});

test("two visitors opening a card at once share one request", async () => {
  let open;
  const { mod, urls } = await started({ gate: new Promise((resolve) => (open = resolve)) });
  const both = [1, 2].map(async () => (await call(mod, "get", "/card?id=194")).text());
  await new Promise((resolve) => setTimeout(resolve, 20));
  open();
  for (const html of await Promise.all(both)) assert.ok(html.includes("case 320"));
  assert.equal(urls.length, 1);
});

test("ToS;DR down: the card still has grade and link, and the next click tries again", async () => {
  const { mod, urls } = await started({ detailStatus: 500 });
  const logged = await warnings(async () => {
    for (let i = 0; i < 2; i++) {
      const res = await call(mod, "get", "/card?id=194");
      assert.equal(res.status, 200);
      assert.match(await res.text(), /Details could not be loaded.*service\/194/s);
    }
  });
  assert.equal(urls.length, 2);
  assert.equal(logged.length, 2);
});

test("the Store finds the picture: it looks under plugins/ for the last part of the plugin's path, whatever is before it", () => {
  const root = new URL("../", import.meta.url);
  const { path } = JSON.parse(readFileSync(new URL("package.json", root), "utf8")).plugins.find(({ name }) => name === "ToS;DR-Badges");
  const picture = (folder) => readFileSync(new URL(`${folder}/screenshots/1.webp`, root));
  assert.deepEqual(picture(`plugins/${path.split("/").pop()}`), picture(path));
});
