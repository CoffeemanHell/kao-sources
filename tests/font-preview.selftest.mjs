// Run: bun run test:live  (Fontsource's list, one font and one file, and Google Fonts' tags)
import assert from "node:assert/strict";
import { command, routes } from "../plugins/font-preview/index.ts";
import { KINDS } from "../plugins/font-preview/kinds.ts";

const entries = new Map();
command.init({
  routeUrl: (path) => `/api/plugin/font-preview/${path}`,
  fetch,
  useCache: () => ({ get: async (key) => entries.get(key) ?? null, set: async (key, value) => void entries.set(key, value) }),
});
const get = (path) => routes.find((route) => route.path === path.split("?")[0]).handler(new Request(`http://localhost${path}`));

for (const kind of Object.keys(KINDS)) {
  const html = await (await get(`/browse?kind=${kind}`)).text();
  assert.ok(html.match(/class="font-preview-link"/g)?.length >= 5, `${kind} has fonts`);
}

const { html } = await command.execute("noto sans jp");
assert.match(html, /name=japanese-400-normal/, "a Japanese font also comes as one file");
const [, file] = /(\/file\?font=noto-sans-jp&name=latin-400-normal)/.exec(html.replaceAll("api/plugin/font-preview", ""));
const res = await get(file);
assert.equal(res.status, 200);
assert.equal(Buffer.from(await res.arrayBuffer()).toString("latin1", 0, 4), "wOF2");

console.log("font-preview selftest: ok");
