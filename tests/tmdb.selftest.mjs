// Run: TMDB_API_KEY=… bun run test:live  (hits the real TMDB and Wikidata APIs)
import assert from "node:assert/strict";
import { tmdb } from "../plugins/kaos-machine/sources/tmdb/index.ts";

const apiKey = process.env.TMDB_API_KEY;
if (!apiKey) {
  console.log("tmdb selftest: skipped, set TMDB_API_KEY");
  process.exit(0);
}
tmdb.init({ signProxyUrl: (u) => u, useCache: () => ({ get: async () => null, set: async () => {} }) });
tmdb.configure({ apiKey });
const first = async (raw, locale = "en-US") => {
  const [tab] = await tmdb.tabs({ raw, isbn: null, bookTitle: null }, { signProxyUrl: (u) => u, locale });
  assert.ok(tab, `no card for ${raw}`);
  return tab;
};

const film = await first("inception");
assert.deepEqual(film.ref, { type: "movie", id: "27205" });
assert.match(film.html, /Christopher Nolan/);
assert.match(film.html, /image\.tmdb\.org/);

const show = await first("breaking bad", "tr-TR");
assert.deepEqual(show.ref, { type: "tv", id: "1396" });
assert.match(show.html, /tmdb-season-link/);
assert.match(show.html, /media-plot">[^<]*[ığşç]/, "the Turkish overview");

const person = await first("anthony hopkins");
assert.equal(person.ref.type, "person");
assert.match(person.html, /1937/);

console.log("tmdb selftest: ok");
process.exit(0);
