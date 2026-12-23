import { card, signed, tileStrip } from "../../core/card.ts";
import { esc, shorten } from "../../core/html.ts";
import { optional } from "../../core/http.ts";
import { lifeLine } from "../../core/life.ts";
import { contentLanguage, parseLocale } from "../../core/locale.ts";
import { isQuestion, sameWords, words } from "../../core/match.ts";
import { DAY_MS } from "../../core/time.ts";
import type { Ctx, Fetch, Query, Source, Tab } from "../../core/types.ts";
import { articleSummary, entities, fame, label, musicianBy, pagesOf, pageUrl, searchItems, wikisFor, type Claim, type Entity, type WikiPage } from "../../core/wikidata.ts";
import { env, setupEnv } from "./env.ts";
import { API, COVER, searchDocs, type Doc } from "./openlibrary.ts";
import { t } from "./render.ts";
import { earliestYear, wdOptions } from "./wikidata.ts";

const anyOf = (property: string, ids: string[]) => {
  const terms = ids.map((id) => `${property}=${id}`);
  return `haswbstatement:${terms.join("|")}`;
};
// Writer, novelist, poet, playwright, children's writer, essayist, short story, science fiction, author, non-fiction.
const WRITERS = anyOf("P106", ["Q36180", "Q6625963", "Q49757", "Q214917", "Q4853732", "Q11774202", "Q15949613", "Q18844224", "Q482980", "Q15980158"]);
// Literary work, written work, book, book series, novel series, novel, short stories, play, novella, graphic novel, poems, dramatic work.
const BOOKS = anyOf("P31", ["Q7725634", "Q47461344", "Q571", "Q277759", "Q1667921", "Q8261", "Q1279564", "Q25379", "Q149537", "Q725377", "Q12106333", "Q116476516"]);

/** With fewer books that have a Wikipedia page, someone is known for something else (Tom Hanks wrote one). */
const MIN_KNOWN_BOOKS = 3;
/** A single word is too often a title or a plain word: a pen name needs a writer as well known as this ("voltaire"). */
const SINGLE_WORD_FAME = 30;
/** And a surname alone one of the best known ("dostoyevski", "kafka"): Stephen King (148) is not what "king" asks for. */
const SURNAME_FAME = 200;
const MAX_BOOKS = 30;
/** Famous writers, and thirty classics with all their translations, can pass the usual 2 MB. */
const MAX_ITEMS_BYTES = 6 * 1024 * 1024;
const AUTHOR_MS = 7000;

// Letters, spaces and the marks names have ("J.K. Rowling", "Jean-Paul Sartre", "O'Connor"), up to five words.
const NAME = /^\p{L}[\p{L}\p{M}\s.'’-]{2,59}$/u;
const isName = (text: string) => NAME.test(text) && words(text).length <= 5 && !isQuestion(text);

type Author = { qid: string; name: string; description: string; born: string; died: string; photo: string; musician: boolean; olids: string[]; pages: WikiPage[] };
type Book = { titles: string[]; year: string; keys: string[]; href: string };

const text = (claim: Claim | undefined) => {
  const value = claim?.mainsnak?.datavalue?.value;
  return typeof value === "string" ? value : "";
};

/** The Open Library ids Wikidata still holds valid: "OL…A" for an author, "OL…W" for a work. */
const openLibraryIds = (item: Entity | undefined, kind: "A" | "W") =>
  (item?.claims?.P648 ?? []).filter((claim) => claim.rank !== "deprecated").map(text).filter((id) => /^OL\d+[AW]$/.test(id) && id.endsWith(kind));

const JULIAN = "/Q1985786";

/**
 * A Julian day in today's calendar. From 1753 on only Russia and its neighbours still used it, and their writers' days
 * are known by today's (Dostoyevsky, 11 November 1821); older ones by their own (Shakespeare, 23 April 1616).
 */
const modernDay = (day: string) => {
  const year = Number(day.slice(0, 4)) - (day.slice(5, 7) < "03" ? 1 : 0);
  if (year < 1753) return day;
  const century = Math.floor(year / 100);
  const behind = century - Math.floor(century / 4) - 2;
  return new Date(Date.parse(day) + behind * DAY_MS).toISOString().slice(0, 10);
};

/** Wikidata's preferred date, else its first, as exact as it is known: "1907-02-25", "1564", "" before our era. */
const dateOf = (claims: Claim[] | undefined) => {
  const claim = claims?.find((c) => c.rank === "preferred") ?? claims?.find((c) => c.rank !== "deprecated");
  const { time = "", precision = 0, calendarmodel = "" } = (claim?.mainsnak?.datavalue?.value ?? {}) as { time?: string; precision?: number; calendarmodel?: string };
  if (!time.startsWith("+") || precision < 9) return "";
  if (precision < 11) return time.slice(1, 5);
  const day = time.slice(1, 11);
  return calendarmodel.endsWith(JULIAN) ? modernDay(day) : day;
};

/** Whether a search names this writer: the whole name or an alias, or for the best known the surname alone. */
const isNamed = (item: Entity | undefined, name: string) => {
  const labels = Object.values(item?.labels ?? {}).map((l) => l?.value ?? "");
  const aliases = Object.values(item?.aliases ?? {}).flat().map((a) => a?.value ?? "");
  const whole = [...labels, ...aliases].some((n) => sameWords(n, name));
  const typed = words(name);
  if (typed.length > 1) return whole;
  return (whole && fame(item) >= SINGLE_WORD_FAME) || (fame(item) >= SURNAME_FAME && labels.some((l) => words(l).at(-1) === typed[0]));
};

const languages = (lang: string) => [...new Set([lang, "mul", "en"])].join("|");

/** The best known writer of exactly this name, or null. */
const findAuthor = (name: string, lang: string, fetcher?: Fetch): Promise<Author | null> =>
  env.cached(`author:${lang}:${words(name).join(" ")}`, async () => {
    const ids = await searchItems(`${anyOf("P31", ["Q5"])} ${WRITERS} ${name}`, 3, wdOptions(fetcher));
    if (!ids.length) return null;
    const items = await entities(ids, { props: "labels|aliases|descriptions|claims|sitelinks", languages: languages(lang) }, { ...wdOptions(fetcher), maxBytes: MAX_ITEMS_BYTES });
    const [qid] = ids.filter((id) => isNamed(items[id], name)).toSorted((a, b) => fame(items[b]) - fame(items[a]));
    const item = items[qid];
    if (!item) return null;
    return {
      qid,
      name: label(item, lang) || name,
      description: String(item.descriptions?.[lang]?.value ?? "").trim(),
      born: dateOf(item.claims?.P569),
      died: dateOf(item.claims?.P570),
      photo: text(item.claims?.P18?.[0]),
      musician: musicianBy(item.claims) === true,
      olids: openLibraryIds(item, "A"),
      pages: pagesOf(item, wikisFor(lang)),
    };
  }, null);

/** An author's books, best known first and one per title; none when too few have a Wikipedia page. */
const booksOf = (qid: string, lang: string, fetcher?: Fetch): Promise<Book[]> =>
  env.cached(`author-books:${lang}:${qid}`, async () => {
    const ids = await searchItems(`haswbstatement:P50=${qid} ${BOOKS}`, MAX_BOOKS, wdOptions(fetcher), "incoming_links_desc");
    if (!ids.length) return [];
    const items = await entities(ids, { props: "labels|claims|sitelinks", languages: languages(lang) }, { ...wdOptions(fetcher), maxBytes: MAX_ITEMS_BYTES });
    const sorted = ids.map((id) => ({ id, item: items[id] })).toSorted((a, b) => fame(b.item) - fame(a.item));
    if (sorted.filter(({ item }) => fame(item) > 0).length < MIN_KNOWN_BOOKS) return [];
    const books: Book[] = [];
    for (const { id, item } of sorted) {
      // "Delikanlı (roman)": the note only tells pages apart.
      const titles = [label(item, lang), label(item, "en")].map((title) => title.replace(/\s\([^()]*\)$/, "")).filter(Boolean);
      if (!titles.length) continue;
      const year = earliestYear(item?.claims?.P577);
      const known = books.find((book) => sameWords(book.titles[0], titles[0]));
      if (known) {
        known.year ||= year;
        continue;
      }
      const keys = openLibraryIds(item, "W");
      const [page] = pagesOf(item, wikisFor(lang));
      const elsewhere = keys.length ? `${API}/works/${keys[0]}` : `https://www.wikidata.org/wiki/${id}`;
      books.push({ titles, year, keys, href: page ? pageUrl(page) : elsewhere });
    }
    return books;
  }, []);

type Cover = Pick<Doc, "key" | "title" | "cover_i">;

/** The covers of an author's most read works on Open Library. */
const coversOf = (olids: string[], fetcher?: Fetch): Promise<Cover[]> =>
  olids.length
    ? env.cached(`author-covers:${olids.join()}`, async () =>
      (await searchDocs({ q: `author_key:(${olids.join(" OR ")})`, sort: "readinglog", limit: "100", fields: "key,title,cover_i" }, fetcher))
        .filter((doc) => doc.cover_i)
        .map(({ key, title, cover_i }) => ({ key, title, cover_i })), [])
    : Promise.resolve([]);

const coverUrl = (book: Book, covers: Cover[]) => {
  const found =
    covers.find((cover) => book.keys.some((key) => cover.key === `/works/${key}`)) ??
    covers.find((cover) => book.titles.some((title) => sameWords(title, cover.title)));
  return found?.cover_i ? COVER(found.cover_i) : "";
};

const NO_LIFE = Object.freeze({ text: "", url: "" });

/** The start of the author's Wikipedia page, in the page's language, else English. */
const summaryOf = ({ qid, pages }: Author, lang: string, fetcher?: Fetch) =>
  env.cached(`author-summary:${lang}:${qid}`, async () => {
    for (const page of pages) {
      const summary = await articleSummary(page, wdOptions(fetcher));
      // Turkish Wikipedia's Dostoyevsky page breaks off in the middle of its first sentence.
      if (summary && !summary.text.endsWith(",")) return { text: shorten(summary.text), url: summary.url };
    }
    return NO_LIFE;
  }, NO_LIFE, ({ text }) => (text ? "hit" : "miss"));

const render = (author: Author, books: Book[], covers: Cover[], summary: { text: string; url: string }, ctx: Ctx) => {
  const { qid, name, description, born, died, photo, olids } = author;
  const life = lifeLine({ born, died }, parseLocale(ctx?.locale).toString());
  return card({
    poster: signed(photo && `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(photo)}?width=500`, ctx),
    meta: [esc(description) || t("labels.author")],
    title: name,
    href: summary.url || (olids.length ? `${API}/authors/${olids[0]}` : `https://www.wikidata.org/wiki/${qid}`),
    lines: [life && `<div class="media-line">${life}</div>`],
    plot: esc(summary.text),
    body: tileStrip(t("books"), books.map((book) => ({ href: book.href, image: signed(coverUrl(book, covers), ctx), title: book.titles[0], year: book.year }))),
  });
};

/** A writer's life and books, for a plain search of exactly their name. */
export const authors: Source = {
  id: "authors",
  init: setupEnv,
  wants: (q: Query) => q.isbn === null && q.bookTitle === null && isName(q.raw.trim()),
  extra: () => true,
  beside: (tabs: Tab[]) => tabs.some((tab) => tab.writer),
  async tabs(q: Query, ctx: Ctx, _t?: unknown, ms = AUTHOR_MS): Promise<Tab[]> {
    const until = Date.now() + ms;
    const lang = contentLanguage(ctx?.locale);
    // Every part has its own cache entry: one that is late here is there for the next search.
    const author = await optional(findAuthor(q.raw.trim(), lang, ctx?.fetch), until);
    if (!author) return [];
    const [books, covers, summary] = await Promise.all([
      optional(booksOf(author.qid, lang, ctx?.fetch), until),
      optional(coversOf(author.olids, ctx?.fetch), until),
      optional(summaryOf(author, lang, ctx?.fetch), until),
    ]);
    if (!books?.length) return [];
    return [{ label: `${author.name} (Author)`, html: render(author, books, covers ?? [], summary ?? NO_LIFE, ctx), score: 0.95, ref: { type: "author", id: author.qid }, musician: author.musician }];
  },
};
