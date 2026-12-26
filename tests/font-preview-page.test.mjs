// Run: bun run test  (script.js in a real browser, against answers made here; no network)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import test, { after } from "node:test";

const script = readFileSync(new URL("../plugins/font-preview/script.js", import.meta.url), "utf8");
const inPlaywright = () => [...new Bun.Glob(".cache/ms-playwright/chromium_headless_shell-*/*/{chrome-headless-shell,headless_shell}").scanSync({ cwd: homedir(), dot: true, absolute: true })][0];
const chrome = process.env.BUN_CHROME_PATH ?? ["google-chrome-stable", "google-chrome", "chromium-browser", "chromium"].map((name) => Bun.which(name)).find(Boolean) ?? inPlaywright();
// CI has Chrome: there a missing one fails the tests instead of skipping them.
const skip = !chrome && !process.env.CI && "no Chrome or Chromium here";

const list = (kind, page) => `<div class="font-preview-row">${kind} ${page}</div><button type="button" data-fp-page="${page + 1}">More</button>`;
const PAGE = `<!doctype html><div class="font-preview" data-lang="en"><select name="kind"><option>a</option><option>b</option></select><input name="text">
<div class="font-preview-list">${list("a", 1)}</div></div><script>(() => { const __PLUGIN_ID__ = "ffont"; ${script} })();</script>`;

let asked;
/** The answer for kind b waits for this. */
let gate;
const server = skip ? null : Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(req) {
    const { pathname, searchParams } = new URL(req.url);
    if (!pathname.startsWith("/api/")) return new Response(PAGE, { headers: { "Content-Type": "text/html; charset=utf-8" } });
    const [kind, page] = [searchParams.get("kind"), Number(searchParams.get("page"))];
    asked.push(`${kind} ${page}`);
    if (kind === "b" && page === 1) await gate;
    return new Response(list(kind, page));
  },
});
const view = skip ? null : new Bun.WebView({ width: 600, height: 400, backend: { type: "chrome", path: chrome, argv: ["--no-sandbox"] } });
after(() => {
  view?.close();
  server?.stop(true);
});

const run = (code) => view.evaluate(`(async () => { ${code} })()`);
const rows = () => run('return [...document.querySelectorAll(".font-preview-row")].map((row) => row.textContent)');
const until = async (count, last) => {
  const seen = await run(`
    const rows = () => [...document.querySelectorAll(".font-preview-row")].map((row) => row.textContent);
    for (const end = Date.now() + 4000; Date.now() < end; await new Promise(requestAnimationFrame)) if (rows().length === ${count} && rows().at(-1) === "${last}") return "";
    return rows().join();`);
  if (seen) throw new Error(`never came: ${last} in ${seen}`);
};
const more = () => run('document.querySelector("[data-fp-page]")?.click();');
const choose = (kind) => run(`const select = document.querySelector("select"); select.value = "${kind}"; select.dispatchEvent(new Event("input", { bubbles: true }));`);

test("More adds the next page, and the list before never gets fonts of the kind just chosen", { skip }, async () => {
  asked = [];
  const { promise, resolve } = Promise.withResolvers();
  gate = promise;
  await view.navigate(server.url.href);
  await more();
  await until(2, "a 2");
  await choose("b");
  await more();
  await run("await new Promise((resolve) => setTimeout(resolve, 60));");
  assert.deepEqual(await rows(), ["a 1", "a 2"]);
  resolve();
  await until(1, "b 1");
  await more();
  await until(2, "b 2");
  assert.deepEqual(asked, ["a 2", "b 1", "b 2"]);
});
