// Run: bun run test  (fake fetch, no network)
import assert from "node:assert/strict";
import test from "node:test";
import { itchDownloaded, itchGames, itchIndex, itchPageOf, parseItchPage, resetItch, sameMaker } from "../plugins/kaos-machine/sources/games/pc/itch.ts";
import { clearStored, readStored, writeStored } from "../plugins/kaos-machine/core/disk-store.ts";
import { cell, itchFetch } from "./itch-fixtures.mjs";

const CELESTE = { id: 2, title: "Celeste", author: "Maddy Makes Games", url: "https://maddymakesgamesinc.itch.io/celeste", ratings: 2713, text: "Help Madeline &amp; climb &#039;the mountain&#039;" };
const FAN = { id: 3, title: "Celeste", author: "A Fan", url: "https://fan.itch.io/celeste", ratings: 29, windows: false, web: true };

test("a browse page becomes small rows: name, page, maker, ratings, platforms", () => {
  const rows = parseItchPage(cell(CELESTE) + cell(FAN) + cell({ id: 4, title: "Tiny", author: "B", url: "https://b.itch.io/tiny", ratings: 9 }));
  assert.equal(rows.length, 2, "fewer than ten ratings is not kept");
  assert.deepEqual(rows[0], ["Celeste", "maddymakesgamesinc/celeste", "Maddy Makes Games", 2713, 1, "Platformer", "aW1n2/315x250%23c/x.png", "Help Madeline & climb 'the mountain'"]);
  assert.equal(rows[1][4], 16, "web only");
  assert.deepEqual(parseItchPage(cell({ ...CELESTE, url: "https://evil.example/celeste" })), [], "only itch.io pages");
  const reordered = cell(CELESTE).replace('<div class="game_cell has_cover lazy_images" dir="auto"', '<div dir="auto" class="game_cell has_cover"');
  assert.equal(parseItchPage(reordered + reordered.replace("data-game_id=\"2\"", "data-game_id=\"5\"").replaceAll("maddymakesgamesinc", "other")).length, 2, "attributes in any order");
});

test("the lists are read once, kept on disk with zstd, and a restart does not read them again", async () => {
  resetItch();
  await clearStored();
  const pages = { "top-rated": [cell(CELESTE), cell(FAN)] };
  const first = itchFetch(pages);
  assert.equal(await itchIndex(first.fetch), null, "the first search does not wait for the lists");
  await itchDownloaded();
  assert.deepEqual(first.calls.map((url) => new URL(url).pathname + new URL(url).search), [
    "/games/top-rated?page=1&format=json", "/games/top-rated?page=2&format=json", "/games/top-rated?page=3&format=json",
  ], "page by page until a page has no game");
  const games = await itchGames("celeste", first.fetch);
  assert.deepEqual(games.map((game) => [game.url, game.ratings]), [["https://maddymakesgamesinc.itch.io/celeste", 2713], ["https://fan.itch.io/celeste", 29]], "one row per page, most rated first");
  assert.deepEqual(games[1].platforms, ["Web"]);
  assert.equal(games[0].cover, "https://img.itch.zone/aW1n2/315x250%23c/x.png");
  const stored = await readStored("itch-games");
  assert.equal(JSON.parse(stored.text).length, 2, "minified rows on disk");

  resetItch();
  const second = itchFetch({});
  assert.equal((await itchGames("Celeste", second.fetch)).length, 2, "read back from disk");
  await itchDownloaded();
  assert.equal(second.calls.length, 0, "a day-old list is not downloaded again");
});

test("a list an older version stored is downloaded again, not misread", async () => {
  resetItch();
  await clearStored();
  await writeStored("itch-games", JSON.stringify([["Celeste", "old/celeste", "Old", 2713, 450, "$19.99", 1, "Platformer", "x.png", "text"]]));
  const { fetch } = itchFetch({ "top-rated": [cell(CELESTE)] });
  assert.equal(await itchIndex(fetch), null);
  await itchDownloaded();
  assert.equal((await itchGames("celeste", fetch))[0].genre, "Platformer");
});

test("a failed download keeps the list that was there", async () => {
  resetItch();
  await clearStored();
  await itchIndex(itchFetch({ "top-rated": [cell(CELESTE)] }).fetch);
  await itchDownloaded();
  resetItch();
  const down = async () => new Response("busy", { status: 503 });
  const realNow = Date.now;
  Date.now = () => realNow() + 2 * 24 * 3600 * 1000;
  try {
    await itchIndex(down);
    await itchDownloaded();
    assert.equal((await itchGames("Celeste", down)).length, 1);
  } finally {
    Date.now = realNow;
  }
});

test("a page that fails part way keeps the whole list that was there", async () => {
  resetItch();
  await clearStored();
  await itchIndex(itchFetch({ "top-rated": [cell(CELESTE), cell(FAN)] }).fetch);
  await itchDownloaded();
  resetItch();
  const later = itchFetch({ "top-rated": [cell({ ...FAN, id: 4, title: "Newcomer" })] }).fetch;
  const pageTwoDown = async (url) => (url.includes("page=2") ? new Response("busy", { status: 503 }) : later(url));
  const realNow = Date.now;
  Date.now = () => realNow() + 2 * 24 * 3600 * 1000;
  try {
    await itchIndex(pageTwoDown);
    await itchDownloaded();
    assert.equal((await itchGames("Celeste", pageTwoDown)).length, 2, "the old list stays whole");
    assert.equal((await itchGames("Newcomer", pageTwoDown)).length, 0, "half a list is not kept");
    assert.equal(JSON.parse((await readStored("itch-games")).text).length, 2, "nor written to disk");
  } finally {
    Date.now = realNow;
  }
});

test("a list that failed part way is not read from its first page again minutes later", async () => {
  resetItch();
  await clearStored();
  let requests = 0;
  const down = async () => {
    requests++;
    return new Response("busy", { status: 503 });
  };
  const realNow = Date.now;
  const searchAfter = async (minutes) => {
    Date.now = () => realNow() + minutes * 60_000;
    await itchIndex(down);
    await itchDownloaded();
    return requests;
  };
  try {
    assert.equal(await searchAfter(0), 1);
    assert.equal(await searchAfter(60), 1);
    assert.equal(await searchAfter(4 * 60), 2, "some hours later it is");
  } finally {
    Date.now = realNow;
    resetItch();
  }
});

test("an itch.io author is the same maker as a store's developer only when the names agree", () => {
  assert.ok(sameMaker("Maddy Makes Games", ["Maddy Makes Games Inc."]));
  assert.ok(sameMaker("Coolom Games", ["CoolomGames"]));
  assert.ok(sameMaker("Anuke", ["AnukenDev"]));
  assert.ok(sameMaker("Finji", ["Infinite Fall", "Finji"]));
  assert.ok(sameMaker("(BLANK) HOUSE", ["(BLANK) House"]));
  assert.ok(sameMaker("Niv", ["Niv"]));
  assert.ok(!sameMaker("Niv", ["Nivida"]), "a three-letter name inside another is no proof");
  assert.ok(!sameMaker("cnnmon", ["Nicholas Rizzo"]));
  assert.ok(!sameMaker("Games", ["Other Games"]), "company words alone match nothing");
});

test("the itch.io page of a Steam game needs the same name and the same maker", async () => {
  resetItch();
  await clearStored();
  const { fetch } = itchFetch({ "top-rated": [cell(CELESTE), cell(FAN)] });
  await itchIndex(fetch);
  await itchDownloaded();
  assert.equal(await itchPageOf("Celeste", ["Maddy Makes Games Inc."], fetch), "https://maddymakesgamesinc.itch.io/celeste");
  assert.equal(await itchPageOf("Celeste", ["Someone Else"], fetch), "");
  assert.equal(await itchPageOf("Celeste 64", ["Maddy Makes Games Inc."], fetch), "");
  resetItch();
  await clearStored();
});
