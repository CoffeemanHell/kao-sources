// Run: bun run test:live  (hits the real Open Library, Wikidata and Wikipedia APIs)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { wikiLanguage } from "../plugins/kaos-machine/sources/books/index.ts";
import { slot } from "../plugins/kaos-machine/index.ts";

// Locales: same keys in every language; render() resolves tags like degoog and fails on a missing key.
const locales = Object.fromEntries(
  ["en", "tr"].map((l) => [l, JSON.parse(readFileSync(new URL(`../plugins/kaos-machine/locales/${l}.json`, import.meta.url), "utf8"))]),
);
const keys = (o, p = "") => Object.entries(o).flatMap(([k, v]) => (typeof v === "object" ? keys(v, `${p}${k}.`) : [`${p}${k}`]));
// Key parity across locales is checked offline in books.test.mjs.
const render = (html, lang) =>
  html.replace(/\{\{\s*t:([^\s}]+)\s*\}\}/g, (_, key) => {
    const text = key.split(".").reduce((n, k) => n?.[k], locales[lang]);
    assert.equal(typeof text, "string", `missing ${lang} key ${key}`);
    return text;
  });

const template = "{{content}}";

/* ---------- live (real APIs) ---------- */
const ctx = {
  template,
  // like degoog: a miss is null, not undefined
  useCache: () => ({ get: async () => null, set: async () => {} }),
};
slot.init(ctx);
const context = { signProxyUrl: (u) => `/api/proxy/image?url=${encodeURIComponent(u)}` };

const byIsbn = await slot.execute("9780451524935", context);
assert.match(byIsbn.html, /1984|Nineteen/i);
assert.match(byIsbn.html, /media-poster/);

// Inventaire has an edition cover for this ISBN
const inv = await slot.execute("9780141036144", context);
assert.match(inv.html, /inventaire\.io%2Fimg%2Fentities/);

const byTitle = await slot.execute("sefiller kitabı", context);
assert.match(byTitle.html, /Victor Hugo/);
assert.match(render(byTitle.html, "tr"), /Diğer sonuçlar<span class="media-accordion-meta">5</);
assert.match(render(byTitle.html, "en"), /More results<span class="media-accordion-meta">5</);
assert.doesNotMatch(render(byTitle.html, "en"), /\{\{/);

const glance = await slot.execute("sefiller kitabı", context);
assert.match(glance.html, /Victor Hugo/);

assert.equal(wikiLanguage("tr-TR"), "tr");
assert.equal(wikiLanguage("en-US"), "en");
assert.equal(wikiLanguage("../x"), "en");
assert.equal(wikiLanguage(undefined), "en");
// Turkish Wikipedia summary; author is Cyrillic on Open Library
const tr = await slot.execute("suç ve ceza kitabı", { ...context, locale: "tr-TR" });
assert.match(tr.html, /media-plot">[^<]*Dostoyevski/);

// Open Library's Latin spelling here is "Dostotvsky"
const notes = await slot.execute("yeraltından notlar kitabı", { ...context, locale: "tr-TR" });
assert.match(notes.html, /media-plot">[^<]*Dostoyevski/);

// Open Library title is "Savas ve baris" (no diacritics)
const war = await slot.execute("kitap savaş ve barış", { ...context, locale: "tr-TR" });
assert.match(war.html, /media-plot">[^<]*Tolstoy/);

// English browser, Turkish title: Open Library has no description, must reach enwiki via Wikidata
const en = await slot.execute("suç ve ceza kitabı", { ...context, locale: "en-US" });
assert.match(en.html, /media-plot">[^<]*Crime and Punishment/);
// Wikidata's one-line description in the meta line, in the visitor's language
assert.match(en.html, /media-meta">[^<]*\bnovel\b/);
assert.match(tr.html, /media-meta">[^<]*roman/);

// tr Wikipedia only has the film page: must not use it
const lambs = await slot.execute("9780312915445", { ...context, locale: "tr-TR" });
assert.doesNotMatch(lambs.html, /filmdir|Jonathan Demme/);
assert.match(lambs.html, /media-title[^>]*>The Silence of the Lambs/);

// No Turkish article, Cyrillic Open Library title: the Wikidata match (English page) still counts
const metro = await slot.execute("metro 2033 book", { ...context, locale: "tr-TR" });
assert.match(metro.html, /Glukhovsky|Глуховский/);

// Wikidata has no Italian description of it, so the card shows year and genre (P136). Open Library says 1900;
// Wikidata's first publication wins.
const atay = await slot.execute("tutunamayanlar kitap", { ...context, locale: "it" });
assert.match(atay.html, /media-meta">197\d · [^<]*coscienza/);

const none = await slot.execute("zzqxqzzqxq nothing here kitabı", context);
assert.equal(none.html, "");

console.log("books selftest: ok");
// The game lists still download in the background.
process.exit(0);
