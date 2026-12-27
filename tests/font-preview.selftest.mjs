// Run: bun run test:live  (Fontsource's list, one font and one file, and Google Fonts' tags)
import assert from "node:assert/strict";
import { command, routes } from "../plugins/font-preview/index.ts";
import { KINDS } from "../plugins/font-preview/kinds.ts";

command.init({
  routeUrl: (path) => `/api/plugin/font-preview/${path}`,
  fetch,
  useCache: () => new Map(),
});
const get = (path) => routes.find((route) => route.path === path.split("?")[0]).handler(new Request(`http://localhost${path}`));

for (const kind of Object.keys(KINDS)) {
  const html = await (await get(`/browse?kind=${kind}`)).text();
  assert.ok(html.match(/class="font-preview-link"/g)?.length >= 5, `${kind} has fonts`);
}

const { html } = await command.execute("noto sans jp");
assert.match(html, /name=japanese-wght-normal/, "a Japanese font also comes as one file");
const { html: fixed } = await command.execute("short stack");
// A variable font's file and a fixed one's.
for (const [card, file] of [[html, "/file?font=noto-sans-jp&name=latin-wght-normal"], [fixed, "/file?font=short-stack&name=latin-400-normal"]]) {
  assert.ok(card.includes(file), file);
  const res = await get(file);
  assert.equal(res.status, 200, file);
  assert.equal(Buffer.from(await res.arrayBuffer()).toString("latin1", 0, 4), "wOF2");
}
// Short Stack has no Ğ.
const runs = await (await get("/coverage?font=short-stack")).json();
assert.ok(runs.some(([first, last]) => first <= 71 && 71 <= last) && !runs.some(([first, last]) => first <= 286 && 286 <= last));

console.log("font-preview selftest: ok");
