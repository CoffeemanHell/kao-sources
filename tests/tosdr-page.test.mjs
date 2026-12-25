// Run: bun run test  (script.js in a real browser, against a page and answers made here; no network)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import test, { after } from "node:test";

const read = (name) => readFileSync(new URL(`../plugins/ToS;DR-Badges/tosdr-badges/${name}`, import.meta.url), "utf8");
const [script, style] = [read("script.js"), read("style.css")];

const inPlaywright = () => [...new Bun.Glob(".cache/ms-playwright/chromium_headless_shell-*/*/{chrome-headless-shell,headless_shell}").scanSync({ cwd: homedir(), dot: true, absolute: true })][0];
const chrome = process.env.BUN_CHROME_PATH ?? ["google-chrome-stable", "google-chrome", "chromium-browser", "chromium"].map((name) => Bun.which(name)).find(Boolean) ?? inPlaywright();
// CI has Chrome: there a missing one fails the tests instead of skipping them.
const skip = !chrome && !process.env.CI && "no Chrome or Chromium here";

const GRADES = {
  "reddit.com": { id: 194, grade: "D", label: "Reddit: ToS;DR grade D", reviewed: true, lang: "en" },
  "github.com": { id: 297, grade: "B", label: "GitHub: ToS;DR grade B. Not final.", reviewed: false, lang: "en" },
};
const CARD = '<h2>Reddit</h2><ul class="tosdr-card-points"><li>They sell your data</li></ul><a href="https://tosdr.org/en/service/194">ToS;DR</a>';

/** What the page asked for since it was opened, and how it is answered. */
let asked;
let answers;
const server = skip ? null : Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(req) {
    const { pathname, search } = new URL(req.url);
    const route = /^\/api\/plugin\/tosdr-badges\/(\w+)$/.exec(pathname)?.[1];
    if (!route) return new Response(page(answers), { headers: { "Content-Type": "text/html; charset=utf-8" } });
    const body = await req.text();
    asked.push(`${route}${search}${body && ` ${body.replaceAll("\n", " ")}`}`);
    if (route === "view") return new Response(answers.view);
    if (route === "card") return answers.card();
    await answers.gate;
    if (answers.down) return new Response(null, { status: 503 });
    return Response.json(Object.fromEntries(body.split("\n").filter((host) => GRADES[host]).map((host) => [host, GRADES[host]])));
  },
});

/** degoog's results page: its rows, and the script in a function that defines __PLUGIN_ID__. */
const page = ({ popovers }) => `<!doctype html><style>${style}</style><div id="results-list"></div><script>
  const list = document.getElementById("results-list");
  const row = (host) => Object.assign(document.createElement("div"), { className: "result-item", innerHTML:
    '<div class="result-url-row"><img class="result-favicon" width="16" height="16" alt=""><cite>' + host + '</cite></div><a class="result-title" href="https://' + host + '/">' + host + "</a>" });
  // A minute is not waited for: the test runs what is due then.
  const due = [];
  const { setTimeout: later } = window;
  window.setTimeout = (run, ms) => (ms < 60_000 ? later(run, ms) : due.push(run));
  ${popovers ? "" : "delete HTMLElement.prototype.popover;"}
  list.append(row("reddit.com"), row("unknown.example"), row("github.com"), row("reddit.com"));
  (() => { const __PLUGIN_ID__ = "tosdr-badges"; ${script} })();
</script>`;

const view = skip ? null : new Bun.WebView({ width: 900, height: 700, backend: { type: "chrome", path: chrome, argv: ["--no-sandbox"] } });
after(() => {
  view?.close();
  server?.stop(true);
});

const open = async (settings = {}) => {
  asked = [];
  answers = { view: "badge", popovers: true, down: false, gate: null, card: () => new Response(CARD), ...settings };
  await view.navigate(server.url.href);
};
/** Runs statements in the page and gives what they return. */
const run = (code) => view.evaluate(`(async () => { ${code} })()`);
/** Waits until the page says so. */
const until = async (condition) => {
  const page = await run(`
    for (const end = Date.now() + 4000; Date.now() < end; await new Promise(requestAnimationFrame)) if (${condition}) return "";
    return document.body.innerHTML.slice(0, 1500);`);
  if (page) throw new Error(`never came: ${condition} in ${page}`);
};
/** What must not happen gets this long to happen. */
const settle = () => run("await new Promise((resolve) => later(resolve, 60));");
const badges = () => run('return [...list.children].map((item) => [...item.querySelectorAll("button")].map((b) => b.textContent).join())');
const cards = (state = "") => run(`return document.querySelectorAll(".tosdr-card${state}").length`);
const asks = (route) => asked.filter((line) => line.startsWith(route));

// On a fresh machine (CI) the first start can take longer than a test may.
test("the browser starts", { skip, timeout: 60_000 }, () => view.navigate("about:blank"));

test("each graded result gets one badge; a host is asked for once, however the rows come", { skip }, async () => {
  let answer;
  await open({ gate: new Promise((resolve) => (answer = resolve)) });
  await until("list.children.length === 4");
  // More rows while the first answer is still on its way: each change runs over every row again.
  await run('for (const host of ["github.com", "reddit.com"]) { list.append(row(host)); await new Promise(requestAnimationFrame); }');
  answer();
  await until('list.lastChild.querySelector("button")');
  await run('list.append(row("www.new.example"))');
  await settle();
  assert.deepEqual(await badges(), ["D", "", "B", "D", "B", "D", ""]);
  assert.deepEqual(asks("grades"), ["grades reddit.com unknown.example github.com", "grades www.new.example"]);
  assert.deepEqual(await run('const [a, b] = list.querySelectorAll("button"); return [a, b].map((x) => [x.dataset.grade, x.ariaLabel, x.lang, x.classList.contains("tosdr-unreviewed")])'), [
    ["D", "Reddit: ToS;DR grade D", "en", false], ["B", "GitHub: ToS;DR grade B. Not final.", "en", true],
  ]);
  assert.equal(await cards(), 5, "a card for each badge");
});

test("a click opens the card, asked for once; Escape closes it", { skip }, async () => {
  await open();
  await until('list.querySelector("button")');
  assert.deepEqual(asks("card"), [], "nothing before the click");
  for (let i = 0; i < 2; i++) {
    await view.click(".tosdr-badge");
    await until('document.querySelector(".tosdr-card:popover-open .tosdr-card-points")');
    assert.equal(await cards(":popover-open"), 1);
    await view.press("Escape");
    await until('!document.querySelector(".tosdr-card:popover-open")');
  }
  assert.deepEqual(asks("card"), ["card?id=194"]);
});

test("a card without its points, or without an answer, keeps the grade and link and asks again at the next click", { skip }, async () => {
  const replies = [() => new Response(null, { status: 500 }), () => new Response('<h2>Reddit</h2><a href="#">ToS;DR</a>'), () => new Response(CARD)];
  await open({ card: () => replies.shift()() });
  await until('list.querySelector("button")');
  await view.click(".tosdr-badge");
  await settle();
  assert.deepEqual(await run('const card = document.querySelector(".tosdr-card:popover-open"); return [card.querySelector("p").textContent, card.querySelector("a").href]'), ["Reddit: ToS;DR grade D", "https://tosdr.org/en/service/194"]);
  for (const part of ["h2", ".tosdr-card-points"]) {
    await view.press("Escape");
    await until('!document.querySelector(".tosdr-card:popover-open")');
    await view.click(".tosdr-badge");
    await until(`document.querySelector(".tosdr-card:popover-open ${part}")`);
  }
  assert.equal(asks("card").length, 3);
});

test("a result drawn again keeps its open card and one badge; one that is gone takes its card along", { skip }, async () => {
  await open();
  await until('list.querySelectorAll("button").length === 3');
  await view.click(".tosdr-badge");
  await until('document.querySelector(".tosdr-card:popover-open .tosdr-card-points")');
  await run('window.badge = list.querySelector("button"); list.replaceChildren(row("reddit.com"));');
  await until('list.querySelector("button")');
  await settle();
  assert.deepEqual(await badges(), ["D"]);
  assert.deepEqual(await run('return [list.querySelector("button") === badge, document.querySelectorAll(".tosdr-card:popover-open").length]'), [true, 1]);
  assert.equal(await cards(), 1, "the cards of the rows that went are gone");
  assert.equal(asks("grades").length, 1);
});

test("ToS;DR's list is not there yet: no badges, and the hosts are asked for again a minute later", { skip }, async () => {
  await open({ down: true });
  await until("due.length === 1");
  answers.down = false;
  await run('list.append(row("reddit.com"));');
  await settle();
  assert.equal(asks("grades").length, 1, "not with every new row");
  // No new row: the results of a search that is over get their badges too.
  await run("due.shift()();");
  await until('list.querySelectorAll("button").length === 4');
  assert.equal(asks("grades").length, 2);
});

test("behind the icons: no letter, the mouse opens and leaves the card, a click does not close it", { skip }, async () => {
  await open({ view: "icon" });
  await until('list.querySelector("button")');
  await run('list.append(row("github.com")); list.lastChild.querySelector("img").remove();');
  await settle();
  assert.deepEqual(await run('return [list.className, list.querySelectorAll(".tosdr-icon").length, list.querySelectorAll(".tosdr-badge").length, list.lastChild.querySelectorAll("button").length]'), ["tosdr-icons", 3, 0, 0]);
  const pointer = (selector, type, pointerType) => run(`document.querySelector("${selector}").dispatchEvent(new PointerEvent("pointer${type}", { pointerType: "${pointerType}" }));`);
  await pointer(".tosdr-icon", "enter", "touch");
  await run("await new Promise((resolve) => later(resolve, 260));");
  assert.equal(await cards(":popover-open"), 0, "a finger opens it with its tap");
  await run('window.opened = 0; document.addEventListener("beforetoggle", (event) => (opened += event.newState === "open"), true); for (const type of ["enter", "leave"]) list.querySelector("button").dispatchEvent(new PointerEvent("pointer" + type, { pointerType: "mouse" })); await new Promise((resolve) => later(resolve, 260));');
  assert.equal(await run("return opened"), 0, "the mouse only passed over the icon");
  await pointer(".tosdr-icon", "enter", "mouse");
  await until('document.querySelector(".tosdr-card-icon:popover-open .tosdr-card-points")');
  await view.click(".tosdr-icon");
  assert.equal(await cards(":popover-open"), 1);
  // From the icon to the card: it stays. Off the card: it closes.
  await run('const send = (at, type) => at.dispatchEvent(new PointerEvent("pointer" + type, { pointerType: "mouse" })); send(list.querySelector("button"), "leave"); send(document.querySelector(".tosdr-card:popover-open"), "enter"); await new Promise((resolve) => later(resolve, 260));');
  assert.equal(await cards(":popover-open"), 1);
  await pointer(".tosdr-card:popover-open", "leave", "mouse");
  await until('!document.querySelector(".tosdr-card:popover-open")');
});

test("a browser without popovers gets no badges, and nothing is asked", { skip }, async () => {
  await open({ popovers: false });
  await settle();
  assert.deepEqual([asked, await cards()], [[], 0]);
});
