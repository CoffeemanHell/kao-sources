// Run: bun run test  (fake fetch, no network)
import assert from "node:assert/strict";
import test from "node:test";
import { createStore } from "../plugins/kaos-machine/core/cache.ts";
import { writeStored } from "../plugins/kaos-machine/core/disk-store.ts";
import { createDiskStore, MARKER_KEY } from "../plugins/kaos-machine/sources/music/disk-cache.ts";
import { parseMusicQuery } from "../plugins/kaos-machine/sources/music/query.ts";

test("music query: plain searches artists and albums, a music word asks for a song", () => {
  assert.deepEqual(parseMusicQuery("radiohead"), { kind: "plain", title: "radiohead" });
  assert.deepEqual(parseMusicQuery("music creep"), { kind: "track", title: "creep" });
  assert.deepEqual(parseMusicQuery("creep song"), { kind: "track", title: "creep" });
  assert.deepEqual(parseMusicQuery("Gesi Bağları ŞARKI"), { kind: "track", title: "Gesi Bağları" });
  assert.deepEqual(parseMusicQuery("müzik Barış Manço"), { kind: "track", title: "Barış Manço" });
  assert.deepEqual(parseMusicQuery("musical"), { kind: "plain", title: "musical" });
  assert.equal(parseMusicQuery("music"), null);
  assert.equal(parseMusicQuery("a"), null);
  assert.equal(parseMusicQuery("x".repeat(81)), null);
});

const sleep =(ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("music disk store survives restarts and follows degoog's cache clear", async () => {
  const marker = createStore(null, "ext:kaos-machine:music", 60_000);
  const first = createDiskStore("music-test", marker);
  await first.set("k", { value: 1 }, 60_000);
  await first.flush();

  // A restart: a new store over the same file.
  const second = createDiskStore("music-test", marker);
  assert.deepEqual(await second.get("k"), { value: 1 });

  // degoog's "clear cache" empties its own namespaces, the marker with them.
  await marker.clear();
  assert.equal(await second.get("k"), null);
  assert.ok(await marker.get(MARKER_KEY), "the marker is put back");
  await second.flush();
  assert.equal(await createDiskStore("music-test", marker).get("k"), null, "the file was emptied too");

  await second.set("short", { value: 2 }, 1);
  await sleep(5);
  assert.equal(await second.get("short"), null);

  const small = createDiskStore("music-small", marker, { maxEntries: 2 });
  for (const key of ["a", "b", "c"]) await small.set(key, key, 60_000);
  assert.equal(await small.get("a"), null);
  assert.equal(await small.get("c"), "c");

  await writeStored("music-bad", "{not json");
  assert.equal(await createDiskStore("music-bad", marker).get("x"), null);
});
