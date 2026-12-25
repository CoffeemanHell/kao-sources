// Run: bun run test  (fake fetch, no network)
import assert from "node:assert/strict";
import test from "node:test";
import { cachedIn, createStore } from "../plugins/kaos-machine/core/cache.ts";
import { writeStored } from "../plugins/kaos-machine/core/disk-store.ts";
import { createDiskStore, MARKER_KEY } from "../plugins/kaos-machine/sources/music/disk-cache.ts";
import { parseMusicQuery } from "../plugins/kaos-machine/sources/music/query.ts";
import { watchClears } from "../plugins/kaos-machine/sources/music/clear-watch.ts";
import { forgetHostFailures, resetMusicbrainzGate } from "../plugins/kaos-machine/core/http.ts";
import { configureMusic, initMusic, state as musicState } from "../plugins/kaos-machine/sources/music/state.ts";
import { albumRelease, artistDetails, searchAlbums, searchArtists, searchRecordings } from "../plugins/kaos-machine/sources/music/musicbrainz.ts";
import { listeners, topRecordings } from "../plugins/kaos-machine/sources/music/listenbrainz.ts";
import { ndAlbumTracks, ndCover, ndLyrics, ndSearch } from "../plugins/kaos-machine/sources/music/navidrome.ts";
import { createHash } from "node:crypto";
import { findLyrics } from "../plugins/kaos-machine/sources/music/lyrics.ts";
import { bare, music } from "../plugins/kaos-machine/sources/music/index.ts";
import { renderAlbum, renderArtist } from "../plugins/kaos-machine/sources/music/render.ts";
import { musicNamed, wikidataOf, wikiSummary } from "../plugins/kaos-machine/sources/music/wiki.ts";

test("music query: plain searches artists and albums, a music word asks for a song", () => {
  assert.deepEqual(parseMusicQuery("radiohead"), { kind: "plain", title: "radiohead" });
  assert.deepEqual(parseMusicQuery("music creep"), { kind: "track", title: "creep" });
  assert.deepEqual(parseMusicQuery("creep song"), { kind: "track", title: "creep" });
  assert.deepEqual(parseMusicQuery("Gesi Bağları ŞARKI"), { kind: "track", title: "Gesi Bağları" });
  assert.deepEqual(parseMusicQuery("müzik Barış Manço"), { kind: "track", title: "Barış Manço" });
  assert.deepEqual(parseMusicQuery("musical"), { kind: "plain", title: "musical" });
  assert.equal(parseMusicQuery("music"), null);
  assert.deepEqual(parseMusicQuery("MUSIC creep"), { kind: "track", title: "creep" }, "English capitals are not lowered the Turkish way only");
  assert.deepEqual(parseMusicQuery("mu\u0308zik creep"), { kind: "track", title: "creep" }, "a decomposed ü still counts");
  assert.equal(parseMusicQuery("a"), null);
  assert.equal(parseMusicQuery("x".repeat(81)), null);
  assert.deepEqual(parseMusicQuery("King Crimson Red album"), { kind: "plain", title: "King Crimson Red" });
  assert.deepEqual(parseMusicQuery("albüm Morrison Hotel"), { kind: "plain", title: "Morrison Hotel" });
  assert.deepEqual(parseMusicQuery("album"), { kind: "plain", title: "album" }, "a lone word is a title");
});

/** By host, not substring: "evil.example/?wikidata.org" is not Wikidata. */
const isWikidata = (url) => new URL(String(url)).hostname === "www.wikidata.org";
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
  assert.equal(await createDiskStore("music-test", marker).get("k"), null, "the file was emptied before the clear counted as handled");

  await second.set("short", { value: 2 }, 1);
  await sleep(5);
  assert.equal(await second.get("short"), null);

  const small = createDiskStore("music-small", marker, { maxEntries: 2 });
  for (const key of ["a", "b", "c"]) await small.set(key, key, 60_000);
  assert.equal(await small.get("a"), null);
  assert.equal(await small.get("c"), "c");

  // A lookup begun before the clear, whose write is the first to see it, does not restore its answer.
  const racing = createDiskStore("music-race", marker);
  await racing.get("warm");
  let finish;
  const old = cachedIn(racing, "r", () => new Promise((resolve) => { finish = resolve; }), { hit: 60_000, miss: 60_000, error: 0 });
  await sleep(0);
  await marker.clear();
  finish("before the clear");
  assert.equal(await old, "before the clear");
  assert.equal(await cachedIn(racing, "r", async () => "after", { hit: 60_000, miss: 60_000, error: 0 }), "after", "the next lookup loads fresh");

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
    if (u.includes("/ws/2/release/rel-1")) {
      return json({
        "label-info": [{ label: { name: "Parlophone" }, "catalog-number": "NODATA 02" }],
        relations: [{ type: "photography", artist: { name: "Stanley Donwood" } }],
        media: [{ tracks: [
          { title: "Airbag", length: 284000, recording: { relations: [
            { type: "producer", artist: { name: "Nigel Godrich" } },
            { type: "vocal", attributes: ["lead vocals"], artist: { name: "Thom Yorke" } },
          ] } },
          { title: "Paranoid Android", length: 383000, recording: { relations: [
            { type: "producer", artist: { name: "Nigel Godrich" } },
            { type: "instrument", attributes: ["guitar"], artist: { name: "Jonny Greenwood" } },
          ] } },
        ] }],
      });
    }
    if (u.includes(`/ws/2/artist/${RADIOHEAD}`)) {
      return json({ type: "Group", area: { name: "United Kingdom" }, "begin-area": { name: "Abingdon" },
        genres: [{ name: "alternative rock", count: 9 }, { name: "art rock", count: 7 }, { name: "rock", count: 5 }, { name: "electronic", count: 2 }],
        relations: [
          { type: "member of band", direction: "backward", artist: { name: "Thom Yorke" }, begin: "1985" },
          { type: "official homepage", url: { resource: "https://www.radiohead.com/" } },
          { type: "wikidata", url: { resource: "https://www.wikidata.org/wiki/Q44190" } },
        ] });
    }
    if (u.includes(`/ws/2/release-group/${OK_COMPUTER}`)) {
      return json({ genres: [{ name: "art rock", count: 3 }], relations: [{ type: "wikidata", url: { resource: "https://www.wikidata.org/wiki/Q213417" } }] });
    }
    if (u.includes(`/ws/2/recording/${CREEP}`)) {
      return json({ isrcs: ["GBAYE9200070"], genres: [], relations: [{ type: "producer", artist: { name: "Sean Slade" } }] });
    }
    if (u.includes("/ws/2/release-group/rg-pablo")) return json({ genres: [{ name: "alternative rock", count: 4 }], relations: [] });
    if (u.includes("wikidata.org/w/api.php")) {
      const id = new URL(u).searchParams.get("ids");
      return json({ entities: { [id]: { sitelinks: { enwiki: { title: id === "Q44190" ? "Radiohead" : "OK Computer" } } } } });
    }
    if (u.startsWith("https://en.wikipedia.org/api/rest_v1/page/summary/")) {
      const page = decodeURIComponent(u.split("/").pop()).replaceAll("_", " ");
      return json({ type: "standard", extract: `${page} summary.`, content_urls: { desktop: { page: `https://en.wikipedia.org/wiki/${page.replaceAll(" ", "_")}` } } });
    }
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

/** The stub's ListenBrainz, asking for a user token for an artist's top songs as the real one does since August 2026. */
const wantingToken = (stub, sent = []) => async (url, init) => {
  if (!String(url).includes("/top-recordings-for-artist/")) return stub(url, init);
  const token = init.headers.Authorization;
  sent.push(token);
  return token === "Token lb-token" ? stub(url, init) : Response.json({ code: 401, error: "you need to provide an Auth token for this endpoint" }, { status: 401 });
};

const freshMusic = (settings = {}) => {
  // The gap and the pause themselves are tested in core.test.mjs.
  resetMusicbrainzGate(0, 0);
  initMusic(null);
  configureMusic(settings);
};

test("musicbrainz and listenbrainz answers are cached on disk", async () => {
  freshMusic();
  const { fetcher, log } = musicStub({ users: { [RADIOHEAD]: 500000 } });
  const [artist] = await searchArtists("Radiohead", fetcher);
  assert.deepEqual(artist, { mbid: RADIOHEAD, name: "Radiohead", country: "GB", type: "Group", begin: "1991", end: "", genres: ["alternative rock", "rock"] });
  await searchArtists("radiohead", fetcher);
  assert.equal(log.filter((u) => u.includes("/ws/2/artist?")).length, 1);
  assert.match(log[0], /query=artist%3A%22Radiohead%22/);
  await searchArtists('Say "Hi" \\o/', fetcher);
  assert.ok(log.at(-1).includes(encodeURIComponent('artist:"Say \\"Hi\\" \\\\o/"')), "quotes and backslashes are escaped inside the phrase");

  assert.deepEqual(await listeners("artist", [RADIOHEAD, "unknown"], fetcher), { [RADIOHEAD]: 500000, unknown: 0 });
  assert.deepEqual(await listeners("artist", [RADIOHEAD], fetcher), { [RADIOHEAD]: 500000 });
  assert.equal(log.filter((u) => u.startsWith("POST")).length, 1, "the second ask is answered from the cache");
  assert.match(log.find((u) => u.startsWith("POST")), /"artist_mbids":\["a74b1b7f/);

  const [album] = await searchAlbums("OK Computer", fetcher);
  assert.equal(album.year, "1997");
  assert.equal(album.releaseMbid, "rel-1");
  assert.deepEqual((await albumRelease("rel-1", fetcher)).tracks, [{ title: "Airbag", lengthMs: 284000 }, { title: "Paranoid Android", lengthMs: 383000 }]);
  assert.deepEqual((await topRecordings(RADIOHEAD, fetcher)).map((r) => r.title), ["Creep", "Karma Police"]);
  const [recording] = await searchRecordings("Creep", fetcher);
  assert.equal(recording.isrc, "GBAYE9200070");
  assert.equal(recording.album, "Pablo Honey");

});

const ND = { navidromeUrl: "https://nd.example.test/", navidromeUser: "owner", navidromePassword: "s3cret-pw" };
const ndOk = (body) => new Response(JSON.stringify({ "subsonic-response": { status: "ok", ...body } }));

/** A Navidrome (Subsonic) server: search3, getAlbum, lyrics and cover art. */
const navidromeStub = ({ mode = "ok" } = {}) => {
  const log = [];
  const fetcher = async (url) => {
    const u = String(url);
    log.push(u);
    if (mode === "down") throw Object.assign(new Error(`Unable to connect: ${u}`), { path: u });
    if (mode === "html") return new Response("<html>login</html>", { status: 200 });
    if (mode === "failed") return new Response(JSON.stringify({ "subsonic-response": { status: "failed", error: { code: 40, message: "Wrong username or password" } } }));
    if (u.includes("/rest/search3")) {
      return ndOk({ searchResult3: {
        artist: [{ id: "ar-1", name: "Radiohead", musicBrainzId: RADIOHEAD, coverArt: "ar-1" }],
        album: [{ id: "al-1", name: "OK Computer", artist: "Radiohead", year: 1997, genres: [{ name: "Art Rock" }], songCount: 12, coverArt: "al-1", musicBrainzId: "" }],
        song: [{ id: "so-1", title: "Creep", artist: "Radiohead", album: "Pablo Honey", year: 1993, duration: 239, genre: "Grunge", coverArt: "al-2", musicBrainzId: CREEP }],
      } });
    }
    if (u.includes("/rest/getAlbum")) return ndOk({ album: { song: [{ title: "Airbag", duration: 284 }] } });
    if (u.includes("/rest/getLyricsBySongId")) return ndOk({ lyricsList: { structuredLyrics: [{ synced: true, line: [{ start: 1, value: "When you were here" }, { start: 2, value: "before" }] }] } });
    if (u.includes("/rest/getCoverArt")) return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0x00]), { headers: { "Content-Type": "image/jpeg" } });
    return new Response("", { status: 404 });
  };
  return { fetcher, log };
};

test("a MusicBrainz 503 is tried again (three tries in all), it never marks the host as down, and failures are not kept", async () => {
  freshMusic();
  let calls = 0;
  const flaky = musicStub();
  const fetcher = async (url, init) => (++calls <= 2 ? new Response("busy", { status: 503 }) : flaky.fetcher(url, init));
  const [artist] = await searchArtists("Radiohead", fetcher);
  assert.equal(artist?.name, "Radiohead");
  assert.equal(calls, 3);

  freshMusic();
  const down = musicStub({ busy: true });
  assert.equal(await searchArtists("Blur", down.fetcher), null, "a failure is null, not \"no artist\"");
  assert.equal(down.log.length, 3);
  await searchArtists("Blur", down.fetcher);
  assert.equal(down.log.length, 6, "the failure was not kept: the next search tries three times again");
});

test("navidrome: token auth, quiet failures, and the owner's credentials never leave the server side", async () => {
  freshMusic(ND);
  const { fetcher, log } = navidromeStub();
  const found = await ndSearch("radiohead", "plain", fetcher);
  assert.equal(found.artists[0].mbid, RADIOHEAD);
  assert.deepEqual(found.albums[0], { id: "al-1", title: "OK Computer", artist: "Radiohead", mbid: "", year: "1997", genres: ["Art Rock"], songCount: 12, coverArt: "al-1" });
  const query = new URL(log[0]).searchParams;
  assert.equal(new URL(log[0]).origin + new URL(log[0]).pathname, "https://nd.example.test/rest/search3");
  assert.equal(query.get("u"), "owner");
  assert.equal(query.get("t"), createHash("md5").update(`s3cret-pw${query.get("s")}`).digest("hex"));
  assert.equal(query.get("p"), null, "the password itself is never sent");
  assert.equal(query.get("songCount"), "0");
  const [song] = (await ndSearch("creep", "track", fetcher)).songs;
  assert.deepEqual(song.genres, ["Grunge"]);
  assert.equal(song.durationS, 239);
  assert.deepEqual(await ndAlbumTracks("al-1", fetcher), [{ title: "Airbag", lengthMs: 284000 }]);
  assert.equal(await ndLyrics(song, fetcher), "When you were here\nbefore");
  assert.equal(await ndCover("al-1", fetcher), "data:image/jpeg;base64,/9j/AA==");

  const logged = [];
  const original = console.debug;
  const level = process.env.LOG_LEVEL;
  process.env.LOG_LEVEL = "debug";
  console.debug = (...args) => logged.push(args.map((a) => (a instanceof Error ? `${a.message} ${JSON.stringify(a)}` : String(a))).join(" "));
  try {
    for (const mode of ["down", "html", "failed"]) {
      freshMusic(ND);
      const broken = navidromeStub({ mode });
      assert.deepEqual(await ndSearch("radiohead", "plain", broken.fetcher), { artists: [], albums: [], songs: [] }, mode);
      assert.equal(await ndCover("al-1", broken.fetcher), "", mode);
    }
  } finally {
    console.debug = original;
    process.env.LOG_LEVEL = level;
  }
  const leaked = logged.join("\n");
  assert.ok(!/s3cret|nd\.example|[?&]t=/.test(leaked), leaked);

  freshMusic({});
  const unset = navidromeStub();
  assert.deepEqual(await ndSearch("radiohead", "plain", unset.fetcher), { artists: [], albums: [], songs: [] });
  assert.equal(unset.log.length, 0, "no server set, no request");
});

const query = (raw) => ({ raw, isbn: null, bookTitle: null });
const signed = (url) => `/proxy?u=${encodeURIComponent(url)}`;
/** One fetcher for both stubs: Navidrome URLs go to the Navidrome one. */
const both = (mb, nd) => (url, init) => (String(url).startsWith("https://nd.example.test/") ? nd.fetcher(url, init) : mb.fetcher(url, init));

test("music cards: artist and album for plain queries, songs only with a music word", async () => {
  freshMusic();
  music.configure({});
  const mb = musicStub({ users: { [RADIOHEAD]: 500000, [OK_COMPUTER]: 90000, [CREEP]: 200000 }, lrc: "[00:01.00]When you were here before" });
  const ctx = { fetch: mb.fetcher, signProxyUrl: signed, locale: "en" };

  assert.ok(music.wants(query("radiohead")));
  assert.ok(!music.wants({ raw: "9780451524935", isbn: "9780451524935", bookTitle: null }));
  const [artist] = await music.tabs(query("radiohead"), ctx);
  assert.equal(artist.label, "Radiohead (Artist)");
  assert.deepEqual(artist.ref, { type: "artist", id: RADIOHEAD });
  assert.match(artist.html, /musicbrainz\.org\/artist\/a74b1b7f/);
  assert.match(artist.html, /Karma Police/);
  assert.match(artist.html, /alternative rock/);

  const [album] = await music.tabs(query("ok computer"), ctx);
  assert.equal(album.label, "OK Computer (Album, 1997)");
  assert.ok(album.html.includes(signed(`https://coverartarchive.org/release-group/${OK_COMPUTER}/front`).replaceAll("&", "&amp;")));
  assert.match(album.html, /Paranoid Android/);

  assert.deepEqual(await music.tabs(query("creep"), ctx), [], "no artist or album is called Creep");
  assert.ok(!mb.log.some((u) => u.includes("/ws/2/recording")), "a plain query never looks for songs");
  const [song] = await music.tabs(query("music creep"), ctx);
  assert.equal(song.label, "Creep (Song)");
  assert.match(song.html, /When you were here before/);
  assert.match(song.html, /href="https:\/\/lrc\.red"/);
  assert.match(song.html, /3:59/);
});

test("music cards: an artist typed without the article or the marks, and never a single as an album", async () => {
  const stub = musicStub({ users: { beatles: 900000, acdc: 800000, single: 700000 } });
  const answer = (body) => new Response(JSON.stringify(body));
  const fetch = async (url, init) => {
    const asked = new URL(url).searchParams.get("query") ?? "";
    // MusicBrainz knows "acdc" only as an alias of AC/DC.
    if (url.includes("/ws/2/artist?")) return answer({ artists: [["beatles", "The Beatles"], ["acdc", "AC/DC"]].filter(([id]) => asked.includes(id === "acdc" ? `alias:"${id}"` : id)).map(([id, name]) => ({ id, name })) });
    if (url.includes("/ws/2/release-group?")) return answer({ "release-groups": asked.includes("NOT primarytype:single") ? [] : [{ id: "single", title: "Creep", "primary-type": "Single" }] });
    return stub.fetcher(url, init);
  };
  const labels = async (raw) => {
    freshMusic();
    return (await music.tabs(query(raw), { fetch, signProxyUrl: signed })).map((tab) => `${tab.label} ${tab.score}`);
  };
  assert.deepEqual(await labels("beatles"), ["The Beatles (Artist) 1"]);
  assert.deepEqual(await labels("acdc"), ["AC/DC (Artist) 1"]);
  assert.deepEqual(await labels("creep"), []);
  assert.deepEqual(await labels("radiohead creep"), []);
});

test("music cards: the listener threshold, and Navidrome wins every field without a trace", async () => {
  freshMusic({ minListeners: "1000" });
  const quiet = musicStub({ users: { [RADIOHEAD]: 10, [OK_COMPUTER]: 10 } });
  assert.deepEqual(await music.tabs(query("ok computer"), { fetch: quiet.fetcher, signProxyUrl: signed }), []);
  freshMusic({ minListeners: "0" });
  const off = musicStub();
  assert.equal((await music.tabs(query("ok computer"), { fetch: off.fetcher, signProxyUrl: signed })).length, 1);
  assert.ok(!off.log.some((u) => u.startsWith("POST")), "a threshold of 0 never asks ListenBrainz");

  freshMusic({ minListeners: "1000", ...ND });
  const mb = musicStub({ users: { [OK_COMPUTER]: 10 }, lrc: "[00:01.00]from lrc.red" });
  const nd = navidromeStub();
  const ctx = { fetch: both(mb, nd), signProxyUrl: signed };
  const [album] = await music.tabs(query("ok computer"), ctx);
  assert.ok(album, "in the owner's library, so the threshold does not apply");
  assert.match(album.html, /Art Rock/);
  assert.match(album.html, /src="data:image\/jpeg;base64,/);
  assert.match(album.html, /Airbag/);
  const [song] = await music.tabs(query("creep song"), ctx);
  assert.match(song.html, /Grunge/);
  assert.match(song.html, /1993/);
  assert.match(song.html, /When you were here\nbefore/);
  for (const html of [album.html, song.html]) {
    assert.ok(!/nd\.example|\/rest\/|[?&]t=|s3cret|lrc\.red/.test(html), html);
  }
});

test("music cards: a busy MusicBrainz gives no music card and no error", async () => {
  freshMusic();
  const down = musicStub({ busy: true });
  assert.deepEqual(await music.tabs(query("radiohead"), { fetch: down.fetcher, signProxyUrl: signed }), []);
  resetMusicbrainzGate();
});

test("lyrics come from Navidrome, then lrc.red by ISRC, then lrclib", async () => {
  const track = { title: "Creep", artist: "Radiohead", album: "Pablo Honey", durationS: 239, isrc: "GBAYE9200070", nd: null };
  freshMusic();
  const lrc = musicStub({ lrc: "[ar:Radiohead]\n[ti:Creep]\n[00:19.76]When you were here before\n[00:24.59]\n[00:24.60]Couldn't look you in the eye" });
  assert.deepEqual(await findLyrics(track, lrc.fetcher), { text: "When you were here before\n\nCouldn't look you in the eye", source: "lrc.red" });
  assert.ok(lrc.log.includes("https://lrc.red/s/GBAYE9200070.lrc"));
  await findLyrics(track, lrc.fetcher);
  assert.equal(lrc.log.length, 1, "kept on disk");

  // Since 2026 lrc.red times each word as well.
  freshMusic();
  await musicState.disk.clear();
  const words = musicStub({ lrc: "[00:19.76]<00:19.76>When <00:20.11>you <00:20.33>were <00:21.90>\n[00:24.59]<00:24.59>Couldn't <00:25.03>look <3 <00:26.90>" });
  assert.equal((await findLyrics(track, words.fetcher)).text, "When you were\nCouldn't look <3", "no word times, and a \"<\" of the lyrics' own stays");

  freshMusic();
  await musicState.disk.clear();
  const lib = musicStub({ lrclib: "From lrclib" });
  assert.deepEqual(await findLyrics(track, lib.fetcher), { text: "From lrclib", source: "lrclib" });
  const asked = new URL(lib.log.find((u) => u.startsWith("https://lrclib.net/")));
  assert.equal(asked.searchParams.get("track_name"), "Creep");
  assert.equal(asked.searchParams.get("duration"), "239");

  freshMusic();
  assert.equal(await findLyrics({ ...track, isrc: "" }, musicStub().fetcher), null);

  freshMusic();
  await musicState.disk.clear();
  const flaky = async (url, init) => (String(url).startsWith("https://lrc.red/") ? new Response("", { status: 503 }) : musicStub().fetcher(url, init));
  assert.equal(await findLyrics({ ...track, title: "Flaky" }, flaky), null);
  const kept = await musicState.disk.get(`lyrics:${JSON.stringify([track.isrc, "radiohead", "flaky", "pablo honey", 239])}`);
  assert.ok(kept.freshUntil - Date.now() < 60 * 60 * 1000, "a failed lrc.red is retried soon, not a week of \"no lyrics\"");

  freshMusic(ND);
  const nd = navidromeStub();
  const [song] = (await ndSearch("creep", "track", nd.fetcher)).songs;
  assert.deepEqual(await findLyrics({ ...track, nd: song }, nd.fetcher), { text: "When you were here\nbefore", source: "navidrome" });
  assert.ok(!nd.log.some((u) => u.includes("lrc.red") || u.includes("lrclib")));
});

test("review fixes: namesakes, release ids, ISRC only for lyrics, clock rounding", async () => {
  // Two exact namesakes: the popular one shows even when the first is below the threshold.
  freshMusic({ minListeners: "1000" });
  const other = "11111111-2222-3333-4444-555555555555";
  const base = musicStub({ users: { [other]: 10, [RADIOHEAD]: 5000 } });
  const namesakes = async (url, init) => String(url).includes("/ws/2/artist?")
    ? new Response(JSON.stringify({ artists: [{ id: other, name: "Radiohead" }, { id: RADIOHEAD, name: "Radiohead" }] }))
    : base.fetcher(url, init);
  const [artist] = await music.tabs(query("radiohead"), { fetch: namesakes, signProxyUrl: signed });
  assert.equal(artist?.ref.id, RADIOHEAD);

  // Navidrome gives an album's release id; it pairs with the release group and never becomes one.
  freshMusic({ minListeners: "0", ...ND });
  const nd = navidromeStub();
  const ndRelease = async (url, init) => {
    const response = await nd.fetcher(url, init);
    if (!String(url).includes("/rest/search3")) return response;
    const body = await response.json();
    body["subsonic-response"].searchResult3.album[0].musicBrainzId = "rel-1";
    return new Response(JSON.stringify(body));
  };
  const mb = musicStub();
  const [album] = await music.tabs(query("ok computer"), { fetch: both(mb, { fetcher: ndRelease }), signProxyUrl: signed });
  assert.match(album.html, new RegExp(`release-group/${OK_COMPUTER}`));
  assert.doesNotMatch(album.html, /release-group\/rel-1/);

  // No ISRC in the search and lyrics off: no extra lookup for one.
  freshMusic({ showLyrics: "false" });
  const noIsrc = musicStub();
  const stripped = async (url, init) => {
    const response = await noIsrc.fetcher(url, init);
    if (!String(url).includes("/ws/2/recording?")) return response;
    const body = await response.json();
    delete body.recordings[0].isrcs;
    return new Response(JSON.stringify(body));
  };
  await music.tabs(query("music creep"), { fetch: stripped, signProxyUrl: signed });
  assert.equal(noIsrc.log.filter((u) => u.includes("/ws/2/recording/")).length, 1, "one details lookup, no separate ISRC one");

  assert.match(renderAlbum({ mbid: "", title: "x", artist: "", year: "", genres: [], cover: "", tracks: [{ title: "t", lengthMs: 239800 }], labels: [], credits: { roles: [], performers: [] }, summary: null, links: [] }), /4:00/);
});

test("review fixes: Navidrome failures are retried soon, answers stay in this process, a new account starts fresh", async () => {
  freshMusic(ND);
  assert.equal(await ndCover("al-9", navidromeStub({ mode: "down" }).fetcher), "");
  const kept = await musicState.covers.get(`nd:${musicState.navidromeGeneration}:cover:al-9`);
  assert.ok(kept.freshUntil - Date.now() <= 60_000, "a failed cover is kept a minute (error), not a day");

  const namespaces = [];
  const useCache = (ns, ttl) => {
    namespaces.push(ns);
    return createStore(null, ns, ttl);
  };
  initMusic(useCache);
  assert.ok(!namespaces.some((ns) => ns.includes("navidrome")), "Navidrome answers never go to degoog's (maybe shared) cache");

  // degoog's "clear cache" (the marker goes) drops library answers too: edited tags show without a restart.
  const degoog = createStore(null, "ext:kaos-machine:music-nd", 60_000);
  initMusic(() => degoog);
  configureMusic(ND);
  await musicState.memory.set("k", "old");
  assert.equal(await musicState.memory.get("k"), "old");
  await degoog.clear();
  assert.equal(await musicState.memory.get("k"), null);
  let finish;
  const racing = cachedIn(musicState.memory, "r", () => new Promise((resolve) => { finish = resolve; }), { hit: 60_000, miss: 60_000, error: 0 });
  await sleep(0);
  await degoog.clear();
  finish("before the clear");
  assert.equal(await racing, "before the clear");
  assert.equal(await cachedIn(musicState.memory, "r", async () => "after", { hit: 60_000, miss: 60_000, error: 0 }), "after", "a write crossing the clear is dropped");

  freshMusic(ND);
  const first = navidromeStub();
  await ndSearch("radiohead", "plain", first.fetcher);
  configureMusic({ ...ND, navidromeUser: "someone-else" });
  const second = navidromeStub();
  await ndSearch("radiohead", "plain", second.fetcher);
  assert.equal(new URL(second.log[0]).searchParams.get("u"), "someone-else");
});

test("Navidrome covers stay in memory for a day at most, and only the last few", async () => {
  const degoog = createStore(null, "ext:kaos-machine:music-covers", 60_000);
  freshMusic();
  initMusic(() => degoog);
  configureMusic(ND);
  const { fetcher } = navidromeStub();
  for (let i = 0; i < 40; i++) await ndCover(`al-${i}`, fetcher);
  const entry = (i) => musicState.covers.get(`nd:${musicState.navidromeGeneration}:cover:al-${i}`);
  assert.equal(await entry(0), null, "a cover can be megabytes: the oldest went");
  const last = await entry(39);
  assert.ok(last.freshUntil - Date.now() <= 24 * 3600_000 && last.staleUntil === undefined, "no week as a stand-in");
  await degoog.clear();
  assert.equal(await entry(39), null, "degoog's clear cache empties them too");
  await ndCover("al-39", fetcher);
  configureMusic({ ...ND, navidromeUser: "someone-else" });
  assert.equal(await musicState.covers.get(`nd:${musicState.navidromeGeneration - 1}:cover:al-39`), null, "another account: its covers go");
});

test("review fixes: a clear whose file removal fails stays pending and is tried again", async () => {
  const marker = createStore(null, "ext:kaos-machine:music-fail", 60_000);
  let fail = true;
  let removals = 0;
  const remove = async () => {
    removals++;
    if (fail) throw new Error("read-only disk");
  };
  const store = createDiskStore("music-fail", marker, { remove });
  await store.set("k", "v", 60_000);
  await marker.clear();
  assert.equal(await store.get("k"), null, "cleared in this process even when the file could not go");
  assert.equal(await marker.get(MARKER_KEY), null, "the marker stays away until the file is gone");
  fail = false;
  await store.get("k");
  assert.equal(removals, 2, "the removal is tried again on the next lookup");
  assert.ok(await marker.get(MARKER_KEY));
});

test("review fixes: a Navidrome album id beats a title match on an earlier namesake", async () => {
  freshMusic({ minListeners: "0", ...ND });
  const nd = navidromeStub();
  const ndRelease = async (url, init) => {
    const response = await nd.fetcher(url, init);
    if (!String(url).includes("/rest/search3")) return response;
    const body = await response.json();
    body["subsonic-response"].searchResult3.album[0].musicBrainzId = "rel-2";
    return new Response(JSON.stringify(body));
  };
  const second = "22222222-3333-4444-5555-666666666666";
  const base = musicStub();
  const groups = async (url, init) => String(url).includes("/ws/2/release-group?")
    ? new Response(JSON.stringify({ "release-groups": [
      { id: OK_COMPUTER, title: "OK Computer", "artist-credit": [{ name: "Radiohead" }], releases: [{ id: "rel-1", status: "Official" }] },
      { id: second, title: "OK Computer", "artist-credit": [{ name: "Radiohead" }], releases: [{ id: "rel-2", status: "Official" }] },
    ] }))
    : base.fetcher(url, init);
  const [album] = await music.tabs(query("ok computer"), { fetch: both({ fetcher: groups }, { fetcher: ndRelease }), signProxyUrl: signed });
  assert.equal(album.ref.id, second);
});

test("the most played songs need the owner's ListenBrainz token, which goes nowhere else", async () => {
  const card = async (settings) => {
    freshMusic({ minListeners: "0", ...settings });
    const { fetcher } = musicStub();
    const sent = [];
    const others = [];
    const asking = wantingToken(fetcher, sent);
    const fetch = (url, init) => {
      if (!String(url).includes("/top-recordings-for-artist/")) others.push(init?.headers?.Authorization);
      return asking(url, init);
    };
    const tabs = await music.tabs(query("radiohead"), { fetch, signProxyUrl: signed });
    assert.ok(others.length && others.every((token) => token === undefined), "only the address that asks for it gets the token");
    return { html: tabs.find((tab) => tab.ref.type === "artist").html, sent };
  };
  const without = await card({});
  assert.doesNotMatch(without.html, /music\.popular/);
  assert.deepEqual(without.sent, [undefined]);
  const token = await card({ listenbrainzToken: " lb-token " });
  assert.match(token.html, /music\.popular[\s\S]*Karma Police/);
  assert.deepEqual(token.sent, ["Token lb-token"]);
  assert.doesNotMatch(token.html, /lb-token/);
});

test("a new ListenBrainz token is used at once, not after the refusal's ten minutes", async () => {
  freshMusic();
  const fetcher = wantingToken(musicStub().fetcher);
  assert.deepEqual(await topRecordings(RADIOHEAD, fetcher), []);
  configureMusic({ listenbrainzToken: "lb-token" });
  assert.equal((await topRecordings(RADIOHEAD, fetcher)).length, 2);
  for (const unusable of ["lb\ntoken", "lb-tokğn", 5]) {
    configureMusic({ listenbrainzToken: unusable });
    assert.equal(musicState.listenbrainzToken, "", "a header cannot carry it");
  }
  configureMusic({});
});

test("what ListenBrainz answered is kept per token, also over a restart, without the token itself", async () => {
  freshMusic();
  const stored = new Map();
  musicState.disk = { get: async (key) => stored.get(key) ?? null, set: async (key, value) => void stored.set(key, value) };
  const sent = [];
  const fetcher = wantingToken(musicStub().fetcher, sent);
  for (const [token, songs] of [["wrong", 0], ["lb-token", 2], ["wrong", 0], ["lb-token", 2]]) {
    configureMusic({ listenbrainzToken: token });
    assert.equal((await topRecordings(RADIOHEAD, fetcher)).length, songs, token);
  }
  assert.deepEqual(sent, ["Token wrong", "Token lb-token"]);
  assert.doesNotMatch([...stored.keys()].join(), /wrong|lb-token/);
  configureMusic({});
});

test("the most played songs of an artist with thousands of recordings", async () => {
  freshMusic();
  // As ListenBrainz answers for The Beatles: 10,268 rows, 6.6 MB.
  const rows = Array.from({ length: 10_268 }, (_, i) => ({ recording_mbid: `r${i}`, recording_name: `Song ${i}`, total_listen_count: 20_000 - i, release_name: "x".repeat(550) }));
  const top = await topRecordings(RADIOHEAD, async () => new Response(JSON.stringify(rows)));
  assert.deepEqual(top.map(({ title }) => title), ["Song 0", "Song 1", "Song 2", "Song 3", "Song 4"]);
});

test("review fixes: a listener count that vanished between check and load is asked for, not guessed", async () => {
  freshMusic();
  const id = RADIOHEAD;
  const lb = musicStub({ users: { [id]: 5000 } });
  await musicState.disk.set(`lb:artist:${id}`, { value: 5000, freshUntil: Date.now() + 60_000, staleUntil: Date.now() + 60_000 }, 60_000);
  const get = musicState.disk.get.bind(musicState.disk);
  let reads = 0;
  musicState.disk.get = async (key) => (key === `lb:artist:${id}` && ++reads === 2 ? null : get(key));
  const counts = await listeners("artist", [id], lb.fetcher);
  musicState.disk.get = get;
  assert.equal(counts[id], 5000);
  assert.ok(lb.log.some((u) => u.includes("/popularity/artist")));
});

test("music details: credits, members, origin, links, every genre and the Wikipedia summary", async () => {
  freshMusic({ minListeners: "0" });
  const stub = musicStub();
  const tabs = await music.tabs(query("radiohead"), { fetch: stub.fetcher, signProxyUrl: signed });
  const artist = tabs.find((tab) => tab.ref.type === "artist");
  assert.match(artist.html, /Abingdon, United Kingdom/);
  assert.match(artist.html, /Thom Yorke/);
  assert.match(artist.html, /href="https:\/\/www\.radiohead\.com\/" target="_blank" rel="noopener">{{ t:plugin-media\.music\.website }}<\/a>/);
  assert.match(artist.html, /Radiohead summary\./);
  assert.match(artist.html, /href="https:\/\/en\.wikipedia\.org\/wiki\/Radiohead"/);
  assert.match(artist.html, /alternative rock, art rock, rock, electronic/, "the full list sits below the first three");

  freshMusic({ minListeners: "0" });
  const [album] = await music.tabs(query("ok computer"), { fetch: musicStub().fetcher, signProxyUrl: signed });
  assert.match(album.html, /Parlophone · NODATA 02/);
  assert.match(album.html, /Nigel Godrich/);
  assert.equal(album.html.match(/Nigel Godrich/g).length, 1, "a producer of two tracks is listed once");
  assert.match(album.html, /Jonny Greenwood<\/span> guitar|Jonny Greenwood.*guitar/);
  assert.match(album.html, /Stanley Donwood/);
  assert.match(album.html, /OK Computer summary\./);

  freshMusic({ showLyrics: "false" });
  const [song] = await music.tabs(query("music creep"), { fetch: musicStub().fetcher, signProxyUrl: signed });
  assert.match(song.html, /Sean Slade/);
  assert.match(song.html, /alternative rock/, "the album's genres stand in");
});

test("music details: a slow MusicBrainz leaves the card without them, not without the card", { timeout: 15_000 }, async () => {
  freshMusic({ minListeners: "0" });
  const stub = musicStub();
  const slow = async (url, init) => (String(url).includes(`/ws/2/artist/${RADIOHEAD}`) ? new Promise(() => {}) : stub.fetcher(url, init));
  const tabs = await music.tabs(query("radiohead"), { fetch: slow, signProxyUrl: signed });
  assert.ok(tabs.some((tab) => tab.ref.type === "artist"));
});

test("music: a failed artist search still leaves the album card", async () => {
  freshMusic({ minListeners: "0" });
  const stub = musicStub();
  const artistDown = async (url, init) => (String(url).includes("/ws/2/artist?") ? new Response("no", { status: 500 }) : stub.fetcher(url, init));
  const tabs = await music.tabs(query("ok computer"), { fetch: artistDown, signProxyUrl: signed });
  assert.ok(tabs.some((tab) => tab.ref.type === "album"));
});

test("song search: the most listened-to artist among the singles, then their earliest studio take", async () => {
  const DOORS = "doors-id";
  const rec = (id, artist, arid, date, primary = "Album") => ({
    id, title: "Roadhouse Blues", "first-release-date": date, "artist-credit": [{ name: artist, artist: { id: arid } }],
    releases: [{ title: "x", status: "Official", "release-group": { id: `rg-${id}`, "primary-type": primary } }],
  });
  const make = ({ singles, own, wide, artists = {}, recs = {} }) => {
    const log = [];
    const fetcher = async (url, init = {}) => {
      const u = String(url);
      log.push(u);
      if (u.includes("/ws/2/recording?")) {
        const q = new URL(u).searchParams.get("query");
        const list = q.includes("primarytype:single") ? singles : q.includes("arid:") ? own : wide;
        return new Response(JSON.stringify({ recordings: list }));
      }
      const pop = /popularity\/(artist|recording)$/.exec(u);
      if (pop) {
        const map = pop[1] === "artist" ? artists : recs;
        return new Response(JSON.stringify(JSON.parse(init.body)[`${pop[1]}_mbids`].map((id) => ({ [`${pop[1]}_mbid`]: id, total_user_count: map[id] ?? 0 }))));
      }
      return new Response("", { status: 404 });
    };
    return { fetcher, log };
  };
  freshMusic({ showLyrics: "false" });
  const a = make({
    singles: [rec("quo", "Status Quo", "quo-id", "1972", "Single"), rec("single70", "The Doors", DOORS, "1970", "Single")],
    own: [rec("live-ish-1972", "The Doors", DOORS, "1972"), rec("album70", "The Doors", DOORS, "1970-02-20"), rec("single70", "The Doors", DOORS, "1970", "Single")],
    wide: [], artists: { [DOORS]: 90000, "quo-id": 5000 }, recs: { album70: 9000, single70: 300 },
  });
  const [song] = await music.tabs(query("music roadhouse blues"), { fetch: a.fetcher, signProxyUrl: signed });
  assert.equal(song.ref.id, "album70", "the 1970 album take beats the 1970 single edit and the 1972 one");

  freshMusic({ showLyrics: "false" });
  await musicState.disk.clear();
  const d = make({
    singles: [rec("s", "The Doors", DOORS, "1970-02-20", "Single")],
    own: [rec("late", "The Doors", DOORS, "1970-12-01"), rec("edit", "The Doors", DOORS, "1970-02-20", "Single"), rec("lp", "The Doors", DOORS, "1970-02-20")],
    wide: [], artists: { [DOORS]: 1 }, recs: { late: 99999, edit: 5000, lp: 10 },
  });
  const [take] = await music.tabs(query("music roadhouse blues"), { fetch: d.fetcher, signProxyUrl: signed });
  assert.equal(take.ref.id, "lp", "the date beats listeners, and the album take beats a more listened-to single edit of that day");

  freshMusic({ showLyrics: "false" });
  await musicState.disk.clear();
  const e = make({
    singles: [rec("s", "The Doors", DOORS, "1970", "Single")],
    own: [rec("feb", "The Doors", DOORS, "1970-02-20"), rec("yearOnly", "The Doors", DOORS, "1970"), rec("dec", "The Doors", DOORS, "1970-12-01")],
    wide: [], artists: { [DOORS]: 1 }, recs: { feb: 1, yearOnly: 2, dec: 3 },
  });
  const [mixed] = await music.tabs(query("music roadhouse blues"), { fetch: e.fetcher, signProxyUrl: signed });
  assert.equal(mixed.ref.id, "feb", "mixed precision: the known earliest day, whatever the order or listeners");
  assert.ok(a.log.some((u) => u.includes(encodeURIComponent(`arid:${DOORS}`))));

  freshMusic({ showLyrics: "false" });
  const b = make({ singles: [], own: [], wide: [rec("only", "Someone", "s-id", "2001")] });
  const [fallback] = await music.tabs(query("music roadhouse blues"), { fetch: b.fetcher, signProxyUrl: signed });
  assert.equal(fallback.ref.id, "only", "no single: MusicBrainz's own top hits");

  freshMusic({ showLyrics: "false" });
  await musicState.disk.clear();
  const c = make({ singles: [], own: [], wide: [rec("cover", "Someone", "s-id", "2001"), rec("hit", "The Doors", DOORS, "1970")], recs: { cover: 3, hit: 9000 } });
  const busy = async (url, init) => (new URL(String(url)).searchParams.get("query")?.includes("primarytype:single") ? new Response("busy", { status: 503 }) : c.fetcher(url, init));
  const [got] = await music.tabs(query("music roadhouse blues"), { fetch: busy, signProxyUrl: signed });
  assert.equal(got.ref.id, "hit", "a busy singles search: the most listened-to of the plain hits, not the first cover");
});

test("song card: the album is the earliest own release, not a later compilation", async () => {
  freshMusic({ showLyrics: "false" });
  await musicState.disk.clear();
  const releases = [
    { title: "Pop Classics", status: "Official", date: "1990", "release-group": { id: "rg-comp", "secondary-types": ["Compilation"] } },
    { title: "Greatest Hits", status: "Official", date: "1981", "release-group": { id: "rg-gh", "secondary-types": ["Compilation"] } },
    { title: "A Night at the Opera", status: "Official", date: "1975-11-21", "release-group": { id: "rg-opera" } },
  ];
  const fetcher = async (url) => String(url).includes("/ws/2/recording?")
    ? new Response(JSON.stringify({ recordings: [{ id: "bo", title: "Bohemian Rhapsody", "artist-credit": [{ name: "Queen" }], releases }] }))
    : new Response("", { status: 404 });
  const [song] = await music.tabs(query("music bohemian rhapsody"), { fetch: fetcher, signProxyUrl: signed });
  assert.match(song.html, /A Night at the Opera/);
  assert.match(song.html, /release-group%2Frg-opera/);
});

test("review fixes: summaries without spaces keep their text, an oversized Navidrome cover is asked for smaller", async () => {
  freshMusic();
  const long = "长".repeat(700);
  const qid = "Q1";
  const fetcher = async (url) => {
    const u = String(url);
    if (isWikidata(u)) return new Response(JSON.stringify({ entities: { Q1: { sitelinks: { enwiki: { title: "X" } } } } }));
    return new Response(JSON.stringify({ type: "standard", extract: long, content_urls: { desktop: { page: "https://en.wikipedia.org/wiki/X" } } }));
  };
  const summary = await wikiSummary(qid, "en", fetcher);
  assert.equal(summary.text.length, 601);

  freshMusic(ND);
  const sizes = [];
  const covers = async (url) => {
    const size = new URL(String(url)).searchParams.get("size");
    sizes.push(size);
    const bytes = size ? 1000 : 3 * 1024 * 1024;
    return new Response(new Uint8Array(bytes), { headers: { "content-type": "image/jpeg" } });
  };
  assert.match(await ndCover("al-big", covers), /^data:image\/jpeg/);
  assert.deepEqual(sizes, [null, "1200"]);
});

test("review fixes: a slow artist lookup leaves the song card on the singles", { timeout: 15_000 }, async () => {
  freshMusic({ showLyrics: "false" });
  await musicState.disk.clear();
  const single = { id: "s", title: "Roadhouse Blues", "first-release-date": "1970", "artist-credit": [{ name: "The Doors", artist: { id: "d" } }], releases: [] };
  const fetcher = async (url, init = {}) => {
    const u = String(url);
    if (u.includes("/ws/2/recording?")) {
      const q = new URL(u).searchParams.get("query");
      return q.includes("arid:") ? new Promise(() => {}) : new Response(JSON.stringify({ recordings: [single] }));
    }
    if (u.includes("/popularity/")) return new Response("[]");
    return new Response("", { status: 404 });
  };
  const [song] = await music.tabs(query("music roadhouse blues"), { fetch: fetcher, signProxyUrl: signed });
  assert.equal(song?.ref.id, "s");
});

test("review fixes: a stalled listener lookup after the wide search still gives the card", { timeout: 15_000 }, async () => {
  freshMusic({ showLyrics: "false" });
  await musicState.disk.clear();
  const wide = [
    { id: "w1", title: "Some Song", "first-release-date": "1999", "artist-credit": [{ name: "A" }], releases: [] },
    { id: "w2", title: "Some Song", "first-release-date": "1990", "artist-credit": [{ name: "B" }], releases: [] },
  ];
  const fetcher = async (url) => {
    const u = String(url);
    if (u.includes("/ws/2/recording?")) {
      const q = new URL(u).searchParams.get("query");
      return new Response(JSON.stringify({ recordings: q.includes("primarytype:single") ? [] : wide }));
    }
    if (u.includes("/popularity/recording")) return new Promise(() => {});
    return new Response("", { status: 404 });
  };
  const [song] = await music.tabs(query("music some song"), { fetch: fetcher, signProxyUrl: signed });
  assert.equal(song?.ref.id, "w2", "no counts in time: the earliest");
});

test("owner's albums: details from Navidrome's release id when the search fails, credits that differ in form still pair", async () => {
  freshMusic({ minListeners: "0", ...ND });
  await musicState.disk.clear();
  const nd = navidromeStub();
  const ndAlbum = (artist, mbid) => async (url, init) => {
    const response = await nd.fetcher(url, init);
    if (!String(url).includes("/rest/search3")) return response;
    const body = await response.json();
    Object.assign(body["subsonic-response"].searchResult3.album[0], { artist, musicBrainzId: mbid });
    return new Response(JSON.stringify(body));
  };
  const mb = musicStub();
  const searchDown = async (url, init) => (/\/ws\/2\/(artist|release-group)\?/.test(String(url)) ? new Response("busy", { status: 500 }) : mb.fetcher(url, init));
  const [album] = (await music.tabs(query("ok computer"), { fetch: both({ fetcher: searchDown }, { fetcher: ndAlbum("Radiohead", "rel-1") }), signProxyUrl: signed }))
    .filter((tab) => tab.ref.type === "album");
  assert.match(album.html, /Parlophone · NODATA 02/, "the owner's release gave the label");
  assert.match(album.html, /Nigel Godrich/);

  freshMusic({ minListeners: "0", ...ND });
  await musicState.disk.clear();
  const [paired] = (await music.tabs(query("ok computer"), { fetch: both(musicStub(), { fetcher: ndAlbum("Radiohead; Someone", "") }), signProxyUrl: signed }))
    .filter((tab) => tab.ref.type === "album");
  assert.equal(paired.ref.id, OK_COMPUTER, "\"Radiohead; Someone\" pairs with \"Radiohead\"");
});

test("artist and album in one query: every split in one MusicBrainz request, only when nothing matched by name", async () => {
  freshMusic({ minListeners: "0" });
  await musicState.disk.clear();
  const stub = musicStub();
  const tabs = await music.tabs(query("radiohead ok computer"), { fetch: stub.fetcher, signProxyUrl: signed });
  const album = tabs.find((tab) => tab.ref.type === "album");
  assert.equal(album?.ref.id, OK_COMPUTER);
  const splits = stub.log.filter((u) => u.includes("/ws/2/release-group?") && decodeURIComponent(u).includes(" OR "));
  assert.equal(splits.length, 1);
  assert.match(decodeURIComponent(splits[0]).replaceAll("+", " "), /artist:"radiohead" AND releasegroup:"ok computer"\) OR \(releasegroup:"radiohead" AND artist:"ok computer"\) OR \(artist:"radiohead ok" AND releasegroup:"computer"/);

  freshMusic({ minListeners: "0" });
  await musicState.disk.clear();
  const named = musicStub();
  await music.tabs(query("ok computer"), { fetch: named.fetcher, signProxyUrl: signed });
  assert.ok(!named.log.some((u) => u.includes("/ws/2/release-group?") && decodeURIComponent(u).includes(" OR ")), "an album found by name asks nothing more");

  freshMusic({ minListeners: "0" });
  await musicState.disk.clear();
  const reversed = await music.tabs(query("ok computer radiohead album"), { fetch: musicStub().fetcher, signProxyUrl: signed });
  assert.equal(reversed.find((tab) => tab.ref.type === "album")?.ref.id, OK_COMPUTER, "album first, then artist, with the album word");
});

test("listener counts ListenBrainz leaves out are not kept for a month", async () => {
  freshMusic();
  await musicState.disk.clear();
  const known = "11111111-0000-0000-0000-000000000001";
  const gap = "11111111-0000-0000-0000-000000000002";
  const empty = "11111111-0000-0000-0000-000000000003";
  const stub = musicStub({ users: { [known]: 5 } });
  const lb = async (url, init) => {
    if (!String(url).includes("/popularity/")) return stub.fetcher(url, init);
    return new Response(JSON.stringify([{ release_group_mbid: known, total_user_count: 5 }, { release_group_mbid: empty, total_user_count: null }]));
  };
  assert.deepEqual(await listeners("release_group", [known, gap, empty], lb), { [known]: 5, [gap]: 0, [empty]: 0 });
  const day = 24 * 60 * 60 * 1000;
  const entry = (id) => musicState.disk.get(`lb:release_group:${id}`);
  assert.ok((await entry(known)).freshUntil - Date.now() > 20 * day, "a real count stays for weeks");
  for (const id of [gap, empty]) assert.ok((await entry(id)).freshUntil - Date.now() <= day, "an unknown count is asked again within a day");
});

test("a ListenBrainz that does not answer hides no well-known artist or album: Wikidata stands in", async () => {
  const id = (digit) => `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`;
  // MusicBrainz lists an obscure namesake first.
  const [obscure, QUEEN, obscureAlbum, ALBUM] = ["1", "2", "3", "4"].map(id);
  const wiki = wikidataStub({ labels: { queen: ["Q1", "Q2"] }, items: {
    Q1: { claims: { P434: [claim(obscure)] }, labels: { en: { value: "Queen" } }, sitelinks: sitelinks(2) },
    Q2: { claims: { P434: [claim(QUEEN)] }, labels: { en: { value: "Queen" } }, sitelinks: sitelinks(150) },
  } });
  const cards = async (listenBrainz, ms, { cached = {}, busy = false, wikidataMs = 50 } = {}) => {
    freshMusic({ minListeners: "1000" });
    await musicState.disk.clear();
    for (const [key, value] of Object.entries(cached)) await musicState.disk.set(key, { value, freshUntil: Date.now() + 60_000 }, 60_000);
    forgetHostFailures();
    const fetch = async (url, init) => {
      const u = String(url);
      const json = (body) => new Response(JSON.stringify(body));
      if (busy && u.startsWith("https://musicbrainz.org/")) return new Response("busy", { status: 503 });
      if (isWikidata(u)) await sleep(wikidataMs);
      if (isWikidata(u) && new URL(u).searchParams.get("action") !== "query") return wiki(u);
      if (isWikidata(u)) return json({ query: { search: u.includes(ALBUM) ? [{ title: "Q3" }] : [] } });
      if (u.includes("/ws/2/artist?")) return json({ artists: [obscure, QUEEN].map((mbid) => ({ id: mbid, name: "Queen" })) });
      if (u.includes("/ws/2/release-group?")) {
        return json({ "release-groups": [obscureAlbum, ALBUM].map((mbid) => ({ id: mbid, title: "Queen", "artist-credit": [{ name: "Queen", artist: { id: QUEEN } }] })) });
      }
      if (u.endsWith("/popularity/artist") || u.endsWith("/popularity/release-group")) return listenBrainz(Object.entries(JSON.parse(init.body))[0]);
      return new Response("", { status: 404 });
    };
    return (await music.tabs(query("queen"), { fetch, signProxyUrl: signed }, undefined, ms)).map((tab) => tab.ref.id);
  };
  const counts = (users) => ([key, mbids]) => new Response(JSON.stringify(mbids.filter((mbid) => mbid in users).map((mbid) => ({ [key.slice(0, -1)]: mbid, total_user_count: users[mbid] }))));

  const down = () => new Response("", { status: 500 });
  assert.deepEqual(await cards(down), [QUEEN, ALBUM], "down");
  const waiting = [];
  assert.deepEqual(await cards(() => new Promise((resolve) => waiting.push(resolve)), 1000), [QUEEN, ALBUM], "too slow");
  for (const answer of waiting) answer(new Response("[]"));

  assert.deepEqual(await cards(counts({ [obscure]: 3, [QUEEN]: 10, [obscureAlbum]: 0, [ALBUM]: 10 })), [], "few listeners is an answer: the threshold holds");
  assert.deepEqual(await cards(counts({})), [], "so is an MBID it leaves out");
  assert.deepEqual(await cards(counts({ [QUEEN]: 398012, [ALBUM]: 5000 })), [QUEEN, ALBUM]);

  const few = { [obscure]: 3, [QUEEN]: 10, [obscureAlbum]: 0, [ALBUM]: 10 };
  assert.deepEqual(await cards(down, undefined, { cached: { [`lb:artist:${QUEEN}`]: 10, [`lb:release_group:${ALBUM}`]: 10 } }), [], "a count known from before still holds");
  const slowly = async (request) => (await sleep(1300), counts(few)(request));
  assert.deepEqual(await cards(slowly, 2000, { wikidataMs: 300 }), [], "so does one that came while Wikidata was asked");
  assert.deepEqual(await cards(counts(few), undefined, { busy: true }), [], "an artist only Wikidata could name needs the listeners too");
  assert.deepEqual(await cards(down, undefined, { busy: true }), [QUEEN], "unless ListenBrainz is silent as well");
});

test("genres: every one in a line beside the cover, none in the top line, no drawer", () => {
  const html = renderAlbum({ mbid: "", title: "Red", artist: "King Crimson", year: "1974", genres: ["progressive rock", "art rock", "jazz rock", "hard rock"],
    cover: "", tracks: [], labels: [], credits: { roles: [], performers: [] }, summary: null, links: [] });
  assert.match(html, /music\.genres[^]*progressive rock, art rock, jazz rock, hard rock/);
  assert.doesNotMatch(html.split("media-title")[0], /progressive rock/, "not in the top line");
  assert.doesNotMatch(html, /<details/, "not a drawer");
});

test("the summary comes through Wikidata's MBID link, without waiting for MusicBrainz's lookup", { timeout: 15_000 }, async () => {
  freshMusic({ minListeners: "0" });
  await musicState.disk.clear();
  const stub = musicStub();
  const searches = [];
  const fetcher = async (url, init) => {
    const u = String(url);
    if (u.includes(`/ws/2/release-group/${OK_COMPUTER}`)) return new Promise(() => {});
    if (u.includes("wikidata.org/w/api.php") && new URL(u).searchParams.get("list") === "search") {
      searches.push(new URL(u).searchParams.get("srsearch"));
      return new Response(JSON.stringify({ query: { search: [{ title: "Q213417" }] } }));
    }
    return stub.fetcher(url, init);
  };
  const album = (await music.tabs(query("ok computer"), { fetch: fetcher, signProxyUrl: signed })).find((tab) => tab.ref.type === "album");
  assert.deepEqual(searches, [`haswbstatement:P436=${OK_COMPUTER}`]);
  assert.match(album.html, /OK Computer summary\./, "the summary is there though MusicBrainz's group lookup never answered");

  assert.equal(await wikidataOf("P436", "x OR haswbstatement:P31=Q5"), null, "only a real MBID reaches the search");
});

test("an update starts with an empty cache: the disk store drops another release's file", async () => {
  const marker = createStore(null, "ext:kaos-machine:music-version", 60_000);
  const old = createDiskStore("music-version", marker, { version: "1.0.0" });
  await old.set("k", "v", 60_000);
  await old.flush();
  assert.equal(await createDiskStore("music-version", marker, { version: "1.0.0" }).get("k"), "v", "the same release keeps it");
  assert.equal(await createDiskStore("music-version", marker, { version: "1.0.1" }).get("k"), null, "a new release starts empty");

  const namespaces = [];
  initMusic((ns, ttl) => {
    namespaces.push(ns);
    return createStore(null, ns, ttl);
  });
  assert.ok(namespaces.length && namespaces.every((ns) => /@\d+\.\d+\.\d+$/.test(ns)), "degoog's cache namespaces carry the release");
});

test("links: the title opens Wikipedia, the site stays beside the cover, MusicBrainz/ListenBrainz and stores are plain logos bottom right", () => {
  const mbid = "9efff43b-3b29-4082-824e-bc82f646f93d";
  const view = { mbid, name: "The Doors", genres: [], country: "", begin: "", end: "", image: "", popular: [], origin: "", members: [],
    summary: { text: "x", url: "https://en.wikipedia.org/wiki/The_Doors" },
    links: [{ type: "official homepage", url: "https://thedoors.com" }, { type: "bandcamp", url: "https://doors.bandcamp.com" }, { type: "allmusic", url: "https://allmusic.com/a" }] };
  const html = renderArtist(view);
  const [hero] = html.split('class="media-hero-text"')[1].split("</div></div>");
  assert.match(hero, /href="https:\/\/en\.wikipedia\.org\/wiki\/The_Doors"[^>]*class="media-title-link"/, "the title is the Wikipedia link");
  assert.match(hero, /thedoors\.com/);
  assert.doesNotMatch(hero, />Wikipedia<|ListenBrainz|MusicBrainz|bandcamp|allmusic/, "only the site beside the cover");
  const row = html.slice(html.indexOf("media-links"));
  assert.match(row, /musicbrainz\.org\/artist\/9efff43b[^]*aria-label="MusicBrainz"[^]*<svg[^]*listenbrainz\.org\/artist\/9efff43b[^]*aria-label="ListenBrainz"[^]*<svg/, "MusicBrainz, then ListenBrainz, as logos");
  assert.match(row, /doors\.bandcamp\.com[^]*<svg[^]*fill="currentColor"/, "a logo in the text colour");
  assert.match(row, /media-icon--text[^>]*>AllMusic</, "no logo: its name");
  assert.doesNotMatch(row, /thedoors\.com/, "the site stays beside the cover only");
  assert.match(renderArtist({ ...view, summary: null }), /href="https:\/\/musicbrainz\.org\/artist\/9efff43b[^"]*"[^>]*class="media-title-link"/, "no summary: MusicBrainz");
});

test("members: one row per person, stints merged; genres clamp to two lines", async () => {
  const html = renderArtist({ mbid: "", name: "King Crimson", genres: ["a", "b"], country: "", begin: "", end: "", image: "", popular: [], origin: "", links: [], summary: null,
    members: [{ name: "Ian McDonald", begin: "1968", end: "1969" }] });
  assert.match(html, /media-line--clamp" title="a, b"/);

  freshMusic();
  await musicState.disk.clear();
  const stint = (id, name, begin, end) => ({ type: "member of band", direction: "backward", artist: { id, name }, begin, end });
  const fetcher = async () => new Response(JSON.stringify({ relations: [
    stint("i", "Ian McDonald", "1968", "1969"), stint("i", "Ian McDonald", "1968", "1969"), stint("r", "Robert Fripp", "1968", "1974"),
    stint("i", "Ian McDonald", "1974", "1974"), stint("r", "Robert Fripp", "1981", null),
  ] }));
  const details = await artistDetails("11111111-2222-3333-4444-555555555555", fetcher);
  assert.deepEqual(details.members, [{ name: "Ian McDonald", begin: "1968", end: "1974" }, { name: "Robert Fripp", begin: "1968", end: "" }]);
});

/** Wikidata's search and entities by id: `labels` maps a search to its hits, `items` an id to its entity. */
const wikidataStub = ({ labels = {}, items = {} }) => async (url) => {
  const params = new URL(String(url)).searchParams;
  if (params.get("action") === "wbsearchentities") {
    return new Response(JSON.stringify({ search: (labels[params.get("search")] ?? []).map((id) => ({ id, match: { text: params.get("search") } })) }));
  }
  if (params.get("action") === "wbgetentities") {
    return new Response(JSON.stringify({ entities: Object.fromEntries(params.get("ids").split("|").map((id) => [id, items[id] ?? {}])) }));
  }
  return new Response("", { status: 404 });
};
const claim = (value) => ({ mainsnak: { datavalue: { value } } });
const sitelinks = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`w${i}wiki`, { title: "x" }]));

test("song search: Wikidata's best-known song names the original artist, though covers fill MusicBrainz's singles", async () => {
  const LENNON = "4d5447d7-c61c-4120-ba1b-d7f471d385b9";
  const rec = (id, artist, arid, date) => ({
    id, title: "Imagine", "first-release-date": date, "artist-credit": [{ name: artist, artist: { id: arid } }],
    releases: [{ title: "x", status: "Official", "release-group": { id: `rg-${id}`, "primary-type": "Album" } }],
  });
  const wiki = wikidataStub({
    labels: { imagine: ["Q2", "Q1"] },
    items: {
      Q1: { claims: { P31: [claim({ id: "Q7366" })], P175: [claim({ id: "Q1203" })] }, sitelinks: sitelinks(51) },
      Q2: { claims: { P31: [claim({ id: "Q134556" })], P175: [claim({ id: "Q151892" })] }, sitelinks: sitelinks(14) },
      Q1203: { claims: { P434: [claim(LENNON)] }, labels: { mul: { value: "John Lennon" } } },
    },
  });
  const make = (busy) => async (url, init = {}) => {
    const u = String(url);
    if (isWikidata(u)) return wiki(u);
    if (u.startsWith("https://musicbrainz.org/") && busy) return new Response("busy", { status: 503 });
    if (u.includes("/ws/2/recording?")) {
      const q = new URL(u).searchParams.get("query");
      const list = q.includes(`arid:${LENNON}`) ? [rec("lennon71", "John Lennon", LENNON, "1971-09-09")] : [rec("cover", "Famous Cover", "cover-id", "2014")];
      return new Response(JSON.stringify({ recordings: list }));
    }
    const pop = /popularity\/(artist|recording)$/.exec(u);
    if (pop) return new Response(JSON.stringify(JSON.parse(init.body)[`${pop[1]}_mbids`].map((id) => ({ [`${pop[1]}_mbid`]: id, total_user_count: id === "cover-id" ? 99999 : 1 }))));
    return new Response("", { status: 404 });
  };
  freshMusic({ showLyrics: "false" });
  await musicState.disk.clear();
  const [song] = await music.tabs(query("music imagine"), { fetch: make(false), signProxyUrl: signed });
  assert.equal(song.ref.id, "lennon71", "the most linked song's performer, not the most listened-to cover");

  freshMusic({ showLyrics: "false" });
  await musicState.disk.clear();
  const [stub] = await music.tabs(query("music imagine"), { fetch: make(true), signProxyUrl: signed });
  assert.match(stub.html, /John Lennon/, "a busy MusicBrainz still leaves Wikidata's artist on the card");

  freshMusic({ showLyrics: "false" });
  await musicState.disk.clear();
  const oneSearch = async (url, init) => {
    const q = String(url).includes("/ws/2/recording?") ? new URL(url).searchParams.get("query") : "";
    if (q.includes(`arid:${LENNON}`)) return new Response("busy", { status: 503 });
    return q ? new Response(JSON.stringify({ recordings: [rec("single", "John Lennon", LENNON, "1975")] })) : make(false)(url, init);
  };
  const [single] = await music.tabs(query("music imagine"), { fetch: oneSearch, signProxyUrl: signed });
  assert.equal(single.ref.id, "single", "that artist's own single beats a card with the artist alone");

  // Wikidata's search says "too busy" now and then, with status 200.
  const refusing = (times) => async (url, init) =>
    (new URL(String(url)).searchParams.get("search") === "imagine" && times-- > 0
      ? new Response(JSON.stringify({ error: { code: "cirrussearch-too-busy-error" } }))
      : make(false)(url, init));
  const found = async (fetch) => (await music.tabs(query("music imagine"), { fetch, signProxyUrl: signed }))[0].ref.id;
  await musicState.disk.clear();
  assert.equal(await found(refusing(1)), "lennon71", "asked once more");
  await musicState.disk.clear();
  const twice = refusing(2);
  assert.equal(await found(twice), "cover");
  assert.equal(await found(twice), "lennon71", "a busy search is no answer to keep: the next one asks again");

  freshMusic({ ...ND, showLyrics: "false" });
  await musicState.disk.clear();
  const owner = async (url, init) => (String(url).startsWith("https://nd.example.test/")
    ? ndOk({ searchResult3: { song: [{ id: "so-9", title: "Imagine", artist: "John Lennon", album: "Imagine", year: 1971, duration: 183, musicBrainzId: "nd-take" }] } })
    : make(false)(url, init));
  const [mine] = await music.tabs(query("music imagine"), { fetch: owner, signProxyUrl: signed });
  assert.equal(mine.ref.id, "nd-take", "the owner's own take of the original's artist: its MBID, not the original's");
});

test("song search: the artist typed with the song, either way round", async () => {
  const rec = (id, title, artist, arid, date) => ({
    id, title, "first-release-date": date, "artist-credit": [{ name: artist, artist: { id: arid } }],
    releases: [{ title: "x", status: "Official", "release-group": { id: `rg-${id}`, "primary-type": "Album" } }],
  });
  const cover = rec("cover", "Creep (Radiohead)", "Brooklyn Duo", "duo-id", "2016");
  const wiki = wikidataStub({ items: {
    Q1: { claims: { P31: [claim({ id: "Q7366" })], P175: [claim({ id: "Q44190" })] }, labels: { en: { value: "Creep" } } },
    Q44190: { claims: { P434: [claim(RADIOHEAD)] }, labels: { en: { value: "Radiohead" } } },
  } });
  const make = ({ known = [], own = [], singles = [], wide = [], busy = false, log = [] }) => async (url, init = {}) => {
    const u = String(url);
    if (isWikidata(u)) {
      return new URL(u).searchParams.get("list") === "search" ? new Response(JSON.stringify({ query: { search: known.map((title) => ({ title })) } })) : wiki(u);
    }
    if (u.includes("/ws/2/recording?")) {
      const q = new URL(u).searchParams.get("query");
      log.push(q);
      if (busy) return new Response("busy", { status: 503 });
      return new Response(JSON.stringify({ recordings: q.includes("arid:") ? own : q.includes("primarytype:single") ? singles : wide }));
    }
    const pop = /popularity\/(artist|recording)$/.exec(u);
    if (pop) return new Response(JSON.stringify(JSON.parse(init.body)[`${pop[1]}_mbids`].map((id) => ({ [`${pop[1]}_mbid`]: id, total_user_count: id === "cover" ? 9999 : 1 }))));
    return new Response("", { status: 404 });
  };
  const song = async (text, options, settings = {}) => {
    freshMusic({ showLyrics: "false", ...settings });
    await musicState.disk.clear();
    return (await music.tabs(query(text), { fetch: make(options), signProxyUrl: signed }))[0];
  };
  const radiohead = rec("radiohead92", "Creep", "Radiohead", RADIOHEAD, "1992-09-21");
  for (const text of ["creep radiohead song", "radiohead creep song"]) {
    assert.equal((await song(text, { known: ["Q1"], own: [radiohead], singles: [cover], wide: [cover] }))?.ref.id, "radiohead92", `${text}: Wikidata knows the song`);
    assert.equal((await song(text, { singles: [cover], wide: [cover, radiohead] }))?.ref.id, "radiohead92", `${text}: MusicBrainz alone, before a cover named after the artist`);
  }
  const stub = await song("creep radiohead song", { known: ["Q1"], busy: true });
  assert.match(stub.html, /Creep[\s\S]*Radiohead/, "a busy MusicBrainz still leaves Wikidata's song");
  assert.equal(stub.label.includes("creep radiohead"), false, "the card has the song's name, not the search");

  const log = [];
  await song("creep radiohead song", { wide: [radiohead], log });
  assert.equal(log.length, 2, "no MusicBrainz search more than before");
  assert.match(log[1], /artist:"creep" AND recording:"radiohead"\) OR \(recording:"creep" AND artist:"radiohead"/);

  const whole = rec("whole", "Hole Sun Black", "Someone", "s-id", "2001");
  assert.equal((await song("hole sun black song", { wide: [rec("split", "Hole Sun", "Black", "b-id", "1990"), whole] }))?.ref.id, "whole", "a song of the whole name comes first");
  assert.equal((await song("creep radiohead song", { singles: [cover], wide: [cover] }))?.ref.id, "cover", "nothing better: the cover, as before");
  assert.equal(await song("creep nobody song", { known: ["Q1"], wide: [radiohead] }), undefined, "another artist's name is no match");
});

test("a music word that is part of the name stays in the search", async () => {
  const [ROXY, BLACK, ELTON] = ["331ce348-1b08-40b9-8ed7-0763b92bd003", "9d3a4bb8-0000-4000-8000-000000000001", "b83bc61f-8451-4a5d-8b8e-7e9ed295e822"];
  const wiki = wikidataStub({
    labels: { "roxy music": ["Q1"], "the black album": ["Q2"], "your song": ["Q3"] },
    items: {
      Q1: { claims: { P434: [claim(ROXY)] }, labels: { en: { value: "Roxy Music" } }, sitelinks: sitelinks(9) },
      Q2: { claims: { P436: [claim(BLACK)] }, labels: { en: { value: "The Black Album" } }, sitelinks: sitelinks(9) },
      // A single has a release group too: the song counts.
      Q3: { claims: { P31: [claim({ id: "Q134556" })], P175: [claim({ id: "Q4" })], P436: [claim(BLACK)] }, sitelinks: sitelinks(9) },
      Q4: { claims: { P434: [claim(ELTON)] }, labels: { en: { value: "Elton John" } } },
    },
  });
  let wikiUp = true;
  const fetch = async (url) => {
    const u = String(url);
    if (isWikidata(u)) {
      await Bun.sleep(20);
      return wikiUp ? wiki(u) : new Response("", { status: 503 });
    }
    const asked = (new URL(u).searchParams.get("query") ?? "").toLowerCase();
    const answer = (body) => new Response(JSON.stringify(body));
    if (u.includes("/ws/2/artist?")) return answer({ artists: asked.includes("roxy music") ? [{ id: ROXY, name: "Roxy Music", tags: [{ name: "rock", count: 1 }] }] : [] });
    if (u.includes("/ws/2/release-group?")) return answer({ "release-groups": asked.includes("the black album") ? [{ id: BLACK, title: "The Black Album", "primary-type": "Album" }] : [] });
    if (u.includes("/ws/2/recording?")) return answer({ recordings: asked.includes("creep") ? [{ id: "creep", title: "Creep", "artist-credit": [{ name: "Radiohead", artist: { id: RADIOHEAD } }] }] : [] });
    return new Response("", { status: 404 });
  };
  freshMusic({ minListeners: "0", showLyrics: "false" });
  await musicState.disk.clear();
  const labels = async (raw) => (await music.tabs(query(raw), { fetch, signProxyUrl: signed })).map((tab) => tab.label.toLowerCase());
  assert.deepEqual(await labels("roxy music"), ["roxy music (artist)"]);
  assert.deepEqual(await labels("the black album"), ["the black album (album)"]);
  assert.deepEqual(await labels("your song"), ["your song (song)"]);
  assert.deepEqual(await labels("creep song"), ["creep (song)"], "no such name: the word says what is looked for");
  wikiUp = false;
  await musicState.disk.clear();
  assert.deepEqual(await labels("creep song"), ["creep (song)"], "nor is a failed check in the way");
});

test("a whole name without a card leaves time for the search without its music word", async () => {
  const wiki = wikidataStub({
    labels: { "the black album": ["Q2"], "roxy music": ["Q2"] },
    items: { Q2: { claims: { P436: [claim("9d3a4bb8-0000-4000-8000-000000000001")] }, sitelinks: sitelinks(9) } },
  });
  const owned = {
    "the black": { album: [{ id: "al-7", name: "The Black", artist: "Someone", year: 2001 }] },
    roxy: { song: [{ id: "so-7", title: "Roxy", artist: "Someone", album: "One", year: 2001, duration: 100 }] },
  };
  let asked = 0;
  const fetch = async (url) => {
    const { hostname, searchParams } = new URL(String(url));
    if (isWikidata(String(url))) {
      // Quick for the name (two requests), slow for all that follows.
      if (++asked > 2) await sleep(900);
      return wiki(url);
    }
    if (hostname !== "nd.example.test") return new Promise(() => {}); // MusicBrainz and the others never answer
    await sleep(100);
    return ndOk({ searchResult3: owned[searchParams.get("query")] ?? {} });
  };
  for (const [raw, label] of [["the black album", /^The Black \(/], ["roxy music", /^Roxy \(/]]) {
    asked = 0;
    freshMusic({ ...ND, showLyrics: "false" });
    forgetHostFailures();
    await musicState.disk.clear();
    const started = Date.now();
    const [tab] = await music.tabs(query(raw), { fetch, signProxyUrl: signed }, undefined, 1600);
    assert.match(tab?.label ?? "", label, raw);
    assert.ok(Date.now() - started < 1800, `${Date.now() - started} ms`);
  }
  forgetHostFailures();
});

test("the check for a whole name gives its Wikimedia slot back when the search stops waiting for it, and is asked again", async () => {
  await musicState.disk.clear();
  const song = { claims: { P31: [claim({ id: "Q134556" })], P175: [claim({ id: "Q4" })] }, sitelinks: sitelinks(9) };
  const wiki = wikidataStub({ labels: { "some song": ["Q1"], "other song": ["Q1"] }, items: { Q1: song } });
  const slowThenSilent = async (url) => {
    if (String(url).includes("wbgetentities")) return new Promise(() => {});
    await sleep(900);
    return wiki(url);
  };
  const started = Date.now();
  assert.deepEqual(await Promise.all([musicNamed("some song", () => new Promise(() => {})), musicNamed("other song", slowThenSilent)]), [null, null]);
  assert.ok(Date.now() - started < 1700, `both requests share one timeout: ${Date.now() - started} ms`);
  assert.equal(await musicNamed("some song", wiki), "track", "a check cut short is no answer to keep");
});

/** Searches while MusicBrainz answers 503 to everything; `asked` keeps the last search's requests. */
const busyMusicbrainz = (wiki) => {
  const asked = [];
  const cards = async (raw, users = 5000) => {
    freshMusic({ minListeners: "1000" });
    forgetHostFailures();
    await musicState.disk.clear();
    asked.length = 0;
    const fetch = async (url, init) => {
      const u = String(url);
      asked.push(u);
      if (u.startsWith("https://musicbrainz.org/")) return new Response("busy", { status: 503 });
      if (isWikidata(u)) return wiki(u);
      const kind = /\/popularity\/(artist|release-group)$/.exec(u)?.[1].replace("-", "_");
      if (!kind) return new Response("", { status: 404 });
      return new Response(JSON.stringify(JSON.parse(init.body)[`${kind}_mbids`].map((mbid) => ({ [`${kind}_mbid`]: mbid, total_user_count: users }))));
    };
    return music.tabs(query(raw), { fetch, signProxyUrl: signed });
  };
  return { cards, asked };
};

test("a busy MusicBrainz: Wikidata names the album of that name too", async () => {
  const id = (digit) => `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`;
  const item = (name, mbid, description, links, more = {}) => ({
    claims: { ...(mbid && { P436: [claim(mbid)] }), P577: [claim({ time: `+${description.slice(0, 4)}-09-26T00:00:00Z` })], ...more },
    labels: { en: { value: name } }, descriptions: { en: { value: description } }, sitelinks: sitelinks(links),
  });
  const [ABBEY, METALLICA, BLACK, SONG, IMAGINE, QUIET] = ["1", "2", "3", "4", "5", "6"].map(id);
  const { cards, asked } = busyMusicbrainz(wikidataStub({
    labels: { "abbey road": ["Q1", "Q2"], "the black album": ["Q3", "Q4"], imagine: ["Q5", "Q6"], quiet: ["Q7"] },
    items: {
      Q1: item("Abbey Road", "", "street in London", 90),
      Q2: item("Abbey Road", ABBEY, "1969 studio album by the Beatles", 67),
      // Found by its nickname: MusicBrainz would not give it for that name either.
      Q3: item("Metallica", METALLICA, "1991 studio album by Metallica", 46),
      Q4: item("The Black Album", BLACK, "2003 studio album by Jay-Z", 16),
      // A single has a release group too.
      Q5: item("Imagine", SONG, "1971 single by John Lennon", 80, { P31: [claim({ id: "Q134556" })], P175: [claim({ id: "Q9" })] }),
      Q6: item("Imagine", IMAGINE, "1971 studio album by John Lennon", 40),
      Q7: item("Quiet", QUIET, "2001 studio album", 3),
    },
  }));
  const [abbey, ...others] = await cards("abbey road");
  assert.deepEqual([abbey?.ref, others], [{ type: "album", id: ABBEY }, []]);
  assert.equal(abbey.label, "Abbey Road (Album, 1969)");
  assert.match(abbey.html, /the Beatles/);
  assert.deepEqual((await cards("the black album")).map((tab) => tab.ref.id), [BLACK]);
  assert.equal(asked.filter((u) => u.includes("wbsearchentities")).length, 1, "the check for a whole name, the artist and the album share one lookup");
  assert.deepEqual((await cards("imagine")).map((tab) => tab.ref.id), [IMAGINE]);
  assert.doesNotMatch((await cards("quiet"))[0]?.html ?? "studio album", /studio album/, "a description without \"by\" names no artist");
  assert.deepEqual(await cards("abbey road", 10), [], "the threshold holds");
});

test("a busy MusicBrainz: an artist Wikidata has by that name, not by another name of theirs", async () => {
  const [DOLLS, AMAZON, BEATLES] = ["1", "2", "3"].map((n) => `${n.repeat(8)}-0000-4000-8000-000000000000`);
  const item = (mbid, name, links) => ({ claims: { P434: [claim(mbid)], P106: [claim({ id: "Q177220" })] }, labels: { en: { value: name } }, sitelinks: sitelinks(links) });
  const wiki = (ids) => wikidataStub({
    labels: { amazon: ids, beatles: ["Q3"] },
    items: { Q1: item(DOLLS, "The Pussycat Dolls", 63), Q2: item(AMAZON, "Amazon", 2), Q3: item(BEATLES, "The Beatles", 247) },
  });
  const artist = async (text, ids = []) => {
    freshMusic({ minListeners: "0" });
    await musicState.disk.clear();
    const fetcher = async (url) => (isWikidata(url) ? wiki(ids)(url) : new Response("busy", { status: 503 }));
    return (await music.tabs(query(text), { fetch: fetcher, signProxyUrl: signed })).find((tab) => tab.ref.type === "artist")?.ref.id;
  };
  assert.equal(await artist("amazon", ["Q1"]), undefined, "\"Amazon\" is only another name of The Pussycat Dolls");
  assert.equal(await artist("amazon", ["Q1", "Q2"]), AMAZON, "the artist of that name, though less known");
  assert.equal(await artist("beatles"), BEATLES, "without its article");
});

test("a late MusicBrainz still counts when the album Wikidata names has too few listeners", async () => {
  const [OBSCURE, KNOWN] = ["9d3a4bb8-0000-4000-8000-000000000001", "9d3a4bb8-0000-4000-8000-000000000002"];
  const wiki = wikidataStub({
    labels: { "same title": ["Q1"] },
    items: { Q1: { claims: { P436: [claim(OBSCURE)] }, labels: { en: { value: "Same Title" } }, sitelinks: sitelinks(2) } },
  });
  const fetch = async (url, init) => {
    const u = String(url);
    if (isWikidata(u)) return sleep(120).then(() => wiki(u));
    if (u.includes("/ws/2/release-group?")) return sleep(500).then(() => new Response(JSON.stringify({ "release-groups": [{ id: KNOWN, title: "Same Title", "primary-type": "Album" }] })));
    if (u.includes("/ws/2/artist?")) return new Response(JSON.stringify({ artists: [] }));
    if (!u.endsWith("/popularity/release-group")) return new Response("", { status: 404 });
    return new Response(JSON.stringify(JSON.parse(init.body).release_group_mbids.map((id) => ({ release_group_mbid: id, total_user_count: id === KNOWN ? 5000 : 10 }))));
  };
  freshMusic({ minListeners: "1000" });
  await musicState.disk.clear();
  const tabs = await music.tabs(query("same title"), { fetch, signProxyUrl: signed }, undefined, 1600);
  assert.deepEqual(tabs.map((tab) => tab.ref.id), [KNOWN]);
});

test("an artist Wikidata names brings the occupation along, without a lookup of its own", async () => {
  const [STAR, ACTOR] = ["7", "8"].map((digit) => `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`);
  const person = (name, mbid, more = {}) => ({
    claims: { P434: [claim(mbid)], P106: [claim({ id: "Q33999" }), claim({ id: "Q177220" })], ...more }, labels: { en: { value: name } }, sitelinks: sitelinks(9),
  });
  const { cards, asked } = busyMusicbrainz(wikidataStub({
    labels: { "sam star": ["Q1"], "sam actor": ["Q2"] },
    items: { Q1: person("Sam Star", STAR, { P136: [claim({ id: "Q6" })] }), Q2: person("Sam Actor", ACTOR) },
  }));
  for (const [name, noMusician] of [["sam star", false], ["sam actor", true]]) {
    assert.deepEqual((await cards(name)).map((tab) => tab.noMusician), [noMusician], name);
    assert.deepEqual(asked.filter((u) => decodeURIComponent(u).includes("haswbstatement:P434")), [], name);
  }
});

test("plain search: a busy MusicBrainz artist search falls back on Wikidata; artist and album named together skip the threshold", async () => {
  const BJORK = "87c5dedd-371d-4a53-9f7f-80522fb7f3cb";
  const wiki = wikidataStub({ labels: { "Björk": ["Q42455"] }, items: { Q42455: { claims: { P434: [claim(BJORK)] }, labels: { en: { value: "Björk" } }, sitelinks: sitelinks(9) } } });
  freshMusic({ minListeners: "0" });
  await musicState.disk.clear();
  const busyArtists = async (url) => {
    const u = String(url);
    if (isWikidata(u) && new URL(u).searchParams.get("action") !== "query") return wiki(u);
    if (u.includes("/ws/2/artist?")) return new Response("busy", { status: 503 });
    if (u.includes("/ws/2/release-group?")) return new Response(JSON.stringify({ "release-groups": [] }));
    return new Response("", { status: 404 });
  };
  const tabs = await music.tabs(query("Björk"), { fetch: busyArtists, signProxyUrl: signed });
  assert.equal(tabs.find((tab) => tab.ref.type === "artist")?.ref.id, BJORK);

  freshMusic({ minListeners: "1000" });
  await musicState.disk.clear();
  const quiet = musicStub({ users: { [OK_COMPUTER]: 232, [RADIOHEAD]: 5 } });
  const named = await music.tabs(query("radiohead ok computer"), { fetch: quiet.fetcher, signProxyUrl: signed });
  assert.equal(named.find((tab) => tab.ref.type === "album")?.ref.id, OK_COMPUTER, "232 listeners, but the query named both");

  freshMusic({ minListeners: "1000" });
  await musicState.disk.clear();
  const GULUMSE = "6422322e-c901-3de0-ad38-3645f8bae359";
  const busySplit = async (url, init) => {
    const u = String(url);
    const params = new URL(u).searchParams;
    if (isWikidata(u) && params.get("list") === "search" && params.get("srsearch").includes("haswbstatement:P436 ")) return new Response("", { status: 404 });
    if (isWikidata(u) && params.get("list") === "search") {
      return new Response(JSON.stringify({ query: { search: params.get("srsearch") === "sezen aksu gülümse haswbstatement:P436" ? [{ title: "Q1" }] : [] } }));
    }
    if (isWikidata(u) && params.get("action") === "wbgetentities" && params.get("ids") === "Q1") {
      return new Response(JSON.stringify({ entities: { Q1: { labels: { en: { value: "Gülümse" } }, descriptions: { en: { value: "1991 studio album by Sezen Aksu" } },
        claims: { P436: [claim(GULUMSE)], P577: [claim({ time: "+1991-00-00T00:00:00Z" })] } } } }));
    }
    if (u.includes("/ws/2/release-group?") && decodeURIComponent(u).includes(" OR ")) return new Response("busy", { status: 503 });
    if (u.includes("/ws/2/")) return new Response(JSON.stringify({ artists: [], "release-groups": [] }));
    return new Response("", { status: 404 });
  };
  const wikiTabs = await music.tabs(query("sezen aksu gülümse"), { fetch: busySplit, signProxyUrl: signed });
  const album = wikiTabs.find((tab) => tab.ref.type === "album");
  assert.equal(album?.ref.id, GULUMSE, "a busy artist-album search: Wikidata names the album");
  assert.match(album.label, /Gülümse.*1991/);
});

test("editions and catalog numbers: a remaster's title is the album's, MusicBrainz's \"[none]\" is no number", async () => {
  assert.equal(bare("King for a Day, Fool for a Lifetime (2016 Remaster) [Deluxe Edition]"), "King for a Day, Fool for a Lifetime");
  assert.equal(bare("(What's the Story) Morning Glory?"), "(What's the Story) Morning Glory?");
  assert.equal(bare("[none]"), "[none]");
  freshMusic();
  await musicState.disk.clear();
  const fetcher = async () => new Response(JSON.stringify({ "label-info": [{ label: { name: "Virgin" }, "catalog-number": "[none]" }], media: [] }));
  assert.deepEqual((await albumRelease("rel-none", fetcher)).labels, ["Virgin"]);
});

test("a clear handled in the same instant as a write's last check still wins", async () => {
  // Every later step of the write is tried as the moment another call sees the clear.
  for (let steps = 0; steps < 12; steps++) {
    let present = true;
    const marker = { get: async () => (present ? 1 : null), set: async () => { present = true; }, clear: async () => {} };
    const kept = new Set();
    const watch = watchClears(marker, "m", async () => kept.clear());
    await watch.mark();
    const write = watch.write(() => kept.add("old"));
    for (let i = 0; i < steps; i++) await null;
    present = false;
    await Promise.all([write, watch.follow()]);
    assert.equal(kept.has("old"), false, `after ${steps} steps`);
  }
});

test("a write whose marker check is overtaken by another call's clear drops its answer, in both music stores", async () => {
  // A marker whose next read can be held: the write reads "present", another call then handles the clear.
  const gated = () => {
    const inner = createStore(null, `gate-${Math.random()}`, 60_000);
    let hold = null;
    return {
      holdNext() { let release; hold = new Promise((resolve) => { release = resolve; }); return () => release(); },
      async get(key) { const value = await inner.get(key); if (hold) { const wait = hold; hold = null; await wait; } return value; },
      holdSet() { let release; const wait = new Promise((resolve) => { release = resolve; }); const set = inner.set.bind(inner); inner.set = async (...args) => { await wait; return set(...args); }; return () => { inner.set = set; release(); }; },
      set: (key, value, ttl) => inner.set(key, value, ttl),
      clear: () => inner.clear(),
    };
  };
  const ttl = { hit: 60_000, miss: 60_000, error: 0 };
  const race = async (store, marker) => {
    await store.get("warm");
    const release = marker.holdNext();
    const write = store.set("r", { value: "old" }, 60_000);
    await sleep(0);
    await marker.clear();
    await store.get("other");
    release();
    await write;
    return store.get("r");
  };
  const diskMarker = gated();
  assert.equal(await race(createDiskStore("music-overtaken", diskMarker), diskMarker), null, "disk store");

  const ndMarker = gated();
  initMusic(() => ndMarker);
  configureMusic(ND);
  await musicState.memory.set("seen", 1);
  assert.equal(await race(musicState.memory, ndMarker), null, "Navidrome memory store");
  assert.equal(await cachedIn(musicState.memory, "r", async () => "fresh", ttl), "fresh");

  // The clearing call is still waiting on its marker write when the old read returns.
  const release = ndMarker.holdNext();
  const write = musicState.memory.set("late", { value: "old" }, 60_000);
  await sleep(0);
  await ndMarker.clear();
  const releaseSet = ndMarker.holdSet();
  const clearing = musicState.memory.get("other");
  await sleep(0);
  release();
  await write;
  releaseSet();
  await clearing;
  assert.equal(await musicState.memory.get("late"), null, "a delayed marker write does not let the old answer in");
});
