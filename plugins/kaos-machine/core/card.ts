import { esc } from "./html.ts";

/** Every value below is HTML the caller has already escaped, except `title` and `href`. */
export type Card = {
  poster?: string;
  meta: string[];
  title: string;
  href?: string;
  lines?: string[];
  plot?: string;
  body?: string;
  compact?: boolean;
  /** A square image (album cover): shown wider, so it fills the space beside the lines. */
  square?: boolean;
};

export const posterHtml = (url: string) =>
  url ? `<div class="media-poster"><img src="${esc(url)}" alt="" loading="lazy"></div>` : "";

export const titleLink = (href: string, text: string, cls = "media-title") =>
  `<a href="${esc(href)}" target="_blank" rel="noopener" class="media-title-link"><h3 class="${cls}">${esc(text)}</h3></a>`;

export const labelled = (label: string, value: string) => (value ? `<span class="media-label">${label}</span> ${value}` : "");

export const accordion = (summary: string, meta: string, body: string, open = false) =>
  `<details class="media-accordion"${open ? " open" : ""}><summary class="media-accordion-summary">${summary}<span class="media-accordion-meta">${meta}</span></summary><div class="media-accordion-body">${body}</div></details>`;

// One layout for every source: poster, "TYPE · YEAR · …" line, title, short lines, then the text.
export const card = ({ poster = "", meta, title, href, lines = [], plot = "", body = "", compact = false, square = false }: Card) => {
  const heading = href ? titleLink(href, title) : `<h3 class="media-title">${esc(title)}</h3>`;
  const metaLine = meta.filter(Boolean).join(" · ");
  const extra = lines.filter(Boolean).join("");
  const plotHtml = plot ? `<p class="media-plot">${plot}</p>` : "";
  return (
    `<div class="media-hero${compact ? " media-hero--compact" : ""}${square ? " media-hero--square" : ""}">${posterHtml(poster)}<div class="media-hero-text">` +
    `<div class="media-meta">${metaLine}</div>${heading}${extra}</div></div>${plotHtml}${body}`
  );
};
