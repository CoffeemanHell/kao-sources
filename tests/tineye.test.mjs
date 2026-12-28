// Run: bun run test
import assert from "node:assert/strict";
import test from "node:test";
import engine, { input, type } from "../engines/tineye/index.ts";

const image = { bytes: new Uint8Array([0xff, 0xd8, 0, 13, 10, 0xff]), mime: "image/jpeg" };
const match = (extra = {}) => ({
  image_url: "https://img.tineye.com/result/abc-97", domain: "example.com", width: 548, height: 342, format: "PNG ",
  first_crawl_date: "2011-02-06", backlinks: [{ url: "https://cdn.example.com/a.png", backlink: "https://example.com/page" }], ...extra,
});
/** A search TinEye answers with `body`; `calls` are the requests it got. */
const search = async (body, { page = 1, status = 200, ...extra } = {}) => {
  const calls = [];
  const totals = [];
  const context = {
    image,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
    },
    sentinel: (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    },
    engineError: (kind, message) => Object.assign(new Error(message), { status: kind }),
    pagination: ({ total }) => totals.push(total),
    ...extra,
  };
  return { results: await engine.executeSearch("", page, "any", context), calls, totals };
};

test("degoog offers it for pictures on the Images tab", () => {
  assert.equal(type, "images");
  assert.equal(input, "image");
});

test("the picture is uploaded unchanged and a match becomes a result", async () => {
  const { results, calls, totals } = await search({ page: 2, total_pages: 15, matches: [match()] }, { page: 2 });
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0].url).searchParams.get("page"), "2");
  const { method, headers, body } = calls[0].init;
  const sent = (await new Request("https://tineye.com", { method, headers, body }).formData()).get("image");
  assert.deepEqual(new Uint8Array(await sent.arrayBuffer()), image.bytes);
  // Read from the body itself: in CI, on Bun 1.4.5, the parsed file's type was empty.
  assert.ok(Buffer.from(body).includes("\r\nContent-Type: image/jpeg\r\n"));
  assert.deepEqual(totals, [15]);
  assert.deepEqual(results, [{
    title: "example.com", url: "https://example.com/page", snippet: "548×342 · PNG · 2011-02-06", source: "TinEye",
    thumbnail: "https://img.tineye.com/result/abc-97", imageUrl: "https://cdn.example.com/a.png",
  }]);
});

test("nothing is sent without a picture", async () => {
  const { results, calls } = await search({}, { image: undefined });
  assert.deepEqual(results, []);
  assert.equal(calls.length, 0);
});

test("a page past the end does not repeat the last one", async () => {
  assert.deepEqual((await search({ page: 15, total_pages: 15, matches: [match()] }, { page: 16 })).results, []);
});

test("a match without a web page is left out", async () => {
  const matches = [match({ backlinks: [] }), match({ backlinks: [{ url: "", backlink: "javascript:alert(1)" }] }), match()];
  assert.equal((await search({ page: 1, total_pages: 1, matches })).results.length, 1);
});

test("no match is an empty list, a failure is an error", async () => {
  assert.deepEqual((await search({ page: 1, total_pages: 1, matches: [] })).results, []);
  await assert.rejects(search({}, { status: 422 }), { status: "parse_error", message: /could not read/ });
  await assert.rejects(search("", { status: 403 }), /HTTP 403/);
  await assert.rejects(search("<html>challenge</html>"), { status: "parse_error" });
  await assert.rejects(search({ page: 1 }), { status: "parse_error" });
});
