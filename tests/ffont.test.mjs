// Run: bun run test  (Fontsource faked; no network)
import assert from "node:assert/strict";
import test from "node:test";
import { brotliCompressSync } from "node:zlib";
import { lettersIn } from "../plugins/ffont/letters.ts";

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
  ...FONTS.find((font) => font.id === id), weights: [400, 700], styles: ["normal", "italic"], subsets: ["latin", "latin-ext"], category: "sans-serif", license: "OFL-1.1", type: "google",
  unicodeRange: { latin: "U+0000-00FF", "latin-ext": "U+0100-02BA", "[0]": "U+4E00" },
  variants: Object.fromEntries([400, 700].map((weight) => [weight, Object.fromEntries(["normal", "italic"].map((style) => [style, { latin: {}, "latin-ext": {}, 0: {} }]))])),
  ...extra,
});

let loaded = 0;
const started = async ({ down = false, details = {}, fonts = FONTS, tags = TAGS, file, packing, axes, off = false } = {}) => {
  const urls = [];
  const fetch = async (url) => {
    urls.push(url);
    if (down) throw new Error("offline");
    const { host, pathname } = new URL(url);
    if (pathname.startsWith("/v1/download/")) return new Response(null, { status: packing() });
    if (pathname === "/v1/variable") return axes ? Response.json({ inter: { family: "Inter", axes } }) : new Response("", { status: 500 });
    if (host === "raw.githubusercontent.com") return new Response(tags);
    const own = file?.(/([^/]+)\.woff2$/.exec(pathname)?.[1]);
    if (own) return own instanceof Response ? own : new Response(own);
    if (host === "cdn.jsdelivr.net") return pathname.endsWith("/latin-400-normal.woff2") ? new Response("woff2") : new Response("", { status: 404 });
    const id = pathname.split("/")[3];
    return Response.json(id ? detail(id, details) : fonts);
  };
  const entries = new Map();
  const useCache = () => ({ get: async (key) => entries.get(key) ?? null, set: async (key, value) => void entries.set(key, value) });
  const mod = await import(`../plugins/ffont/index.ts?${++loaded}`);
  const ctx = { routeUrl: (path) => `/api/plugin/my-ffont/${path}`, fetch, useCache };
  mod.command.init(ctx);
  // degoog does not start a slot that is off.
  if (!off) mod.slot.init(ctx);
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
const names = (html) => [...html.matchAll(/class="ffont-link"[^>]*>([^<]*)</g)].map((match) => match[1]);

test("only a search that ends with font starts the plugin", async () => {
  const { slot } = await import("../plugins/ffont/index.ts");
  for (const query of ["inter font", "Inter Font", "inter typeface", "inter yazı tipi", "inter fontu", "INTER YAZI TİPİ"]) assert.ok(slot.trigger(query), query);
  for (const query of ["inter", "font", "inter milan", "fontaine", "fontana di trevi", "fonts", "yazı tipleri", "!font", "!font pixel", "pixel !font", "font inter", "Font: Inter", "yazı tipi inter"]) assert.ok(!slot.trigger(query), query);
});

test("the card shows the font from this server, with its weights", async () => {
  const { card, urls } = await started();
  const html = await card("inter font");
  assert.match(html, /@font-face\{font-family:"fp-inter";font-style:italic;font-weight:700;[^}]*url\("api\/plugin\/my-ffont\/file\?font=inter&name=latin-ext-700-italic"\)[^}]*unicode-range:U\+0100-02BA\}/);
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
  assert.match(await (await started({ details: { category: "icons" } })).card("inter font"), /class="ffont-name" style="font-family:inherit"/);
  assert.match(await (await started()).card("inter font"), /class="ffont-name">/);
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
  const [head, columns] = html.split('<div class="ffont-controls ffont-columns">');
  assert.match(head, /<div class="ffont-head">\s*<p class="ffont-name">/);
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
  assert.match(await bang("Jetbrains-Mono"), /class="ffont-name">JetBrains Mono/);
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

test("a font Fontsource names no files for has one for each weight, style and part", async () => {
  const { card } = await started({ details: { variants: {}, weights: [400, 700], styles: ["normal", "italic"], subsets: ["extra", "latin"], unicodeRange: { latin: "U+0020-007E", extra: "U+011E" } } });
  const html = await card("inter font");
  const files = [...html.matchAll(/&name=([a-z0-9-]+)"/g)].map(([, name]) => name).sort();
  assert.deepEqual(files, ["extra-400-italic", "extra-400-normal", "extra-700-italic", "extra-700-normal", "latin-400-italic", "latin-400-normal", "latin-700-italic", "latin-700-normal"]);
  assert.match(html, /extra-400-normal"\)[^}]*unicode-range:U\+011E/);
});

test("files Fontsource has but leaves out of a font's variants: icons, and the letters past Latin", async () => {
  const variants = { 400: { normal: { latin: {} } } };
  const files = async (details) => [...(await (await started({ details: { weights: [400], styles: ["normal"], variants, unicodeRange: { latin: "U+0020-007E" }, ...details } })).card("inter font")).matchAll(/&name=([a-z0-9-]+)"\)[^}]*?(unicode-range:U\+0100)?[^}]*\}/g)].map(([rule, name]) => name + (rule.includes("range:U+0100") ? " past Latin" : ""));
  assert.deepEqual(await files({ category: "icons", subsets: ["icons"] }), ["icons-400-normal"]);
  assert.deepEqual(await files({ subsets: ["extra", "latin"] }), ["latin-400-normal", "extra-400-normal"], "either file can have any letter");
  assert.deepEqual(await files({ subsets: ["extra", "latin", "latin-ext"] }), ["latin-400-normal"], "latin-ext has them");
});

/** A WOFF2 file with nothing but the letters table. */
const woff2 = (cmap) => {
  const data = brotliCompressSync(cmap);
  const head = Buffer.alloc(48);
  head.write("wOF2");
  head.writeUInt16BE(2, 12);
  head.writeUInt32BE(data.length, 20);
  // Two tables: the first two bytes are another one's.
  return Buffer.concat([head, Buffer.from([1, 2, 0, cmap.length - 2]), data]);
};
const words = (...values) => Buffer.from(values.flatMap((value) => [value >> 8 & 255, value & 255]));
/** Letters A to C and Ğ; Z is there without a drawing. */
const CMAP4 = words(0, 0, 1, 3, 1, 0, 12, 4, 0, 0, 8, 0, 0, 0, 0x43, 0x5a, 0x11e, 0xffff, 0, 0x41, 0x5a, 0x11e, 0xffff, 0x10000 - 0x40, 0x10000 - 0x5a, 0x10000 - 0x100, 1, 0, 0, 0, 0);
const CMAP12 = words(0, 0, 1, 3, 10, 0, 12, 12, 0, 0, 28, 0, 0, 0, 1, 1, 0xf600, 1, 0xf601, 0, 5);

test("a font's letters are read from its file, those without a drawing left out", () => {
  assert.equal(String.fromCodePoint(...lettersIn(woff2(CMAP4))), "ABCĞ");
  assert.equal(String.fromCodePoint(...lettersIn(woff2(CMAP12))), "😀😁");
  assert.throws(() => lettersIn(Buffer.from("not a font at all")));
});

test("the letters of all the font's parts, once each and in order", async () => {
  const { mod } = await started({ file: (name) => ({ "latin-400-normal": woff2(CMAP4), "latin-ext-400-normal": woff2(CMAP12) })[name] });
  const html = await (await call(mod, "/letters?font=inter&lang=tr")).text();
  assert.deepEqual([...html.matchAll(/<span title="(U\+[0-9A-F]+)">([^<]+)/g)].map(([, code, letter]) => `${code} ${letter}`), ["U+0041 A", "U+0042 B", "U+0043 C", "U+011E Ğ", "U+1F600 😀", "U+1F601 😁"]);
  assert.match(html, /6 karakter/);
  assert.equal(html.match(/@font-face\{font-family:"fp-letters"/g)?.length, 2);
  assert.ok(!html.includes("unicode-range"), "Fontsource's ranges leave out letters some files have");
  assert.equal((await call(mod, "/letters?font=../x")).status, 400);
  await quietly(async () => assert.equal((await call((await started({ file: () => undefined })).mod, "/letters?font=inter")).status, 503));
});

test("the script learns which letters a font has, as runs", async () => {
  const { mod } = await started({ file: (name) => ({ "latin-400-normal": woff2(CMAP4), "latin-ext-400-normal": woff2(CMAP12) })[name] });
  assert.deepEqual(await (await call(mod, "/coverage?font=inter")).json(), [[0x41, 0x43], [0x11e, 0x11e], [0x1f600, 0x1f601]]);
});

test("a file that fails says nothing about the letters; one that Fontsource does not have has none", async () => {
  let status = 503;
  const { mod } = await started({ file: (name) => ({ "latin-400-normal": woff2(CMAP4), "latin-ext-400-normal": status === 200 ? woff2(CMAP12) : new Response("", { status }) })[name] });
  await quietly(async () => {
    for (const part of ["coverage", "letters"]) assert.equal((await call(mod, `/${part}?font=inter`)).status, 503, part);
  });
  status = 404;
  assert.deepEqual(await (await call(mod, "/coverage?font=inter")).json(), [[0x41, 0x43], [0x11e, 0x11e]]);
  status = 200;
  assert.deepEqual(await (await call(mod, "/coverage?font=inter")).json(), [[0x41, 0x43], [0x11e, 0x11e], [0x1f600, 0x1f601]], "asked again");
});

test("the server asks whether a download is ready: degoog keeps pages from asking elsewhere", async () => {
  let status = 202;
  const { mod } = await started({ packing: () => status });
  assert.equal((await call(mod, "/packed?font=inter")).status, 202);
  status = 200;
  assert.equal((await call(mod, "/packed?font=inter")).status, 200);
  status = 500;
  assert.equal((await call(mod, "/packed?font=inter")).status, 502);
  assert.equal((await call(mod, "/packed?font=../x")).status, 400);
});

const axis = (min, max) => ({ min: String(min), max: String(max), default: String(min), step: "1" });
const slider = (html, name) => new RegExp(`name="--fp-${name}" min="(-?\\d+)" max="(-?\\d+)" value="(-?\\d+)"`).exec(html)?.slice(1).map(Number);

test("a variable font has a slider for its weight, from its lightest to its boldest", async () => {
  const { card, mod, urls } = await started({ details: { variable: true }, axes: { opsz: axis(14, 32), wght: axis(100, 900) } });
  const html = await card("inter font");
  assert.deepEqual(slider(html, "weight"), [100, 900, 400]);
  assert.ok(!html.includes('<select name="--fp-weight"') && !html.includes('name="b"'), "the slider stands for both");
  assert.match(html, /name="i"/);
  assert.equal(slider(html, "slant"), undefined);
  assert.match(html, /data-axis="wght"/);
  assert.match(html, /@font-face\{font-family:"fp-inter";font-style:italic;font-weight:100 900;[^}]*font=inter&name=latin-ext-wght-italic"/);
  assert.equal(html.match(/@font-face/g).length, 4, "one file for all the weights");
  assert.equal((await file(mod, "font=inter&name=latin-wght-italic")).status, 404);
  assert.match(urls.at(-1), /\/inter:vf@latest\/latin-wght-italic\.woff2$/);
});

test("a font that can lean has a slider for how far, inside its range", async () => {
  const { card } = await started({ details: { variable: true }, axes: { wght: axis(300, 1000), slnt: axis(-10.5, 0) } });
  const html = await card("inter font");
  assert.deepEqual(slider(html, "slant"), [0, 10, 0]);
  assert.ok(!html.includes('name="i"'));
  assert.match(html, /data-axis="slnt"/);
  assert.match(html, /font-style:oblique 0deg 10deg;font-weight:300 1000;[^}]*name=latin-slnt-normal"/);
  assert.equal(html.match(/@font-face/g).length, 2);
  const { card: arabic } = await started({ details: { variable: true }, axes: { wght: axis(300, 1000), slnt: axis(8.5, 18.5) } });
  assert.deepEqual(slider(await arabic("inter font"), "slant"), [-18, -9, -9]);
});

test("without its ranges a variable font keeps its fixed weights", async () => {
  await quietly(async () => {
    for (const axes of [undefined, { wdth: axis(75, 100) }, { wght: axis("<b>", 900) }]) {
      const { card } = await started({ details: { variable: true }, axes });
      const html = await card("inter font");
      assert.match(html, /<select name="--fp-weight"/);
      assert.match(html, /name=latin-400-normal"/);
      assert.match(html, /name="b"/);
    }
  });
});

test("similar fonts share the rarest kinds, and never the font itself", async () => {
  const { mod } = await started({
    fonts: [listed("a", "Aa"), listed("b", "Bb"), listed("c", "Cc"), listed("d", "Dd"), listed("e", "Ee")],
    tags: "Aa,,/Theme/Pixel,90\nBb,,/Theme/Pixel,90\nCc,,/Theme/Pixel,90\nCc,,/Theme/Stencil,90\nAa,,/Theme/Stencil,90\nDd,,/Seasonal/Diwali,90",
  });
  const similar = async (id) => names(await (await call(mod, `/similar?font=${id}`)).text());
  assert.deepEqual(await similar("a"), ["Cc", "Bb"]);
  assert.deepEqual(await similar("e"), []);
  assert.match(await (await call(mod, "/similar?font=e&lang=tr")).text(), /Benzer yazı tipi bulunamadı/);
  assert.equal((await call(mod, "/similar?font=nope")).status, 404);
});

test("the card has every weight, a download and what the script needs", async () => {
  const { card } = await started();
  const html = await card("inter font", "tr-TR");
  assert.match(html, /data-font="inter" data-lang="tr"/);
  assert.deepEqual([...html.matchAll(/ffont-sample" style="[^"]*font-weight:(\d+)/g)].map(([, weight]) => weight), ["400", "700"]);
  assert.match(html, /href="https:\/\/api\.fontsource\.org\/v1\/download\/inter"/);
  for (const part of ["letters", "similar"]) assert.ok(html.includes(`data-fp-load="${part}"`), part);
  const plain = await card("inter font", "en-US", { nojs: true });
  assert.ok(!plain.includes("data-fp-load") && !plain.includes("data-fp-copy") && !plain.includes("/download/"), "nothing that takes a script");
  const { card: single } = await started({ details: { weights: [400] } });
  assert.ok(!(await single("inter font")).includes("ffont-weights"));
});

test("in Turkish the fonts sure to have its letters come first, each group in its order", async () => {
  const { bang } = await started({
    fonts: [listed("a", "Aa", { subsets: ["latin"] }), listed("b", "Bb"), listed("c", "Cc", { subsets: ["extra", "latin"] }), listed("d", "Dd")],
    tags: "Aa,,/Theme/Pixel,99\nBb,,/Theme/Pixel,70\nCc,,/Theme/Pixel,90\nDd,,/Theme/Pixel,80",
  });
  assert.deepEqual(names(await bang("pixel", "tr-TR")), ["Dd", "Bb", "Aa", "Cc"]);
  assert.deepEqual(names(await bang("pixel")), ["Aa", "Cc", "Dd", "Bb"]);
});

test("a sample takes the letters past Latin from wherever its font keeps them", async () => {
  const { bang } = await started({
    fonts: [listed("a", "Aa", { subsets: ["extra", "latin"] }), listed("b", "Bb", { subsets: ["extra", "latin", "latin-ext"] }), listed("c", "Cc", { subsets: ["extra", "japanese"] })],
    tags: ["Aa", "Bb", "Cc"].map((family) => `${family},,/Theme/Pixel,90`).join("\n"),
  });
  const html = await bang("pixel");
  assert.deepEqual(names(html), ["Aa", "Bb"], "none without Latin letters");
  const face = (id, name) => html.split("@font-face").find((rule) => rule.includes(`font=${id}&name=${name}-400-normal`));
  assert.match(face("a", "extra"), /unicode-range:U\+0100/);
  assert.doesNotMatch(face("a", "latin"), /unicode-range/, "its Latin file can have them too");
  assert.match(face("b", "latin"), /unicode-range/);
  assert.equal(face("b", "extra"), undefined);
});

test("Google's tags for a mood and a season are kinds too", async () => {
  const { bang } = await started({ tags: "Inter,,/Expressive/Calm,90\nRye,,/Seasonal/Diwali,90\nEwert,,/Quality/Drawing,99" });
  for (const args of ["calm", "sakin", "SAKİN"]) assert.deepEqual(names(await bang(args)), ["Inter"], args);
  assert.deepEqual(names(await bang("diwali")), ["Rye"]);
  assert.match(await bang("calm", "tr-TR"), /<optgroup label="Hava">/);
});

test("no word opens two kinds", async () => {
  const { KINDS, keyOf } = await import("../plugins/ffont/kinds.ts");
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
  for (const page of [html, plain]) assert.match(page, /<style>[^<]*ffont-text\{/, "and it does not load style.css");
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

/** Where degoog lists a command. It asks as degoog does: at the same time, and only the settings look at the mark first. */
const listedIn = async (command) => {
  const inHelp = async () => (command.isConfigured ? await command.isConfigured() : true);
  const inSettings = async () => !(command.hideWhenUnconfigured === true && !(command.isConfigured ? await command.isConfigured() : true));
  const [before, settings, help, again, after] = await Promise.all([inHelp(), inSettings(), inHelp(), inSettings(), inHelp()]);
  assert.deepEqual([before, after, again], [help, help, settings], "each time the same");
  return { settings, help };
};

test("one row in the settings: the command is in the help only, and goes off and on with the card", async () => {
  const { mod, bang } = await started();
  assert.deepEqual(await listedIn(mod.command), { settings: false, help: true });
  assert.match(mod.slot.description, /!font/);
  assert.equal(names(await bang("pixel")).length, 12);
  mod.slot.configure({ disabled: "true" });
  assert.match(await bang("pixel"), /turned off/);
  assert.match(await bang("inter", "tr"), /kapalı/);
  assert.deepEqual(await listedIn(mod.command), { settings: false, help: false }, "degoog's help leaves out what is off");
  mod.slot.configure({ disabled: "false", priority: "29" });
  assert.equal(names(await bang("pixel")).length, 12);
  mod.slot.configure({ priority: "29" });
  assert.equal(names(await bang("pixel")).length, 12);
  const { bang: offAtStart, urls } = await started({ off: true });
  assert.match(await offAtStart("pixel"), /turned off/);
  assert.deepEqual(urls, []);
});

test("weights have their names, only those the font has", async () => {
  const { card } = await started({ details: { weights: [100, 200, 300, 400, 500, 600, 700] } });
  const html = await card("inter font");
  const names = ["Thin 100", "ExtraLight 200", "Light 300", "Regular 400", "Medium 500", "SemiBold 600", "Bold 700"];
  assert.deepEqual([...html.matchAll(/<option value="(\d+)"[^>]*>([^<]*)/g)].map(([, value, label]) => [value, label]), names.map((name) => [name.split(" ")[1], name]));
  assert.deepEqual([...html.matchAll(/ffont-weight">([^<]*)/g)].map(([, label]) => label), names);
  const { card: odd } = await started({ details: { weights: [450, 800, 900] } });
  assert.deepEqual([...(await odd("inter font")).matchAll(/<option[^>]*>([^<]*)/g)].map(([, label]) => label), ["450", "ExtraBold 800", "Black 900"]);
});
