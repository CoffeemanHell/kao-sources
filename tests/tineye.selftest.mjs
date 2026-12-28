// Run: bun run test:live  (OpenCV's sample photo, searched on TinEye's website)
import assert from "node:assert/strict";
import engine from "../engines/tineye/index.ts";

const photo = await fetch("https://raw.githubusercontent.com/opencv/opencv/4.x/samples/data/messi5.jpg");
const context = {
  image: { bytes: new Uint8Array(await photo.arrayBuffer()), mime: "image/jpeg" },
  fetch,
  sentinel: (res) => assert.ok(res.ok, `HTTP ${res.status}`),
  engineError: (_status, message) => new Error(message),
};
const first = await engine.executeSearch("", 1, "any", context);
const second = await engine.executeSearch("", 2, "any", context);
assert.ok(first.length >= 5 && second.length >= 5, "two pages of results");
assert.notEqual(first[0].url, second[0].url);
assert.equal((await fetch(first[0].thumbnail)).status, 200);
assert.deepEqual(await engine.executeSearch("", 999, "any", context), []);

console.log("tineye selftest: ok");
