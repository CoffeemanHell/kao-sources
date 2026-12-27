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

const CARD = `<!doctype html><div class="font-preview" data-font="inter" data-lang="en" style="--fp-weight:400"><p class="font-preview-name">Inter</p>
<input type="checkbox" name="b"><input type="checkbox" name="i"><input type="checkbox" name="u"><div class="font-preview-text" contenteditable>abc</div>
<select name="--fp-weight"><option>300</option><option selected>400</option><option>600</option></select>
<input type="range" name="--fp-size" min="12" max="96" value="32"><input type="range" name="--fp-spacing" min="-10" max="50" value="0"><input type="range" name="--fp-line" min="80" max="250" value="130">
<div><button data-fp-copy data-done="Copied">Copy CSS</button></div><a class="font-preview-download" href="/pack" data-wait="Preparing">Download</a>
<div class="font-preview-weights"><div class="font-preview-sample">abc</div></div>
<details data-fp-load="letters"><summary>Characters</summary><div></div></details></div><script>(() => { const __PLUGIN_ID__ = "ffont"; ${script} })();</script>`;

let asked;
/** How often the letters fail and the download is not packed yet. */
let [broken, unpacked] = [0, 0];
/** The answer for kind b waits for this. */
let gate;
const server = skip ? null : Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(req) {
    const { pathname, searchParams } = new URL(req.url);
    if (pathname === "/pack") {
      asked.push(`${req.method} pack`);
      return req.method === "HEAD" ? new Response(null, { status: unpacked-- > 0 ? 202 : 200 }) : new Response("zip", { headers: { "Content-Disposition": "attachment; filename=inter.zip" } });
    }
    if (pathname.endsWith("/letters")) {
      asked.push(`letters ${searchParams.get("font")} ${searchParams.get("lang")}`);
      return broken-- > 0 ? new Response("down", { status: 503 }) : new Response("<span>A</span>");
    }
    if (pathname === "/card") return new Response(CARD, { headers: { "Content-Type": "text/html; charset=utf-8" } });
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

/** Waits in the page until the code gives true. */
const see = async (code) => assert.ok(await run(`for (const end = Date.now() + 4000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 20))) if (${code}) return true; return false;`), code);

test("the card gives its look as CSS, with a weight the font has", { skip }, async () => {
  asked = [];
  await view.navigate(new URL("/card", server.url).href);
  const copied = async (code = "") => run(`${code}
    let text;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value) => { text = value; } } });
    const button = document.querySelector("[data-fp-copy]");
    while (button.dataset.busy) await new Promise((resolve) => setTimeout(resolve, 20));
    button.click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    return text + "|" + button.textContent;`);
  assert.equal(await copied(), `@import url("https://cdn.jsdelivr.net/fontsource/css/inter@latest/400.css");

.text {
  font-family: "Inter", sans-serif;
  font-size: 32px;
  font-weight: 400;
  line-height: 1.3;
}
|Copied`);
  const styled = await copied('for (const box of document.querySelectorAll("[type=checkbox]")) box.checked = true; document.querySelector("[name=--fp-spacing]".replace("--", "\\\\-\\\\-")).value = 5;');
  assert.match(styled, /inter@latest\/600-italic\.css/);
  assert.match(styled, /font-weight: 600;\n {2}letter-spacing: 0\.05em;/);
  assert.match(styled, /font-style: italic;[^]*text-decoration: underline;/);
});

test("without a clipboard the CSS shows, selected and once", { skip }, async () => {
  await view.navigate(new URL("/card", server.url).href);
  await run('Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined }); document.querySelector("[data-fp-copy]").click();');
  await see('document.activeElement.matches("textarea.font-preview-css") && getSelection().toString().startsWith("@import url(")');
  assert.equal(await run('return document.querySelector("[data-fp-copy]").textContent;'), "Copy CSS", "nothing was copied");
  await run('document.querySelector("[name=u]").checked = true; document.querySelector("[data-fp-copy]").click();');
  await see('document.querySelector(".font-preview-css").value.includes("underline") && document.querySelectorAll("textarea").length === 1');
});

test("the card's own text, its parts and its download", { skip }, async () => {
  asked = [];
  [broken, unpacked] = [1, 1];
  await view.navigate(new URL("/card", server.url).href);
  await run('const box = document.querySelector(".font-preview-text"); box.textContent = "xyz"; box.dispatchEvent(new Event("input", { bubbles: true }));');
  await see('document.querySelector(".font-preview-sample").textContent === "xyz"');
  const toggle = () => run('const part = document.querySelector("details"); part.open = !part.open;');
  const held = (text) => see(`document.querySelector("details div").textContent === "${text}"`);
  await toggle();
  await held("down");
  await toggle();
  await toggle();
  await held("A");
  await toggle();
  await toggle();
  await run('document.querySelector(".font-preview-download").click(); document.querySelector(".font-preview-download").click();');
  await see('document.querySelector(".font-preview-download").textContent === "Preparing"');
  await see('document.querySelector(".font-preview-download").textContent === "Download"');
  for (const end = Date.now() + 2000; Date.now() < end && !asked.includes("GET pack");) await Bun.sleep(20);
  assert.deepEqual(asked, ["letters inter en", "letters inter en", "HEAD pack", "HEAD pack", "GET pack"]);
});
