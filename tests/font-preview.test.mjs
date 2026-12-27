// Run: bun run test  (Fontsource faked; no network)
import assert from "node:assert/strict";
import test from "node:test";

const listed = (id, family, extra = {}) => ({ id, family, weights: [400, 700], styles: ["normal"], subsets: ["latin", "latin-ext"], ...extra });
const PIXELS = Array.from({ length: 20 }, (_, i) => listed(`pixel-${i}`, `Pixel ${i}`));
const FONTS = [
  listed("inter", "Inter"), listed("jetbrains-mono", "JetBrains Mono"), listed("odd", "<b>Odd"), ...PIXELS,
  listed("mochi", "Mochi", { subsets: ["japanese"] }), listed("rye", "Rye", { weights: [700], subsets: ["latin"] }), listed("ewert", "Ewert"),
];
const TAGS = [
  ...PIXELS.map(({ family }, i) => `${family},,/Theme/Pixel,${99 - i}`),
  "Inter,,/Theme/Pixel,20", "Not At Fontsource,,/Theme/Pixel,100", "Rye,,/Theme/Tuscan,60", "Ewert,,/Theme/Tuscan,90", "Rye,,/Theme/Woodtype,95", "<b>Odd,,/Theme/Stencil,80", "Mochi,,/Theme/Stencil,99",
].join("\n");
const detail = (id, extra = {}) => ({
  ...FONTS.find((font) => font.id === id), weights: [400, 700], styles: ["normal", "italic"], category: "sans-serif", license: "OFL-1.1", type: "google",
  unicodeRange: { latin: "U+0000-00FF", "latin-ext": "U+0100-02BA", "[0]": "U+4E00" },
  variants: Object.fromEntries([400, 700].map((weight) => [weight, Object.fromEntries(["normal", "italic"].map((style) => [style, { latin: {}, "latin-ext": {}, 0: {} }]))])),
  ...extra,
});

let loaded = 0;
const started = async ({ down = false, details = {}, fonts = FONTS, tags = TAGS } = {}) => {
  const urls = [];
  const fetch = async (url) => {
    urls.push(url);
    if (down) throw new Error("offline");
    const { host, pathname } = new URL(url);
    if (host === "raw.githubusercontent.com") return new Response(tags);
    if (host === "cdn.jsdelivr.net") return pathname.endsWith("/latin-400-normal.woff2") ? new Response("woff2") : new Response("", { status: 404 });
    const id = pathname.split("/")[3];
    return Response.json(id ? detail(id, details) : fonts);
  };
  const entries = new Map();
  const useCache = () => ({ get: async (key) => entries.get(key) ?? null, set: async (key, value) => void entries.set(key, value) });
  const mod = await import(`../plugins/font-preview/index.ts?${++loaded}`);
  mod.command.init({ routeUrl: (path) => `/api/plugin/my-font-preview/${path}`, fetch, useCache });
  return {
    mod, urls,
    card: async (query, locale = "en-US", more = {}) => (await mod.slot.execute(query, { locale, ...more })).html,
    bang: async (args, locale = "en-US", more = {}) => (await mod.command.execute(args, { locale, ...more })).html,
  };
};
const call = (mod, path) => mod.routes.find((route) => route.path === path.split("?")[0]).handler(new Request(`http://localhost${path}`));
const file = (mod, query) => call(mod, `/file?${query}`);
const quietly = async (run) => {
  const { warn } = console;
  console.warn = () => {};
  try {
    await run();
  } finally {
    console.warn = warn;
  }
};
const names = (html) => [...html.matchAll(/class="font-preview-link"[^>]*>([^<]*)</g)].map((match) => match[1]);

test("only a search that ends with font starts the plugin", async () => {
  const { slot } = await import("../plugins/font-preview/index.ts");
  for (const query of ["inter font", "Inter Font", "inter typeface", "inter yazı tipi", "inter fontu", "INTER YAZI TİPİ"]) assert.ok(slot.trigger(query), query);
  for (const query of ["inter", "font", "inter milan", "fontaine", "fontana di trevi", "fonts", "yazı tipleri", "!font", "!font pixel", "pixel !font", "font inter", "Font: Inter", "yazı tipi inter"]) assert.ok(!slot.trigger(query), query);
});

test("the card shows the font from this server, with its weights", async () => {
  const { card, urls } = await started();
  const html = await card("inter font");
  assert.match(html, /@font-face\{font-family:"fp-inter";font-style:italic;font-weight:700;[^}]*url\("api\/plugin\/my-font-preview\/file\?font=inter&name=latin-ext-700-italic"\)[^}]*unicode-range:U\+0100-02BA\}/);
  assert.equal(html.match(/@font-face/g).length, 8, "the numbered parts of Japanese or Korean fonts are left out");
  assert.ok(!html.includes("jsdelivr"));
  assert.match(html, /<option value="400" selected>/);
  assert.match(html, /contenteditable/);
  await card("inter font");
  assert.equal(urls.length, 2, "the list and the font are asked for once");
});

test("a font is found however its name is typed; one Fontsource lacks gives no card", async () => {
  const { card } = await started();
  assert.match(await card("jetbrainsmono font"), /JetBrains Mono/);
  assert.match(await card("Jetbrains-Mono font"), /JetBrains Mono/);
  assert.equal(await card("comic sans font"), "");
  assert.equal(await card("best font"), "");
});

test("the text to try has Turkish letters for a Turkish browser", async () => {
  const { card } = await started();
  assert.match(await card("inter font", "tr-TR"), /şoför/);
  assert.match(await card("inter font", "en-US"), /quick brown fox/);
});

test("a font without weight 400 or italics starts with what it has", async () => {
  const { card } = await started({ details: { weights: [700, 900], styles: ["normal"] } });
  const html = await card("inter font");
  assert.match(html, /<option value="700" selected>/);
  assert.doesNotMatch(html, /name="i"/);
});

test("names are escaped", async () => {
  const { card } = await started();
  const html = await card("<b>odd font");
  assert.ok(html.includes("&lt;b&gt;Odd") && !html.includes("<b>Odd"));
});

test("Fontsource down: no card and no error, and the next search asks again", async () => {
  const { card, urls } = await started({ down: true });
  await quietly(async () => {
    assert.equal(await card("inter font"), "");
    assert.equal(await card("inter font"), "");
  });
  assert.equal(urls.length, 2);
});

test("the server passes on font files and nothing else", async () => {
  const { mod, urls } = await started();
  const res = await file(mod, "font=inter&name=latin-400-normal");
  assert.equal(await res.text(), "woff2");
  assert.equal(res.headers.get("content-type"), "font/woff2");
  assert.match(res.headers.get("cache-control"), /max-age=\d+/);
  assert.equal((await file(mod, "font=inter&name=latin-900-normal")).status, 404);
  assert.equal(urls.length, 2);
  for (const query of ["", "font=../x&name=latin-400-normal", "font=inter&name=../../x", "font=inter&name=latin-400-normal.js", "font=inter%40latest&name=latin-400-normal"]) {
    assert.equal((await file(mod, query)).status, 400, query);
  }
  assert.equal(urls.length, 2, "a bad address is not asked for");
});

test("a file's server that does not answer is no error of the plugin", async () => {
  const { mod } = await started({ down: true });
  await quietly(async () => assert.equal((await file(mod, "font=inter&name=latin-400-normal")).status, 502));
});

test("the one file with a whole Japanese font is for its own letters, so that Latin text does not download it", async () => {
  const unicodeRange = { latin: "U+0000-00FF" };
  const rule = async (subsets) => /name=japanese-400-normal"\)[^}]*/.exec(await (await started({ details: { variants: { 400: { normal: subsets } }, unicodeRange } })).card("inter font"))[0];
  assert.match(await rule({ japanese: {}, latin: {} }), /unicode-range:U\+1100/);
  assert.doesNotMatch(await rule({ japanese: {} }), /unicode-range/, "without a Latin file it has the Latin letters too");
});

test("an icon font's name is not written in icons", async () => {
  assert.match(await (await started({ details: { category: "icons" } })).card("inter font"), /class="font-preview-name" style="font-family:inherit"/);
  assert.match(await (await started()).card("inter font"), /class="font-preview-name">/);
});

test("the text to try is one the font has letters for", async () => {
  assert.match(await (await started({ details: { defSubset: "japanese" } })).card("inter font"), />いろは/);
  assert.match(await (await started({ details: { category: "icons" } })).card("inter font"), />home search/);
  assert.match(await (await started({ details: { defSubset: "runic" } })).card("inter font"), /quick brown fox/);
});

const controls = (html) => [...html.matchAll(/<(?:input|select)[^>]* name="([^"]+)"/g)].map((match) => match[1]);

test("bold, italic and underline stand beside the name, the four with a value in the two columns", async () => {
  const { card } = await started();
  const html = await card("inter font");
  const [head, columns] = html.split('<div class="font-preview-controls font-preview-columns">');
  assert.match(head, /<div class="font-preview-head">\s*<p class="font-preview-name">/);
  assert.deepEqual(controls(head), ["b", "i", "u"]);
  assert.deepEqual(controls(columns ?? ""), ["--fp-weight", "--fp-size", "--fp-spacing", "--fp-line"]);
  assert.doesNotMatch(await card("inter font", "en", { nojs: true }), /type="checkbox"/);
});

test("the card's controls: bold, italic, underline, weight, size and spacing", async () => {
  const { card } = await started();
  assert.deepEqual(controls(await card("inter font")), ["b", "i", "u", "--fp-weight", "--fp-size", "--fp-spacing", "--fp-line"]);
});

test("no control for what the font does not have", async () => {
  const { card } = await started({ details: { weights: [400], styles: ["normal"] } });
  assert.deepEqual(controls(await card("inter font")), ["u", "--fp-size", "--fp-spacing", "--fp-line"]);
  const heavy = await started({ details: { weights: [200, 300], styles: ["normal"] } });
  assert.ok(controls(await heavy.card("inter font")).includes("b"), "it starts with 200: 300 is bolder");
});

test("kinds are for !font alone: an ordinary search does not list them", async () => {
  const { card } = await started();
  for (const query of ["pixel fonts", "western font", "piksel yazı tipi"]) assert.equal(await card(query), "", query);
});

test("!font with a kind lists the fonts Google Fonts' curators put there, the best first", async () => {
  const { bang, urls } = await started();
  const html = await bang("pixel");
  assert.deepEqual(names(html), PIXELS.slice(0, 12).map(({ family }) => family), "not Inter (20 of 100), nor one Fontsource lacks");
  assert.match(html, /<option value="pixel" selected>/);
  assert.match(html, /<optgroup label="Techno">/);
  assert.match(html, /href="\?q=Pixel%200%20font"/);
  assert.equal(html.match(/@font-face/g).length, 24, "one weight in two parts for each");
  for (const args of ["piksel", "PİKSEL", "bitmap", "Pixel fonts", "piksel yazı tipi"]) assert.deepEqual(names(await bang(args)), names(html), args);
  assert.equal(urls.length, 2, "both lists are asked for once");
});

test("a tag for one style of a font counts too: its axes are quoted and have commas", async () => {
  const { bang } = await started({ tags: 'Inter,"wdth,wght@75,400",/Theme/Pixel,76\nRye,wght@700,/Theme/Pixel,60\nEwert,"wdth,wght@75,400",/Theme/Pixel,20' });
  assert.deepEqual(names(await bang("pixel")), ["Inter", "Rye"]);
});

test("searches at the same time ask for a list once", async () => {
  const { bang, urls } = await started();
  await Promise.all([bang("pixel"), bang("western"), bang("inter")]);
  assert.deepEqual(urls.map((url) => new URL(url).host).sort(), ["api.fontsource.org", "api.fontsource.org", "raw.githubusercontent.com"], "both lists and Inter");
});

test("what Fontsource sends cannot write into the page", async () => {
  const bad = `x"></style><script>1</script>`;
  const { bang } = await started({ fonts: [listed(bad, "Bad Id"), listed("w", "Bad Weight", { weights: [bad] }), listed("s", "Bad Style", { styles: [bad] }), listed("inter", "Inter")], tags: ["Bad Id", "Bad Weight", "Bad Style", "Inter"].map((family) => `${family},,/Theme/Pixel,90`).join("\n") });
  const html = await bang("pixel");
  assert.deepEqual(names(html), ["Inter"]);
  assert.ok(!html.includes(bad));
  const part = { [bad]: {}, latin: {} };
  for (const details of [{ id: bad }, { weights: [400, bad] }, { styles: ["normal", bad] }, { unicodeRange: { latin: bad } }, { variants: { 400: { normal: part } } }, { variants: { 400: { [bad]: part } } }, { variants: { [bad]: { normal: part } } }]) {
    const { card } = await started({ details });
    assert.ok(!(await card("inter font")).includes(bad), JSON.stringify(details));
  }
});

test("a kind made of two tags counts a font once, with its best mark", async () => {
  const { bang } = await started();
  const html = await bang("western");
  assert.deepEqual(names(html), ["Rye", "Ewert"]);
  assert.match(html, /font=rye&name=latin-700-normal/);
  assert.doesNotMatch(html, /font=rye&name=latin-ext/, "a part the font lacks is not asked for");
});

test("a font without Latin letters is not listed: its sample would show another font", async () => {
  const { bang } = await started();
  assert.deepEqual(names(await bang("stencil")), ["&lt;b&gt;Odd"]);
});

test("!font alone opens the filter, with a font's name its card, else it says there is none", async () => {
  const { bang, card } = await started();
  assert.match(await bang(""), /<select[^>]* name="kind"/);
  assert.match(await bang("Jetbrains-Mono"), /class="font-preview-name">JetBrains Mono/);
  const none = await bang("<i>nope");
  assert.match(none, /No font or kind is called “&lt;i&gt;nope”/);
  assert.match(none, /<select[^>]* name="kind"/);
  assert.match(await card("inter font"), /href="\?q=!font"/, "a font's own card leads there");
});

test("a basic kind also lists what only Fontsource calls so, after the marked fonts and once", async () => {
  const { bang } = await started({
    fonts: [listed("a", "Aa Mono", { category: "monospace" }), listed("b", "Bb Mono", { category: "monospace" }), listed("c", "Cc", { category: "serif" }), listed("d", "Dd", { category: "display" })],
    tags: "Bb Mono,,/Monospace/Monospace,80\nCc,,/Monospace/Monospace,60",
  });
  assert.deepEqual(names(await bang("mono")), ["Bb Mono", "Cc", "Aa Mono"]);
  assert.deepEqual(names(await bang("serif")), ["Cc"]);
  assert.deepEqual(names(await bang("display")), ["Dd"]);
  assert.deepEqual(names(await bang("pixel")), []);
});

test("Google's tags for a mood and a season are kinds too", async () => {
  const { bang } = await started({ tags: "Inter,,/Expressive/Calm,90\nRye,,/Seasonal/Diwali,90\nEwert,,/Quality/Drawing,99" });
  for (const args of ["calm", "sakin", "SAKİN"]) assert.deepEqual(names(await bang(args)), ["Inter"], args);
  assert.deepEqual(names(await bang("diwali")), ["Rye"]);
  assert.match(await bang("calm", "tr-TR"), /<optgroup label="Hava">/);
});

test("no word opens two kinds", async () => {
  const { KINDS, keyOf } = await import("../plugins/font-preview/kinds.ts");
  const words = Object.entries(KINDS).flatMap(([id, kind]) => [...new Set([id, ...kind.words].map(keyOf))]);
  assert.deepEqual(words.filter((word, i) => words.indexOf(word) !== i), []);
});

test("a Turkish browser gets Turkish labels", async () => {
  const { bang, card, mod } = await started();
  const html = await bang("pixel", "tr");
  assert.match(html, /Vahşi Batı/);
  assert.match(html, /data-fp-page="2">Daha fazla</);
  assert.match(html, /data-lang="tr"/);
  assert.match(await card("inter font", "tr-TR"), />Kalınlık /);
  assert.match(await (await call(mod, "/browse?kind=pixel&lang=tr")).text(), />Daha fazla</);
});

test("without JavaScript: links for the kinds, degoog's own pages, and no controls that do nothing", async () => {
  const { mod, card } = await started();
  const { html, totalPages } = await mod.command.execute("pixel", { locale: "en", nojs: true, page: 2 });
  assert.deepEqual(names(html), PIXELS.slice(12).map(({ family }) => family));
  assert.equal(totalPages, 2);
  assert.match(html, /href="\?q=!font%20western"/);
  assert.doesNotMatch(html, /<select|<input|<button/);
  assert.ok(mod.slot.supportsNojs && mod.command.supportsNojs, "degoog leaves them out otherwise");
  const plain = await card("inter font", "en", { nojs: true });
  assert.doesNotMatch(plain, /<select|<input|contenteditable/);
  for (const page of [html, plain]) assert.match(page, /url\("\.\.\/api\//, "that page is /nojs/search, one folder deeper");
  for (const page of [html, plain]) assert.match(page, /<style>[^<]*font-preview-text\{/, "and it does not load style.css");
});

test("the page asks for another kind, and for more of one", async () => {
  const { mod } = await started();
  const html = await (await call(mod, "/browse?kind=pixel&page=2")).text();
  assert.deepEqual(names(html), PIXELS.slice(12).map(({ family }) => family));
  assert.doesNotMatch(html, /<select|<button/, "nothing comes after these");
  assert.match(await (await call(mod, "/browse?kind=pixel")).text(), /<button[^>]*data-fp-page="2"/);
  assert.match(await (await call(mod, "/browse?kind=stencil")).text(), /&lt;b&gt;Odd/);
  for (const query of ["", "kind=nope", "kind=__proto__", "kind=pixel&page=-1", "kind=pixel&page=x"]) assert.equal((await call(mod, `/browse?${query}`)).status, 400, query);
});

test("!font and the page say it when the lists cannot be had", async () => {
  const { mod, bang } = await started({ down: true });
  await quietly(async () => {
    assert.match(await bang("pixel"), /cannot be reached/);
    const res = await call(mod, "/browse?kind=pixel");
    assert.equal(res.status, 503);
    assert.match(await res.text(), /cannot be reached/);
  });
});
