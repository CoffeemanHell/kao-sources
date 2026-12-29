import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);
const pluginUrl = new URL("plugins/kaos-machine/", root);
const gamesUrl = new URL("sources/games/", pluginUrl);
const read = (url) => readFile(url, "utf8");

const manifest = JSON.parse(await read(new URL("package.json", root)));
const template = await read(new URL("template.html", pluginUrl));
const locale = JSON.parse(await read(new URL("locales/en.json", pluginUrl)));
const mod = await import(new URL("index.ts", pluginUrl).href);
const { slot } = mod;
const at = (path) => import(new URL(path, gamesUrl).href);
const _internals = {
  ...(await at("query.ts")),
  ...(await at("consoles/ps1.ts")),
  ...(await at("consoles/ps2.ts")),
  ...(await at("consoles/ps4.ts")),
  ...(await at("consoles/common.ts")),
  ...(await at("consoles/index.ts")),
  ...(await at("util/remote-db.ts")),
  ...(await at("pc/steam.ts")),
  ...(await at("pc/proton.ts")),
  ...(await at("pc/gog.ts")),
  ...(await at("wiki.ts")),
  ...(await at("render.ts")),
  ...(await at("util/url.ts")),
  ...(await at("series.ts")),
  ...(await at("credits.ts")),
  ...(await at("pc/itch.ts")),
};
const { cell: itchCell } = await import("./itch-fixtures.mjs");

/* ------------------------------- fixtures -------------------------------- */

const GAME_INDEX = `SLUS-21621:
  name: "Persona 3"
  region: "NTSC-U"
  compat: 5
SLPM-66445:
  name: "ペルソナ3"
  name-en: "Persona 3 [Japan]"
  region: "NTSC-J"
SLUS-21782:
  name: "Persona 4"
  region: "NTSC-U"
  compat: 6
SLUS-29999:
  name: "Unrated Test Game"
  region: "NTSC-U"
SLUS-21385:
  name: "Cars"
  region: "NTSC-U"
  compat: 5
`;
const PS3_TITLES = `TITLES = https://www.gametdb.com (type: PS3 language: EN version: 1)
BLUS30443 = Demon's Souls
BCJS30022 = Demon's Souls
BLUS30464 = Skate 3
BLUS31000 = Persona 3
BLUS30500 = Persona 4 Arena
BLES01500 = Persona 4 Arena
BLJM60999 = Persona 5 [PlayStation3 the Best]
BLUS31500 = Persona 5
BLUS31501 = Persona 5 Demo
BLES31502 = Persona 5
BLUS40000 = Test Game 0
BLUS40001 = Test Game 1
BLUS40002 = Test Game 2
BLUS40003 = Test Game 3
BLUS40004 = Test Game 4
BLUS40005 = Test Game 5
BLUS40006 = Test Game 6
BLUS40007 = Test Game 7
NPUA80077 = Flower Garden
NOTANID = ignored
`;
const tdb = (type, rows) => `TITLES = https://www.gametdb.com (type: ${type} language: EN version: 1)\n${rows}`;
const TDB_FILES = {
  "/wiitdb.txt": tdb("Wii", "RMCE96 = Mario Kart 6\nRMCP01 = Mario Kart Wii\nRMCE01 = Mario Kart Wii\nRSPE01 = Wii Sports\nRZQP01 = Zipper Adventure\nRZQE01 = Zipper Quest\nGALE01 = Super Smash Bros. Melee\nGLZE69 = 007: From Russia with Love\nGNAE4Q = The Chronicles of Narnia: The Lion, the Witch and the Wardrobe\n"),
  "/wiiutdb.txt": tdb("WiiU", "ALZE01 = The Legend of Zelda: Breath of the Wild\n"),
  "/dstdb.txt": tdb("DS", "A2DJ = New Super Mario Bros.\nA2DE = New Super Mario Bros.\nA2DP = New Super Mario Bros.\n"),
  "/3dstdb.txt": tdb("3DS", "AMKJ = Mario Kart 7\nAMKE = Mario Kart 7\nAZQP = Zipper Adventure\nAZQE = Zipper Quest\n"),
  "/switchtdb.txt": tdb("Switch", "AAAAA = The Legend of Zelda: Breath of the Wild\nAZQ2A = Zipper Quest\nAZQ2C = Zipper Zone\nBAANC = Mario + Rabbids Kingdom Battle Gold Edition\nBAANA = Mario + Rabbids: Kingdom Battle\nAC2GA = Mario + Rabbids: Kingdom Battle\nADKMA = Mario + Rabbids Sparks of Hope\nALZAA = Pokémon Sword\n"),
};
const AZAHAR_LIST = [
  { compatibility: 0, directory: "mario-kart-7", releases: [{ id: "0004000000030800" }], title: "Mario Kart 7" },
];
const DUCK_DB = `SLUS-00594:
  name: "Metal Gear Solid (Disc 1)"
  saveName: "Metal Gear Solid (USA) (Disc 1)"
  compatibility:
    rating: NoIssues
    versionTested: "0.1"
  metadata:
    genre: "Action"
SLUS-00067:
  name: "Castlevania: Symphony of the Night"
  metadata:
    releaseDate: "1997-10-02"
SCES-03876:
  name: "Lilo & Stitch - First"
SCEs-03880:
  name: "Lilo & Stitch - Second"
SLUS-21621:
  name: "Not Persona 3"
  compatibility:
    rating: NoIssues
`;
const SHAD_DB = {
  CUSA00900: {
    linux: { name: "Bloodborne", status: "status-ingame", issue_number: "7", last_tested: "2026-01-01" },
    windows: { name: "Bloodborne", status: "status-playable", issue_number: "9", last_tested: "2025-01-01" },
  },
};

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

/** Steam apps by appid: what storesearch, GetItems and ProtonDB know about each. */
const STEAM_APPS = {
  367520: { name: "Hollow Knight", reviews: 509119, year: 2017, deck: 3, tagids: [1628, 1625, 29482],
    platforms: { windows: true, mac: true, steamos_linux: true },
    descriptions: { english: "Forge your own path in Hollow Knight!", turkish: "Hollow Knight'ta kendi yolunu çiz!" },
    developers: ["Team Cherry"], publishers: ["Team Cherry"] },
  999: { name: "Hollow Knight Fan Remake", reviews: 50, year: 2020, deck: 0, tagids: [1625],
    platforms: { windows: true, mac: false, steamos_linux: false }, proton: "gold" },
  998: { name: "Hollow Knight Demo", reviews: 20, deck: 0, tagids: [],
    platforms: { windows: true, mac: false, steamos_linux: false } },
};
/** Popular and indie games, as Steam names them, for plain-search tests. */
const pcApp = (name, reviews, year, extra = {}) => ({
  name, reviews, year, deck: 3, tagids: [], platforms: { windows: true, mac: false, steamos_linux: false }, ...extra,
});
const POPULAR_APPS = {
  292030: pcApp("The Witcher 3: Wild Hunt", 780000, 2015),
  1245620: pcApp("ELDEN RING", 760000, 2022),
  1091500: pcApp("Cyberpunk 2077", 800000, 2020),
  413150: pcApp("Stardew Valley", 600000, 2016, { platforms: { windows: true, mac: true, steamos_linux: true } }),
  632470: pcApp("Disco Elysium - The Final Cut", 110000, 2019),
  1145360: pcApp("Hades", 270000, 2020),
  1145350: pcApp("Hades II", 90000, 2025),
  504230: pcApp("Celeste", 85000, 2018),
  2379780: pcApp("Balatro", 140000, 2024),
};
const STEAM_TAGS = [
  { tagid: 1628, name: "Metroidvania" },
  { tagid: 1625, name: "Platformer" },
  { tagid: 29482, name: "Souls-like" },
];
const GOG_PRODUCTS = [
  { title: "Hollow Knight", slug: "hollow_knight", productType: "game" },
  { title: "Hollow Knight & Soundtracks", slug: "hollow_knight_soundtracks", productType: "pack" },
  { title: "The Witcher 3: Wild Hunt — Songs of the Past", slug: "the_witcher_3_wild_hunt_songs_of_the_past", productType: "pack" },
  { title: "The Witcher 3: Wild Hunt — Remastered", slug: "the_witcher_3_wild_hunt_game_of_the_year_edition", productType: "pack" },
  { title: "Stardew Valley", slug: "stardew_valley", productType: "game" },
  { title: "Fallout 2", slug: "fallout_2", productType: "game", releaseDate: "1998.09.30", reviewsCount: 500,
    genres: [{ name: "Role-playing" }, { name: "Turn-based" }], coverVertical: "https://images.gog-statics.com/fallout2.jpg" },
  { title: "Skate 3", slug: "skate_3", productType: "game", releaseDate: "2010.05.11", reviewsCount: 300 },
  { title: "Obscure Retro", slug: "obscure_retro", productType: "game", releaseDate: "1995.01.01", reviewsCount: 5 },
];
const STEAM_HOSTS = new Set(["store.steampowered.com", "api.steampowered.com"]);

/** Steam, ProtonDB and GOG answers built from STEAM_APPS (null for other hosts). */
function pcResponse(url, apps) {
  const { hostname, pathname, searchParams } = url;
  if (hostname === "store.steampowered.com" && pathname === "/api/storesearch/") {
    const term = searchParams.get("term").toLowerCase();
    // Like Steam's own search: a spaced dash in the term finds nothing.
    if (/\s[–—-]\s/.test(term)) return json({ total: 0, items: [] });
    const items = Object.entries(apps)
      // Steam's own search finds "DOOM 64" for "doom64" too.
      .filter(([, app]) => app.name.toLowerCase().replaceAll(" ", "").includes(term.replaceAll(" ", "")))
      .map(([id, app]) => ({ type: "app", id: Number(id), name: app.name }));
    return json({ total: items.length, items });
  }
  if (hostname === "api.steampowered.com" && pathname.includes("GetTagList")) {
    return json({ response: { tags: STEAM_TAGS } });
  }
  if (hostname === "api.steampowered.com" && pathname.includes("GetItems")) {
    const { ids, context } = JSON.parse(searchParams.get("input_json"));
    const language = context?.language ?? "english";
    const store_items = ids.map(({ appid }) => {
      const app = apps[appid];
      const descriptions = app.descriptions ?? {};
      return {
        appid,
        type: app.type,
        // Steam localises names too ("ELDEN RING" stays, others do not); the card must not use it.
        name: language === "english" ? app.name : `${app.name} [${language}]`,
        basic_info: {
          short_description: descriptions[language] ?? descriptions.english ?? "",
          developers: (app.developers ?? []).map((name) => ({ name })),
          publishers: (app.publishers ?? []).map((name) => ({ name })),
        },
        tagids: app.tagids,
        reviews: { summary_filtered: { review_count: app.reviews } },
        release: app.year ? { steam_release_date: Date.UTC(app.year, 5, 1) / 1000 } : {},
        platforms: { ...app.platforms, steam_deck_compat_category: app.deck },
      };
    });
    return json({ response: { store_items } });
  }
  if (hostname === "www.pcgamingwiki.com" && pathname === "/api/appid.php") {
    const engines = apps[searchParams.get("appid")]?.engines;
    if (!engines) return new Response("", { status: 404 });
    // An engine is a name, or [name, "Former"] for one the game no longer uses.
    const rows = engines.map((engine) => {
      const [name, type = ""] = [engine].flat();
      const page = name.split(" ")[0];
      return `<tr><td class="template-infobox-type">${type}</td><td class="template-infobox-info"><a href="/wiki/Engine:${page}" title="Engine:${page}"></a><a href="/wiki/Engine:${page}" title="Engine:${page}">${name}</a></td></tr>`;
    });
    return new Response(
      `<table><tr><th class="template-infobox-header" colspan="2">Engines</th></tr>${rows.join("")}` +
        `<tr><th class="template-infobox-header" colspan="2">Middleware</th></tr><tr><td><a href="/wiki/Middleware:Wwise" title="Engine:Wwise">Wwise</a></td></tr></table>`,
      { headers: { "content-type": "text/html" } },
    );
  }
  if (hostname === "www.protondb.com") {
    const tier = apps[/(\d+)\.json$/.exec(pathname)?.[1]]?.proton;
    return tier ? json({ tier, total: 10 }) : new Response("", { status: 404 });
  }
  if (hostname === "catalog.gog.com") {
    const types = (searchParams.get("productType") ?? "").replace(/^in:/, "").split(",");
    return json({ products: GOG_PRODUCTS.filter((p) => types.includes(p.productType)) });
  }
  return null;
}

/** A fetch that answers for every upstream the plugin talks to and records each request. */
function fakeFetch({
  rpcs3Title = "Skate 3", sgdbGames = [], hang = false, steamApps = STEAM_APPS, steamDown = false,
  azahar = AZAHAR_LIST, cemuDown = false, stalled = [], // hosts that never answer
  stalledPaths = [], delays = {}, // URL parts that never answer; ms of delay per host
  wikidataSitelinks = null, // e.g. { enwiki: "Skate 3" }: Wikidata knows the game with these pages
  wikidataPlatform = "Q10683", // the P400 item Wikidata lists the game on (PS3)
  wikidataFacts = null, // QID → entity, as for wikidataStub: series, descriptions, credits
  steamQids = {}, // Steam appid → QID (P1733)
  wikidataStatus = 0, // e.g. 429: Wikidata refuses every request
  infoboxes = {}, // English Wikipedia page → wikitext of its first section
  infoboxStatus = 0, // e.g. 500: the infobox request fails
  itchPages = {}, // itch.io browse list → page HTML, page 1 first
  noWikipedia = false, // Wikipedia knows no game
} = {}) {
  const calls = [];
  const urls = [];
  const wikidata = (url) => {
    const params = url.searchParams;
    if (params.get("list") === "search") {
      const ok = wikidataSitelinks && new RegExp(`haswbstatement:P31=Q7889 haswbstatement:\\S*P400=${wikidataPlatform}[ |]`).test(params.get("srsearch"));
      return json({ query: { search: ok ? [{ title: "Q1653694" }] : [] } });
    }
    const wanted = (params.get("sitefilter") ?? "").split("|");
    const sitelinks = Object.fromEntries(
      Object.entries(wikidataSitelinks ?? {}).filter(([site]) => wanted.includes(site)).map(([site, title]) => [site, { site, title }]),
    );
    return json({ entities: { Q1653694: { id: "Q1653694", sitelinks } } });
  };
  const fetcher = async (url, init = {}) => {
    const { hostname, pathname } = new URL(url);
    calls.push(`${init.method ?? "GET"} ${hostname}`);
    urls.push(url);
    if (hang || stalled.includes(hostname) || stalledPaths.some((part) => url.includes(part))) return new Promise(() => {});
    if (delays[hostname]) await new Promise((resolve) => setTimeout(resolve, delays[hostname]));
    if (hostname === "www.gametdb.com") return new Response(TDB_FILES[pathname] ?? PS3_TITLES);
    if (noWikipedia && hostname.endsWith(".wikipedia.org")) return json({ query: { search: [] } });
    if (hostname === "itch.io") {
      const content = itchPages[pathname.split("/").pop()]?.[Number(new URL(url).searchParams.get("page")) - 1] ?? "";
      return json({ content, num_items: content ? 1 : 0 });
    }
    if (steamDown && STEAM_HOSTS.has(hostname)) throw new Error("Steam is down");
    const pc = pcResponse(new URL(url), steamApps);
    if (pc) return pc;
    if (hostname === "rpcs3.net") {
      return json({ results: { BLUS30464: { title: rpcs3Title, status: "Playable" } } });
    }
    if (hostname === "raw.githubusercontent.com") {
      if (pathname.includes("/azahar-emu/")) return json(azahar);
      return new Response(pathname.includes("/duckstation/") ? DUCK_DB : GAME_INDEX);
    }
    if (hostname === "wiki.cemu.info") {
      if (cemuDown) return new Response("", { status: 500 });
      const page = new URL(url).searchParams.get("page");
      return json({ parse: { title: page, wikitext: { "*": "{{Infobox VG\n|title = x\n|rating = Perfect \n}}" } } });
    }
    if (hostname === "github.com") return json(SHAD_DB);
    if (hostname === "www.steamgriddb.com") {
      const steamId = /\/grids\/steam\/(\d+)$/.exec(pathname)?.[1];
      if (steamId) return json({ data: [{ url: `https://cdn2.steamgriddb.com/grid/steam-${steamId}.png` }] });
      return pathname.includes("/search/")
        ? json({ data: sgdbGames })
        : json({ data: [{ url: "https://cdn2.steamgriddb.com/grid/cover.png" }] });
    }
    if (hostname === "www.wikidata.org" && wikidataStatus) return new Response("", { status: wikidataStatus });
    if (hostname === "www.wikidata.org" && wikidataFacts) {
      const params = new URL(url).searchParams;
      const factsRequest = /claims|labels/.test(params.get("props") ?? "") || /P1733=/.test(params.get("srsearch") ?? "");
      if (factsRequest) {
        // An app can have several items; the "video game edition" (Q60997816) ones drop out when the search excludes them.
        const isEdition = (qid) => (wikidataFacts[qid]?.claims?.P31 ?? []).some((claim) => claim?.mainsnak?.datavalue?.value?.id === "Q60997816");
        const hits = Object.fromEntries(
          Object.entries(steamQids).flatMap(([appid, qids]) => [
            [`haswbstatement:P1733=${appid}`, [qids].flat()],
            [`haswbstatement:P1733=${appid} -haswbstatement:P31=Q60997816`, [qids].flat().filter((qid) => !isEdition(qid))],
          ]),
        );
        return wikidataStub(wikidataFacts, { searchHits: hits })(url);
      }
    }
    if (hostname === "www.wikidata.org") return wikidataSitelinks ? wikidata(new URL(url)) : new Response("", { status: 404 });
    if (hostname === "en.wikipedia.org") {
      const params = new URL(url).searchParams;
      if (params.get("action") === "parse") {
        if (infoboxStatus) return new Response("", { status: infoboxStatus });
        const wikitext = infoboxes[params.get("page")];
        return wikitext ? json({ parse: { title: params.get("page"), wikitext } }) : json({ error: { code: "missingtitle" } });
      }
      // Only the Turkish Wikipedia has a translation of the article.
      if (params.get("prop") === "langlinks") {
        const links = params.get("lllang") === "tr" ? [{ lang: "tr", "*": "Skate 3 (oyun)" }] : [];
        return json({ query: { pages: { 1: { title: params.get("titles"), langlinks: links } } } });
      }
      return pathname.endsWith("/api.php")
        ? json({ query: { search: [{ title: "Skate 3" }] } })
        : json({ extract: "Skate 3 is a skateboarding video game.", wikibase_item: "Q1653694" });
    }
    if (hostname === "tr.wikipedia.org" && pathname.endsWith("/Skate_3_(oyun)")) {
      return json({ extract: "Skate 3, bir kaykay video oyunudur." });
    }
    return new Response("", { status: 404 }); // emulator wikis: no page
  };
  fetcher.calls = calls;
  fetcher.urls = urls;
  /** rpcs3.net requests that carry the search text (its name search), not a title id. */
  fetcher.rpcs3NameSearches = () => urls.filter((u) => /rpcs3\.net/.test(u) && /[?&]g=(?![A-Z]{4}\d{5}(&|$))/.test(u));
  fetcher.to = (host) => calls.filter((call) => call.endsWith(` ${host}`)).length;
  return fetcher;
}

async function setup({ settings = {}, ...fetchOptions } = {}) {
  const fetcher = fakeFetch(fetchOptions);
  await _internals.clearCaches();
  _internals.resetItch();
  slot.init({ template, fetch: fetcher });
  slot.configure(settings);
  return fetcher;
}

const context = { signProxyUrl: (url) => `/api/proxy/image?url=${encodeURIComponent(url)}` };
const run = (query) => slot.execute(query, context);
const nameOf = (html) => /class="media-title">([^<]*)</.exec(html)?.[1];

/** Every `{{ t:key }}` tag in the output must exist in locales/en.json; no `{{name}}` may be left. */
function assertTranslatable(html) {
  assert.doesNotMatch(html, /\{\{\w+\}\}/, "template placeholder left in the output");
  for (const [, key] of html.matchAll(/\{\{ t:([\w.-]+) \}\}/g)) {
    const value = key.split(".").reduce((node, part) => node?.[part], locale);
    assert.equal(typeof value, "string", `missing locale key ${key}`);
  }
}

/* --------------------------------- shape --------------------------------- */

test("game settings are part of the media slot", async () => {
  assert.equal(slot.id, "kaos-machine");
  for (const field of slot.settingsSchema) {
    if (field.fieldset) assert.equal(typeof field.default, "string", field.key);
    assert.equal(typeof locale[`${slot.id}-slot`].settings[field.key]?.label, "string", field.key);
  }
  assert.ok(slot.settingsSchema.some((field) => field.key === "pcPlainSearch"));
  assert.ok(slot.settingsSchema.some((field) => field.key === "pcMinReviews"));
  assert.ok(locale[`${slot.id}-slot`].settings, "settings labels are translated under the settings id");
  assert.ok(slot.slotPositions.includes(slot.position));
  assert.equal(slot.isClientExposed, false);
  assert.equal(slot.settingsSchema.filter((field) => field.key === "browserLanguage").length, 1, "one shared key");
});

test("emu-compat is gone; media carries the games", async () => {
  assert.equal(manifest.plugins.find((item) => item.path === "plugins/emu-compat"), undefined);
  await assert.rejects(read(new URL("plugins/emu-compat/package.json", root)));
  await assert.rejects(read(new URL("plugins/emu-compat/index.ts", root)));
  assert.ok(manifest.plugins.some((item) => item.path === "plugins/kaos-machine"));
});

test("every locale has the same keys as en.json", async () => {
  const keys = (node, prefix = "") =>
    Object.entries(node).flatMap(([key, value]) =>
      typeof value === "object" ? keys(value, `${prefix}${key}.`) : [`${prefix}${key}`],
    );
  const gameSetting = new RegExp(`^kaos-machine-slot\\.settings\\.(${slot.settingsSchema.filter((f) => f.fieldset).map((f) => f.key).join("|")})\\.`);
  for (const file of await readdir(new URL("locales/", pluginUrl))) {
    const other = JSON.parse(await read(new URL(`locales/${file}`, pluginUrl)));
    const games = (list) => list.filter((key) => key.startsWith("plugin-media.games.") || gameSetting.test(key)).sort();
    assert.deepEqual(games(keys(other)), games(keys(locale)), file);
  }
});

/* -------------------------------- parsing -------------------------------- */

test("recognises title ids and nothing else", () => {
  const cases = {
    BLUS30464: "BLUS30464",
    "blus-30464": "BLUS30464",
    " BLES01807 ": "BLES01807",
    "CUSA-04762": "CUSA04762",
    slus20001: "SLUS-20001",
    "ALCH-0004": "ALCH-0004",
    "GWS-12345": "GWS-12345",
    BLUS304: null,
    BLUS304640: null,
    SLUS123456: null,
    SLUS12345678: null,
    "BLUS--30464": null,
    BLUS_30464: null,
    ABCD12345: null,
    steam12345: null,
  };
  for (const [query, id] of Object.entries(cases)) {
    assert.equal(_internals.identify(query)?.id ?? null, id, query);
  }
});

test("with plain search off, the slot triggers only when every word is a title id", () => {
  slot.configure({ pcPlainSearch: "false", showBooks: "false" });
  for (const query of ["BLUS30464", "BLUS30464 patch", "BLUS30464, BLES01807", "ps3 BLUS30464"]) {
    assert.equal(slot.trigger(query), true, query);
  }
  const negatives = ["", "patch", "skate 3", "BLUS 30464", "BLUS30464 skate", "https://x.test/BLUS30464"];
  for (const query of negatives) {
    assert.equal(slot.trigger(query), false, String(query));
  }
  slot.configure({});
});

test("with plain search on, names trigger the slot too", () => {
  slot.configure({});
  for (const query of ["hollow knight", "skate 3", "BLUS30464", "god of war ps2", "bloodborne ps4"]) {
    assert.equal(slot.trigger(query), true, query);
  }
  for (const query of ["", "a", "ps2", "x".repeat(101)]) {
    assert.equal(slot.trigger(query), false, String(query));
  }
});

test("parses the PCSX2 index and ShadPS4 records", () => {
  const db = _internals.parseGameIndex(GAME_INDEX);
  assert.deepEqual(db.get("SLUS-21621"), { id: "SLUS-21621", name: "Persona 3", region: "NTSC-U", compat: 5 });
  assert.equal(db.get("SLPM-66445").name, "Persona 3 [Japan]", "name-en wins over name");
  assert.equal(_internals.regionOf("ps2", "SLPM-66445", "NTSC-J"), "jp");
  assert.equal(_internals.regionOf("ps2", "SLES-50000", ""), "eu", "falls back to the prefix");
  assert.equal(_internals.regionOf("ps3", "BLUS30464"), "us");

  const best = _internals.bestShadEntry(SHAD_DB.CUSA00900);
  assert.equal(best.os, "windows", "best status wins over the newest report");
  assert.equal(_internals.bestShadEntry(null), null);
});

/* ------------------------------- rendering ------------------------------- */

test("renders a PS3 card and caches the lookups", async () => {
  const fetcher = await setup();
  const { title, html } = await run("blus-30464");
  assert.equal(title, "");
  assert.equal(nameOf(html), "Skate 3");
  assert.match(html, /media-game-region--us/, "an ID card shows its region");
  assert.match(html, /media-game-compat--playable/);
  assert.match(html, /Skate 3 is a skateboarding video game\./);
  assertTranslatable(html);

  const requests = fetcher.calls.length;
  assert.equal((await run("BLUS30464")).html, html);
  assert.equal(fetcher.calls.length, requests, "second search is served from the cache");
});

test("unknown ids render nothing", async () => {
  await setup();
  assert.deepEqual(await run("SLUS-99999"), { title: "", html: "" });
});

test("escapes upstream data", async () => {
  await setup({ rpcs3Title: '<img src=x onerror=alert(1)>{{ t:evil }}' });
  const { html } = await run("BLUS30464");
  assert.ok(!html.includes("<img src=x"), "markup from an API is escaped");
  assert.ok(!html.includes("{{ t:evil"), "an API cannot inject a translation tag");
});

test("a PS3 card without a Wikipedia page links to RPCS3's page, if RPCS3 knows the game", async () => {
  await setup({ noWikipedia: true });
  assert.match((await run("BLUS30464")).html, /class="media-game-more" href="https:\/\/rpcs3\.net\/compatibility\?g=BLUS30464"/);
  await setup({ settings: { showCompatibility: "false" }, noWikipedia: true });
  assert.doesNotMatch((await run("BLUS30464")).html, /media-game-more/);
});

test("a PS3 ID with RPCS3 off renders from the GameTDB list", async () => {
  const fetcher = await setup({ settings: { showCompatibility: "false" }, noWikipedia: true });
  const { html } = await run("BLUS30464");
  assert.equal(nameOf(html), "Skate 3");
  assert.equal(fetcher.to("rpcs3.net"), 0);
  assert.match(html, /href="https:\/\/rpcs3\.net\/compatibility\?g=BLUS30464"[^>]*class="media-title-link"/);
});

test("cover art needs an exact SteamGridDB name", async () => {
  const settings = { steamGridDbApiKey: "key", showDescription: "false" };

  await setup({ settings, sgdbGames: [{ id: 1, name: "Persona 3 Reload" }] });
  let { html } = await run("SLUS-21621");
  assert.equal(nameOf(html), "Persona 3", "a longer name is another game");
  assert.ok(!html.includes("<img"));

  await setup({ settings, sgdbGames: [{ id: 1, name: "Persona 3 Reload" }, { id: 2, name: "PERSONA 3" }] });
  ({ html } = await run("SLUS-21621"));
  assert.equal(nameOf(html), "PERSONA 3");
  assert.match(html, /class="media-poster"><img src="\/api\/proxy\/image\?url=https%3A%2F%2Fcdn2\.steamgriddb\.com/);
  assertTranslatable(html);
});

test("a card that misses the deadline is dropped", async (t) => {
  await setup({ hang: true });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = run("SLUS-21621");
  t.mock.timers.tick(8000);
  assert.deepEqual(await pending, { title: "", html: "" });
});

test("replacing the API key clears cached artwork, the first key does not", async () => {
  let cleared = 0;
  const cache = { get: async () => undefined, set: async () => {}, clear: async () => void cleared++ };
  await _internals.clearCaches();
  slot.configure({});
  slot.init({ template, fetch: fakeFetch(), useCache: () => cache });
  slot.configure({ steamGridDbApiKey: "first" });
  assert.equal(cleared, 0);
  slot.configure({ steamGridDbApiKey: "second" });
  await new Promise(setImmediate);
  assert.equal(cleared, 1);
  slot.configure({});
});

/* ----------------------------- PC providers ------------------------------ */

test("the full name with its edition after a dash still finds the Steam game", async () => {
  await setup({ steamApps: { 1989270: pcApp("Slay the Princess — The Pristine Cut", 5000, 2023) } });
  assert.match((await run("Slay the Princess — The Pristine Cut")).html, /media-icon--steam/);
});

test("pcMatchKey strips marks and edition suffixes", () => {
  const { pcMatchKey } = _internals;
  assert.equal(pcMatchKey("DARK SOULS™: REMASTERED"), "darksouls");
  assert.equal(pcMatchKey("The Witcher 3: Wild Hunt – Game of the Year Edition"), "witcher3wildhunt");
  assert.equal(pcMatchKey("Portal 2"), "portal2");
  assert.equal(pcMatchKey("Kentucky Route Zero: PC Edition"), "kentuckyroutezero");
  assert.equal(pcMatchKey("METRO 2033 Redux"), "metro2033");
  assert.equal(pcMatchKey("Disco Elysium - The Final Cut"), "discoelysium");
  assert.equal(pcMatchKey("Slay the Princess — The Pristine Cut"), "slaytheprincess", "an em dash separates too");
  assert.equal(pcMatchKey("Final Cut"), "finalcut", "a name is not a suffix");
});

test("a game's name with \"and\" or a digit is the one with \"&\" or a Roman numeral", () => {
  const { pcMatchKey, nameWords } = _internals;
  for (const [typed, name] of [
    ["dark souls 3", "DARK SOULS™ III"], ["final fantasy 7", "FINAL FANTASY VII"], ["final fantasy 15", "Final Fantasy XV"], ["ratchet and clank", "Ratchet & Clank"], ["ratchet clank", "Ratchet & Clank"],
  ]) assert.equal(pcMatchKey(typed), pcMatchKey(name), typed);
  assert.notEqual(pcMatchKey("Mega Man X"), pcMatchKey("Mega Man 10"), "a lone X is a name too");
  assert.deepEqual(nameWords("V Rising"), ["v", "rising"], "a first word is no number");
  assert.deepEqual(nameWords("And"), ["and"]);
});

test("a name that only looks like a Nintendo disc ID is still searched as a name", async () => {
  await setup({ settings: { showDescription: "false" }, steamApps: { 1148590: pcApp("DOOM 64", 20000, 2020), 1466640: pcApp("Road 96", 10000, 2021) } });
  assert.equal(nameOf((await run("doom64")).html), "DOOM 64");
  assert.equal(nameOf((await run("road96")).html), "Road 96");
  assert.match((await run("RMCE01")).html, /Mario Kart Wii/, "a real one keeps its card");
});

test("pcMatchKey matches a film's name to its licensed game", () => {
  const { pcMatchKey } = _internals;
  assert.equal(pcMatchKey("The Call of Cthulhu"), pcMatchKey("Call of Cthulhu"), "leading article");
  assert.equal(pcMatchKey("007: From Russia with Love"), pcMatchKey("From Russia with Love"));
  assert.equal(pcMatchKey("Peter Jackson's King Kong: The Official Game of the Movie"), pcMatchKey("King Kong"));
  assert.equal(pcMatchKey("Disney's Aladdin"), pcMatchKey("Aladdin"));
  assert.equal(pcMatchKey("Jurassic Park: The Game"), pcMatchKey("Jurassic Park"));
  assert.equal(pcMatchKey("The Game"), "game", "a name is not a suffix");
  assert.notEqual(pcMatchKey("Assassin's Creed"), pcMatchKey("Creed"), "only known licence prefixes");
});

test("a leading 'the' is dropped when Steam finds nothing with it", async () => {
  const fetcher = await setup({ steamApps: { 1: pcApp("Call of Cthulhu", 11000, 2018) } });
  // The fake storesearch matches by substring, like Steam's search misses "The Call of Cthulhu".
  assert.match((await run("the call of cthulhu")).html, /Call of Cthulhu/);
  assert.ok(fetcher.urls.some((u) => /term=call(%20|\+)of(%20|\+)cthulhu/i.test(u)));
});

test("a licensed console game opens from the film's name", async () => {
  await setup({ settings: { showDescription: "false" } });
  assert.match((await run("from russia with love")).html, /GLZE69/);
});

test("searchPc leaves out soundtracks, DLC and demos", async () => {
  const app = (name, type) => ({ name, type, reviews: 5000, year: 2017, deck: 3, tagids: [], platforms: {} });
  const fetcher = await setup({ steamApps: { 1: app("Okami HD", 0), 2: app("Okami Original Soundtrack Vol. 1", 11), 3: app("Okami Demo", 1), 4: app("Okami DLC", 4) } });
  const games = await _internals.searchPc("okami", fetcher, { plain: { minReviews: 0 } });
  assert.deepEqual(games.map((game) => game.name), ["Okami HD"]);
});

test("searchPc strict keeps exact, popular matches", async () => {
  const fetcher = await setup();
  const games = await _internals.searchPc("hollow knight", fetcher, { plain: { minReviews: 1000 } });
  assert.equal(games.length, 1);
  assert.deepEqual(games[0], {
    appid: 367520,
    name: "Hollow Knight",
    matchedName: "Hollow Knight",
    year: "2017",
    tags: ["Metroidvania", "Platformer", "Souls-like"],
    platforms: { linux: true, mac: true, windows: true },
    deck: 3,
    reviews: 509119,
    description: "Forge your own path in Hollow Knight!",
    developers: ["Team Cherry"],
    publishers: ["Team Cherry"],
  });
});

test("searchPc lists every close name when no review limit applies", async () => {
  const fetcher = await setup();
  const games = await _internals.searchPc("hollow knight", fetcher, { plain: { minReviews: 0 } });
  assert.deepEqual(games.map((game) => game.appid), [367520, 999, 998]);
  assert.equal(games[2].year, "", "no release date, no year");
});

test("searchPc matches a multi-word query to the name after the colon", async () => {
  const app = (name, reviews) => ({ name, type: 0, reviews, year: 2016, deck: 3, tagids: [], platforms: {} });
  const fetcher = await setup({ steamApps: {
    489830: app("The Elder Scrolls V: Skyrim Special Edition", 200000),
    582160: app("Assassin's Creed: Origins", 150000),
  } });
  const plain = { minReviews: 1000 };
  const names = async (q) => (await _internals.searchPc(q, fetcher, { plain })).map((game) => game.name);
  assert.deepEqual(await names("skyrim special edition"), ["The Elder Scrolls V: Skyrim Special Edition"]);
  assert.deepEqual(await names("origins"), [], "a lone word is too vague for a subtitle match");
});

test("protonTier and gogUrl", async () => {
  const fetcher = await setup();
  assert.equal(await _internals.protonTier(999, fetcher), "gold");
  assert.equal(await _internals.protonTier(367520, fetcher), null);
  assert.equal(await _internals.gogUrl("Hollow Knight", fetcher), "https://www.gog.com/en/game/hollow_knight");
  assert.equal(await _internals.gogUrl("Hollow Knight Fan Remake", fetcher), null);
  assert.equal(
    await _internals.gogUrl("The Witcher 3: Wild Hunt", fetcher),
    "https://www.gog.com/en/game/the_witcher_3_wild_hunt_game_of_the_year_edition",
    "GOG sells some games only as a pack (an edition)",
  );
});

/* ------------------------------ PC card ------------------------------ */

const pcHtml = async (query) => (await run(query)).html;
/** Every Hollow Knight fixture reaches the card: no review limit. */
const ALL_PC = { pcMinReviews: "0" };
/** The tab panel (or the whole html, without tabs) that shows this game name. */
const panelOf = (html, name) =>
  html.split('class="media-tab-panel"').find((part) => part.includes(`>${name}<`)) ?? "";
const tabLabels = (html) => [...html.matchAll(/<label class="media-tab-label"[^>]*>([^<]*)</g)].map((m) => m[1]);

test("hollow knight renders tabs for PC matches", async () => {
  await setup({ settings: ALL_PC });
  const html = await pcHtml("hollow knight");
  assert.equal(html.match(/class="media-tab-input"/g)?.length, 3);
  assert.equal(tabLabels(html)[0], "Hollow Knight (PC, 2017)");
  assert.ok(tabLabels(html).includes("Hollow Knight Demo (PC)"), "no year, no year in the label");
  const panel = panelOf(html, "Hollow Knight");
  assert.match(panel, /Metroidvania, Platformer, Souls-like/);
  assert.match(panel, /labels\.steamDeck/);
  assert.match(panel, /href="https:\/\/www\.gog\.com\/en\/game\/hollow_knight"/);
  assert.match(panel, /href="https:\/\/store\.steampowered\.com\/app\/367520\/"/);
  // Store links are logos; the name stays as accessible name and tooltip
  assert.match(panel, /class="media-icon media-icon--steam"[^>]*aria-label="\{\{ t:plugin-media\.games\.viewSteam \}\}"><svg[^>]*aria-hidden="true"/);
  assert.match(panel, /class="media-icon media-icon--gog"[^>]*title="\{\{ t:plugin-media\.games\.viewGog \}\}"/);
  assertTranslatable(html);
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /\son\w+=/i);
});

test("platforms are alphabetical and Proton links to ProtonDB", async () => {
  await setup({ settings: ALL_PC });
  const html = await pcHtml("hollow knight");
  const remake = panelOf(html, "Hollow Knight Fan Remake");
  assert.ok(remake.indexOf("Linux") < remake.indexOf("macOS"));
  assert.ok(remake.indexOf("macOS") < remake.indexOf("Windows"));
  assert.match(remake, /<a [^>]*href="https:\/\/www\.protondb\.com\/app\/999"[^>]*>Linux \(Proton Gold\)<\/a>/);
  assert.doesNotMatch(panelOf(html, "Hollow Knight"), /protondb\.com/, "native Linux needs no Proton");
  assert.doesNotMatch(remake, /gog\.com/, "not sold on GOG");
});

test("a Steam card names the game's engines from PCGamingWiki, each linked to its engine page", async () => {
  await setup({ settings: ALL_PC, steamApps: { 1145360: pcApp("Hades", 270000, 2020, { engines: ["MonoGame", "The Forge"] }), 1145361: pcApp("Hades Demo", 9000, 2020), 1145362: pcApp("Hades Novel", 8000, 2021, { engines: ["Ren&#39;Py"] }), 1145363: pcApp("Hades Remaster", 7000, 2022, { engines: [["Unity 5", "Former"], ["Unity 2019", "Former"], "Unity 2020"] }) } });
  const html = await pcHtml("hades");
  const hades = panelOf(html, "Hades");
  assert.match(hades, /labels\.engine \}\}.*?<a [^>]*href="https:\/\/www\.pcgamingwiki\.com\/wiki\/Engine:MonoGame"[^>]*>MonoGame<\/a>, <a [^>]*>The Forge<\/a>/s);
  assert.doesNotMatch(hades, /Wwise/, "only the Engines row");
  assert.doesNotMatch(panelOf(html, "Hades Demo"), /labels\.engine/, "no page, no line");
  assert.match(panelOf(html, "Hades Novel"), />Ren&#39;Py<\/a>/, "the page's own escape is not escaped twice");
  assert.match(panelOf(html, "Hades Remaster"), /href="https:\/\/www\.pcgamingwiki\.com\/wiki\/Engine:Unity"[^>]*>Unity 2020<\/a>/, "a former engine is not named");
});

test("ProtonDB 404 shows Linux ✗", async () => {
  await setup({ settings: ALL_PC });
  const demo = panelOf(await pcHtml("hollow knight"), "Hollow Knight Demo");
  assert.match(demo, /Linux ✗/);
  assert.doesNotMatch(demo, /protondb\.com/);
});

test("Steam Deck status is an icon whose text shows on hover or focus, unknown included", async () => {
  await setup({ settings: ALL_PC });
  const html = await pcHtml("hollow knight");
  const deck = (name) => /labels\.steamDeck[^]*?<\/div>/.exec(panelOf(html, name))?.[0] ?? "";
  const verified = deck("Hollow Knight");
  assert.match(verified, /<span class="media-game-deck" tabindex="0"><svg class="media-game-deck-icon media-game-deck-icon--verified"[^>]*aria-hidden="true"/,
    "focusable, so keyboard and touch users can reveal the text too");
  assert.match(verified, /<\/svg><span class="media-game-deck-label">\{\{ t:plugin-media\.games\.deck\.verified \}\}<\/span><\/span><\/div>$/);
  assert.doesNotMatch(verified, /<title>/, "no second, native tooltip");
  assert.match(deck("Hollow Knight Demo"), /media-game-deck-icon--unknown[^]*deck\.unknown/);
  assertTranslatable(html);
});

test("single match has no tab bar", async () => {
  await setup({ settings: { ...ALL_PC, pcLooseMatches: "false" } });
  const html = await pcHtml("hollow knight fan remake");
  assert.doesNotMatch(html, /media-tab-input/);
  assert.match(html, />Hollow Knight Fan Remake</);
});

test("PC tab first, PlayStation tabs after", async () => {
  await setup({ steamApps: { 2161700: { name: "Persona 3 Reload", reviews: 30000, year: 2024, deck: 3, tagids: [],
    platforms: { windows: true, mac: false, steamos_linux: false } } } });
  const html = await pcHtml("persona 3");
  assert.deepEqual(tabLabels(html), ["Persona 3 Reload (PC, 2024)", "Persona 3 (PS3)"], "another name: the consoles join each other, not the PC game");
  assert.equal(alsoOn(html), "PS2");
});

test("Steam failing keeps PS results", async () => {
  await setup({ steamDown: true });
  const html = await pcHtml("persona 3");
  assert.match(html, /BLUS31000/);
  assert.equal(alsoOn(html), "PS2");
});

test("two tab blocks never share radio names", async () => {
  await setup({ settings: ALL_PC });
  const names = (html) => new Set([...html.matchAll(/name="(media-tabs-[^"]+)"/g)].map((m) => m[1]));
  const first = names(await pcHtml("hollow knight"));
  const second = names(await pcHtml("hollow knight"));
  assert.equal(first.size, 1);
  assert.ok(![...first].some((name) => second.has(name)));
});

/* --------------------------- PC on plain search --------------------------- */

test("plain search shows popular exact matches", async () => {
  await setup({ settings: { showDescription: "false" } });
  for (const query of ["hollow knight", "Hollow Knight"]) {
    const { html } = await run(query);
    assert.equal(nameOf(html), "Hollow Knight", query);
    assert.doesNotMatch(html, /media-tab-input/, "one match, no tabs");
    assertTranslatable(html);
  }
});

test("plain search ignores unpopular and partial matches", async () => {
  await setup();
  for (const query of ["hollow knight fan remake", "holl", "python tutorial"]) {
    assert.deepEqual(await run(query), { title: "", html: "" }, query);
  }
});

test("pcMinReviews is respected", async () => {
  await setup({ settings: { pcMinReviews: "10" } });
  assert.equal(nameOf((await run("hollow knight fan remake")).html), "Hollow Knight Fan Remake");
  await setup({ settings: { pcMinReviews: "abc" } });
  assert.equal((await run("hollow knight fan remake")).html, "", "an invalid value means 1000");
});

test("no Steam request when it should not search", async () => {
  let fetcher = await setup({ settings: { pcPlainSearch: "false" } });
  assert.equal((await run("hollow knight")).html, "");
  assert.equal(fetcher.to("store.steampowered.com"), 0);

  fetcher = await setup();
  await run("BLUS30464");
  await run("god of war ps2");
  assert.equal(fetcher.to("store.steampowered.com"), 0);
});

test("plain search survives Steam failure", async () => {
  await setup({ steamDown: true });
  assert.deepEqual(await run("hollow knight"), { title: "", html: "" });
});

test("a slow plain search gives up after the card deadline", async (t) => {
  // Steam answers slowly (4 s each), GOG never answers: without an overall deadline this takes ~13 s.
  const slow = fakeFetch();
  const fetcher = (url, init) => {
    const { hostname } = new URL(url);
    if (hostname === "catalog.gog.com") return new Promise(() => {});
    if (STEAM_HOSTS.has(hostname)) return new Promise((resolve) => setTimeout(() => resolve(slow(url, init)), 4000));
    return slow(url, init);
  };
  await _internals.clearCaches();
  slot.init({ template, fetch: fetcher });
  slot.configure({});
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let settled = false;
  const pending = run("hollow knight").finally(() => (settled = true));
  for (let second = 0; second < 9; second += 1) {
    await new Promise(setImmediate);
    t.mock.timers.tick(1000);
  }
  await new Promise(setImmediate);
  assert.ok(settled, "answered within 9 seconds");
  assert.deepEqual(await pending, { title: "", html: "" });
});

/* ------------------------- PC description (Steam) ------------------------- */

test("steamLanguage maps browser locales to Steam languages", () => {
  const { steamLanguage } = _internals;
  const cases = {
    tr: "turkish", "tr-TR": "turkish", de: "german", "pt-BR": "brazilian", "pt-PT": "portuguese",
    "zh-TW": "tchinese", "zh-CN": "schinese", "es-ES": "spanish", "es-MX": "latam", ko: "koreana",
    xx: "english", "": "english", undefined: "english",
  };
  for (const [locale, language] of Object.entries(cases)) {
    assert.equal(steamLanguage(locale === "undefined" ? undefined : locale), language, locale);
  }
});

test("PC card shows Steam's short description in the visitor's language", async () => {
  const fetcher = await setup();
  const tr = (await slot.execute("hollow knight", { ...context, locale: "tr-TR" })).html;
  const hk = panelOf(tr, "Hollow Knight");
  assert.match(hk, /<p class="media-plot">Hollow Knight&#39;ta kendi yolunu çiz!<\/p>/);
  assert.doesNotMatch(tr, /\[turkish\]/, "the card keeps Steam's English name");
  assert.equal(fetcher.to("en.wikipedia.org"), 0, "PC cards do not ask Wikipedia");

  const en = panelOf(await pcHtml("hollow knight"), "Hollow Knight");
  assert.match(en, /Forge your own path in Hollow Knight!/, "no locale means English");
});

test("PC description falls back to English and follows showDescription", async () => {
  await setup();
  const de = (await slot.execute("hollow knight", { ...context, locale: "de" })).html;
  assert.match(panelOf(de, "Hollow Knight"), /Forge your own path in Hollow Knight!/);

  await setup({ settings: { showDescription: "false" } });
  assert.doesNotMatch(await pcHtml("hollow knight"), /media-plot/);
});

test("PC cover comes from SteamGridDB by Steam app id, not by name", async () => {
  // Regression: a name search put the 2005 PS2 "God of War" cover on the 2018 PC game.
  const settings = { steamGridDbApiKey: "key", showDescription: "false" };
  await setup({ settings, sgdbGames: [{ id: 5, name: "Hollow Knight" }] });
  const panel = panelOf(await pcHtml("hollow knight"), "Hollow Knight");
  assert.match(panel, /class="media-poster"><img src="\/api\/proxy\/image\?url=https%3A%2F%2Fcdn2\.steamgriddb\.com%2Fgrid%2Fsteam-367520\.png"/);
  assert.doesNotMatch(panel, /cover\.png/);
});

const PERSONA_ON_STEAM = {
  2161700: { name: "Persona 3", reviews: 5000, year: 2024, deck: 3, tagids: [],
    platforms: { windows: true, mac: false, steamos_linux: false } },
};

test("plain search adds exact PlayStation matches as tabs", async () => {
  await setup({ steamApps: PERSONA_ON_STEAM, settings: { showDescription: "false" } });
  const { html } = await run("persona 3");
  assert.deepEqual(tabLabels(html), [], "one game, one card: no tab bar");
  assert.equal(nameOf(html), "Persona 3");
  assert.match(html, /media-icon--steam/, "the PC card");
  assert.equal(alsoOn(html), "PS2 · PS3", "the consoles are a line on it, oldest first");
  assert.doesNotMatch(html, /SLUS-21621/, "no console card behind it");
  assertTranslatable(html);
});

test("plain search without a PC match finds a console-only game by its exact name", async () => {
  const fetcher = await setup();
  const { html } = await run("persona 3");
  assert.equal(nameOf(html), "Persona 3", "PS2 card from the local PCSX2 database");
  assert.deepEqual(fetcher.rpcs3NameSearches(), [], "the typed text never goes to rpcs3.net");
  assert.deepEqual(await run("persona"), { title: "", html: "" }, "a partial name is not enough");
});

test("plain search finds PS3 games in the local GameTDB list, with no platform word", async () => {
  const fetcher = await setup();
  const { html } = await run("skate 3 game");
  assert.equal(nameOf(html), "Skate 3");
  assert.equal(alsoOn(html), "PS3", "GOG sells it too: the PC card, with the PS3 found in the list");
  // The fake rpcs3.net knows no Demon's Souls id: the card comes from the GameTDB list, US release first.
  const card = (await run("demon's souls")).html;
  assert.match(card, /BLUS30443/);
  assert.doesNotMatch(card, /BCJS30022/, "no list of other title IDs");
  assert.deepEqual(fetcher.rpcs3NameSearches(), [], "only title-id requests reach rpcs3.net");
});

test("a console-only name on several platforms is one card, the others named on it", async () => {
  await setup();
  const { html } = await run("persona 3");
  assert.deepEqual(tabLabels(html), []);
  assert.match(html, /BLUS31000/, "the newest console's card");
  assert.equal(alsoOn(html), "PS2");
});

test("a PC match adds PS3 tabs from the local list too, not from rpcs3.net search", async () => {
  const fetcher = await setup();
  await run("skate 3 game");
  assert.deepEqual(fetcher.rpcs3NameSearches(), []);
});

test("a short one-word console name needs a game word on plain searches", async () => {
  await setup();
  assert.deepEqual(await run("cars"), { title: "", html: "" }, "a common short word is not a game card");
  assert.equal(nameOf((await run("cars game")).html), "Cars");
  assert.equal(nameOf((await run("bloodborne")).html), "Bloodborne", "PS4-only game, long name");
  assert.equal(nameOf((await run("skate 3")).html), "Skate 3", "two words: no game word needed");
});

test("a platform in a plain search narrows it to that platform", async () => {
  const fetcher = await setup();
  const { html } = await run("persona ps2");
  assert.equal(nameOf(html), "Persona 3");
  assert.doesNotMatch(html, /nameSearch\.empty/, "no 'nothing found' notice in the slot");
  assert.deepEqual(await run("zzzz ps2"), { title: "", html: "" }, "nothing found: empty slot");
  assert.equal(fetcher.to("rpcs3.net"), 0);
  assert.equal(nameOf((await run("skate ps3")).html), "Skate 3", "PS3 names come from the GameTDB list");
  assert.deepEqual(fetcher.rpcs3NameSearches(), [], "rpcs3.net is asked only by title id");
});

/* ---------------------- PlayStation tabs as full cards --------------------- */

test("bestRow prefers compatibility, then US, Europe, Japan", () => {
  const { bestRow } = _internals;
  const row = (id, region, tone) => ({ id, region, tone });
  assert.equal(bestRow([row("A", "jp", "playable"), row("B", "us", "ingame")]).id, "A", "compatibility first");
  assert.equal(bestRow([row("A", "jp", "playable"), row("B", "eu", "playable"), row("C", "us", "playable")]).id, "C");
  assert.equal(bestRow([row("A", "asia", "unknown"), row("B", "jp", "unknown")]).id, "B");
  assert.equal(bestRow([row("A", null, "unknown")]).id, "A");
});

test("a PlayStation result is a card for its best title id, without a region badge or ID list", async () => {
  await setup();
  const { title, html } = await run("persona ps2");
  assert.equal(title, "");
  assert.equal(nameOf(html), "Persona 3");
  assert.match(html, /<span class="media-game-id">SLUS-21621<\/span>/, "the playable US release gets the card");
  assert.match(html, /media-game-compat--playable/);
  assert.doesNotMatch(html, /media-game-region|<details/);
  assertTranslatable(html);
});

test("ID cards carry the region badge, each its own", async () => {
  await setup();
  const html = (await run("BLUS30464 SLUS-21621")).html;
  assert.equal(html.match(/media-game-region--us/g)?.length, 2);
});

test("Sony's update server is never contacted", async () => {
  const fetcher = await setup();
  await run("BLUS30464");
  await run("skate 3 ps3");
  assert.equal(fetcher.to("a0.ww.np.dl.playstation.net"), 0);
  assert.deepEqual(fetcher.rpcs3NameSearches(), []);
});

test("browserLanguage off keeps PC descriptions in English", async () => {
  await setup({ settings: { browserLanguage: "false" } });
  const html = (await slot.execute("hollow knight", { ...context, locale: "tr-TR" })).html;
  assert.match(panelOf(html, "Hollow Knight"), /Forge your own path in Hollow Knight!/);
  assert.doesNotMatch(html, /kendi yolunu/);
});

/* ------------------- PlayStation description in the visitor's language ------------------- */

const description = (html) => /<p class="media-plot">([^<]*)<\/p>/.exec(html)?.[1];

test("wikiLanguage keeps only a plain language code", () => {
  const { wikiLanguage } = _internals;
  const cases = { "tr-TR": "tr", tr: "tr", "pt_BR": "pt", EN: "en", x: "en", "../evil": "en", "tr.evil.com": "en", "": "en" };
  for (const [locale, language] of Object.entries(cases)) assert.equal(wikiLanguage(locale), language, locale);
  assert.equal(wikiLanguage(undefined), "en");
});

test("PS description comes from the visitor's Wikipedia when it has the article", async () => {
  await setup();
  const { html } = await slot.execute("BLUS30464", { ...context, locale: "tr-TR" });
  assert.equal(description(html), "Skate 3, bir kaykay video oyunudur.");
  assert.match(html, /href="https:\/\/tr\.wikipedia\.org\/wiki\/Skate_3_\(oyun\)"/, "read more opens the Turkish page");
});

test("PS description falls back to English, and stays English with browserLanguage off", async () => {
  await setup();
  let { html } = await slot.execute("BLUS30464", { ...context, locale: "de" });
  assert.equal(description(html), "Skate 3 is a skateboarding video game.", "no German article");

  const fetcher = await setup({ settings: { browserLanguage: "false" } });
  ({ html } = await slot.execute("BLUS30464", { ...context, locale: "tr-TR" }));
  assert.equal(description(html), "Skate 3 is a skateboarding video game.");
  assert.equal(fetcher.to("tr.wikipedia.org"), 0);
});

test("PS description via Wikidata goes straight to the visitor's page, no text search", async () => {
  const fetcher = await setup({ wikidataSitelinks: { enwiki: "Skate 3", trwiki: "Skate 3 (oyun)" } });
  const { html } = await slot.execute("BLUS30464", { ...context, locale: "tr-TR" });
  assert.equal(description(html), "Skate 3, bir kaykay video oyunudur.");
  assert.equal(fetcher.to("en.wikipedia.org"), 0, "neither the English search nor langlinks are needed");
});

test("Wikidata game without a page in the visitor's language uses its English page", async () => {
  const fetcher = await setup({ wikidataSitelinks: { enwiki: "Skate 3" } });
  const { html } = await slot.execute("BLUS30464", { ...context, locale: "tr-TR" });
  assert.equal(description(html), "Skate 3 is a skateboarding video game.");
  assert.equal(fetcher.to("tr.wikipedia.org"), 0);
});

test("Wikidata game with no Wikipedia page at all falls back to the text search", async () => {
  await setup({ wikidataSitelinks: {} });
  const { html } = await slot.execute("BLUS30464", { ...context, locale: "tr-TR" });
  assert.equal(description(html), "Skate 3, bir kaykay video oyunudur.", "old search + langlinks path");
});

test("browserLanguage off renders the plugin's own text in English", async () => {
  await setup({ settings: { browserLanguage: "false", showDescription: "false" } });
  const { html } = await run("BLUS30464");
  assert.doesNotMatch(html, /\{\{ t:/, "no translation tags left for degoog to localise");
  assert.match(html, />Playable</);
  assert.match(html, />RPCS3 compatibility</);
  const pc = await pcHtml("hollow knight");
  assert.doesNotMatch(pc, /\{\{ t:/);
  assert.match(pc, /class="media-game-deck-label">Verified</);
});

test("plain search ignores a trailing 'game' / 'video game' / 'oyunu'", async () => {
  await setup({ settings: { showDescription: "false" } });
  for (const query of ["hollow knight game", "Hollow Knight video game", "hollow knight videogame", "hollow knight oyunu"]) {
    assert.equal(nameOf((await run(query)).html), "Hollow Knight", query);
  }
  assert.deepEqual(await run("game"), { title: "", html: "" });
});

test("a game whose name ends in 'game' still matches as typed", async () => {
  await setup({
    settings: { showDescription: "false" },
    steamApps: { 837470: { name: "Untitled Goose Game", reviews: 40000, year: 2020, deck: 3, tagids: [],
      platforms: { windows: true, mac: true, steamos_linux: false } } },
  });
  assert.equal(nameOf((await run("untitled goose game")).html), "Untitled Goose Game");
});

/* ------------------- plain search: similarity tiers, intent ------------------- */

const app = (name, reviews, year) => ({
  name, reviews, year, deck: 0, tagids: [], platforms: { windows: true, mac: false, steamos_linux: false },
});
const plainNames = async (query) => {
  const { html } = await run(query);
  return [...html.matchAll(/class="media-title">([^<]*)</g)].map((m) => m[1]);
};

test("plain search shows a popular game that starts with the search, word by word", async () => {
  await setup({ settings: { showDescription: "false" } });
  assert.deepEqual(await plainNames("hollow"), ["Hollow Knight"], "509k reviews, unpopular look-alikes stay out");
  assert.deepEqual(await plainNames("holl"), [], "half a word is not a match");
});

test("a looser match needs more reviews than an exact one", async () => {
  const settings = { showDescription: "false" };
  await setup({ settings, steamApps: { 10: app("Dark Souls", 2000, 2011), 11: app("Dark Souls III", 2500, 2016) } });
  assert.deepEqual(await plainNames("dark souls"), ["Dark Souls"], "the sequel needs 3x the limit");
  await setup({ settings, steamApps: { 10: app("Dark Souls", 2000, 2011), 11: app("Dark Souls III", 5000, 2016) } });
  assert.deepEqual(await plainNames("dark souls"), ["Dark Souls", "Dark Souls III"]);
});

test("a game word skips the review limit, so an unreleased game shows only then", async () => {
  await setup({ settings: { showDescription: "false" }, steamApps: { 20: app("Starfall Tactics", 0) } });
  assert.deepEqual(await plainNames("starfall tactics"), []);
  assert.deepEqual(await plainNames("starfall tactics game"), ["Starfall Tactics"]);
  assert.deepEqual(await plainNames("starfall tactics oyunu"), ["Starfall Tactics"]);
});

test("searches that are clearly not about a game never reach Steam", async () => {
  const fetcher = await setup();
  for (const query of ["how to fix wifi", "weather istanbul", "recipe for pancakes", "https://example.com", "what is the meaning of life"]) {
    assert.deepEqual(await run(query), { title: "", html: "" }, query);
  }
  assert.equal(fetcher.to("store.steampowered.com"), 0);
});

test("a company's name is not the start of its game's name", async () => {
  const by = (name, developer, publisher) => ({ ...app(name, 5000), developers: [developer], publishers: [publisher] });
  const steamApps = { 30: by("Google Earth VR", "Google", "Google"), 31: by("Microsoft Flight Simulator X", "Microsoft Game Studios", "Xbox Game Studios"), 34: by("Microsoft Flight Simulator 2024", "Asobo Studio", "Xbox Game Studios"), 32: by("Rust", "Rust", "Rust"), 33: by("Hollow Knight", "Team Cherry", "Team Cherry") };
  await setup({ settings: { showDescription: "false" }, steamApps });
  assert.deepEqual(await plainNames("google"), []);
  assert.deepEqual(await plainNames("microsoft"), []);
  assert.deepEqual(await plainNames("google earth vr"), ["Google Earth VR"]);
  assert.deepEqual(await plainNames("google earth"), ["Google Earth VR"], "more than the company's name");
  assert.deepEqual(await plainNames("google game"), ["Google Earth VR"], "a game word asks for its games");
  assert.deepEqual(await plainNames("rust"), ["Rust"], "a game named like its maker");
  assert.deepEqual(await plainNames("hollow"), ["Hollow Knight"]);
});

test("pcMinReviews is a number field", () => {
  const field = slot.settingsSchema.find((item) => item.key === "pcMinReviews");
  assert.equal(field.type, "number");
  assert.equal(field.min, "0");
});


test("pcLooseMatches off keeps plain search to the exact name", async () => {
  const settings = { showDescription: "false", pcLooseMatches: "false" };
  await setup({ settings });
  assert.deepEqual(await plainNames("hollow"), []);
  assert.deepEqual(await plainNames("hollow game"), [], "a game word does not bring partial names back");
  assert.deepEqual(await plainNames("hollow knight"), ["Hollow Knight"]);
  await setup({ settings, steamApps: { 10: app("Dark Souls", 2000, 2011), 11: app("Dark Souls III", 50000, 2016) } });
  assert.deepEqual(await plainNames("dark souls"), ["Dark Souls"]);
});

/* ------------------------- popular and indie games ------------------------ */

const firstTab = async (query) => {
  const html = (await run(query)).html;
  return tabLabels(html)[0] ?? nameOf(html);
};

test("popular and indie games open from a plain search", async () => {
  await setup({ steamApps: POPULAR_APPS, settings: { showDescription: "false" } });
  assert.match(await firstTab("the witcher 3"), /^The Witcher 3: Wild Hunt/);
  assert.match(await firstTab("elden ring"), /^ELDEN RING/);
  assert.match(await firstTab("cyberpunk 2077"), /^Cyberpunk 2077/);
  assert.match(await firstTab("stardew valley"), /^Stardew Valley/);
  assert.match(await firstTab("disco elysium"), /^Disco Elysium/);
  assert.match(await firstTab("hades"), /^Hades(?! II)/); assert.deepEqual(tabLabels((await run("hades")).html), ["Hades (PC, 2020)", "Hades II (PC, 2025)"]);
  assert.match(await firstTab("celeste"), /^Celeste/);
  assert.match(await firstTab("balatro"), /^Balatro/);
});

test("The Witcher 3 links the GOG GOTY pack; Stardew Valley the GOG game", async () => {
  await setup({ steamApps: POPULAR_APPS, settings: { showDescription: "false" } });
  assert.match((await run("the witcher 3")).html, /gog\.com\/en\/game\/the_witcher_3_wild_hunt_game_of_the_year_edition/);
  assert.match((await run("stardew valley")).html, /gog\.com\/en\/game\/stardew_valley/);
});

/* ------------------------- inside the media slot ------------------------- */

/** TMDB answers every search with one movie of this title; other hosts go to the game fake. */
const withTmdb = (games, title) => {
  const fetcher = async (url, init) => {
    const { hostname, pathname } = new URL(url);
    if (hostname !== "api.themoviedb.org") return games(url, init);
    games.urls.push(url);
    const movie = { id: 7, media_type: "movie", title, release_date: "2019-01-01", popularity: 50, vote_count: 5000 };
    return json(pathname.endsWith("/search/multi") ? { results: [movie] } : { ...movie, credits: { cast: [] } });
  };
  fetcher.urls = games.urls;
  return fetcher;
};

const setupWithTmdb = async (title, options = {}) => {
  const fetcher = withTmdb(fakeFetch(options), title);
  await _internals.clearCaches();
  slot.init({ template, fetch: fetcher });
  slot.configure({ apiKey: "test-key", showDescription: "false" });
  return fetcher;
};

test("movie and game tabs share one card", async () => {
  const fetcher = await setupWithTmdb("Hades", { steamApps: POPULAR_APPS });
  const labels = tabLabels((await slot.execute("hades", { ...context, fetch: fetcher })).html);
  assert.ok(labels.includes("Hades (PC, 2020)"), labels.join(" | "));
  assert.ok(labels.includes("Hades (Movie, 2019)"), labels.join(" | "));
  assert.ok(labels.length <= 6);
});

test("a game that shares only its subtitle gives way to a film of that name", async () => {
  const steamApps = { 251060: pcApp("Wargame: Red Dragon", 14000, 2014), 1: pcApp("007: From Russia with Love", 14000, 2005) };
  const cards = async (query, film, settings = {}) => {
    const fetcher = await setupWithTmdb(film, { steamApps });
    slot.configure({ apiKey: "test-key", showDescription: "false", ...settings });
    const { html } = await slot.execute(query, { ...context, fetch: fetcher });
    return Object.entries({ film: "themoviedb.org/movie/7", game: "store.steampowered.com/app/" }).filter(([, link]) => html.includes(link)).map(([card]) => card);
  };
  assert.deepEqual(await cards("red dragon", "Red Dragon"), ["film"]);
  assert.deepEqual(await cards("red dragon", "Another Film"), ["game"], "without the film the game stays");
  assert.deepEqual(await cards("red dragon", "Red Dragon Rising", { exactTitle: "false" }), ["film", "game"], "a loose film match has another name");
  assert.deepEqual(await cards("from russia with love", "From Russia with Love"), ["film", "game"], "the film's own game is no mere subtitle");
});

test("a title ID asks only the game source", async () => {
  const fetcher = await setupWithTmdb("Demon's Souls");
  const { html } = await slot.execute("BLUS30443", { ...context, fetch: fetcher });
  assert.match(html, /media-game-region--us/);
  assert.ok(!fetcher.urls.some((u) => /themoviedb|openlibrary/.test(u)), fetcher.urls.join("\n"));
});

test("a failing Steam keeps the movie tab", async () => {
  const fetcher = await setupWithTmdb("Celeste", { steamDown: true });
  assert.match((await slot.execute("celeste", { ...context, fetch: fetcher })).html, /Celeste/);
});

test("game settings reach the game source through media", async () => {
  await setup({ settings: { pcMinReviews: "100000000" } });
  assert.doesNotMatch(await pcHtml("hollow knight"), /store\.steampowered\.com/);
});

/* ---------------------------------- PS1 ---------------------------------- */

const compatLines = (html) => [...html.matchAll(/media-game-compat--(\w+)/g)].map((m) => m[1]);

test("PS1 serial opens a PS1 card with DuckStation compatibility", async () => {
  await setup();
  const { html } = await run("SLUS-00594");
  assert.match(html, /Metal Gear Solid/);
  assert.match(html, /platform\.ps1|PlayStation<|>PlayStation/);
  assert.match(html, /compatibilityDuckstation|DuckStation compatibility/);
  assert.deepEqual(compatLines(html), ["perfect"]);
  assert.match(html, /media-game-region--us/);
  assertTranslatable(html);
});

test("unrated PS1 game shows no compatibility line", async () => {
  await setup();
  const { html } = await run("SLUS-00067");
  assert.match(html, /Castlevania/);
  assert.deepEqual(compatLines(html), []);
});

test("a serial in both lists stays PS2", async () => {
  await setup();
  const { html } = await run("SLUS-21621");
  assert.equal(nameOf(html), "Persona 3");
});

test("a PS1 hint finds PS1 games by name", async () => {
  await setup();
  const { html } = await run("castlevania symphony of the night ps1");
  assert.equal(nameOf(html), "Castlevania: Symphony of the Night");
  assert.equal(nameOf((await run("castlevania symphony of the night")).html), "Castlevania: Symphony of the Night", "plain search too");
  const tabs = await run("metal gear solid psx");
  assert.match(tabs.html, /Metal Gear Solid/);
});

/* ------------------------------ GameTDB consoles ------------------------------ */

test("mario kart wii opens a Wii card without compatibility", async () => {
  await setup();
  const { html } = await run("mario kart wii");
  assert.equal(nameOf(html), "Mario Kart Wii");
  assert.match(html, /<span class="media-game-id">RMCE01<\/span>/, "US release first");
  assert.match(html, /wiki\.dolphin-emu\.org\/index\.php\?title=RMCE01/);
  assert.deepEqual(compatLines(html), []);
  assertTranslatable(html);
});

test("a game with another name in each region is one card, by its product code", async () => {
  await setup();
  for (const [console, id] of [["wii", "RZQE01"], ["3ds", "AZQE"], ["nintendo switch", "AZQ2A"]]) {
    const { html } = await run(`zipper ${console}`);
    assert.deepEqual([...html.matchAll(/class="media-title">([^<]*)</g)].map((m) => m[1]), ["Zipper Quest"], console);
    assert.ok(html.includes(`<span class="media-game-id">${id}</span>`), console);
  }
});

test("GALE01 opens a GameCube card and TMDB is still asked", async () => {
  const fetcher = await setupWithTmdb("Melee");
  const { html } = await slot.execute("GALE01", { ...context, fetch: fetcher });
  assert.match(html, /Super Smash Bros\. Melee/);
  assert.match(html, /\(GameCube\)|platform\.gc|GameCube/);
  assert.ok(fetcher.urls.some((u) => /themoviedb/.test(u)), "Nintendo IDs are not exclusive");
});

test("an ID-shaped word that misses GameTDB leaves TMDB alone", async () => {
  const fetcher = await setupWithTmdb("Bake01");
  const { html } = await slot.execute("BAKE01", { ...context, fetch: fetcher });
  assert.match(html, /Bake01/);
  assert.doesNotMatch(html, /media-game-id/);
});

test("region variants collapse to one US tab, DS by hint", async () => {
  await setup();
  const { html } = await run("new super mario bros. nds");
  assert.match(html, /<span class="media-game-id">A2DE<\/span>/);
  assert.match((await run("mario kart 7")).html, /<span class="media-game-id">AMKE<\/span>/, "3DS by exact name");
});

test("one name on Wii U and Switch is one card: the newest console's, the other a line on it", async () => {
  await setup({ noWikipedia: true }); // no Wikipedia page: links fall back to GameTDB
  const { html } = await run("the legend of zelda breath of the wild");
  assert.deepEqual(tabLabels(html), []);
  assert.match(html, /gametdb\.com\/Switch\/AAAAA/);
  assert.equal(alsoOn(html), "Wii U");
  assertTranslatable(html);
  assert.equal(tabLabels((await run("breath of the wild nintendo switch")).html).length, 0, "single card has no tab bar");
  assert.match((await run("breath of the wild nintendo switch")).html, /AAAAA/);
});

/* --------------------------- Azahar and Cemu compat --------------------------- */

test("3DS card shows Azahar compatibility", async () => {
  await setup();
  const { html } = await run("mario kart 7");
  assert.deepEqual(compatLines(html), ["perfect"]);
  assert.match(html, /compatibilityAzahar|Azahar compatibility/);
  assertTranslatable(html);
});

test("untested 3DS game shows no compatibility line", async () => {
  await setup({ azahar: [{ ...AZAHAR_LIST[0], compatibility: 99 }] });
  assert.deepEqual(compatLines((await run("mario kart 7")).html), []);
});

test("Wii U card shows the Cemu rating and links the Cemu wiki", async () => {
  await setup({ settings: { showDescription: "false" } });
  const { html } = await run("breath of the wild wii u");
  assert.deepEqual(compatLines(html), ["perfect"]);
  assert.match(html, /compatibilityCemu|Cemu compatibility/);
  assert.match(html, /wiki\.cemu\.info\/wiki\/The_Legend_of_Zelda(?::|%3A)_Breath_of_the_Wild/);
});

test("a Cemu wiki failure keeps the Wii U card", async () => {
  await setup({ cemuDown: true });
  const { html } = await run("breath of the wild wii u");
  assert.match(html, /ALZE01/);
  assert.deepEqual(compatLines(html), []);
});

test("compatibility off hides Azahar and Cemu", async () => {
  await setup({ settings: { showCompatibility: "false" } });
  assert.deepEqual(compatLines((await run("mario kart 7")).html), []);
  assert.deepEqual(compatLines((await run("breath of the wild wii u")).html), []);
});

/* ------------------------------- GOG fallback ------------------------------- */

test("a Steam miss falls back to an exact GOG match", async () => {
  await setup({ settings: { showDescription: "false" } });
  const { html } = await run("fallout 2");
  assert.equal(nameOf(html), "Fallout 2");
  assert.match(html, /gog\.com\/en\/game\/fallout_2/);
  assert.match(html, /1998/);
  assert.match(html, /Role-playing, Turn-based/);
  assert.match(html, /images\.gog-statics\.com%2Ffallout2\.webp/, "GOG serves the cover as WebP too");
  assert.doesNotMatch(html, /store\.steampowered\.com/);
  assertTranslatable(html);
});

test("a GOG card shows the game's Wikipedia summary, found on the PC platforms", async () => {
  // Wikidata lists old GOG games on MS-DOS (Q170434), not on "personal computer".
  await setup({ wikidataSitelinks: { enwiki: "Fallout 2" }, wikidataPlatform: "Q170434" });
  const { html } = await run("fallout 2");
  assert.equal(nameOf(html), "Fallout 2");
  assert.match(html, /Skate 3 is a skateboarding video game\./);
});

test("a GOG match under the review floor needs a game word", async () => {
  await setup();
  assert.deepEqual(await run("obscure retro"), { title: "", html: "" });
  assert.equal(nameOf((await run("obscure retro game")).html), "Obscure Retro");
});

test("a lone GOG match is one card from one catalog request", async () => {
  await setup({ settings: { showDescription: "false" } });
  assert.equal(tabLabels((await run("fallout 2")).html).length, 0, "one card, no tab bar");
  const fetcher = await setup({ settings: { showDescription: "false" } });
  await run("fallout 2");
  assert.ok(fetcher.to("catalog.gog.com") >= 1);
});

/* ----------------------------- names from users ----------------------------- */

test("an unknown PCSX2 rating shows no compatibility line", async () => {
  await setup();
  const { html } = await run("SLUS-29999");
  assert.match(html, /Unrated Test Game/);
  assert.deepEqual(compatLines(html), []);
});

test("one emulator compatibility setting covers PCSX2 too", async () => {
  await setup({ settings: { showDescription: "false" } });
  assert.notDeepEqual(compatLines((await run("SLUS-21621")).html), []);
  await setup({ settings: { showCompatibility: "false", showDescription: "false" } });
  assert.deepEqual(compatLines((await run("SLUS-21621")).html), []);
  assert.ok(!slot.settingsSchema.some((field) => field.key === "showCompat"));
});

test("a long game name is still searched", async () => {
  await setup({ settings: { showDescription: "false" } });
  const { html } = await run("The Chronicles of Narnia: The Lion, the Witch and the Wardrobe");
  assert.match(html, /GNAE4Q/);
});

/* ------------------------------ review findings ------------------------------ */

test("a mixed-case DuckStation serial starts its own entry", () => {
  const db = _internals.parseDuckStationDb(`SCES-03876:\n  name: "First"\nSCEs-03880:\n  name: "Second"\n`);
  assert.equal(db.get("SCES-03876").name, "First");
  assert.equal(db.get("SCES-03880").name, "Second");
});

test("a PS1 card reached by a PS2-shaped serial asks Wikidata for a PS1 game", async () => {
  const fetcher = await setup();
  await run("SLUS-00594");
  const searches = fetcher.urls.filter((u) => /wikidata/.test(u) && /P400/.test(decodeURIComponent(u)));
  assert.ok(searches.length && searches.every((u) => decodeURIComponent(u).includes("P400=Q10677")), searches.join("\n"));
});

test("a stalled console list does not cost the PC result", async () => {
  await setup({ stalled: ["www.gametdb.com"] });
  const { html } = await run("hollow knight");
  assert.match(html, /store\.steampowered\.com\/app\/367520/);
});

test("a stalled GOG does not cost the console fallback", async () => {
  await setup({ steamApps: {}, stalled: ["catalog.gog.com"] });
  assert.equal(nameOf((await run("persona 3")).html), "Persona 3");
});

test("a stalled Azahar list keeps the PC card and the 3DS card", { timeout: 15000 }, async () => {
  await setup({ steamApps: { 1: pcApp("Mario Kart 7", 5000, 2011) }, stalledPaths: ["/azahar-emu/"], settings: { showDescription: "false" } });
  const { html } = await run("mario kart 7");
  assert.equal(nameOf(html), "Mario Kart 7");
  assert.equal(alsoOn(html), "3DS");
  assert.deepEqual(compatLines(html), [], "no Azahar line without its list");
});

test("a slow Steam miss, a stalled GOG and a slow wiki still give the console card", { timeout: 15000 }, async () => {
  await setup({
    steamApps: {},
    stalled: ["catalog.gog.com"],
    delays: { "store.steampowered.com": 4000, "en.wikipedia.org": 2000 },
  });
  assert.equal(nameOf((await run("persona 3")).html), "Persona 3");
});

test("a slow Steam match and a stalled RPCS3 keep the PC card and the PS3 card", { timeout: 15000 }, async () => {
  await setup({
    steamApps: { 1: pcApp("Skate 3", 5000, 2010) },
    stalled: ["rpcs3.net"],
    delays: { "store.steampowered.com": 4000 },
    settings: { showDescription: "false" },
  });
  const { html } = await run("skate 3");
  assert.equal(nameOf(html), "Skate 3");
  assert.equal(alsoOn(html), "PS3");
  assert.deepEqual(compatLines(html), [], "no RPCS3 line without its answer");
});

test("a console word that is part of the name still finds the exact game", async () => {
  await setup({ settings: { showDescription: "false" } });
  assert.match((await run("mario kart wii")).html, /<span class="media-game-id">RMCE01<\/span>/, "not the mod Mario Kart 6");
  assert.match((await run("wii sports")).html, /RSPE01/);
});

test("a name with a console lists every distinct game on it, one card each", async () => {
  await setup({ settings: { showDescription: "false" } });
  assert.deepEqual(tabLabels((await run("persona ps3")).html), ["Persona 3 (PS3)", "Persona 4 Arena (PS3)", "Persona 5 (PS3)"]);
  assert.deepEqual(tabLabels((await run("persona ps2")).html), ["Persona 3 (PS2)", "Persona 4 (PS2)"], "Persona 3 [Japan] is the same game");
  assert.deepEqual(tabLabels((await run("test game ps3")).html).length, 6, "at most six");
});

test("a name with a console that matches one game exactly shows only that game", async () => {
  await setup({ settings: { showDescription: "false" } });
  const { html } = await run("persona 3 ps3");
  assert.equal(nameOf(html), "Persona 3");
  assert.deepEqual(tabLabels(html), [], "one card, no tab bar");
});

test("a console game found by its name carries its Wikidata item, whichever search found it", async () => {
  await setup({ wikidataSitelinks: { enwiki: "Persona 3" } });
  const { games } = await at("index.ts");
  // The newest console's card, one exact name on a console, and a list of the games on it.
  for (const raw of ["persona 3", "persona 3 ps3", "persona ps3"]) {
    const [tab] = await games.tabs({ raw, isbn: null, bookTitle: null }, context);
    assert.deepEqual([tab.label, tab.ref], ["Persona 3 (PS3)", { type: "game", id: "Q1653694" }], raw);
  }
});

test("region copies that share any name are one game", async () => {
  // BAANC/BAANA share a product code; BAANA and AC2GA share a name.
  await setup({ settings: { showDescription: "false" } });
  assert.equal(tabLabels((await run("mario rabbids nintendo switch")).html).length, 2, "Kingdom Battle and Sparks of Hope");
});

test("a hinted search waits once, and longer, for a console list still downloading", { timeout: 15000 }, async () => {
  await setup({ delays: { "www.gametdb.com": 4000 }, settings: { showDescription: "false" } });
  assert.match((await run("mario kart wii")).html, /<span class="media-game-id">RMCE01<\/span>/);
});

test("accents do not hide a game: pokemon finds Pokémon", async () => {
  await setup({ settings: { showDescription: "false" } });
  assert.equal(nameOf((await run("pokemon sword nintendo switch")).html), "Pokémon Sword");
  assert.equal(_internals.normalizeName("Ōkami"), "okami");
});

/* ------------------------------ series, facts ------------------------------ */

const claim = (id, ordinal) => ({
  mainsnak: { datavalue: { value: { id } } },
  qualifiers: ordinal ? { P1545: [{ datavalue: { value: ordinal } }] } : {},
});

/**
 * Wikidata answers from `entities` (QID → { claims, labels, descriptions, sitelinks }, plain strings
 * for labels/descriptions/sitelinks) and `searchHits` (srsearch → QIDs); Wikipedia summaries from `summaries`.
 */
function wikidataStub(entities, { searchHits = {}, summaries = {}, sections = {} } = {}) {
  const fetcher = async (url) => {
    const { hostname, pathname, searchParams } = new URL(url);
    fetcher.urls.push(url);
    if (hostname === "www.wikidata.org" && searchParams.get("action") === "wbgetentities") {
      const languages = (searchParams.get("languages") ?? "").split("|");
      const sites = (searchParams.get("sitefilter") ?? "").split("|");
      const values = (map = {}, keys) =>
        Object.fromEntries(Object.entries(map).filter(([key]) => keys.includes(key)).map(([key, value]) => [key, { value }]));
      const result = Object.fromEntries(
        searchParams.get("ids").split("|").map((id) => {
          const entity = entities[id] ?? {};
          return [id, {
            id,
            claims: entity.claims ?? {},
            labels: values(entity.labels, languages),
            descriptions: values(entity.descriptions, languages),
            sitelinks: Object.fromEntries(
              Object.entries(entity.sitelinks ?? {}).filter(([site]) => sites.includes(site)).map(([site, title]) => [site, { site, title }]),
            ),
          }];
        }),
      );
      return json({ entities: result });
    }
    if (hostname === "www.wikidata.org" && searchParams.get("list") === "search") {
      return json({ query: { search: (searchHits[searchParams.get("srsearch")] ?? []).map((title) => ({ title })) } });
    }
    if (hostname.endsWith(".wikipedia.org") && pathname.endsWith("/api.php") && searchParams.get("action") === "parse") {
      const found = sections[`${hostname.split(".")[0]}:${searchParams.get("page")}`];
      if (found === "hang") return new Promise(() => {});
      return found ? json({ parse: { sections: found } }) : new Response("", { status: 404 });
    }
    if (hostname.endsWith(".wikipedia.org") && pathname.endsWith("/api.php")) {
      return json({ query: { search: Object.keys(summaries).map((page) => ({ title: page.replaceAll("_", " ") })) } });
    }
    if (hostname.endsWith(".wikipedia.org") && pathname.includes("/page/summary/")) {
      const summary = summaries[decodeURIComponent(pathname.split("/").pop())];
      return summary ? json(summary) : new Response("", { status: 404 });
    }
    return new Response("", { status: 404 });
  };
  fetcher.urls = [];
  return fetcher;
}

test("a game's series and entry number come from Wikidata P179 and P1545", async () => {
  await _internals.clearCaches();
  const fetcher = wikidataStub({
    Q4267401: { claims: { P179: [claim("Q18935909", "3")] }, descriptions: { en: "2015 action role-playing video game" } },
    Q18935909: { labels: { en: "The Witcher" }, sitelinks: { enwiki: "The Witcher (video game series)" } },
  });
  const facts = await _internals.gameFacts("Q4267401", fetcher, "en");
  assert.deepEqual(facts.series, {
    name: "The Witcher", ordinal: "3", url: "https://en.wikipedia.org/wiki/The_Witcher_(video_game_series)",
  });
  assert.equal(facts.description, "2015 action role-playing video game");
});

test("the series link opens at the page's list of games", async () => {
  await _internals.clearCaches();
  const section = (line, anchor) => ({ line, anchor });
  const fetcher = wikidataStub(
    {
      Q4267401: { claims: { P179: [claim("Q18935909", "3")] } },
      Q18935909: { labels: { en: "The Witcher" }, sitelinks: { enwiki: "The Witcher (video game series)" } },
      Q1: { claims: { P179: [claim("Q2", "1")] } },
      Q2: { labels: { en: "Drakengard" }, sitelinks: { enwiki: "Drakengard and Nier" } },
      Q3: { claims: { P179: [claim("Q4")] } },
      Q4: { labels: { en: "Mass Effect" }, sitelinks: { enwiki: "Mass Effect" } },
    },
    {
      sections: {
        "en:The Witcher (video game series)": [section("Gameplay", "Gameplay"), section("Releases", "Releases"), section("Main series", "Main_series")],
        "en:Drakengard and Nier": [section("<i>Other games</i>", "Other_games"), section("Games", "Games")],
        "en:Mass Effect": [section("Setting", "Setting"), section("Gameplay", "Gameplay")],
      },
    },
  );
  assert.equal((await _internals.gameFacts("Q4267401", fetcher, "en")).series.url, "https://en.wikipedia.org/wiki/The_Witcher_(video_game_series)#Releases");
  assert.equal((await _internals.gameFacts("Q1", fetcher, "en")).series.url, "https://en.wikipedia.org/wiki/Drakengard_and_Nier#Games");
  assert.equal((await _internals.gameFacts("Q3", fetcher, "en")).series.url, "https://en.wikipedia.org/wiki/Mass_Effect", "no games section keeps the bare page");
});

test("a late games section keeps the facts and the bare series page", async () => {
  await _internals.clearCaches();
  const fetcher = wikidataStub(
    {
      Q1: { claims: { P179: [claim("Q2", "1")], P136: [claim("Q3")] } },
      Q2: { labels: { en: "Drakengard" }, sitelinks: { enwiki: "Drakengard and Nier" } },
      Q3: { labels: { en: "hack and slash" } },
    },
    { sections: { "en:Drakengard and Nier": "hang" } },
  );
  const started = Date.now();
  const facts = await _internals.gameFacts("Q1", fetcher, "en", { until: Date.now() + 600 });
  assert.ok(Date.now() - started < 600, "back before the card's deadline");
  assert.equal(facts.series.url, "https://en.wikipedia.org/wiki/Drakengard_and_Nier");
  assert.deepEqual(facts.genres.map(({ text }) => text), ["hack and slash"]);
});

test("of several series claims the numbered one wins; no number keeps the name", async () => {
  await _internals.clearCaches();
  const fetcher = wikidataStub({
    Q15225985: { claims: { P179: [claim("Q119857452"), claim("Q1083352", "5")] } },
    Q1083352: { labels: { en: "Persona" }, sitelinks: { enwiki: "Persona (series)" } },
    Q119857452: { labels: { en: "Megami Tensei" } },
    Q2521832: { claims: { P179: [claim("Q952606")] } },
    Q952606: { labels: { en: "Ultima" } },
  });
  assert.deepEqual((await _internals.gameFacts("Q15225985", fetcher, "en")).series, {
    name: "Persona", ordinal: "5", url: "https://en.wikipedia.org/wiki/Persona_(series)",
  });
  assert.deepEqual((await _internals.gameFacts("Q2521832", fetcher, "en")).series, {
    name: "Ultima", ordinal: "", url: "https://www.wikidata.org/wiki/Q952606",
  });
});

test("a series label falls back to English, then to the sitelink title; trwiki link wins for tr", async () => {
  await _internals.clearCaches();
  const fetcher = wikidataStub({
    Q838707: { claims: { P179: [claim("Q188196", "6")] } },
    Q188196: { labels: { en: "Mario Kart" }, sitelinks: { enwiki: "Mario Kart", trwiki: "Mario Kart" } },
    Q1: { claims: { P179: [claim("Q2")] } },
    Q2: { sitelinks: { enwiki: "Some Series" } },
    Q3: { claims: { P179: [claim("Q4")] } },
    Q4: {},
  });
  assert.deepEqual((await _internals.gameFacts("Q838707", fetcher, "tr")).series, {
    name: "Mario Kart", ordinal: "6", url: "https://tr.wikipedia.org/wiki/Mario_Kart",
  });
  assert.equal((await _internals.gameFacts("Q1", fetcher, "en")).series?.name, "Some Series");
  assert.equal((await _internals.gameFacts("Q3", fetcher, "en")).series, null, "a series with no name gives no line");
});

test("no P179 means no series; descriptions stay in their language; a Steam app id finds its item", async () => {
  await _internals.clearCaches();
  const fetcher = wikidataStub(
    { Q23013817: { descriptions: { en: "2016 indie farming simulation role-playing video game" } } },
    {
      searchHits: { "haswbstatement:P1733=292030 -haswbstatement:P31=Q60997816": ["Q4267401"] },
      summaries: { Mario_Kart_Wii: { extract: "Mario Kart Wii is a kart racing video game.", wikibase_item: "Q838707" } },
    },
  );
  const facts = await _internals.gameFacts("Q23013817", fetcher, "tr");
  assert.equal(facts.series, null);
  assert.equal(facts.description, "");
  assert.equal(await _internals.steamGameQid(292030, fetcher), "Q4267401");
  assert.equal(await _internals.steamGameQid(1, fetcher), null);
  assert.equal((await _internals.fetchWikiSummary("Mario Kart Wii", fetcher, "Wii"))?.qid, "Q838707");
});

/* ------------------------------ series line ------------------------------ */

const GAME_FACTS = {
  Q20: { claims: { P179: [claim("Q21", "1")] }, descriptions: { en: "2017 metroidvania video game" }, sitelinks: { enwiki: "Hollow Knight" } },
  Q21: { labels: { en: "Hollow Knight" }, sitelinks: { enwiki: "Hollow Knight (series)" } },
  Q1653694: { claims: { P179: [claim("Q31789025", "3")], P178: [claim("Q100")], P57: [claim("Q101")], P136: [claim("Q102"), claim("Q103")] } },
  Q100: { labels: { en: "EA Black Box" } },
  Q102: { labels: { en: "sports game" } },
  Q103: { labels: { en: "skateboarding game" } },
  Q101: { labels: { en: "Some Director" } },
  Q31789025: { labels: { en: "Skate" }, sitelinks: { enwiki: "Skate (series)" } },
};
const seriesSetup = (settings = {}, options = {}) =>
  setup({ settings, wikidataFacts: GAME_FACTS, steamQids: { 367520: "Q20" }, ...options });
const seriesText = (html) => /class="media-game-series"[^>]*>([^<]*)</.exec(html)?.[1] ?? null;
const factRequests = (fetcher) => fetcher.urls.filter((u) => /wikidata\.org/.test(u) && /props=claims|P1733/.test(decodeURIComponent(u))).length;

test("every game card names its series and entry number", async () => {
  await seriesSetup();
  let { html } = await run("hollow knight");
  assert.equal(seriesText(html), "Hollow Knight · #1", "Steam card");
  assert.match(html, /href="https:\/\/en\.wikipedia\.org\/wiki\/Hollow_Knight_\(series\)"/);
  assertTranslatable(html);
  ({ html } = await run("skate 3"));
  assert.equal(seriesText(html), "Skate · #3", "GOG card, from its Wikipedia summary's item");
  assert.match(html, /media-icon--gog/);
  ({ html } = await run("BLUS30464"));
  assert.equal(seriesText(html), "Skate · #3", "console card");
  assert.match(html, /· sports game, skateboarding game ·/, "a console card shows Wikidata's genres in its meta line");
  assertTranslatable(html);
});

test("the English words of a card's upper-case line say so: a Turkish page would write PLAYSTATİON", async () => {
  const meta = async (query, locale = "tr-TR") => metaOf((await slot.execute(query, { ...context, locale })).html);
  const facts = { ...GAME_FACTS, Q102: { labels: { en: "sports game", de: "Sportspiel" } } };
  await seriesSetup({}, { wikidataFacts: facts });
  const ps3 = await meta("BLUS30464", "de-DE");
  assert.ok(ps3.startsWith('<span lang="en">{{ t:plugin-media.games.platform.ps3 }}</span> · '), ps3);
  assert.ok(ps3.includes('· Sportspiel, <span lang="en">skateboarding game</span> ·'), `${ps3}: only the genre with no German name is English`);
  assert.ok((await meta("hollow knight")).includes('<span lang="en">Metroidvania, Platformer, Souls-like</span>'), "Steam's tags");
  assert.ok((await meta("fallout 2")).includes('<span lang="en">Role-playing, Turn-based</span>'), "GOG's genres");
});

test("the series line follows its toggles and costs nothing when off", async () => {
  await seriesSetup({ showSeries: "false" });
  assert.equal(seriesText((await run("hollow knight")).html), null);
  const fetcher = await seriesSetup({ showDetails: "false" });
  const plain = (await run("BLUS30464")).html;
  assert.equal(seriesText(plain), null);
  assert.doesNotMatch(plain, /skateboarding game/, "no genres with the details off");
  assert.equal(factRequests(fetcher), 0, "no Wikidata request with the details off");
  await seriesSetup({ showDescription: "false" });
  const { html } = await run("BLUS30464");
  assert.equal(seriesText(html), "Skate · #3", "the summary is still read for its item");
  assert.doesNotMatch(html, /skateboarding video game/, "but its text is not shown");
});

test("a Wikidata outage keeps the card and its description", async () => {
  await seriesSetup({}, { wikidataStatus: 429 });
  const { html } = await run("BLUS30464");
  assert.equal(nameOf(html), "Skate 3");
  assert.match(html, /Skate 3 is a skateboarding video game\./);
  assert.equal(seriesText(html), null);
});

const metaOf = (html) => /class="media-meta">(.*?)<\/div>/.exec(html)?.[1] ?? "";

test("the meta line uses the Wikidata description in the page's language, else stays as it was", async () => {
  await seriesSetup();
  let meta = metaOf((await run("hollow knight")).html);
  assert.match(meta, /2017 metroidvania video game/);
  assert.match(meta, /2017 metroidvania video game · <span lang="en">Metroidvania, Platformer/, "the genres stay next to the description");
  assert.doesNotMatch(meta, /· 2017 ·/, "and the separate year");
  await seriesSetup();
  meta = metaOf((await slot.execute("hollow knight", { ...context, locale: "tr-TR" })).html);
  assert.doesNotMatch(meta, /metroidvania video game/, "no English description on a Turkish page");
  assert.match(meta, /2017 · <span lang="en">Metroidvania, Platformer/);
  await seriesSetup({ showDetails: "false" });
  meta = metaOf((await run("hollow knight")).html);
  assert.doesNotMatch(meta, /metroidvania video game|Metroidvania, Platformer/);
});

/* --------------------------------- credits --------------------------------- */

test("infobox credits: lists, links, notes and comments are cleaned", () => {
  const wikitext = [
    "{{Infobox video game",
    "| title = Something",
    "| developer = [[CD Projekt Red]]{{efn|Additional programming by D3T. Ported by [[Saber Interactive]].}}",
    "| director = {{ubl|Konrad Tomaszkiewicz|Mateusz Kanik}}<ref>{{Refurl|url=https://x|title=y}}</ref>",
    "| producer = <!-- Blank because of Wikidata -->",
    "| artist = {{Unbulleted list|Masayoshi Suto|[[Shigenori Soejima]]|Mumon Usuda (''Royal'')}}{{efn|note}}",
    "| designer = [[Richard Garriott]]<br>[[Chris Roberts (video game developer)|Chris Roberts]]",
    "| composer = [[Darren Korb]]",
    "}}",
    "'''Something''' is a game.",
  ].join("\n");
  assert.deepEqual(_internals.parseInfoboxCredits(wikitext), {
    director: ["Konrad Tomaszkiewicz", "Mateusz Kanik"],
    artist: ["Masayoshi Suto", "Shigenori Soejima", "Mumon Usuda"],
  });
  const plain = "{{Infobox video game\n| director = {{Plainlist|\n* Yasuyuki Oyagi\n* [[Hideki Konno]] (Wii)\n}}\n| artist = Jen Zee, Joanne Tran\n}}";
  assert.deepEqual(_internals.parseInfoboxCredits(plain), {
    director: ["Yasuyuki Oyagi", "Hideki Konno"],
    artist: ["Jen Zee", "Joanne Tran"],
  });
  assert.deepEqual(_internals.parseInfoboxCredits("no infobox here"), {});
});

test("infobox names inside a template that only formats or links them are kept", () => {
  const credits = (fields) => _internals.parseInfoboxCredits(`{{Infobox video game\n${fields}\n}}`);
  assert.deepEqual(
    credits("| director = {{ill|Yoko Taro|ja|横尾太郎}}\n| producer = {{ubl|{{nowrap|Yosuke Saito}}|Jane&nbsp;Doe}}\n| artist = {{nowrap|Akihiko Yoshida}}"),
    { director: ["Yoko Taro"], producer: ["Yosuke Saito", "Jane Doe"], artist: ["Akihiko Yoshida"] },
  );
  assert.deepEqual(credits("| director = {{Interlanguage link|lt=Shown|Hideo Baba|ja}}, {{nowrap|1=A = B}}\n| artist = {{nihongo|Kazuma Kaneko|金子一馬}}{{efn|{{nowrap|a note}}}}"),
    { director: ["Hideo Baba", "A = B"], artist: ["Kazuma Kaneko"] });
  assert.deepEqual(credits("| director = {{nowrap|Ari Gibson<br>\nWilliam Pellen}}\n| producer = {{ill|2=ja|3=横尾太郎|1=Yoko Taro}}\n| artist = {{ill|2=ja}}"),
    { director: ["Ari Gibson", "William Pellen"], producer: ["Yoko Taro"] }, "a line break inside a value parts no values, and only the value named 1 is the name");
});

const INFOBOXES = {
  "Hollow Knight": "{{Infobox video game\n| director = {{ubl|Ari Gibson|William Pellen|Third Person|Fourth Person}}\n| artist = Ari Gibson\n}}",
};
const lineLabels = (html) => [...html.matchAll(/media-label">\{\{ t:plugin-media\.games\.labels\.(\w+) \}\}/g)].map((m) => m[1]);
const lineValue = (html, key) =>
  new RegExp(`labels\\.${key} \\}\\}</span> ([^<]*)<`).exec(html)?.[1] ?? null;

test("a game card lists its credits on separate lines after the platforms", async () => {
  await seriesSetup({}, { infoboxes: INFOBOXES });
  let { html } = await run("hollow knight");
  assert.deepEqual(lineLabels(html), ["platforms", "steamDeck", "developer", "publisher", "director", "artist", "series"]);
  assert.equal(lineValue(html, "developer"), "Team Cherry", "from the store");
  assert.equal(lineValue(html, "director"), "Ari Gibson, William Pellen, Third Person", "at most three names");
  assertTranslatable(html);
  ({ html } = await run("BLUS30464"));
  assert.equal(lineValue(html, "developer"), "EA Black Box", "a console card takes Wikidata's developer");
  assert.equal(lineValue(html, "director"), "Some Director", "and its director when the infobox has none");
});

test("credits follow their toggle and survive a failed infobox", async () => {
  let fetcher = await seriesSetup({ showCredits: "false" }, { infoboxes: INFOBOXES });
  let { html } = await run("hollow knight");
  assert.equal(lineValue(html, "developer"), null);
  assert.equal(fetcher.urls.filter((u) => /action=parse.*prop=wikitext/.test(u)).length, 0, "no infobox request with credits off");
  fetcher = await seriesSetup({}, { infoboxStatus: 500 });
  ({ html } = await run("hollow knight"));
  assert.equal(lineValue(html, "developer"), "Team Cherry");
  assert.equal(lineValue(html, "director"), null);
});

test("a Wikipedia list page is never taken for the game", async () => {
  await _internals.clearCaches();
  const fetcher = wikidataStub({}, {
    summaries: { List_of_roguelikes: { extract: "This is a list of roguelike video games.", wikibase_item: "Q379504" } },
  });
  assert.equal(await _internals.fetchWikiSummary("Tangledeep", fetcher, "PC"), null);
});

test("another game whose name holds this one's is never taken for it", async () => {
  // The page Wikidata's search and Wikipedia's search both give, and whether it is the game's.
  const pageFor = async (title, page) => {
    await _internals.clearCaches();
    const srsearch = `haswbstatement:P31=Q7889 haswbstatement:P400=Q8079 ${title}`;
    const summary = { extract: `${page} is a video game.`, wikibase_item: "Q1" };
    const summaries = { [encodeURIComponent(page.replaceAll(" ", "_"))]: summary, [page.replaceAll(" ", "_")]: summary };
    const viaWikidata = wikidataStub({ Q1: { sitelinks: { enwiki: page } } }, { searchHits: { [srsearch]: ["Q1"] }, summaries });
    const found = Boolean(await _internals.fetchWikiSummary(title, viaWikidata, "Wii"));
    await _internals.clearCaches();
    assert.equal(Boolean(await _internals.fetchWikiSummary(title, wikidataStub({}, { summaries }), "Wii")), found, `${title}: both searches agree`);
    return found;
  };
  assert.equal(await pageFor("Pac-Man", "Pac-Man Party"), false);
  assert.equal(await pageFor("Kung Fu", "Kung Fu Panda (video game)"), false);
  assert.equal(await pageFor("Samurai Warriors 2 - Empires", "Samurai Warriors"), false, "the number is part of the name");
  assert.equal(await pageFor("Pac-Man", "Pac-Man (video game)"), true);
  assert.equal(await pageFor("Last Guy", "The Last Guy"), true);
  assert.equal(await pageFor("Art Style: precipice", "Precipice (video game)"), true);
  assert.equal(await pageFor("Pokémon Sword", "Pokémon Sword and Shield"), true, "one page for two games");
  assert.equal(await pageFor("007: From Russia with Love", "From Russia with Love (video game)"), true, "the licence's number is not the game's");
});

test("a console game is found by its exact name without \"The\", however many names hold it", async () => {
  await _internals.clearCaches();
  const others = Array.from({ length: 12 }, (_, i) => `BLUS5000${String(i).padStart(2, "0")} = Last Guy Standing ${i}`.replace("BLUS5000", "BLUS500"));
  const list = `TITLES = https://www.gametdb.com (type: PS3 language: EN version: 1)\n${others.join("\n")}\nNPUA80068 = The Last Guy\n`;
  const rows = await _internals.searchTitles("ps3", "lastguy", async () => new Response(list));
  assert.equal(rows.length, 8);
  assert.deepEqual(rows.slice(0, 3).map((row) => row.name), ["The Last Guy", "Last Guy Standing 0", "Last Guy Standing 1"], "the exact name, then names that start with it, by name");
});

test("infobox credits: many unclosed links do not stall the parser", () => {
  const started = Date.now();
  const many = "| director = " + "[[a".repeat(20000) + "\n";
  _internals.parseInfoboxCredits("{{Infobox video game\n" + many + "| artist = [[Jen Zee]]\n}}");
  assert.ok(Date.now() - started < 1000, "linear time");
  assert.deepEqual(_internals.parseInfoboxCredits("{{Infobox video game\n| artist = [[Jen Zee|Jen]], [[Darren Korb]]\n}}"), {
    artist: ["Jen", "Darren Korb"],
  });
});

test("infobox credits: unclosed refs and comments do not stall the parser", () => {
  for (const noise of ["<ref>", "<!--", "<ref name=x>"]) {
    const started = Date.now();
    _internals.parseInfoboxCredits("{{Infobox video game\n| director = " + noise.repeat(20000) + "\n}}");
    assert.ok(Date.now() - started < 300, noise);
  }
  const text = "{{Infobox video game\n| director = A<ref>x|y</ref><!-- note --> B<ref name=z/>\n| artist = C\n}}";
  assert.deepEqual(_internals.parseInfoboxCredits(text), { director: ["A B"], artist: ["C"] });
});

test("infobox credits: a link shows the text after its first pipe, like Wikipedia", () => {
  assert.deepEqual(_internals.parseInfoboxCredits("{{Infobox video game\n| artist = [[A|B|C]]\n}}"), { artist: ["B|C"] });
});

test("infobox credits: offsets survive letters that grow when lowercased (İ)", () => {
  const text = "{{Infobox video game\n| director = Ali İnce<ref>note</ref>, Bora\n}}";
  assert.deepEqual(_internals.parseInfoboxCredits(text), { director: ["Ali İnce", "Bora"] });
});

test("infobox credits: deeply nested templates do not stall the parser", () => {
  const started = Date.now();
  const nested = "{{efn|".repeat(20000) + "x" + "}}".repeat(20000);
  assert.deepEqual(_internals.parseInfoboxCredits("{{Infobox video game\n| artist = Jen Zee" + nested + "\n}}"), { artist: ["Jen Zee"] });
  assert.ok(Date.now() - started < 500, `${Date.now() - started} ms`);
});

test("infobox credits: deeply nested list templates do not stall the parser", () => {
  const started = Date.now();
  const nested = "{{ubl|".repeat(160000) + "A" + "}}".repeat(160000);
  assert.deepEqual(_internals.parseInfoboxCredits("{{Infobox video game\n| artist = " + nested + "\n}}"), { artist: ["A"] });
  assert.ok(Date.now() - started < 1000, `${Date.now() - started} ms`);
});

test("game facts: a failed names request keeps the description and the enwiki page", async () => {
  await _internals.clearCaches();
  const stub = wikidataStub({
    Q9: { claims: { P179: [claim("Q8", "2")], P57: [claim("Q7")] }, descriptions: { en: "1999 video game" }, sitelinks: { enwiki: "Nine" } },
  });
  const fetcher = async (url) => (new URL(url).searchParams.get("props") === "labels|sitelinks" ? new Response("", { status: 429 }) : stub(url));
  const facts = await _internals.gameFacts("Q9", fetcher, "en");
  assert.equal(facts.description, "1999 video game");
  assert.equal(facts.enwiki, "Nine");
});

test("game facts: a long developer list leaves room for the director", async () => {
  await _internals.clearCaches();
  const developers = Array.from({ length: 60 }, (_, i) => claim(`Q${100 + i}`));
  const entities = { Q9: { claims: { P178: developers, P57: [claim("Q7")] } }, Q7: { labels: { en: "Director Name" } } };
  for (let i = 0; i < 60; i++) entities[`Q${100 + i}`] = { labels: { en: `Studio ${i}` } };
  const facts = await _internals.gameFacts("Q9", wikidataStub(entities), "en");
  assert.deepEqual(facts.credits.director, ["Director Name"]);
});

/* --------------------- title link, itch.io icon and card --------------------- */

/** The other platforms named on a card ("PS2 · PS3"), or null. */
const alsoOn = (html) => /class="media-game-also">[^<]*?\}\} ([^<]*)</.exec(html)?.[1] ?? null;
const titleHref = (html) => /href="([^"]*)"[^>]*class="media-title-link"/.exec(html)?.[1] ?? null;
const itchIcon = (html) => /class="media-icon media-icon--itch" href="([^"]*)"/.exec(html)?.[1] ?? null;
const HOLLOW_ITCH = { id: 7, title: "Hollow Knight", author: "Team Cherry", url: "https://teamcherry.itch.io/hollow-knight", ratings: 900 };
const CELESTE_ITCH = { id: 8, title: "Celeste", author: "Maddy Makes Games", url: "https://maddymakesgamesinc.itch.io/celeste", ratings: 2713, text: "Climb the mountain." };
const CELESTE_FAN = { id: 9, title: "Celeste", author: "A Fan", url: "https://fan.itch.io/celeste", ratings: 29 };
/** Sets up with these itch.io games on the top-rated list, already read. */
const itchSetup = async (games, options = {}) => {
  const fetcher = await setup({ itchPages: { "top-rated": [games.map(itchCell).join("")] }, ...options });
  await _internals.itchIndex(fetcher);
  await _internals.itchDownloaded();
  return fetcher;
};

test("a game's title opens its Wikipedia page, else the store it is sold on", async () => {
  await seriesSetup();
  assert.equal(titleHref((await run("hollow knight")).html), "https://en.wikipedia.org/wiki/Hollow_Knight", "Steam card, from the Wikidata item");
  await seriesSetup({ showDetails: "false", showDescription: "false" });
  assert.equal(titleHref((await run("hollow knight")).html), "https://en.wikipedia.org/wiki/Hollow_Knight", "details and description off too");
  await setup();
  assert.equal(titleHref((await run("hollow knight")).html), "https://store.steampowered.com/app/367520/", "no Wikidata item: the store");
  await seriesSetup({ showDescription: "false" });
  assert.equal(titleHref((await run("BLUS30464")).html), "https://en.wikipedia.org/wiki/Skate_3", "console card, description off");
  await seriesSetup();
  assert.match(titleHref((await run("fallout 2")).html), /^https:\/\/www\.gog\.com\//, "Wikipedia's only hit is another game: the store");
});

test("the other platforms also come from Wikidata (P400), PC systems and the card's own left out", async () => {
  const platforms = ["Q1406", "Q388", "Q63184502", "Q13361286", "Q5014725", "Q999999"].map((id) => ({ mainsnak: { datavalue: { value: { id } } } }));
  const facts = { ...GAME_FACTS, Q20: { ...GAME_FACTS.Q20, claims: { ...GAME_FACTS.Q20.claims, P400: platforms } } };
  await seriesSetup({}, { wikidataFacts: facts });
  assert.equal(alsoOn((await run("hollow knight")).html), "PS4 · Xbox One · PS5", "oldest first; Windows, Linux and an unknown item are not named");
});

test("the other platforms are Wikidata's when it has any: a list's game of that name can be another one", async () => {
  const on = (...ids) => ({ Q20: { claims: { P400: ids.map((id) => claim(id)) } } });
  const options = { steamApps: PERSONA_ON_STEAM, steamQids: { 2161700: "Q20" } };
  await seriesSetup({}, { ...options, wikidataFacts: on("Q1406", "Q63184502") });
  assert.equal(alsoOn((await run("persona 3")).html), "PS5");
  await seriesSetup({}, { ...options, wikidataFacts: on("Q1406") });
  assert.equal(alsoOn((await run("persona 3")).html), null, "only on PC");
  await seriesSetup({}, { ...options, wikidataFacts: on() });
  assert.equal(alsoOn((await run("persona 3")).html), "PS2 · PS3", "Wikidata names none: the lists do");
});

test("a passing Wikipedia or Wikidata error is asked again soon, not kept as \"nothing found\"", async () => {
  const realNow = Date.now;
  // The first round of requests fails, ten minutes later everything answers.
  const later = async (options, break_, look) => {
    const working = await seriesSetup({}, options);
    let broken = true;
    const fetcher = async (url, init) => (broken && break_(new URL(url))) || working(url, init);
    const before = await look(fetcher);
    broken = false;
    Date.now = () => realNow() + 10 * 60_000;
    try {
      return [before, await look(fetcher)];
    } finally {
      Date.now = realNow;
    }
  };
  const limited = () => json({ error: { code: "ratelimited" } });
  const failing = (test_) => (url) => (test_(url) ? limited() : null);
  const isWikidata = (url) => url.hostname === "www.wikidata.org";
  const isAction = (action) => (url) => url.hostname === "en.wikipedia.org" && url.searchParams.get("action") === action;

  assert.deepEqual(
    (await later({ infoboxes: INFOBOXES }, failing(isAction("parse")), (f) => _internals.infoboxCredits("Hollow Knight", f))).map((credits) => credits.artist),
    [undefined, ["Ari Gibson"]], "infobox");

  const wiki = (language, name = "Skate 3") => (f) => _internals.fetchWikiSummary(name, f, "PS3", language);
  const text = (list) => list.map((found) => found?.extract ?? null);
  const english = "Skate 3 is a skateboarding video game.";
  const turkish = "Skate 3, bir kaykay video oyunudur.";
  const down = (url) => (isWikidata(url) || url.hostname === "en.wikipedia.org" ? limited() : null);
  assert.deepEqual(text(await later({}, down, wiki("en"))), [null, english], "nothing found while both were busy");
  assert.deepEqual(text(await later({}, failing((url) => url.searchParams.get("prop") === "langlinks"), wiki("tr"))), [english, turkish], "English only until the translation can be looked up");
});

test("a film's card does not wait for a stalled Steam", { timeout: 15000 }, async () => {
  const base = await setupWithTmdb("Inception", { stalled: ["store.steampowered.com"] });
  const start = Date.now();
  const { html } = await slot.execute("inception", { ...context, fetch: base });
  assert.match(html, /Inception/);
  assert.ok(Date.now() - start < 4000, `${Date.now() - start} ms`);
});

test("a Steam app's Wikidata item is the game, not an edition of it", async () => {
  const edition = { Q21: { claims: { P31: [{ mainsnak: { datavalue: { value: { id: "Q60997816" } } } }] } } };
  await seriesSetup({}, { wikidataFacts: { ...GAME_FACTS, ...edition }, steamQids: { 367520: ["Q21", "Q20"] } });
  assert.equal(titleHref((await run("hollow knight")).html), "https://en.wikipedia.org/wiki/Hollow_Knight");
});

test("a Steam card links the same game on itch.io next to the Steam icon", async () => {
  await itchSetup([HOLLOW_ITCH]);
  const { html } = await run("hollow knight");
  assert.equal(itchIcon(html), "https://teamcherry.itch.io/hollow-knight");
  assert.ok(html.indexOf("media-icon--steam") < html.indexOf("media-icon--itch"), "after Steam");
  assertTranslatable(html);
  await itchSetup([{ ...HOLLOW_ITCH, author: "Someone Else" }]);
  assert.equal(itchIcon((await run("hollow knight")).html), null, "another maker: not the same game");
});

test("Wikidata's itch.io link (P7294) is enough, whoever the author", async () => {
  const facts = { ...GAME_FACTS, Q20: { ...GAME_FACTS.Q20, claims: { ...GAME_FACTS.Q20.claims, P7294: [{ mainsnak: { datavalue: { value: "https://teamcherry.itch.io/hk" } } }] } } };
  await itchSetup([], { wikidataFacts: facts, steamQids: { 367520: "Q20" } });
  assert.equal(itchIcon((await run("hollow knight")).html), "https://teamcherry.itch.io/hk");
  const bad = { ...facts, Q20: { ...facts.Q20, claims: { P7294: [{ mainsnak: { datavalue: { value: "https://evil.example/hk" } } }] } } };
  await itchSetup([], { wikidataFacts: bad, steamQids: { 367520: "Q20" } });
  assert.equal(itchIcon((await run("hollow knight")).html), null, "only an itch.io address");
});

test("a game only on itch.io gets its own card when it has enough ratings", async () => {
  await itchSetup([CELESTE_ITCH, CELESTE_FAN]);
  const { html } = await run("celeste");
  assert.equal(nameOf(html), "Celeste");
  assert.equal(itchIcon(html), "https://maddymakesgamesinc.itch.io/celeste", "the most rated one, not the fan game");
  assert.equal(titleHref(html), "https://maddymakesgamesinc.itch.io/celeste", "no Wikipedia page: itch.io");
  assert.match(html, /Climb the mountain\./);
  assertTranslatable(html);
  await itchSetup([{ ...CELESTE_ITCH, ratings: 99 }]);
  assert.equal((await run("celeste")).html, "", "fewer than 100 ratings");
  await itchSetup([{ ...CELESTE_ITCH, ratings: 99 }], { settings: { itchMinRatings: "50" } });
  assert.equal(nameOf((await run("celeste")).html), "Celeste", "the limit is a setting");
  await itchSetup([CELESTE_ITCH], { wikidataSitelinks: { enwiki: "Skate 3" }, wikidataPlatform: "Q16338" });
  assert.equal(titleHref((await run("celeste")).html), "https://maddymakesgamesinc.itch.io/celeste", "Wikidata's game of another name is not this one");
});

test("PS3 ids of every region and store are known", async () => {
  await setup({ settings: { showCompatibility: "false" } });
  for (const query of ["flower garden", "flower garden ps3", "NPUA80077", "npua-80077"]) {
    assert.equal(nameOf((await run(query)).html), "Flower Garden", query);
  }
  for (const query of ["NPUA8007", "BLOB12345", "NAPA12345"]) assert.equal((await run(query)).html, "", `${query} names nothing`);
  // An id keeps every other source from answering, so a word with five digits must not pass for one.
  for (const word of ["BLOB12345", "BLUE12345", "BLAH12345"]) assert.equal(_internals.identify(word), null, word);
  for (const id of ["BLJS10001", "BCAS20001", "BLET70001", "NPUP00001", "NPHK00001", "XCES00001"]) assert.equal(_internals.identify(id)?.platform, "ps3", id);
});

test("words in another alphabet count, and so do names", async () => {
  await setup({ settings: { showDescription: "false" } });
  assert.equal(nameOf((await run("bloodborne")).html), "Bloodborne");
  for (const query of ["bloodborne перевод на русский", "bloodborne 攻略"]) assert.equal((await run(query)).html, "", query);
  const steamApps = { 1: pcApp("鬼谷八荒 Tale of Immortal", 90000, 2021), 2: pcApp("三国志", 9000, 2020) };
  await setup({ settings: { showDescription: "false", pcLooseMatches: "false" }, steamApps });
  assert.equal(nameOf((await run("tale of immortal")).html), "鬼谷八荒 Tale of Immortal", "its Latin half names the game too");
  assert.equal(nameOf((await run("三国志")).html), "三国志");
  assert.deepEqual(_internals.nameWords("Kızıl Elma"), ["kizil", "elma"], "a dotless ı is an i, as in every other source");
  const { normalizeName, nameWords } = _internals;
  assert.notEqual(normalizeName("ゼルダ"), normalizeName("セルタ"), "a voiced kana is another letter");
  assert.equal(normalizeName("ゼルダ"), normalizeName("ゼルダ".normalize("NFD")), "however it is encoded");
  for (const [a, b] of [["Мой", "Мои"], ["їжак", "іжак"], ["ЎС", "УС"]]) assert.notEqual(normalizeName(a), normalizeName(b), `${a} is not ${b}`);
  assert.deepEqual(nameWords("हिन्दी खेल"), ["हिन्दी", "खेल"], "a vowel sign does not end a word");
  assert.deepEqual(nameWords("Pokémon Ёлка İzmir ❤️ 7"), ["pokemon", "елка", "izmir", "7"], "accents still go");
});

test("a Steam game under two names counts as the name searched for", async () => {
  const steamApps = { 1: pcApp("鬼谷八荒: Tale of Immortal", 90000, 2021) };
  const fetcher = await setupWithTmdb("Tale of Immortal", { steamApps });
  const { html } = await slot.execute("tale of immortal", { ...context, fetch: fetcher });
  assert.match(html, /themoviedb\.org\/movie\/7/);
  assert.match(html, /store\.steampowered\.com\/app\/1\//, "not a mere subtitle: the film does not replace it");

  await setup({ steamApps: { 2161700: { ...PERSONA_ON_STEAM[2161700], name: "女神異聞録 Persona 3" } }, settings: { showDescription: "false" } });
  const persona = (await run("persona 3")).html;
  assert.deepEqual(tabLabels(persona), [], "one game, one card");
  assert.equal(alsoOn(persona), "PS2 · PS3");
});

test("a slow cover does not hold back the card's other lookups", async () => {
  const fetcher = await setup({ settings: { steamGridDbApiKey: "key" }, delays: { "www.steamgriddb.com": 1700 }, sgdbGames: [{ id: 2, name: "PERSONA 3" }] });
  const card = run("SLUS-21621");
  await new Promise((resolve) => setTimeout(resolve, 1400));
  assert.ok(fetcher.to("en.wikipedia.org") > 0, "Wikipedia was asked while SteamGridDB still answers");
  const { html } = await card;
  assert.equal(nameOf(html), "Persona 3", "the list's name: SteamGridDB's came too late");
  assert.match(html, /cdn2\.steamgriddb\.com/, "the cover still arrives");
});

test("an ISBN is no game search", async () => {
  const { games } = await import("../plugins/kaos-machine/sources/games/index.ts");
  await setup();
  assert.equal(games.wants({ raw: "9780451524935", isbn: "9780451524935", bookTitle: null }), false);
  assert.equal(games.wants({ raw: "hades", isbn: null, bookTitle: null }), true);
});

test("a film whose name ends in 'Game' gets no tabs for games named after the rest", async () => {
  const steamApps = { 1: pcApp("Spy", 1, 2020), 2: pcApp("Spy Bros Prologue", 3, 2021) };
  const search = async (film) => {
    const fetcher = await setupWithTmdb(film, { steamApps });
    return (await slot.execute("spy game", { ...context, fetch: fetcher })).html;
  };
  const alone = await search("Spy Game");
  assert.match(alone, /themoviedb\.org\/movie\/7/);
  assert.doesNotMatch(alone, /store\.steampowered\.com/);
  assert.ok(tabLabels(await search("Another Film")).includes("Spy (PC, 2020)"), "without the film, 'game' asks for the game Spy");
});
