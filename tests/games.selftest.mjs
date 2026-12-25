// Run: bun run test:live  (hits the real Steam, ProtonDB, GOG, GameTDB, RPCS3 and Wikipedia APIs)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { slot } from "../plugins/kaos-machine/index.ts";

const template = readFileSync(new URL("../plugins/kaos-machine/template.html", import.meta.url), "utf8");
// like degoog: a miss is null, not undefined
slot.init({ template, useCache: () => ({ get: async () => null, set: async () => {}, clear: async () => {} }) });
slot.configure({});
const context = { signProxyUrl: (u) => `/api/proxy/image?url=${encodeURIComponent(u)}` };

const names = ["the witcher 3", "elden ring", "cyberpunk 2077", "stardew valley", "disco elysium", "hades", "celeste", "balatro", "hollow knight"];
for (const query of names) {
  const { html } = await slot.execute(query, context);
  assert.match(html, /store\.steampowered\.com\/app\/\d+/, query);
}
assert.match((await slot.execute("the witcher 3", context)).html, /gog\.com\/en\/game\//);

const ps3 = (await slot.execute("BLUS30443", context)).html;
assert.match(ps3, /Demon/);
assert.match(ps3, /media-game-region--us/);

const consoles = [
  ["SLUS-00594", /Metal Gear Solid/, /media-game-region--us/],
  ["RMCE01", /Mario Kart Wii/, /wiki\.dolphin-emu\.org/],
  ["GALE01", /Super Smash Bros\. Melee/, /GameCube/],
  ["mario kart 7", /Mario Kart 7/, /AMK[EJP]/],
  ["breath of the wild wii u", /Breath of the Wild/, /wiki\.cemu\.info/],
  ["fallout 2 game", /Fallout 2/, /store\.steampowered\.com|gog\.com/],
];
// The console lists are already loaded by the searches above, so these can run together.
const results = await Promise.all(consoles.map(([query]) => slot.execute(query, context)));
consoles.forEach(([query, ...patterns], i) => {
  for (const pattern of patterns) assert.match(results[i].html, pattern, query);
});

console.log("games selftest: ok");
// The itch.io list still downloads in the background, for minutes.
process.exit(0);
