import { sameWords, similarity } from "../../core/match.ts";
import type { Ctx, InitCtx, Query, Source, Tab } from "../../core/types.ts";
import { optional } from "../../core/http.ts";
import { BOOK_TIMEOUT_MS, debug, setupEnv } from "./env.ts";
import {
  BOOK_WEIGHTS, COVER, confidentMatch, fetchDescription, fetchInventaireCover, parseIsbn, parseKeywordTitle, search, type Doc,
} from "./openlibrary.ts";
import { bookLabel, renderCard, renderMore } from "./render.ts";
import { NO_FACTS, NO_WORK, sourceBook, wikipediaSummary, workFacts, workSummary, type Work } from "./wikidata.ts";
import { contentLanguage } from "../../core/locale.ts";

export { confidentMatch, parseIsbn, parseKeywordTitle } from "./openlibrary.ts";
export { authors } from "./authors.ts";
export { earliestYear, spell } from "./wikidata.ts";
export { wikiLanguage } from "../../core/locale.ts";

export const isBookQuery = (query: string) => parseIsbn(query) !== null || parseKeywordTitle(query) !== null;

const MAX_RESULTS = 6;
// The slot waits three seconds for the book beside a film.
const NOVEL_MS = 2500;

type Found = { doc: Doc; html: string };
type Extras = { work: Work; olDescription: string; editionCover: string };

/**
 * Summary, Open Library text and edition cover, fetched together; a known work (qid) skips the title search. One that
 * takes more than half the time left to `until` is left out: the card and its facts still need the rest. A summary
 * that must confirm the book (`confirms`) has all of it: without one there is no card.
 */
async function extras(doc: Doc, ctx: Ctx, until: number, { isbn = null, typed = null, qid = null, confirms = false }: { isbn?: string | null; typed?: string | null; qid?: string | null; confirms?: boolean }): Promise<Extras> {
  const lang = contentLanguage(ctx?.locale);
  // Inventaire first for an ISBN (edition cover), else only when Open Library has none.
  const coverIsbn = isbn ?? (doc.cover_i ? null : doc.isbn?.[0]);
  const summary = qid ? workSummary(qid, doc, lang, ctx?.fetch) : wikipediaSummary(doc, lang, ctx?.fetch, typed);
  const late = (Date.now() + until) / 2;
  const [work, description, cover] = await Promise.all([
    optional(summary, confirms ? until : late), optional(fetchDescription(doc.key, ctx?.fetch), late), optional(fetchInventaireCover(coverIsbn, ctx?.fetch), late),
  ]);
  return { work: work ?? NO_WORK, olDescription: description ?? "", editionCover: cover ?? "" };
}

async function render(doc: Doc, { work, olDescription, editionCover }: Extras, ctx: Ctx, until: number, isbn: string | null, more = "") {
  const lang = contentLanguage(ctx?.locale);
  const facts = (await optional(workFacts(work.qid, lang, ctx?.fetch), until)) ?? NO_FACTS;
  // Open Library text is English: prefer it for English visitors, Wikipedia for everyone else.
  const description = lang === "en" ? olDescription || work.text : work.text || olDescription;
  const coverUrl = editionCover || (doc.cover_i ? COVER(doc.cover_i) : "");
  return renderCard({ doc, description, coverUrl, isbn, more, facts }, ctx);
}

/** One card for the best match, a short list for the rest; strict drops an unconvincing keyword guess. */
async function lookup(query: string, ctx: Ctx, until: number, strict: boolean): Promise<Found | null> {
  try {
    const isbn = parseIsbn(query);
    const params: Record<string, string> = isbn ? { isbn, limit: "1" } : { q: query, limit: String(MAX_RESULTS) };
    const docs = (await search(params, ctx?.fetch)).filter((d) => d?.key && d?.title);
    if (!docs.length) return null;
    const [first, ...rest] = docs;
    const confirms = strict && !isbn && !confidentMatch(query, first, null);
    const found = await extras(first, ctx, until, { isbn, typed: isbn ? null : query, confirms });
    if (confirms && !confidentMatch(query, first, found.work)) return null;
    return { doc: first, html: await render(first, found, ctx, until, isbn, renderMore(rest)) };
  } catch (error) {
    debug(error);
    return null;
  }
}

/** Book card for the novel a TMDB title is based on, or null. */
async function novelOf(mediaType: string, tmdbId: string, ctx: Ctx): Promise<Found | null> {
  const until = Date.now() + NOVEL_MS;
  try {
    const source = await sourceBook(mediaType, tmdbId, ctx?.fetch);
    if (!source) return null;
    const found = await extras(source.doc, ctx, until, { qid: source.qid });
    const work = found.work.qid ? found.work : { ...found.work, qid: source.qid };
    const html = await render(source.doc, { ...found, work }, ctx, until, null);
    return { doc: source.doc, html };
  } catch (error) {
    debug(error);
    return null;
  }
}

const toTab = ({ doc, html }: Found, score: number): Tab => ({ label: bookLabel(doc), html, score, ref: { type: "book", id: doc.key } });

export const books: Source = {
  id: "books",
  init: (ctx: InitCtx) => setupEnv(ctx),
  fallback: true,
  wants: (q: Query) => q.isbn !== null || q.bookTitle !== null,
  async tabs(q: Query, ctx: Ctx, _t?: unknown, ms = BOOK_TIMEOUT_MS) {
    // The search itself is not cut at `until`: there is no card without it, and a late one still makes a bare card.
    const until = Date.now() + ms;
    // "The Jungle Book" is a title, not "the jungle" + book: the whole query wins when a book has exactly that name.
    const typed = q.raw.trim().toLocaleLowerCase("tr");
    const titleEndsInBook = typed.endsWith(" book") && typed.slice(0, -5).trimEnd() === q.bookTitle;
    const [whole, part] = await Promise.all([
      titleEndsInBook ? lookup(q.raw.trim(), ctx, until, true) : null,
      lookup(q.isbn ?? q.bookTitle ?? q.raw, ctx, until, q.isbn === null),
    ]);
    // Same words in the same order: "The Book Jungle" is not "The Jungle Book".
    const exact = whole && sameWords(q.raw, whole.doc.title) ? whole : null;
    if (exact) return [toTab(exact, 1)];
    const found = part;
    if (!found) return [];
    return [toTab(found, q.isbn ? 1 : similarity(q.bookTitle ?? "", found.doc.title, BOOK_WEIGHTS))];
  },
  async extend(top: Tab, ctx: Ctx) {
    if (top.ref?.type !== "movie" && top.ref?.type !== "tv") return null;
    const found = await novelOf(top.ref.type, top.ref.id, ctx);
    return found ? toTab(found, top.score) : null;
  },
};
