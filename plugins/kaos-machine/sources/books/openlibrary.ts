import { shorten } from "../../core/html.ts";
import { similarity, type Weights } from "../../core/match.ts";
import type { Fetch } from "../../core/types.ts";
import { env, get } from "./env.ts";

export const API = "https://openlibrary.org";
export const COVER = (id: number) => `https://covers.openlibrary.org/b/id/${id}-L.jpg`;
const INVENTAIRE = "https://inventaire.io";
const FIELDS = [
  "key", "title", "subtitle", "author_name", "first_publish_year", "cover_i", "isbn",
  "number_of_pages_median", "subject", "edition_count", "author_alternative_name",
].join(",");
const POPULAR_EDITIONS = 50;

// Punctuation splits words, so "alice s" matches "Alice's".
export const BOOK_WEIGHTS: Weights = { exact: 1, prefix: 0.9, partialMax: 1, separators: /[^\p{L}\p{N}]+/u };

export type Doc = {
  key: string;
  title: string;
  subtitle?: string;
  author_name?: string[];
  author_alternative_name?: string[];
  first_publish_year?: number;
  cover_i?: number;
  isbn?: string[];
  number_of_pages_median?: number;
  subject?: string[];
  edition_count?: number;
};

export function parseIsbn(query: string): string | null {
  const raw = query.trim().replace(/^isbn(?:-1[03])?[:\s]*/i, "");
  if (!/^[\d\s-]+[\dXx]$/.test(raw)) return null;
  const isbn = raw.replace(/[\s-]/g, "").toUpperCase();
  if (/^\d{9}[\dX]$/.test(isbn)) {
    const sum = [...isbn].reduce((acc, ch, i) => acc + (ch === "X" ? 10 : +ch) * (10 - i), 0);
    return sum % 11 === 0 ? isbn : null;
  }
  if (/^97[89]\d{10}$/.test(isbn)) {
    const sum = [...isbn].reduce((acc, ch, i) => acc + +ch * (i % 2 ? 3 : 1), 0);
    return sum % 10 === 0 ? isbn : null;
  }
  return null;
}

const KEYWORD = "(?:kitap|kitabı|kitabi|book)";
const KEYWORD_RE = new RegExp(String.raw`^${KEYWORD}\s+(.+)$|^(.+?)\s+${KEYWORD}$`, "u");

/** "kitap sefiller", "sefiller kitabı", "1984 book" → the title part, else null. */
export function parseKeywordTitle(query: string): string | null {
  const m = KEYWORD_RE.exec(query.trim().toLocaleLowerCase("tr"));
  const title = (m?.[1] ?? m?.[2] ?? "").trim();
  // Open Library answers 422 to queries under 3 characters ("it book").
  return title.length >= 3 && !title.startsWith("!") ? title : null;
}

/**
 * Whether a keyword query ("1984 book") really meant this book: Wikidata found the work, the title
 * is the same, or a prefix match ("harry potter") of a widely printed book.
 */
export function confidentMatch(typed: string, doc: Doc, work: { qid?: string } | null): boolean {
  if (work?.qid) return true;
  const sim = Math.max(
    similarity(typed, doc.title, BOOK_WEIGHTS),
    similarity(typed, `${doc.title} ${doc.subtitle ?? ""}`, BOOK_WEIGHTS),
  );
  return sim >= 1 || (sim >= 0.9 && (doc.edition_count ?? 0) >= POPULAR_EDITIONS);
}

const searchPath = (params: Record<string, string>) => `/search.json?${new URLSearchParams({ ...params, fields: FIELDS })}`;

/** Uncached; throws when Open Library fails, so a caller can tell "no such book" from "no answer". */
export const searchDocs = async (params: Record<string, string>, fetcher?: Fetch): Promise<Doc[]> =>
  (await get(`${API}${searchPath(params)}`, fetcher))?.docs ?? [];

/** Cached; a failure gives []. */
export const search = (params: Record<string, string>, fetcher?: Fetch): Promise<Doc[]> =>
  env.cached(`search:${searchPath(params)}`, () => searchDocs(params, fetcher), []);

/** Edition cover from Inventaire (its entities merge Wikidata): an absolute image URL or "". */
export async function fetchInventaireCover(isbn: string | null | undefined, fetcher?: Fetch): Promise<string> {
  if (!isbn) return "";
  return env.cached(`inventaire:${isbn}`, async () => {
    const data = await get(`${INVENTAIRE}/api/entities/by-uris?uris=isbn:${isbn}`, fetcher);
    const path = (Object.values(data?.entities ?? {})[0] as { image?: { url?: string } } | undefined)?.image?.url;
    return typeof path === "string" && /^\/img\/entities\/[0-9a-f]{40}$/.test(path) ? `${INVENTAIRE}${path}` : "";
  }, "");
}

/** Work description, cleaned of Open Library's markdown footnotes. */
export async function fetchDescription(workKey: string, fetcher?: Fetch): Promise<string> {
  if (!/^\/works\/OL\d+W$/.test(workKey ?? "")) return "";
  return env.cached(`description:${workKey}`, async () => {
    const work = await get(`${API}${workKey}.json`, fetcher);
    const text = typeof work?.description === "string" ? work.description : work?.description?.value;
    const clean = String(text ?? "")
      .split(/\r?\n-{3,}/)[0]
      // [^\][] and [^()]: a stray "[" cannot make the search restart over the rest of the text.
      .replace(/\[([^\][]+)\]\[\d+\]/g, "$1")
      .replace(/\[([^\][]+)\]\([^()]+\)/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
    return shorten(clean);
  }, "");
}
