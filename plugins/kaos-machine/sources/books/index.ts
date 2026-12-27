import { isQuestion, sameWords, similarity } from "../../core/match.ts";
import type { Ctx, InitCtx, Query, Source, Tab } from "../../core/types.ts";
import { optional } from "../../core/http.ts";
import { BOOK_TIMEOUT_MS, debug, setupEnv } from "./env.ts";
import {
  BOOK_WEIGHTS, COVER, confidentMatch, fetchDescription, fetchInventaireCover, parseIsbn, search, type Doc,
} from "./openlibrary.ts";
import { bookLabel, renderCard, renderMore } from "./render.ts";
import { NO_FACTS, NO_WORK, sourceBook, titledBook, wikipediaSummary, workFacts, workSummary, type LinkedBook, type Work } from "./wikidata.ts";
import { contentLanguage } from "../../core/locale.ts";

export { confidentMatch, parseIsbn, parseKeywordTitle } from "./openlibrary.ts";
export { authors } from "./authors.ts";
export { earliestYear, spell } from "./wikidata.ts";
export { wikiLanguage } from "../../core/locale.ts";

const MAX_RESULTS = 6;
// The slot waits three seconds for the book beside a film.
const NOVEL_MS = 2500;
const MAX_TITLE_LENGTH = 80;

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

/** Book card for a work found on Wikidata, or null. A guessed doc needs a Wikipedia summary that names its author. */
async function cardOf(work: Promise<LinkedBook | null>, ctx: Ctx, until: number): Promise<Found | null> {
  try {
    const source = await work;
    if (!source) return null;
    const found = await extras(source.doc, ctx, until, { qid: source.qid, confirms: source.guess });
    if (source.guess && !found.work.qid) return null;
    const html = await render(source.doc, { ...found, work: { ...found.work, qid: source.qid } }, ctx, until, null);
    return { doc: source.doc, html };
  } catch (error) {
    debug(error);
    return null;
  }
}

const toTab = ({ doc, html }: Found, score: number): Tab => ({ label: bookLabel(doc), html, score, ref: { type: "book", id: doc.key } });

/** Whether a plain search can be a book's title; one word with a digit is a console or a game's ID ("ps2", "BLUS30464"). */
const isTitle = (text: string) =>
  text.length >= 3 && text.length <= MAX_TITLE_LENGTH && !text.startsWith("!") && !isQuestion(text) && (/\s/.test(text) || !/\d/.test(text));

export const books: Source = {
  id: "books",
  init: (ctx: InitCtx) => setupEnv(ctx),
  fallback: true,
  wants: (q: Query) => q.isbn !== null || q.bookTitle !== null || isTitle(q.raw.trim()),
  async tabs(q: Query, ctx: Ctx, _t?: unknown, ms = BOOK_TIMEOUT_MS) {
    // The search itself is not cut at `until`: there is no card without it, and a late one still makes a bare card.
    const until = Date.now() + ms;
    if (q.isbn === null && q.bookTitle === null) {
      const titled = await cardOf(optional(titledBook(q.raw.trim(), ctx?.fetch), until), ctx, until);
      return titled ? [toTab(titled, 1)] : [];
    }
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
    const found = await cardOf(sourceBook(top.ref.type, top.ref.id, ctx?.fetch), ctx, Date.now() + NOVEL_MS);
    return found ? toTab(found, top.score) : null;
  },
};
