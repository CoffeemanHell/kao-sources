import { language, parseLocale } from "../../core/locale.ts";
import { isQuestion } from "../../core/match.ts";
import { minimum, toggle } from "../../core/settings.ts";
import { createCache } from "../../core/cache.ts";
import type { Ctx, Fetch, InitCtx, Query, Settings, Source, Tab } from "../../core/types.ts";
import { api, apiOrNull } from "./api.ts";
import { optional, type HttpOptions } from "../../core/http.ts";
import { description as wikidataDescription } from "../../core/wikidata.ts";
import { castTerm, findPerson, hasMediaIntent, hasKnownTitle, keywordPatterns, mediaMatches, stripKeywords } from "./match.ts";
import { oscarWins } from "./oscars.ts";
import { castPanel, creditsKey, itemPanel, localeInfo, personPanel, tabLabel, type View } from "./render.ts";
import { DEFAULT_MIN_VOTES, state, TTL, type Opts } from "./state.ts";
import type { TmdbCollection, TmdbCredits, TmdbDetails, TmdbItem, TmdbList } from "./types.ts";

// Wikidata (descriptions, Oscars) is waited for only this long after the search began: the whole answer has 9 s.
const WIKIDATA_UNTIL_MS = 7500;

// Past the deadline no request starts; the timeout also bounds the wait for a Wikimedia slot and frees it.
const before = async <T>(until: number, fetcher: Fetch | undefined, lookup: (options: HttpOptions) => Promise<T>): Promise<T | null> =>
  Date.now() < until ? optional(lookup({ fetcher, timeoutMs: until - Date.now() }), until) : null;

/** The Oscars for a person card, 0 when the card does not show them; null when Wikidata was late. */
const oscarsFor = (info: TmdbDetails | null, until: number, fetch?: Fetch) =>
  info && state.opts.personBio ? before(until, fetch, (options) => oscarWins(info.external_ids?.wikidata_id, options)) : 0;

const tab = (label: string, html: string, score = 1, ref?: Tab["ref"]): Tab => ({ label, html, score, ref });

const castTabs = async (results: TmdbItem[], fetch?: Fetch): Promise<Found> => {
  const item = results.find((r) => r.media_type === "movie" || r.media_type === "tv") || results[0];
  if (!item?.id) return NOTHING;
  const mediaType = item.media_type || "movie";
  const credits = await api<TmdbCredits>(`${mediaType}/${item.id}/${creditsKey(mediaType)}`, fetch);
  return { tabs: [tab(item.title || item.name || "", castPanel(item, mediaType, credits?.cast || []))], complete: true };
};

type Found = { tabs: Tab[]; complete: boolean };
const NOTHING: Found = { tabs: [], complete: true };

// A failed details request drops only its own tab; the answer is then marked incomplete and not cached.
// A description that did not come in time keeps its tab but is not cached either, so the next search can get it.
const titleTabs = async (items: TmdbItem[], view: View, until: number, fetch?: Fetch): Promise<Found> => {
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
      return tab(tabLabel(item, mediaType), itemPanel(item, details, mediaType, collection, view, description), 1 - rank / 100, { type: mediaType, id: String(item.id) });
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

// exact: only a same-title film or person counts (for "X book" queries, where a book was asked for).
const search = async (raw: string, ctx: Ctx, patterns: RegExp[], exact: boolean): Promise<Found> => {
  const until = Date.now() + WIKIDATA_UNTIL_MS;
  const cast = castTerm(raw);
  const term = cast ?? raw.trim();
  if (!term) return NOTHING;
  const searchTerm = stripKeywords(term, patterns) || term;
  const view: View = {
    locale: localeInfo(language.browser ? ctx?.locale : undefined),
    dateLocale: parseLocale(ctx?.locale).toString(),
  };
  // api() throws on a TMDB failure, so the empty answer is not cached.
  const results = (await api<TmdbList>(`search/multi?query=${encodeURIComponent(searchTerm)}`, ctx?.fetch))?.results || [];
  if (cast !== null) return castTabs(results, ctx?.fetch);

  const { person, famous } = findPerson(results, searchTerm, exact);
  const translations = view.locale.lang ? ",translations" : "";
  const info = person ? await apiOrNull<TmdbDetails>(`person/${person.id}?append_to_response=movie_credits,tv_credits,external_ids${translations}`, ctx?.fetch) : null;
  const name = person?.name || searchTerm;
  const ref = { type: "person", id: String(person?.id) };
  const intent = hasMediaIntent(raw, patterns);
  const known = hasKnownTitle(info);
  // Runs beside the titles below; null when it came too late, and the answer is then not cached.
  const wins = famous || known || intent ? oscarsFor(info, until, ctx?.fetch) : 0;
  const personCard = async () => {
    const oscars = await wins;
    return { html: person && personPanel(info, person, name, view, oscars ?? 0), inTime: oscars !== null };
  };
  if (famous) {
    const { html, inTime } = await personCard();
    if (html) return { tabs: [tab(name, html, 1, ref)], complete: inTime };
  }
  const matched = await mediaMatches(results, searchTerm, intent, exact, ctx?.fetch);
  const items = matched.length ? matched : await datedMatches(searchTerm, exact, ctx?.fetch);
  const titles = items.length ? await titleTabs(items, view, until, ctx?.fetch) : NOTHING;
  // A failed person request is not cached: the next search asks again.
  const { html, inTime } = await personCard();
  const complete = titles.complete && inTime && (!person || info !== null);
  // Someone less famous comes after the titles of that name ("John Carter"), and must be known from one, or be all "X movies" found.
  if (!html || !(known || (intent && !items.length))) return { tabs: titles.tabs, complete };
  return { tabs: [...titles.tabs, tab(name, html, titles.tabs.length ? 0.9 : 1, ref)], complete };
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
