import { sameWords, similarity, words, type Weights } from "../../core/match.ts";
import type { Fetch } from "../../core/types.ts";
import { apiOrNull } from "./api.ts";
import { state } from "./state.ts";
import type { TmdbDetails, TmdbItem, TmdbTranslations } from "./types.ts";

const TMDB_WEIGHTS: Weights = { exact: 1, prefix: 0.9, partialMax: 0.9 };
const MAX_TABS = 5;
const MAX_TITLE_LOOKUPS = 3;
// TMDB's popularity is current interest: Red Dragon (2002) is under 5 with 5000 votes. This many make a film well known.
const WELL_KNOWN_VOTES = 1000;

/** "x cast" → "x", else null. */
export const castTerm = (query: string) => {
  const q = query.trim();
  return /\scast$/i.test(q) ? q.slice(0, -"cast".length).trim() : null;
};

const keywordPattern = (list: string) => {
  const words = list
    .split(",")
    .map((w) => w.trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map((w) => w.split(/\s+/).map((part) => RegExp.escape(part)).join(String.raw`\s+`));
  return words.length ? new RegExp(String.raw`(?<![\p{L}\p{N}])(${words.join("|")})(?![\p{L}\p{N}])`, "iu") : null;
};

const MEDIA_KEYWORDS = keywordPattern(
  "movie,movies,film,films,show,series,cast,actor,actress,director,season,episode,trailer,anime,manga,tv,imdb,tmdb,netflix,hulu," +
  "streaming,watch,rating,review,screenplay,box office,boxoffice,filmography,remake,sequel,prequel,dubbed,subbed,ost,soundtrack",
);

// Locales can load later, so a cached build counts the languages it saw.
const patternsByTranslator = new WeakMap<object, { languages: number; patterns: RegExp[] }>();

type Translator = { translations?: Record<string, Record<string, { keywords?: string } | undefined> | undefined> };

/** English keywords plus the kaos-machine-slot.keywords of every locale degoog loaded; rebuilt only when that set grows. */
export const keywordPatterns = (t: unknown): RegExp[] => {
  const banks = Object.values((t as Translator | undefined)?.translations || {});
  const known = t && typeof t === "object" ? patternsByTranslator.get(t) : undefined;
  if (known?.languages === banks.length) return known.patterns;
  const lists = banks.map((bank) => bank?.["kaos-machine-slot"]?.keywords).filter(Boolean);
  const patterns = [keywordPattern(lists.join(",")), MEDIA_KEYWORDS].filter((p): p is RegExp => p !== null);
  if (t && typeof t === "object") patternsByTranslator.set(t, { languages: banks.length, patterns });
  return patterns;
};

export const hasMediaIntent = (query: string, patterns: RegExp[]) => patterns.some((p) => p.test(query)) || castTerm(query) !== null;

const SEASON = "(?:season|episode|sezon|bölüm|stagione|episodio|puntata)";
/** A season or episode with its number: "5. sezon", then "season 5". */
const NUMBERED = [
  new RegExp(String.raw`(?<!\d)\d{1,3}\.\s?${SEASON}(?!\p{L})`, "giu"),
  new RegExp(String.raw`(?<!\p{L})${SEASON}\s\d{1,3}(?!\d)`, "giu"),
];
/** "5 sezon" after a title; "24 season" is the show 24. */
const NUMBER_FIRST = new RegExp(String.raw`(?<=\S\s)\d{1,3}\s${SEASON}(?!\p{L})`, "giu");

/** `keepNumber` leaves the number of "room 104 season", which can be the title's. */
export const stripKeywords = (query: string, patterns: RegExp[], keepNumber = false) =>
  [...NUMBERED, ...(keepNumber ? [] : [NUMBER_FIRST]), ...patterns.map((p) => new RegExp(p.source, `${p.flags}g`))]
    .reduce((q, p) => q.replace(p, ""), query.replace(/\s+/g, " ")).replace(/\s{2,}/g, " ").trim();

const titlesOf = (r: TmdbItem): string[] => [r.title || r.name, r.original_title || r.original_name].filter((t): t is string => Boolean(t));

export const popularity = (r: TmdbItem) => r.popularity || 0;

/** Whether a film or show has exactly this title, in English or its own language. */
export const hasTitle = (r: TmdbItem, term: string) => titlesOf(r).some((title) => similarity(term, title, TMDB_WEIGHTS) >= 1);

const confident = (query: string, result: TmdbItem | undefined, mediaIntent: boolean, exact = false) => {
  if (!result) return false;
  const loose = !state.opts.exactTitle && !exact;
  const sim = similarity(query, result.title || result.name || "", TMDB_WEIGHTS);
  const pop = popularity(result);
  return (
    (sim >= 1 && (pop >= 5 || (result.vote_count || 0) >= WELL_KNOWN_VOTES)) ||
    (loose && sim >= 0.9 && pop >= 15) ||
    (loose && sim >= 0.7 && pop >= 40) ||
    (mediaIntent && sim >= 0.9) ||
    (mediaIntent && sim >= 0.7 && pop >= 10)
  );
};

/**
 * The person a search names: a famous one, else anyone with exactly this full name. TMDB's popularity is low for most
 * actors outside Hollywood (Şener Şen); a single word is too often a title or a plain word to count without it.
 */
export const findPerson = (results: TmdbItem[], term: string, exact: boolean) => {
  const people = results.filter((r) => r.media_type === "person" && r.id);
  const famous = people.find((r) => confident(term, r, false, exact));
  const person = famous ?? (words(term).length > 1 ? people.find((r) => sameWords(term, r.name ?? "")) : undefined);
  return { person, famous: famous !== undefined };
};

/** Whether a person worked on a title with enough votes to show on a plain search. */
export const hasKnownTitle = (info: TmdbDetails | null) =>
  [info?.movie_credits, info?.tv_credits]
    .flatMap((list) => [...(list?.cast ?? []), ...(list?.crew ?? [])])
    .some((credit) => (credit.vote_count || 0) >= state.minVotes);

const allTitles = async (r: TmdbItem, fetch?: Fetch) => {
  const data = await apiOrNull<TmdbTranslations>(`${r.media_type}/${r.id}/translations`, fetch);
  return [r.original_title, r.original_name, ...(data?.translations || []).map((tr) => tr.data?.title || tr.data?.name)].filter(Boolean);
};

/** Movies and shows whose title matches, exact titles first, then by popularity; at most MAX_TABS, no duplicates. */
export const mediaMatches = async (results: TmdbItem[], term: string, mediaIntent: boolean, exact: boolean, fetch?: Fetch) => {
  const media = results.filter((r) => r.media_type === "movie" || r.media_type === "tv");
  const today = new Date().toISOString().slice(0, 10);
  let matches = media
    .filter((r) => titlesOf(r).some((title) => confident(term, { ...r, title }, mediaIntent, exact)))
    .filter((r) => mediaIntent || (r.vote_count || 0) >= state.minVotes || (r.release_date || r.first_air_date || "") > today);
  if (!matches.length && mediaIntent) {
    const candidates = media.slice(0, MAX_TITLE_LOOKUPS);
    const titles = await Promise.all(candidates.map((r) => allTitles(r, fetch)));
    matches = candidates.filter((r, i) => titles[i].some((title) => confident(term, { ...r, title }, true, exact)));
  }
  const seen = new Set<string>();
  return matches
    .toSorted((a, b) => Number(hasTitle(b, term)) - Number(hasTitle(a, term)) || popularity(b) - popularity(a))
    .slice(0, MAX_TABS)
    .filter((m) => {
      const key = `${m.media_type}-${m.id}`;
      return !seen.has(key) && Boolean(seen.add(key));
    });
};
