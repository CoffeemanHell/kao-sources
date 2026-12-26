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

// The card comes after the page: its controls are heard from the document.
document.addEventListener("input", ({ target }) => {
  const card = target.closest?.(".font-preview");
  if (!card) return;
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

document.addEventListener("click", ({ target }) => {
  const button = target.closest?.("[data-fp-page]");
  if (button) showFonts(button.closest(".font-preview"), button.dataset.fpPage, button).catch(offline);
});
