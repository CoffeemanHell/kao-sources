// Run: bun run test  (fake fetch, no network)
import assert from "node:assert/strict";
import test from "node:test";
import { createStore } from "../plugins/kaos-machine/core/cache.ts";
import { writeStored } from "../plugins/kaos-machine/core/disk-store.ts";
import { createDiskStore, MARKER_KEY } from "../plugins/kaos-machine/sources/music/disk-cache.ts";
import { parseMusicQuery } from "../plugins/kaos-machine/sources/music/query.ts";
import { resetMusicbrainzGate } from "../plugins/kaos-machine/core/http.ts";
import { configureMusic, initMusic } from "../plugins/kaos-machine/sources/music/state.ts";
import { albumTracks, searchAlbums, searchArtists, searchRecordings } from "../plugins/kaos-machine/sources/music/musicbrainz.ts";
import { listeners, topRecordings } from "../plugins/kaos-machine/sources/music/listenbrainz.ts";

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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

const RADIOHEAD = "a74b1b7f-71a5-4011-9441-d0b5e4122711";
const OK_COMPUTER = "b1392450-e666-3926-a536-22c65f834433";
const CREEP = "d2c2ad83-3e1e-4cf6-8ba4-4d5a8bc1b4d3";

/** MusicBrainz, ListenBrainz and lyrics answers by URL; `log` keeps every URL asked for. */
const musicStub = ({ busy = false, users = {}, lrc = null, lrclib = null } = {}) => {
  const log = [];
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
  const fetcher = async (url, init = {}) => {
    const u = String(url);
    log.push(init.method === "POST" ? `POST ${u} ${init.body}` : u);
    if (u.startsWith("https://musicbrainz.org/") && busy) return new Response("busy", { status: 503 });
    if (u.includes("/ws/2/artist?")) {
      return json({ artists: [{ id: RADIOHEAD, name: "Radiohead", type: "Group", country: "GB", "life-span": { begin: "1991" },
        tags: [{ name: "rock", count: 5 }, { name: "alternative rock", count: 9 }] }] });
    }
    if (u.includes("/ws/2/release-group?")) {
      return json({ "release-groups": [{ id: OK_COMPUTER, title: "OK Computer", "primary-type": "Album", "first-release-date": "1997-05-21",
        "artist-credit": [{ name: "Radiohead", artist: { id: RADIOHEAD } }], releases: [{ id: "rel-1", status: "Official" }], tags: [{ name: "art rock", count: 3 }] }] });
    }
    if (u.includes("/ws/2/release/rel-1")) return json({ media: [{ tracks: [{ title: "Airbag", length: 284000 }, { title: "Paranoid Android", length: 383000 }] }] });
    if (u.includes("/ws/2/recording?")) {
      return json({ recordings: [{ id: CREEP, title: "Creep", length: 238640, "first-release-date": "1992-09-21", isrcs: ["GBAYE9200070"],
        "artist-credit": [{ name: "Radiohead" }], releases: [{ title: "Pablo Honey", status: "Official", "release-group": { id: "rg-pablo" } }] }] });
    }
    const popularity = /api\.listenbrainz\.org\/1\/popularity\/(artist|release-group|recording)$/.exec(u);
    if (popularity) {
      const kind = popularity[1].replace("-", "_");
      return json(JSON.parse(init.body)[`${kind}_mbids`].map((id) => ({ [`${kind}_mbid`]: id, total_user_count: users[id] ?? null })));
    }
    if (u.includes("/1/popularity/top-recordings-for-artist/")) {
      return json([{ recording_mbid: CREEP, recording_name: "Creep", total_listen_count: 900 }, { recording_mbid: "r2", recording_name: "Karma Police", total_listen_count: 800 }]);
    }
    if (u.startsWith("https://lrc.red/s/")) return lrc === null ? new Response("", { status: 404 }) : new Response(lrc);
    if (u.startsWith("https://lrclib.net/api/get")) return lrclib === null ? new Response("{}", { status: 404 }) : json({ plainLyrics: lrclib });
    return new Response("", { status: 404 });
  };
  return { fetcher, log };
};

const freshMusic = (settings = {}) => {
  resetMusicbrainzGate();
  initMusic(null);
  configureMusic(settings);
};

test("musicbrainz and listenbrainz answers are cached on disk; a busy MusicBrainz is not asked again at once", async () => {
  freshMusic();
  const { fetcher, log } = musicStub({ users: { [RADIOHEAD]: 500000 } });
  const [artist] = await searchArtists("Radiohead", fetcher);
  assert.deepEqual(artist, { mbid: RADIOHEAD, name: "Radiohead", country: "GB", type: "Group", begin: "1991", end: "", genres: ["alternative rock", "rock"] });
  await searchArtists("radiohead", fetcher);
  assert.equal(log.filter((u) => u.includes("/ws/2/artist?")).length, 1);
  assert.match(log[0], /query=artist%3A%22Radiohead%22/);

  assert.deepEqual(await listeners("artist", [RADIOHEAD, "unknown"], fetcher), { [RADIOHEAD]: 500000, unknown: 0 });
  assert.deepEqual(await listeners("artist", [RADIOHEAD], fetcher), { [RADIOHEAD]: 500000 });
  assert.equal(log.filter((u) => u.startsWith("POST")).length, 1, "the second ask is answered from the cache");
  assert.match(log.find((u) => u.startsWith("POST")), /"artist_mbids":\["a74b1b7f/);

  const [album] = await searchAlbums("OK Computer", fetcher);
  assert.equal(album.year, "1997");
  assert.equal(album.releaseMbid, "rel-1");
  assert.deepEqual(await albumTracks("rel-1", fetcher), [{ title: "Airbag", lengthMs: 284000 }, { title: "Paranoid Android", lengthMs: 383000 }]);
  assert.deepEqual((await topRecordings(RADIOHEAD, fetcher)).map((r) => r.title), ["Creep", "Karma Police"]);
  const [recording] = await searchRecordings("Creep", fetcher);
  assert.equal(recording.isrc, "GBAYE9200070");
  assert.equal(recording.album, "Pablo Honey");

  freshMusic();
  const down = musicStub({ busy: true });
  assert.deepEqual(await searchAlbums("Kid A", down.fetcher), []);
  assert.deepEqual(await searchAlbums("Kid A", down.fetcher), []);
  assert.equal(down.log.length, 1, "the failure is kept for a while");
  resetMusicbrainzGate();
});
