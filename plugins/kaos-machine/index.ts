// TMDB card based on the official degoog TMDB extension by fccview:
// https://github.com/degoog-org/official-extensions/tree/main/plugins/tmdb-slot
import { byFame, setupFame } from "./core/fame.ts";
import { fill } from "./core/html.ts";
import { withTimeout } from "./core/http.ts";
import { setBrowserLanguage } from "./core/locale.ts";
import { toggle } from "./core/settings.ts";
import { renderTabs } from "./core/tabs.ts";
import type { Ctx, InitCtx, Query, SettingField, Settings, Source, Tab } from "./core/types.ts";
import { authors, books, parseIsbn, parseKeywordTitle } from "./sources/books/index.ts";
import { GAME_SETTINGS, games } from "./sources/games/index.ts";
import { MUSIC_SETTINGS, music } from "./sources/music/index.ts";
import { tmdb } from "./sources/tmdb/index.ts";
import { DEFAULT_MIN_VOTES } from "./sources/tmdb/state.ts";

// Order breaks score ties, and an `extra` source joins the cards of those before it. Fallback sources count only when the others found nothing.
const SOURCES: Source[] = [tmdb, games, authors, music, books];
/** The setting that turns each source's cards on or off. */
const SOURCE_TOGGLES: Readonly<Record<string, string>> = Object.freeze({ tmdb: "showMovies", authors: "showBooks", books: "showBooks", games: "showGames", music: "showMusic" });
let active: Source[] = SOURCES;
const MAX_TABS = 6;
// Every source has a lower limit of its own; some of their patterns would freeze the server on a very long text.
const MAX_QUERY_LENGTH = 200;
// A slow extend (Wikidata) keeps going in the background and fills its cache; degoog's slot timeout is 10 s.
const EXTEND_WAIT_MS = 3000;
// How long a finished answer waits to learn which of its cards is the best known; the next search has it from the cache.
const FAME_WAIT_MS = 2000;
// The whole answer, slow sources (games: 8 s) plus extend, stays under that 10 s.
const BUDGET_MS = 9000;
// degoog's page without JavaScript shows nothing until every slot has answered. What is late is in the cache for the next search.
const NOJS_BUDGET_MS = 3000;
// That page does not load the plugins' style sheets.
const NOJS_STYLE = '<link rel="stylesheet" href="/api/plugins/styles.css">';
// What a film, person, game or author card waits for the artist or album (a person's card: the author) of that name, and
// a film or person card for the game, counted from the start of the search.
const EXTRA_WAIT_MS = 3000;
// What a source told to answer by the deadline keeps for putting its card together.
const RENDER_MS = 500;
/** "inter font", "inter yazı tipi": a search for a font. Every source would look for a title of that name, and the page waits. */
const FONT_SEARCH = /\s(?:fonts?|fontu|typeface|yaz[ıi] ti\u0307?p(?:i\u0307?|leri\u0307?))$/u;
const EMPTY = Object.freeze({ title: "", html: "" });

let template = "{{content}}";

/** A category's on/off switch; its other settings show only while it is on. */
const categoryToggle = (key: string, label: string, fieldset: string, description: string): SettingField => ({
  key, label, type: "toggle", default: "true", fieldset, description,
});

/** Shows a field only while its category is on, keeping the field's own rule. */
const inCategory = (field: SettingField, fieldset: string, toggle: string): SettingField => ({
  ...field,
  fieldset,
  visibleWhen: [...[field.visibleWhen ?? []].flat(), { key: toggle, equals: "true" }],
});

const toQuery = (raw: string): Query => {
  const isbn = parseIsbn(raw);
  return { raw, isbn, bookTitle: isbn ? null : parseKeywordTitle(raw) };
};

/** The task's answer, or `fallback` when it fails or is not done in `ms`. */
const within = <T>(task: Promise<T>, ms: number, fallback: T): Promise<T> => withTimeout(task, ms).catch(() => fallback);

// A source still working at the deadline is dropped, so it cannot take the other sources' tabs with it.
const collect = async (sources: Source[], q: Query, ctx: Ctx, t: unknown, deadline: number, ms?: number): Promise<Tab[]> =>
  (await Promise.all(sources.map((s) => within(s.tabs(q, ctx, t, ms), Math.max(0, deadline - Date.now()), [])))).flat();

/** An author card goes right before or after the card of a person of that name, or is left out, as that card says. */
const besidePerson = (tabs: Tab[]): Tab[] => {
  const person = tabs.find((tab) => tab.ref?.type === "person");
  if (!person) return tabs;
  return tabs.flatMap((tab) => {
    if (tab.ref?.type !== "author") return [tab];
    if (!person.books) return [];
    return [{ ...tab, score: person.score + (person.books === "before" ? 0.001 : -0.001) }];
  });
};

/** Without the cards that another source's card shows to be somebody or something else. */
const withoutStrays = (all: Tab[]): Tab[] => {
  // An actor or a writer with a few recordings needs no artist card beside theirs; a singer who acts keeps both.
  const someone = all.some((tab) => tab.ref?.type === "person" || tab.ref?.type === "author");
  const tabs = besidePerson(someone ? all.filter((tab) => !tab.noMusician) : all);
  // "red dragon" is the film, not "Wargame: Red Dragon"; "world at war" has no film and keeps its game.
  return tabs.some((tab) => tab.namesake) ? tabs.filter((tab) => !tab.otherName) : tabs;
};

/** Sorted tabs from every source that wants the query; fallback sources count only when the others found nothing. */
const compose = async (q: Query, ctx: Ctx, t: unknown): Promise<Tab[]> => {
  const start = Date.now();
  const budgetMs = ctx?.nojs ? NOJS_BUDGET_MS : BUDGET_MS;
  const deadline = start + budgetMs;
  const wanted = active.filter((s) => s.wants(q));
  const only = wanted.find((s) => s.exclusive?.(q));
  const wanting = only ? [only] : wanted;
  const main = wanting.filter((s) => !s.fallback);
  const briefMs = Math.min(EXTRA_WAIT_MS, budgetMs - RENDER_MS);
  // Both from the start: which one counts depends on the other sources. They share their requests (one cache), and
  // the full one goes on in the background, so the next search has what the brief one missed.
  const extras = main.filter((s) => s.extra?.(q)).map((source) => ({
    source, brief: collect([source], q, ctx, t, deadline, briefMs), full: collect([source], q, ctx, t, deadline),
  }));
  const asked = main.filter((s) => !s.extra?.(q)).map((source) => ({ source, found: collect([source], q, ctx, t, deadline) }));
  // A film or person card that is ready does not wait long for a slow Steam; the game is in the cache for the next search.
  const films = await asked.find(({ source }) => source === tmdb)?.found;
  // A fallback is asked as soon as there is no film: after the slow sources too little time would be left for it.
  const rest = films?.length ? [] : collect(wanting.filter((s) => s.fallback), q, ctx, t, deadline, deadline - Date.now() - RENDER_MS);
  const enough = films?.length ? Math.max(0, start + EXTRA_WAIT_MS - Date.now()) : budgetMs;
  let tabs = (await Promise.all(asked.map(({ source, found }) => (source === games ? within(found, enough, []) : found)))).flat();
  for (const { source, brief, full } of extras) {
    if (!tabs.length) {
      const all = await full;
      tabs = all.length ? all : await brief;
      continue;
    }
    const early = source.beside?.(tabs) === false ? [] : await brief;
    // Slow other sources can leave the full one time to finish: then it counts.
    tabs = tabs.concat(await within(full, 0, early));
  }
  if (!tabs.length) tabs = await rest;
  tabs = withoutStrays(tabs);
  return tabs.length ? arrange(tabs.toSorted((a, b) => b.score - a.score), q, ctx, deadline) : [];
};

/** The cards as they are shown: the best known kind first, with what the sources add beside the first card. */
const arrange = async (sorted: Tab[], q: Query, ctx: Ctx, deadline: number): Promise<Tab[]> => {
  const [top] = sorted;
  // Whatever is not finished when the budget runs out is dropped.
  const left = Math.max(0, deadline - Date.now());
  const [extra, ordered] = await Promise.all([
    within(extrasOf(top, ctx), Math.min(EXTEND_WAIT_MS, left), []),
    within(byFame(q.raw, sorted, ctx?.fetch), Math.min(FAME_WAIT_MS, left), sorted),
  ]);
  // Fame only orders the cards that are shown: five games in front must not push the album out.
  const shown = new Set([top, ...extra, ...sorted.slice(1)].slice(0, MAX_TABS));
  return ordered.flatMap((tab) => (tab === top ? [tab, ...extra] : [tab])).filter((tab) => shown.has(tab));
};

/** What the sources add beside the first card (a film's novel). */
const extrasOf = async (top: Tab, ctx: Ctx): Promise<Tab[]> =>
  (await Promise.all(active.flatMap((s) => (s.extend ? [s.extend(top, ctx)] : [])))).filter((tab) => tab !== null);

export const slot = {
  isClientExposed: false,
  id: "kaos-machine",
  name: "kaos-Machine",
  position: "above-results",
  supportsNojs: true,
  slotPositions: ["above-results", "at-a-glance", "above-sidebar", "below-sidebar"],
  description:
    "Movie, TV, book, game and music cards: TMDB details with the source novel as a tab, book cards for ISBNs, \"X book\" or a book's exact title, a writer's life and books, artist and album cards from MusicBrainz (songs with \"music\" in the query), PC games from Steam or GOG and console games (PS1-PS4, GameCube, Wii, Wii U, DS, 3DS, Switch) with emulator compatibility where it is known.",

  settingsSchema: [
    {
      key: "browserLanguage",
      label: "Use browser language",
      type: "toggle",
      fieldset: "General",
      default: "true",
      description:
        "Show overviews, taglines and biographies in the visitor's browser language when TMDB has them.",
    },
    categoryToggle("showMovies", "Show movie and TV cards", "Movies & TV", "Movie, TV and person cards from TMDB."),
    ...([
      {
        key: "apiKey",
        label: "API Key",
        type: "password",
        default: "",
        required: true,
        secret: true,
        placeholder: "Free at themoviedb.org",
        description:
          "Key is needed in order to get cast photos, filmography, movie/TV search. Get one at https://www.themoviedb.org/settings/api",
      },
      {
        key: "details",
        label: "Show extra details",
        type: "toggle",
        default: "true",
        description: "Age rating, runtime or season count, status, genres, tagline and original title.",
      },
      {
        key: "crew",
        label: "Show director and writer",
        type: "toggle",
        default: "true",
        description: "Director and writer for movies, creators for TV shows.",
      },
      {
        key: "collection",
        label: "Show collection",
        type: "toggle",
        default: "true",
        description: "Which film of a series it is. Costs one extra request per movie in a collection.",
      },
      {
        key: "personBio",
        label: "Show person biography",
        type: "toggle",
        default: "true",
        description: "Photo, birth date, place of birth and biography above a person's filmography.",
      },
      {
        key: "exactTitle",
        label: "Exact title match",
        type: "toggle",
        default: "true",
        description:
          "Only show titles and people whose name matches the query exactly. Words like \"movie\" or \"series\" in the query still allow close matches.",
      },
      {
        key: "minVotes",
        label: "Minimum votes",
        type: "number",
        min: "0",
        default: String(DEFAULT_MIN_VOTES),
        description:
          "Hide movies and TV shows with fewer TMDB votes than this, so obscure titles that only share a name stay out. Words like \"movie\" or \"series\" in the query skip this check. Upcoming titles always show. 0 shows everything.",
      },
    ] as SettingField[]).map((field) => inCategory(field, "Movies & TV", "showMovies")),
    categoryToggle("showBooks", "Show book cards", "Books", "Book cards for ISBNs, \"X book\" searches and exact titles, the novel a film is based on, and a writer's life and books."),
    categoryToggle("showGames", "Show game cards", "Games", "PC and console game cards."),
    ...GAME_SETTINGS.map((field) => inCategory(field, field.fieldset === "PC" ? "Games · PC" : "Games", "showGames")),
    categoryToggle("showMusic", "Show music cards", "Music", "Artist and album cards from MusicBrainz; songs with \"music\" or \"song\" in the query."),
    ...MUSIC_SETTINGS.map((field) => inCategory(field, "Music", "showMusic")),
  ],

  init(ctx: InitCtx) {
    template = ctx.template || "{{content}}";
    setupFame(ctx);
    for (const source of SOURCES) source.init?.(ctx);
  },

  configure(settings: Settings) {
    setBrowserLanguage(settings?.browserLanguage);
    for (const source of SOURCES) source.configure?.(settings);
    active = SOURCES.filter((source) => toggle(settings?.[SOURCE_TOGGLES[source.id]]));
  },

  trigger(query: string) {
    if (query.length > MAX_QUERY_LENGTH) return false;
    if (FONT_SEARCH.test(query.trim().toLowerCase())) return false;
    const q = toQuery(query.trim());
    return active.some((s) => s.wants(q));
  },

  async execute(this: { t?: unknown }, query: string, ctx: Ctx) {
    const tabs = await compose(toQuery(query.trim()), ctx, this.t);
    if (!tabs.length) return EMPTY;
    return { title: "", html: (ctx?.nojs ? NOJS_STYLE : "") + fill(template, { content: renderTabs(tabs) }) };
  },
};
