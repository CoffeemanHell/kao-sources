import { accordion, card, labelled, signed } from "../../core/card.ts";
import { esc, inEnglish, termList } from "../../core/html.ts";
import { translator } from "../../core/locale.ts";
import type { Ctx } from "../../core/types.ts";
import { API, type Doc } from "./openlibrary.ts";
import { NO_FACTS, type Facts } from "./wikidata.ts";

/** degoog fills these tags with locales/<visitor language>.json text; English with "Use browser language" off. */
export const t = translator("plugin-media");

const list = (arr: unknown, n: number) => (Array.isArray(arr) ? arr.slice(0, n).join(", ") : "");
const label = (key: string, value: string | number | undefined) => labelled(t(`labels.${key}`), value ? esc(value) : "");

export const bookLabel = (doc: Doc) =>
  doc.first_publish_year ? `${doc.title} (Book, ${doc.first_publish_year})` : `${doc.title} (Book)`;

type Book = { doc: Doc; description: string; coverUrl: string; isbn: string | null; more?: string; facts?: Facts };

// Same card as a film: "year · pages · genres", title, author, then ISBN and editions. A Wikidata description
// in the page's language ("1949 novel by George Orwell") replaces the year and the genres.
export function renderCard({ doc, description, coverUrl, isbn, more = "", facts = NO_FACTS }: Book, ctx: Ctx): string {
  const pages = doc.number_of_pages_median ? `${esc(doc.number_of_pages_median)} ${t("labels.pages")}` : "";
  // Open Library subjects are an English mixed bag; only shown when Wikidata has no genre.
  const genres = facts.genres.length ? termList(facts.genres) : inEnglish(esc(list(doc.subject, 3)));
  const isbnLine = [label("isbn", isbn ?? doc.isbn?.find((i) => i.length === 13) ?? doc.isbn?.[0]), label("editions", doc.edition_count)];
  return card({
    poster: signed(coverUrl, ctx),
    meta: facts.description ? [pages, esc(facts.description)] : [esc(facts.year || doc.first_publish_year), pages, genres],
    title: doc.title,
    href: `${API}${doc.key}`,
    lines: [
      doc.subtitle ? `<div class="media-sub">${esc(doc.subtitle)}</div>` : "",
      `<div class="media-line">${label("author", list(doc.author_name, 4))}</div>`,
      `<div class="media-line media-line--muted">${isbnLine.filter(Boolean).join(" · ")}</div>`,
    ],
    plot: esc(description),
    body: more,
  });
}

export function renderMore(docs: Doc[]): string {
  if (!docs.length) return "";
  const items = docs
    .map((d) => {
      const meta = [list(d.author_name, 2), d.first_publish_year].filter(Boolean).join(" · ");
      return `<li><a href="${esc(API + d.key)}" rel="noopener noreferrer">${esc(d.title)}</a>` +
        (meta ? ` <span class="media-label">${esc(meta)}</span>` : "") + "</li>";
    })
    .join("");
  return accordion(t("more"), String(docs.length), `<ul class="media-list">${items}</ul>`);
}
