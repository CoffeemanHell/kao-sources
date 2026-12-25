// Run: bun run test
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApi } from "../plugins/tosdr-badges/api.ts";
import { esc, renderCard } from "../plugins/tosdr-badges/card.ts";
import { toDetails } from "../plugins/tosdr-badges/details.ts";
import { createList, findSite, toIndex } from "../plugins/tosdr-badges/list.ts";
import { pickLanguage, TEXT } from "../plugins/tosdr-badges/text.ts";
import titles from "../plugins/tosdr-badges/titles-tr.json" with { type: "json" };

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
});

test("entries that are no host are skipped", () => {
  const index = toIndex([raw(1, "Mess", "C", ["", "flux", "localhost", "google.com/chrome", "a.i2p:80", "ok.example"])]);
  assert.deepEqual([...index.keys()], ["ok.example"]);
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
  const file = join(tempDir(), "cache", "list.json");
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
  assert.deepEqual(details.points.map((p) => p.caseId), [4, 6, 3, 1, 7]);
  assert.equal(details.points[4].title, "Gut");
  assert.deepEqual(details.counts, { blocker: 2, bad: 3, good: 3 });
  assert.deepEqual(toDetails({}).points, []);
});

test("the first supported browser language wins, else English", () => {
  const cases = {
    "tr-TR,tr;q=0.9,en;q=0.8": "tr", "pt-BR,de;q=0.7": "de", "en;q=0.5, fr;q=0.9": "fr", "de;q=0,es;q=0.1": "es",
    it: "en", "*": "en", "": "en",
  };
  for (const [header, lang] of Object.entries(cases)) assert.equal(pickLanguage(header), lang, header);
  assert.equal(pickLanguage(null), "en");
});

test("every language has every text", () => {
  for (const [lang, text] of Object.entries(TEXT)) {
    assert.deepEqual(Object.keys(text).sort(), Object.keys(TEXT.en).sort(), lang);
    assert.ok(Object.values(text).every((value) => value.trim()), lang);
  }
  assert.ok(Object.keys(titles).length >= 171);
  assert.ok(Object.entries(titles).every(([id, title]) => /^\d+$/.test(id) && title.trim()));
});

test("the card escapes names and titles and warns only when not reviewed", () => {
  const site = { id: 194, name: "<img src=x onerror=alert(1)>", grade: "D", reviewed: false };
  const details = { points: [{ caseId: 999999, title: "<b>raw</b>", tone: "bad" }], counts: { blocker: 0, bad: 1, good: 0 } };
  const html = renderCard(site, details, "tr");
  assert.doesNotMatch(html, /<img|<b>/);
  assert.match(html, /&lt;b&gt;raw/);
  assert.ok(html.includes(TEXT.tr.unreviewed));
  assert.ok(html.includes('href="https://tosdr.org/en/service/194"'));
  assert.ok(!renderCard({ ...site, reviewed: true }, details, "tr").includes(TEXT.tr.unreviewed));
});

test("Turkish titles come from the plugin; a card without details keeps grade and link", () => {
  const site = { id: 194, name: "Reddit", grade: "D", reviewed: true };
  const [id, title] = Object.entries(titles)[0];
  const details = { points: [{ caseId: Number(id), title: "English", tone: "bad" }], counts: { blocker: 0, bad: 1, good: 0 } };
  assert.ok(renderCard(site, details, "tr").includes(esc(title)));
  assert.ok(renderCard(site, details, "en").includes("English"));
  const bare = renderCard(site, null, "en");
  assert.ok(bare.includes(TEXT.en.unavailable) && bare.includes(TEXT.en.D) && bare.includes("/service/194"));
});
