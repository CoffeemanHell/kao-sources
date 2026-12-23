import { esc } from "./html.ts";
import type { Ctx } from "./types.ts";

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

/** An outside image through degoog's proxy; "" when there is no image or no proxy. */
export const signed = (url: string | null | undefined, ctx: Ctx | undefined) =>
  url && typeof ctx?.signProxyUrl === "function" ? ctx.signProxyUrl(url) : "";

/**
 * A store or catalogue link in a card's bottom row: `icon` (an SVG path) in the text colour, or the name where there
 * is none. The name, `label` (HTML), stays as the tooltip and the accessible name.
 */
export const iconLink = (url: string, kind: string, label: string, icon?: string) => {
  const inner = icon
    ? `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path fill="currentColor" d="${icon}"/></svg>`
    : label;
  return `<a class="media-icon media-icon--${icon ? kind : "text"}" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="${label}" aria-label="${label}">${inner}</a>`;
};

/** The bottom row of a card, its links on the right. */
export const linkRow = (html: string) => `<div class="media-links">${html}</div>`;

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
