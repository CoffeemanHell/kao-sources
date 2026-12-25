import { type Details, TONES, type Tone } from "./details.ts";
import type { Rated } from "./list.ts";
import { label, type Lang, TEXT } from "./text.ts";

/** Of the icon font degoog loads on every page. */
const ICONS: Readonly<Record<Tone, string>> = { blocker: "fa-ban", bad: "fa-thumbs-down", good: "fa-thumbs-up" };

export const esc = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const icon = (tone: Tone, lang: Lang) => `<i class="fa-solid ${ICONS[tone]}" role="img" aria-label="${esc(TEXT[lang][tone])}"></i>`;

const serviceUrl = ({ id }: Rated) => `https://tosdr.org/en/service/${id}`;

const renderPoints = ({ points, counts }: Details, lang: Lang) => {
  const items = points.map(({ title, tone }) => `<li>${icon(tone, lang)}<span>${esc(title)}</span></li>`);
  const totals = TONES.map((tone) => `<span>${icon(tone, lang)} ${counts[tone]}</span>`);
  return { list: `<ul class="tosdr-card-points">${items.join("")}</ul>`, totals: totals.join("") };
};

/** The card's inside; without details (ToS;DR did not answer) it still has the grade and the link. */
export const renderCard = (site: Rated, details: Details | null, lang: Lang): string => {
  const text = TEXT[lang];
  const { list, totals } = details
    ? renderPoints(details, lang)
    : { list: `<p class="tosdr-card-note">${esc(text.unavailable)}</p>`, totals: "" };
  return `<div lang="${lang}">
<div class="tosdr-card-head"><span class="tosdr-grade" data-grade="${site.grade}">${site.grade}</span><p><strong>${esc(site.name)}</strong><br>${esc(text[site.grade])}</p></div>
${site.reviewed ? "" : `<p class="tosdr-card-note">${esc(text.unreviewed)}</p>`}
${list}
<p class="tosdr-card-foot">${totals}<a href="${serviceUrl(site)}" target="_blank" rel="noopener noreferrer">${esc(text.more)} <span aria-hidden="true">↗</span></a></p>
</div>`;
};

/** The graded sites of a results page without JavaScript; "" when there are none. */
export const renderList = (sites: Rated[], lang: Lang): string => {
  const items = sites.map((site) => `<li><a href="${serviceUrl(site)}">${esc(label(site, lang))}</a><br>${esc(TEXT[lang][site.grade])}</li>`);
  return items.length ? `<ul lang="${lang}">${items.join("")}</ul>` : "";
};
