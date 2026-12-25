// Run: bun run test:live  (hits the real MusicBrainz, ListenBrainz, Wikidata, Wikipedia, lrc.red and lrclib APIs)
import assert from "node:assert/strict";
import { music } from "../plugins/kaos-machine/sources/music/index.ts";
import { configureMusic } from "../plugins/kaos-machine/sources/music/state.ts";

// Optional: ListenBrainz gives an artist's most played songs only to its users.
const listenbrainzToken = process.env.LISTENBRAINZ_TOKEN ?? "";
music.init({ useCache: () => ({ get: async () => null, set: async () => {}, clear: async () => {} }) });
configureMusic({ listenbrainzToken });
let busy = false;
const context = {
  signProxyUrl: (u) => `/api/proxy/image?url=${encodeURIComponent(u)}`,
  locale: "en",
  fetch: async (url, init) => {
    const response = await fetch(url, init);
    if (response.status === 503 && new URL(url).host === "musicbrainz.org") busy = true;
    return response;
  },
};
/**
 * The card of that type with all of `parts`. MusicBrainz answers 503 to everybody for minutes when it is busy: what is
 * missing then is no fault of the plugin, and what did come is on disk for the next try.
 */
const check = async (raw, type, parts) => {
  for (let attempt = 1; attempt <= 6; attempt++) {
    busy = false;
    const html = (await music.tabs({ raw, isbn: null, bookTitle: null }, context)).find(({ ref }) => ref.type === type)?.html ?? "";
    const missing = parts.filter((part) => !part.test(html));
    if (!missing.length) return console.log(`music selftest: ${raw}: ok`);
    assert.ok(busy, `${raw}: without ${missing.join(", ")}`);
    await Bun.sleep(2000);
  }
  console.log(`music selftest: ${raw}: NOT CHECKED, MusicBrainz is busy`);
};

const popular = listenbrainzToken ? [/music\.popular[\s\S]*<li>/] : [];
if (!listenbrainzToken) console.log("music selftest: most played songs skipped, set LISTENBRAINZ_TOKEN");
await check("portishead", "artist", [/media-title">Portishead</, /media-plot">[^<]*Bristol/, /music\.members[\s\S]*Beth Gibbons/, ...popular]);
await check("creep radiohead song", "track", [/media-title">Creep</, /Radiohead/, /music\.lyrics /]);
process.exit(0);
