// degoog wraps this file in a function that defines __PLUGIN_ID__, so nothing here is global.
const api = `${window.__DEGOOG_BASE_URL__ ?? ""}/api/plugin/${__PLUGIN_ID__}`;
const list = document.getElementById("results-list");
const RETRY_MS = 60_000;
const GAP_PX = 6;
// About as tall as a card gets.
const CARD_PX = 400;

/** Host -> a promise of the answer it was asked in: a Map of host -> { id, grade, label } without the unrated ones. */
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
  setTimeout(() => hosts.forEach((host) => answers.delete(host)), RETRY_MS);
  return new Map();
};

/** Opens below its badge, or above it when only that side has room. In page coordinates, so it scrolls with the row. */
const place = (card, badge) => {
  const { left, top, bottom } = badge.getBoundingClientRect();
  const height = document.documentElement.clientHeight;
  const above = height - bottom < CARD_PX && top > CARD_PX;
  card.classList.toggle("tosdr-card-above", above);
  card.style.setProperty("--tosdr-x", `${left + scrollX}px`);
  card.style.setProperty("--tosdr-y", `${(above ? height - top - scrollY : bottom + scrollY) + GAP_PX}px`);
};

const createCard = (badge, { id, label }) => {
  const card = document.createElement("div");
  card.className = "tosdr-card";
  card.popover = "auto";
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-label", label);

  // What the card shows until its points are here, and still shows if they never come.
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
      card.innerHTML = await res.text();
      // Without points ToS;DR did not answer: the next opening asks again.
      if (!card.querySelector(".tosdr-card-points")) request = null;
    } catch {
      request = null;
    }
  };
  card.addEventListener("beforetoggle", (event) => {
    if (event.newState !== "open") return;
    place(card, badge);
    request ??= load();
  });
  return card;
};

const addBadge = (cite, site) => {
  const badge = document.createElement("button");
  badge.type = "button";
  badge.className = "tosdr-grade tosdr-badge";
  badge.dataset.grade = site.grade;
  badge.textContent = site.grade;
  badge.title = site.label;
  badge.setAttribute("aria-label", site.label);
  const card = createCard(badge, site);
  document.body.append(card);
  badge.popoverTargetElement = card;
  cards.set(badge, card);
  // Before the address: the one place in the row that is the same for every result.
  cite.before(badge);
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
    const cite = row.querySelector(".result-cite");
    const link = row.querySelector("a.result-title");
    if (cite && link && /^https?:$/.test(link.protocol)) rows.push({ cite, host: link.hostname });
  }

  const unknown = [...new Set(rows.map(({ host }) => host))].filter((host) => !answers.has(host));
  if (unknown.length) {
    const answer = ask(unknown);
    for (const host of unknown) answers.set(host, answer);
  }

  for (const { cite, host } of rows) {
    answers.get(host).then((found) => {
      const site = found.get(host);
      if (site && cite.isConnected && !cite.previousElementSibling?.matches(".tosdr-badge")) addBadge(cite, site);
    });
  }
};

// A browser without popovers (iOS 16) would show every card at once, so it gets no badges.
if (list && "popover" in HTMLElement.prototype) {
  // Only the rows themselves: watching inside them would see the badges too.
  new MutationObserver(update).observe(list, { childList: true });
  update();
}
