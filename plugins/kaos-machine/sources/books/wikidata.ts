import { shorten } from "../../core/html.ts";
import type { Fetch } from "../../core/types.ts";
import {
  articleSummary, claimIds, entities, isQid, label, pagesOf, searchItems, siteFilter, wikidata, wikisFor, type Claim, type Entity,
} from "../../core/wikidata.ts";
import { BOOK_TIMEOUT_MS, env } from "./env.ts";
import { confidentMatch, searchDocs, type Doc } from "./openlibrary.ts";

export type Work = { text: string; qid: string };
export type Facts = { genres: string[]; year: string; description: string };

export const NO_WORK: Work = Object.freeze({ text: "", qid: "" });
export const NO_FACTS: Facts = Object.freeze({ genres: [], year: "", description: "" });
const summaryOutcome = (w: Work) => (w.text || w.qid ? "hit" : "miss");

/** Wikidata answers books slower than games: the book timeout, and the plugin's fetch when none is given. */
export const wdOptions = (fetcher?: Fetch) => ({ fetcher: fetcher ?? env.fetch, timeoutMs: BOOK_TIMEOUT_MS });

const fold = (s: string) => s.normalize("NFD").replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
/** fold() that also evens out transliterations: Glukhovsky/Gluhovski, Dostoyevsky/Dostojevski. */
export const spell = (s: string) => fold(s).replaceAll("kh", "h").replace(/[yj]/g, "i");


/** Earliest publication year (P577) of a Wikidata work: "+1972-00-00T00:00:00Z" → "1972". */
export function earliestYear(claims: Claim[] | undefined): string {
  const years = (claims ?? [])
    .map((c) => /^\+(\d{3,4})-/.exec((c?.mainsnak?.datavalue?.value as { time?: string } | undefined)?.time ?? "")?.[1])
    .filter(Boolean)
    .map(Number);
  return years.length ? String(Math.min(...years)) : "";
}

/**
 * Summary in the visitor's language: written works (P50, so a film "based on the novel" is never
 * picked) whose label in any language matches the title, then each one's `<lang>wiki` page.
 */
export function wikipediaSummary(doc: Doc, lang: string, fetcher: Fetch | undefined, typedTitle: string | null): Promise<Work> {
  const titles = [...new Set([typedTitle, doc.title].filter((t): t is string => Boolean(t)))];
  return env.cached(`work:${lang}:${doc.key}:${titles.join("|").toLowerCase()}`, async () => {
    // The visitor's own spelling first: Open Library often drops diacritics ("Savas ve baris").
    for (const title of titles) {
      const found = await summaryForTitle(title, doc, lang, fetcher);
      if (found) return found;
    }
    return NO_WORK;
  }, NO_WORK, summaryOutcome);
}

export const workSummary = (qid: string, doc: Doc, lang: string, fetcher?: Fetch): Promise<Work> =>
  env.cached(`work:${lang}:${qid}`, async () => (await summaryFromIds([qid], doc, lang, fetcher)) ?? NO_WORK, NO_WORK, summaryOutcome);

async function summaryForTitle(title: string, doc: Doc, lang: string, fetcher?: Fetch) {
  // No try/catch: a failure (429, timeout) must reach cached() so it gets the short error TTL.
  const ids = await searchItems(`haswbstatement:P50 ${title}`, 5, wdOptions(fetcher));
  return ids.length ? summaryFromIds(ids, doc, lang, fetcher) : null;
}

/** First Wikipedia summary of these works that names the author, or null. */
async function summaryFromIds(ids: string[], doc: Doc, lang: string, fetcher?: Fetch): Promise<Work | null> {
  // First Latin-script surname: author_name may be "Фёдор Достоевский", alternatives hold "Dostoyevsky".
  const surname =
    [...(doc.author_name ?? []), ...(doc.author_alternative_name ?? [])]
      .filter((n) => typeof n === "string" && !n.includes(","))
      .map((n) => n.trim().split(/\s+/).pop() ?? "")
      .find((s) => /^\p{Script=Latin}[\p{Script=Latin}'’-]+$/u.test(s)) ?? "";
  // 5-letter prefix tolerates Dostoyevsky/Dostoyevski/Dostotvsky. No Latin name: Wikidata check only.
  const needle = spell(surname).slice(0, 5);
  const wikis = wikisFor(lang);
  const items = await entities(ids, { props: "sitelinks", sitefilter: siteFilter(wikis) }, wdOptions(fetcher));
  // Sequential on purpose: the book is usually the first hit, and Wikimedia rate-limits bursts.
  for (const id of ids) {
    for (const page of pagesOf(items[id], wikis)) {
      const summary = await articleSummary(page, wdOptions(fetcher));
      if (summary && (needle.length < 3 || spell(summary.text).includes(needle))) return { text: shorten(summary.text), qid: id };
    }
  }
  return null;
}

/**
 * Genre labels (P136) in the visitor's language, first publication year (P577), which beats Open Library's
 * reprint years, and the work's short description in the visitor's language only ("1949 novel by George Orwell").
 */
export async function workFacts(qid: string, lang: string, fetcher?: Fetch): Promise<Facts> {
  if (!isQid(qid)) return NO_FACTS;
  return env.cached(`facts:${lang}:${qid}`, async () => {
    const work = (await entities([qid], { props: "claims|descriptions", languages: lang }, wdOptions(fetcher)))[qid];
    const claims = work?.claims as Record<string, any[]> | undefined;
    const year = earliestYear(claims?.P577);
    const description = String(work?.descriptions?.[lang]?.value ?? "").trim();
    const ids = claimIds(work?.claims?.P136).slice(0, 4);
    if (!ids.length) return { genres: [], year, description };
    const items = await entities(ids, { props: "labels", languages: `${lang}|en` }, wdOptions(fetcher));
    const genres = ids.map((id) => label(items[id], lang)).filter(Boolean);
    return { genres, year, description };
  }, NO_FACTS);
}

/** Wikidata ids of TMDB titles: P4947 film, P4983 TV series. */
const TMDB_PROP: Record<string, string> = { movie: "P4947", tv: "P4983" };

/**
 * The book a TMDB title is based on: TMDB id → Wikidata item → "based on" (P144) → a written work
 * (P50) → its Open Library doc. Linked by ids, so a film that only shares a book's name gets no book.
 */
export async function sourceBook(mediaType: string, tmdbId: string, fetcher?: Fetch): Promise<{ doc: Doc; qid: string } | null> {
  const prop = TMDB_PROP[mediaType];
  if (!prop || !/^\d+$/.test(tmdbId)) return null;
  return env.cached(`based-on:${prop}:${tmdbId}`, async () => {
    const [film] = await searchItems(`haswbstatement:${prop}=${tmdbId}`, 1, wdOptions(fetcher));
    if (!film) return null;
    const basedOn = claimIds((await wikidata({ action: "wbgetclaims", entity: film, property: "P144" }, wdOptions(fetcher)))?.claims?.P144).slice(0, 3);
    if (!basedOn.length) return null;
    const items = await entities(basedOn, { props: "labels|claims", languages: "en" }, wdOptions(fetcher));
    for (const qid of basedOn) {
      // A comic or game may have no author (P50); a film never has one.
      const doc = items[qid]?.claims?.P50 ? await openLibraryDocOf(items[qid], fetcher) : null;
      if (doc) return { doc, qid };
    }
    return null;
  }, null);
}

/**
 * Open Library doc of a Wikidata work: by its Open Library id (P648), else an exact English-title search.
 * An Open Library failure throws: sourceBook's cache then keeps it as an error for minutes, not as "no book".
 */
async function openLibraryDocOf(entity: Entity, fetcher?: Fetch): Promise<Doc | null> {
  const first = async (params: Record<string, string>) => (await searchDocs({ ...params, limit: "1" }, fetcher)).find((d) => d?.key && d?.title);
  const olid = (entity.claims?.P648 ?? []).map((c) => c?.mainsnak?.datavalue?.value).find((v): v is string => typeof v === "string" && /^OL\d+[MW]$/.test(v));
  const byId = olid ? await first({ q: olid.endsWith("W") ? `key:/works/${olid}` : `edition_key:${olid}` }) : null;
  if (byId) return byId;
  const label = entity.labels?.en?.value;
  if (!label) return null;
  const byTitle = await first({ title: label });
  return byTitle && confidentMatch(label, byTitle, null) ? byTitle : null;
}
