const api = `${window.__DEGOOG_BASE_URL__ ?? ""}/api/plugin/${__PLUGIN_ID__}`;

/** Puts the reader's own text into the samples. */
const showText = (card) => {
  const { value } = card.querySelector("[name=text]");
  for (const sample of card.querySelectorAll(".font-preview-sample")) {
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
  else card.querySelector(".font-preview-list").replaceChildren(fonts);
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
  const family = JSON.stringify(card.querySelector(".font-preview-name").textContent);
  return [
    `@import url("https://cdn.jsdelivr.net/fontsource/css/${card.dataset.font}@latest/${weight}${checked("i") ? "-italic" : ""}.css");`,
    "",
    ".text {",
    `  font-family: ${family}, sans-serif;`,
    `  font-size: ${value("--fp-size")}px;`,
    checked("i") && "  font-style: italic;",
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
  const card = button.closest(".font-preview");
  const css = cssOf(card);
  try {
    await navigator.clipboard.writeText(css);
  } catch {
    let area = card.querySelector(".font-preview-css");
    if (!area) {
      area = document.createElement("textarea");
      area.className = "font-preview-css";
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

/** Fontsource packs a font when it is first asked for: until then its answer is 202 and no file. */
const packed = async (url) => {
  for (let tries = 0; tries < 20; tries++) {
    const { status } = await fetch(url, { method: "HEAD" });
    if (status !== 202) return;
    await pause(1500);
  }
};

const download = async (link) => {
  if (link.dataset.busy) return;
  link.dataset.busy = "1";
  await relabel(link, link.dataset.wait, packed(link.href).catch(offline));
  delete link.dataset.busy;
  location.assign(link.href);
};

/** What a part of the card holds comes when it first opens; after an error, when it opens again. */
const openPart = async (part) => {
  const { fpLoad } = part.dataset;
  const { font, lang } = part.closest(".font-preview").dataset;
  const res = await fetch(`${api}/${fpLoad}?font=${font}&lang=${lang}`);
  part.querySelector("div").replaceChildren(document.createRange().createContextualFragment(await res.text()));
  if (res.ok) delete part.dataset.fpLoad;
};

// The card comes after the page: its controls are heard from the document.
document.addEventListener("input", ({ target }) => {
  const card = target.closest?.(".font-preview");
  if (!card) return;
  if (target.matches(".font-preview-text")) for (const sample of card.querySelectorAll(".font-preview-weights .font-preview-sample")) sample.textContent = target.textContent;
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
  const link = target.closest?.(".font-preview-download");
  if (link) {
    event.preventDefault();
    download(link).catch(offline);
  }
  const button = target.closest?.("[data-fp-page]");
  if (button) showFonts(button.closest(".font-preview"), button.dataset.fpPage, button).catch(offline);
});
