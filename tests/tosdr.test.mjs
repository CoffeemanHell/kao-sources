// Run: bun run test
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApi } from "../plugins/tosdr-badges/api.ts";
import { createList, findSite, toIndex } from "../plugins/tosdr-badges/list.ts";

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
