import { type Details, TONES, type Tone } from "./details.ts";
import type { Rated } from "./list.ts";
import { type Lang, TEXT } from "./text.ts";
import turkish from "./titles-tr.json" with { type: "json" };

const TITLES: Readonly<Record<string, string>> = turkish;
const ICONS: Readonly<Record<Tone, string>> = { blocker: "⛔", bad: "👎", good: "👍" };

export const esc = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const icon = (tone: Tone, lang: Lang) => `<span role="img" aria-label="${esc(TEXT[lang][tone])}">${ICONS[tone]}</span>`;

const renderPoints = ({ points, counts }: Details, lang: Lang) => {
  const items = points.map(({ caseId, title, tone }) =>
    `<li>${icon(tone, lang)}<span>${esc((lang === "tr" && TITLES[caseId]) || title)}</span></li>`);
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
<p class="tosdr-card-foot">${totals}<a href="https://tosdr.org/en/service/${site.id}" target="_blank" rel="noopener noreferrer">${esc(text.more)} <span aria-hidden="true">↗</span></a></p>
</div>`;
};
