import { type Details, TONES, type Tone } from "./details.ts";
import type { Rated } from "./list.ts";
import { type Lang, TEXT } from "./text.ts";

const MARKS: Readonly<Record<Tone, string>> = { blocker: "×", bad: "−", good: "+" };

export const esc = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const mark = (tone: Tone, lang: Lang) =>
  `<span class="tosdr-mark" data-tone="${tone}" role="img" title="${esc(TEXT[lang][tone])}">${MARKS[tone]}</span>`;

const renderPoints = ({ points, counts }: Details, lang: Lang) => {
  const items = points.map(({ title, tone }) => `<li>${mark(tone, lang)}<span>${esc(title)}</span></li>`);
  const totals = TONES.map((tone) => `<span>${mark(tone, lang)} ${counts[tone]}</span>`);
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
