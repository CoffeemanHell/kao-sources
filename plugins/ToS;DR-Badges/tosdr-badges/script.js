// degoog wraps this file in a function that defines __PLUGIN_ID__, so nothing here is global.
const api = `${window.__DEGOOG_BASE_URL__ ?? ""}/api/plugin/${__PLUGIN_ID__}`;
const list = document.getElementById("results-list");
const RETRY_MS = 60_000;
// Ignores a mouse that only passes over an icon, and gives one time to cross the gap to the card.
const HOVER_MS = 200;

/** Host -> a promise of the answer it was asked in: a Map of host -> { id, grade, label, reviewed, lang } without the unrated ones. */
const answers = new Map();
/** Badge -> its card. */
const cards = new Map();

const ask = async (hosts) => {
  try {
    const res = await fetch(`${api}/grades`, { method: "POST", body: hosts.join("\n") });
    if (res.ok) return new Map(Object.entries(await res.json()));
  } catch {
    // Offline or degoog restarting: the results are fine without badges.
  }
  // Not at once: rows keep coming while a search streams, and each would send a failing request again.
  setTimeout(() => {
    hosts.forEach((host) => answers.delete(host));
    update();
  }, RETRY_MS);
  return new Map();
};

/** Whether the cards are behind the sites' icons, instead of behind badges. */
const behindIcons = () => list.classList.contains("tosdr-icons");

const createCard = ({ id, label, lang }) => {
  const card = document.createElement("div");
  card.className = "tosdr-card";
  card.popover = "auto";
  card.lang = lang;
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-label", label);

  // What the card shows if its points are late (style.css hides it for the first second) or never come.
  const text = document.createElement("p");
  text.textContent = label;
  const link = document.createElement("a");
  Object.assign(link, { href: `https://tosdr.org/en/service/${id}`, target: "_blank", rel: "noopener noreferrer", textContent: "ToS;DR ↗" });
  card.append(text, link);

  let request = null;
  const load = async () => {
    try {
      const res = await fetch(`${api}/card?id=${id}`);
      if (!res.ok) throw new Error(`card ${res.status}`);
      const html = await res.text();
      const focused = card.contains(document.activeElement);
      card.innerHTML = html;
      if (focused) card.querySelector("a").focus();
      // Without points ToS;DR did not answer: the next opening asks again.
      if (!card.querySelector(".tosdr-card-points")) request = null;
    } catch {
      request = null;
    }
  };
  card.addEventListener("beforetoggle", (event) => {
    if (event.newState === "open") request ??= load();
  });
  return card;
};

/** Keeps the card open while the mouse is on the icon or on the card. A tap or a key clicks the icon instead. */
const openOnHover = (icon, card) => {
  let timer;
  const later = (open) => (event) => {
    if (event.pointerType !== "mouse") return;
    clearTimeout(timer);
    // Opened by a click, the card knows its icon and so its place.
    timer = setTimeout(() => (open ? icon.click() : card.hidePopover()), HOVER_MS);
  };
  for (const element of [icon, card]) {
    element.addEventListener("pointerenter", later(true));
    element.addEventListener("pointerleave", later(false));
  }
};

const addBadge = (place, site) => {
  // A row without an icon has nothing to put the card behind.
  if (behindIcons() && !place.querySelector(".result-favicon, .result-favicon-missing")) return;
  const badge = document.createElement("button");
  badge.type = "button";
  badge.lang = site.lang;
  badge.setAttribute("aria-label", site.label);
  const card = createCard(site);
  if (behindIcons()) {
    badge.className = "tosdr-icon";
    card.classList.add("tosdr-card-icon");
    // The mouse has opened it by the time it clicks.
    badge.popoverTargetAction = "show";
    openOnHover(badge, card);
  } else {
    badge.className = "tosdr-grade tosdr-badge";
    badge.classList.toggle("tosdr-unreviewed", !site.reviewed);
    badge.dataset.grade = site.grade;
    badge.textContent = site.grade;
    badge.title = site.label;
  }
  document.body.append(card);
  badge.popoverTargetElement = card;
  cards.set(badge, card);
  place.append(badge);
};

const update = () => {
  // A row drawn again leaves its card behind; one being read stays until it is closed.
  for (const [badge, card] of cards) {
    if (badge.isConnected || card.matches(":popover-open")) continue;
    card.remove();
    cards.delete(badge);
  }

  const rows = [];
  for (const row of list.querySelectorAll(".result-item")) {
    // Not beside the address itself: other plugins (Breadcrumbs) move that into a box of their own.
    const place = row.querySelector(".result-url-row");
    const link = row.querySelector("a.result-title");
    if (place && link && /^https?:$/.test(link.protocol)) rows.push({ place, host: link.hostname });
  }

  const unknown = [...new Set(rows.map(({ host }) => host))].filter((host) => !answers.has(host));
  if (unknown.length) {
    const answer = ask(unknown);
    for (const host of unknown) answers.set(host, answer);
  }

  for (const { place, host } of rows) {
    answers.get(host).then((found) => {
      const site = found.get(host);
      if (!site || !place.isConnected || place.querySelector(".tosdr-badge, .tosdr-icon")) return;
      // The badge of a row drawn again while its card is open: the card stays with it.
      const kept = [...cards.keys()].find((badge) => !badge.isConnected && badge.ariaLabel === site.label);
      if (kept) place.append(kept);
      else addBadge(place, site);
    });
  }
};

const start = () => {
  // Asked before the results are there, so they do not move once it is known.
  fetch(`${api}/view`)
    .then(async (res) => list.classList.toggle("tosdr-icons", res.ok && (await res.text()) === "icon"))
    .catch(() => { })
    .finally(() => {
      // Only the rows themselves: watching inside them would see the badges too.
      new MutationObserver(update).observe(list, { childList: true });
      update();
    });
};

// A browser without popovers (iOS 16) would show every card at once, so it gets no badges.
if (list && "popover" in HTMLElement.prototype) start();
