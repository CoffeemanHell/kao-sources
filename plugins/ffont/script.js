const api = `${window.__DEGOOG_BASE_URL__ ?? ""}/api/plugin/${__PLUGIN_ID__}`;

/** Puts the reader's own text into the samples. */
const showText = (card) => {
  const { value } = card.querySelector("[name=text]");
  for (const sample of card.querySelectorAll(".ffont-sample")) {
    sample.dataset.text ??= sample.textContent;
    sample.textContent = value || sample.dataset.text;
  }
};

/** The connection broke: the fonts on the page stay. */
const offline = () => null;

/** Fonts of the chosen kind: a new list, or in place of the More button that asked for them. */
const showFonts = async (card, page, button) => {
  const kind = card.querySelector("[name=kind]");
  const { value } = kind;
  const res = await fetch(`${api}/browse?kind=${value}&page=${page}&lang=${card.dataset.lang}`);
  // The More button stays for another try; in place of a list comes the server's word that it has none.
  if (button && !res.ok) return;
  const fonts = document.createRange().createContextualFragment(await res.text());
  // Another kind was chosen meanwhile.
  if (kind.value !== value) return;
  if (button) button.replaceWith(fonts);
  else card.querySelector(".ffont-list").replaceChildren(fonts);
  showText(card);
};

/** The font as the card shows it, as CSS for a page. */
const cssOf = (card) => {
  const value = (name) => card.querySelector(`[name="${name}"]`).value;
  const checked = (name) => card.querySelector(`[name="${name}"]`)?.checked;
  const start = Number(card.style.getPropertyValue("--fp-weight"));
  const weights = [...card.querySelectorAll('[name="--fp-weight"] option')].map((option) => Number(option.value));
  const wanted = start + (checked("b") ? 300 : 0);
  const weight = weights.find((one) => one >= wanted) ?? weights.at(-1) ?? start;
  const { font, axis } = card.dataset;
  const file = (axis ? `${font}:vf@latest/${axis}` : `${font}@latest/${weight}`) + (checked("i") ? "-italic" : "");
  const family = JSON.stringify(card.querySelector(".ffont-name").textContent + (axis ? " Variable" : ""));
  const slant = Number(card.querySelector('[name="--fp-slant"]')?.value ?? 0);
  return [
    `@import url("https://cdn.jsdelivr.net/fontsource/css/${file}.css");`,
    "",
    ".text {",
    `  font-family: ${family}, sans-serif;`,
    `  font-size: ${value("--fp-size")}px;`,
    checked("i") && "  font-style: italic;",
    slant !== 0 && `  font-style: oblique ${slant}deg;`,
    `  font-weight: ${weight};`,
    value("--fp-spacing") !== "0" && `  letter-spacing: ${value("--fp-spacing") / 100}em;`,
    `  line-height: ${value("--fp-line") / 100};`,
    checked("u") && "  text-decoration: underline;",
    "}",
    "",
  ].filter((line) => typeof line === "string").join("\n");
};

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Another label for as long as the work takes. */
const relabel = async (target, label, work) => {
  const { textContent } = target;
  target.textContent = label;
  await work;
  target.textContent = textContent;
};

/** Copies the CSS. A page without https has no clipboard: there it shows, selected for the reader to copy. */
const copyCss = async (button) => {
  const card = button.closest(".ffont");
  const css = cssOf(card);
  try {
    await navigator.clipboard.writeText(css);
  } catch {
    let area = card.querySelector(".ffont-css");
    if (!area) {
      area = document.createElement("textarea");
      area.className = "ffont-css";
      area.readOnly = true;
      area.rows = 10;
      area.ariaLabel = "CSS";
      button.parentElement.after(area);
    }
    area.value = css;
    area.select();
    return;
  }
  await relabel(button, button.dataset.done, pause(1500));
};

/** Whether Fontsource has the font packed; it starts when first asked. */
const packed = async (font) => {
  for (let tries = 0; tries < 20; tries++) {
    const { ok, status } = await fetch(`${api}/packed?font=${font}`);
    if (status !== 202) return ok;
    await pause(1500);
  }
  return false;
};

const download = async (link) => {
  if (link.dataset.busy) return;
  link.dataset.busy = "1";
  const ready = packed(link.closest(".ffont").dataset.font).catch(offline);
  await relabel(link, link.dataset.wait, ready);
  delete link.dataset.busy;
  if (await ready) location.assign(link.href);
};

/** Each font's letters as runs, asked for once. */
const coverage = new Map();

const coverageOf = async (font) => {
  if (!coverage.has(font)) coverage.set(font, fetch(`${api}/coverage?font=${font}`).then((res) => (res.ok ? res.json() : null)).catch(offline));
  const runs = await coverage.get(font);
  // It failed: the next letter typed asks again.
  if (!runs) coverage.delete(font);
  return runs;
};

/** Letters that show; a variation selector only changes the one before. */
const VISIBLE = /(?!\p{Variation_Selector})[\p{L}\p{M}\p{N}\p{P}\p{S}\p{Co}]/gu;

/** Names under the text the letters the font lacks: the browser shows them in another font. */
const showMissing = async (card) => {
  const runs = await coverageOf(card.dataset.font);
  if (!runs) return;
  const has = (letter) => runs.some(([first, last]) => letter.codePointAt(0) >= first && letter.codePointAt(0) <= last);
  const letters = new Set(card.querySelector(".ffont-text").textContent.normalize("NFC").match(VISIBLE));
  // The browser can also put a letter together from its parts.
  const missing = [...letters].filter((letter) => !has(letter) && ![...letter.normalize("NFD")].every(has));
  const note = card.querySelector(".ffont-missing");
  const { one, many } = note.dataset;
  const label = missing.length > 1 ? many : one;
  note.textContent = missing.length > 0 ? label.replace("{}", () => missing.join(" ")) : "";
};

/** What a part of the card holds comes when it first opens; after an error, when it opens again. */
const openPart = async (part) => {
  const { fpLoad } = part.dataset;
  const { font, lang } = part.closest(".ffont").dataset;
  // Opened again while the answer is on its way, it does not ask a second time.
  delete part.dataset.fpLoad;
  let done = false;
  try {
    const res = await fetch(`${api}/${fpLoad}?font=${font}&lang=${lang}`);
    part.querySelector("div").replaceChildren(document.createRange().createContextualFragment(await res.text()));
    done = res.ok;
  } finally {
    if (!done) part.dataset.fpLoad = fpLoad;
  }
};

// The card comes after the page: its controls are heard from the document.
document.addEventListener("input", ({ target }) => {
  const card = target.closest?.(".ffont");
  if (!card) return;
  if (target.matches(".ffont-text")) {
    for (const sample of card.querySelectorAll(".ffont-weights .ffont-sample")) sample.textContent = target.textContent;
    showMissing(card).catch(offline);
  }
  const { name, value } = target;
  if (name === "kind") {
    // It would put the next fonts of the new kind under those of the old one.
    card.querySelector("[data-fp-page]")?.remove();
    showFonts(card, 1).catch(offline);
  }
  if (name === "text") showText(card);
  // The other controls are CSS alone; these are named after the variable they set.
  if (name?.startsWith("--fp-")) card.style.setProperty(name, value);
});

// This event does not bubble.
document.addEventListener("toggle", ({ target }) => {
  if (target.open && target.matches?.("[data-fp-load]")) openPart(target).catch(offline);
}, true);

document.addEventListener("click", (event) => {
  const { target } = event;
  const copier = target.closest?.("[data-fp-copy]");
  if (copier && !copier.dataset.busy) {
    copier.dataset.busy = "1";
    copyCss(copier).finally(() => delete copier.dataset.busy).catch(offline);
  }
  const link = target.closest?.(".ffont-download");
  if (link) {
    event.preventDefault();
    download(link).catch(offline);
  }
  const button = target.closest?.("[data-fp-page]");
  if (button) showFonts(button.closest(".ffont"), button.dataset.fpPage, button).catch(offline);
});
