import { language, parseLocale } from "../../core/locale.ts";
import { isQuestion } from "../../core/match.ts";
import { minimum, toggle } from "../../core/settings.ts";
import { createCache } from "../../core/cache.ts";
import type { Ctx, Fetch, InitCtx, Query, Settings, Source, Tab } from "../../core/types.ts";
import { api, apiOrNull } from "./api.ts";
import { optional, type HttpOptions } from "../../core/http.ts";
import { description as wikidataDescription, isQid } from "../../core/wikidata.ts";
import { castTerm, findPerson, hasMediaIntent, hasKnownTitle, hasTitle, keywordPatterns, mediaMatches, popularity, stripKeywords } from "./match.ts";
import { oscarWins } from "./oscars.ts";
import { castPanel, creditsKey, itemPanel, knownFor, localeInfo, personPanel, tabLabel, type View } from "./render.ts";
import { DEFAULT_MIN_VOTES, state, TTL, type Opts } from "./state.ts";
import type { TmdbCollection, TmdbCredits, TmdbDetails, TmdbItem, TmdbList } from "./types.ts";

// A person's details and Wikidata (descriptions, Oscars) are waited for only this long after the search began:
// the whole answer has 9 s.
const EXTRAS_UNTIL_MS = 7500;

// Past the deadline no request starts; the timeout also bounds the wait for a Wikimedia slot and frees it.
const before = async <T>(until: number, fetcher: Fetch | undefined, lookup: (options: HttpOptions & { timeoutMs: number }) => Promise<T>): Promise<T | null> =>
  Date.now() < until ? optional(lookup({ fetcher, timeoutMs: until - Date.now() }), until) : null;

/** The Oscars for a person card, 0 when the card does not show them or Wikidata has no such person; null when Wikidata was late. */
const oscarsFor = (info: TmdbDetails | null, until: number, fetch?: Fetch) => {
  const qid = info?.external_ids?.wikidata_id;
  return state.opts.personBio && isQid(qid) ? before(until, fetch, (options) => oscarWins(qid, options)) : 0;
};

const tab = (label: string, html: string, score = 1, ref?: Tab["ref"]): Tab => ({ label, html, score, ref });

/** "X cast": the cast of what a plain search for X shows, else of a less popular title of exactly that name ("static cast" is C++). */
const castTabs = async ({ results, term, exact, fetch }: Search): Promise<Found> => {
  const named = results.find((r) => r.media_type !== "person" && hasTitle(r, term) && (r.vote_count || 0) >= state.minVotes);
  const item = (await mediaMatches(results, term, false, exact, fetch))[0] ?? named;
  if (!item?.id) return NOTHING;
  const mediaType = item.media_type || "movie";
  const credits = await api<TmdbCredits>(`${mediaType}/${item.id}/${creditsKey(mediaType)}`, fetch);
  // null (404): TMDB no longer has the title.
  if (!credits) return NOTHING;
  return { tabs: [tab(item.title || item.name || "", castPanel(item, mediaType, credits.cast || []))], complete: true };
};

type Found = { tabs: Tab[]; complete: boolean };
const NOTHING: Found = { tabs: [], complete: true };

/** One search on its way to tabs. exact: only a same-title film or person counts (for "X book" queries, where a book was asked for). */
type Search = { results: TmdbItem[]; term: string; intent: boolean; exact: boolean; view: View; until: number; fetch?: Fetch };

// A failed details request drops only its own tab; the answer is then marked incomplete and not cached.
// A description that did not come in time keeps its tab but is not cached either, so the next search can get it.
const titleTabs = async (items: TmdbItem[], { term, view, until, fetch }: Search): Promise<Found> => {
  const translations = view.locale.lang ? ",translations" : "";
  let late = false;
  const describe = async (qid: unknown) => {
    const text = await before(until, fetch, (options) => wikidataDescription(qid, view.locale.lang ?? "en", options));
    late ||= text === null;
    return text ?? "";
  };
  const tabs = await Promise.all(
    items.map(async (item, rank): Promise<Tab | null> => {
      const mediaType = item.media_type || "movie";
      const ratings = mediaType === "tv" ? "content_ratings" : "release_dates";
      const details = await api<TmdbDetails>(`${mediaType}/${item.id}?append_to_response=${creditsKey(mediaType)},${ratings},external_ids${translations}`, fetch).catch(() => null);
      if (!details) return null;
      const collectionId = state.opts.collection && details?.belongs_to_collection?.id;
      // The Wikidata description ("2010 film directed by …") stands in for year and genres; only in the page's language.
      const [collection, description] = await Promise.all([
        collectionId ? apiOrNull<TmdbCollection>(`collection/${collectionId}`, fetch) : null,
        state.opts.details ? describe(details?.external_ids?.wikidata_id) : "",
      ]);
      // Rank, not raw similarity: keeps TMDB's exact-first, then popularity order when tabs are merged.
      return {
        ...tab(tabLabel(item, mediaType), itemPanel(item, details, mediaType, collection, view, description), 1 - rank / 100, { type: mediaType, id: String(item.id) }),
        namesake: hasTitle(item, term),
      };
    }),
  );
  const found = tabs.filter((t): t is Tab => t !== null);
  return { tabs: found, complete: found.length === tabs.length && !late };
};

/**
 * "redline 2009": TMDB finds nothing for the title with its year, so the title alone is searched with TMDB's
 * own year filter, which looks at every release date (the 2009 anime is dated 2010 on TMDB, from its Japanese
 * release). Tried only when the whole term matched nothing ("Blade Runner 2049"). A title with its year asks for
 * a film or a series, so a little-known one counts too, as with "redline film".
 */
const datedMatches = async (term: string, exact: boolean, fetch?: Fetch) => {
  const dated = /\s\(?((?:18|19|20)\d{2})\)?$/.exec(term);
  const title = dated ? term.slice(0, dated.index).trim() : "";
  if (!dated || !title) return [];
  const query = encodeURIComponent(title);
  const [movies, shows] = await Promise.all([
    api<TmdbList>(`search/movie?query=${query}&year=${dated[1]}`, fetch),
    api<TmdbList>(`search/tv?query=${query}&first_air_date_year=${dated[1]}`, fetch),
  ]);
  const results = [
    ...(movies?.results ?? []).map((r) => ({ ...r, media_type: "movie" })),
    ...(shows?.results ?? []).map((r) => ({ ...r, media_type: "tv" })),
  ];
  // The filter also lets through films with only a later release that year ("redline 2009" gives the 2007 film).
  const ofYear = results.filter((r) => String(r.release_date || r.first_air_date || "").startsWith(dated[1]));
  return mediaMatches(ofYear.length ? ofYear : results, title, true, exact, fetch);
};

/** The films and shows a search names; `namesakes`: only those of exactly that name, all that count beside a famous person. */
const findTitles = async (s: Search, namesakes: boolean): Promise<Found & { items: TmdbItem[] }> => {
  const matched = await mediaMatches(s.results, s.term, s.intent && !namesakes, s.exact || namesakes, s.fetch);
  const items = matched.length || namesakes ? matched : await datedMatches(s.term, s.exact, s.fetch);
  return { ...(items.length ? await titleTabs(items, s) : NOTHING), items };
};

/** A person's life and credits; null when TMDB failed or was late. */
const personDetails = (person: TmdbItem, { view, until, fetch }: Search) =>
  optional(apiOrNull<TmdbDetails>(`person/${person.id}?append_to_response=movie_credits,tv_credits,external_ids${view.locale.lang ? ",translations" : ""}`, fetch), until);

/** Whether the person's card comes first: no title has a card, or they are famous and at least as popular as the first that has. */
const goesFirst = (person: TmdbItem, famous: boolean, { tabs, items }: Found & { items: TmdbItem[] }) => {
  const first = tabs[0]?.ref;
  const rival = items.find((item) => (item.media_type || "movie") === first?.type && String(item.id) === first.id);
  return !rival || (famous && popularity(person) >= popularity(rival));
};

/** An actor or a director who wrote a few books keeps the films only; Zülfü Livaneli ("Sound") has both. */
const booksBeside = (department: string): Tab["books"] => {
  if (department === "Acting" || department === "Directing") return undefined;
  return department === "Writing" ? "before" : "after";
};

/** A person's card with the films and shows of that name. */
const withPerson = async (s: Search, person: TmdbItem, famous: boolean): Promise<Found> => {
  // Beside the person's own requests: a slow person must not cost a film its card.
  const titlesTask = findTitles(s, famous);
  titlesTask.catch(() => { });
  const info = await personDetails(person, s);
  const known = hasKnownTitle(info);
  const oscars = famous || known || s.intent ? await oscarsFor(info, s.until, s.fetch) : 0;
  const name = person.name || s.term;
  const html = personPanel(info, person, name, s.view, oscars ?? 0);
  const ready = Boolean(html) && (famous || known);
  const card = (score: number): Tab => ({ ...tab(name, html ?? "", score, { type: "person", id: String(person.id) }), books: booksBeside(knownFor(info, person)) });
  // A card that is ready does not wait past the deadline for the titles; without one they are all there is.
  let titles = await (ready ? optional(titlesTask, s.until) : titlesTask);
  if (!titles) return { tabs: [card(1)], complete: false };
  // No card for the famous person after all: the search goes on without them.
  if (famous && !html && !titles.items.length) titles = await findTitles(s, false);
  // A failed person request, or Oscars that came too late, are not cached: the next search asks again.
  const complete = titles.complete && info !== null && oscars !== null;
  // Someone less famous must be known from a title, or be all "X movies" found.
  if (!ready && !(html && s.intent && !titles.items.length)) return { tabs: titles.tabs, complete };
  // They come after the titles of that name ("John Carter"), and so does a famous person who is less popular.
  const leads = goesFirst(person, famous, titles);
  return { tabs: leads ? [card(1), ...titles.tabs] : [...titles.tabs, card(0.9)], complete };
};

const searchMulti = async (query: string, fetch?: Fetch) =>
  (await api<TmdbList>(`search/multi?query=${encodeURIComponent(query)}`, fetch))?.results || [];

/** TMDB's results for each text, null for one that failed; `failure` is the first error. */
const searchAll = async (texts: string[], fetch?: Fetch) => {
  const failures: Error[] = [];
  const lookUp = async (text: string) => {
    const results = await searchMulti(text, fetch).catch((error: Error) => {
      failures.push(error);
      return null;
    });
    return [text, results] as const;
  };
  const found = new Map(await Promise.all([...new Set(texts)].map(lookUp)));
  return { found, failure: failures.at(0) };
};

/** `s` for a film or show named by a whole text, helper word and all ("cast away", "truman show"); null without one. */
const wholeName = (s: Search, text: string, results: TmdbItem[] | null | undefined): Search | null => {
  if (text === s.term || !results) return null;
  const term = [text, `the ${text}`].find((name) => results.some((r) => r.media_type !== "person" && hasTitle(r, name)));
  return term ? { ...s, results, term } : null;
};

const answer = async (s: Search, found: Map<string, TmdbItem[] | null>, whole: string, cast: string | null): Promise<Found> => {
  const named = wholeName(s, whole, found.get(whole));
  const titles = named && (await findTitles(named, true));
  // Without the raw items: the answer goes to the cache.
  if (titles?.items.length) return { tabs: titles.tabs, complete: titles.complete };
  // "truman show cast": the title before "cast" can hold a helper word too.
  const castOf = cast === null ? null : wholeName(s, cast, found.get(cast));
  // A failed request throws here: the cast of another title ("truman") would be a wrong answer, not a poorer one.
  const ofWhole = castOf && (await castTabs(castOf));
  if (ofWhole?.tabs.length) return ofWhole;
  if (cast !== null) return castTabs(s);

  const { person, famous } = findPerson(s.results, s.term, s.exact);
  if (person) return withPerson(s, person, famous);
  const { tabs, complete } = await findTitles(s, false);
  return { tabs, complete };
};

const search = async (raw: string, ctx: Ctx, patterns: RegExp[], exact: boolean): Promise<Found> => {
  const until = Date.now() + EXTRAS_UNTIL_MS;
  const cast = castTerm(raw);
  const whole = raw.trim().replaceAll(/\s+/g, " ");
  const term = cast ?? whole;
  if (!term) return NOTHING;
  const searchTerm = stripKeywords(term, patterns) || term;
  const numbered = stripKeywords(term, patterns, true) || term;
  const view: View = {
    locale: localeInfo(language.browser ? ctx?.locale : undefined),
    dateLocale: parseLocale(ctx?.locale).toString(),
  };
  const { found, failure } = await searchAll([searchTerm, numbered, term, whole], ctx?.fetch);
  // When the term's own search failed, a longer text's results can hold its film too ("dune movie" also finds Dune).
  const results = found.get(searchTerm) ?? found.get(term) ?? found.get(whole);
  if (!results) throw failure;
  const s: Search = { results, term: searchTerm, intent: hasMediaIntent(raw, patterns), exact, view, until, fetch: ctx?.fetch };
  const result = await answer(wholeName(s, numbered, found.get(numbered)) ?? s, found, whole, cast);
  // An answer that a failed search could have changed is not cached.
  return { ...result, complete: result.complete && !failure };
};

export const tmdb: Source = {
  id: "tmdb",
  init(ctx: InitCtx) {
    state.signProxy = typeof ctx.signProxyUrl === "function" ? ctx.signProxyUrl : null;
    // Rendered tabs, not raw TMDB answers: one small entry per search instead of up to 11 big ones.
    state.cached = createCache(ctx.useCache, "ext:media", TTL).cached;
  },
  configure(settings: Settings) {
    const raw = settings?.apiKey;
    state.apiKey = typeof raw === "string" ? raw.trim() : "";
    for (const key of Object.keys(state.opts) as (keyof Opts)[]) state.opts[key] = toggle(settings?.[key]);
    state.minVotes = minimum(settings?.minVotes, DEFAULT_MIN_VOTES);
    state.settingsKey = JSON.stringify([state.opts, state.minVotes]);
  },
  wants(q: Query) {
    const raw = q.raw.trim();
    return state.apiKey !== "" && q.isbn === null && raw.length >= 2 && raw.length <= 80 && !isQuestion(raw);
  },
  tabs(q: Query, ctx: Ctx, t?: unknown) {
    const exact = q.bookTitle !== null;
    const key = `${state.settingsKey}|${exact}|${ctx?.locale ?? ""}|${q.raw.trim()}`;
    const outcome = (r: Found) => {
      if (!r.complete) return "error";
      return r.tabs.length ? "hit" : "miss";
    };
    return state.cached(key, () => search(q.raw, ctx, keywordPatterns(t), exact), NOTHING, outcome).then((r) => r.tabs);
  },
};
