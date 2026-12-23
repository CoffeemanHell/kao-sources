import { parseLocale, translator } from "../../core/locale.ts";
import { accordion, card, labelled, titleLink } from "../../core/card.ts";
import { esc } from "../../core/html.ts";
import { state } from "./state.ts";
import type { TmdbCollection, TmdbCredit, TmdbCredits, TmdbDetails, TmdbItem, TmdbRating, TmdbTranslations } from "./types.ts";

const IMAGE_BASE = "https://image.tmdb.org/t/p";
// The best TMDB has: its sized WebP files are heavily compressed (w342 about 40 KB, the original poster 1.6 MB).
// shortcut: a poster is about 1.6 MB, lazy-loaded; go back to w500 or w780 if pages get slow.
const POSTER_SIZE = "original";
const PROFILE_SIZE = "original";
export const DEFAULT_REGION = "US";

export type Locale = { lang: string | null; region: string };
export type View = { locale: Locale; dateLocale: string };

const t = translator("kaos-machine-slot.template");

export const localeInfo = (locale?: string): Locale => {
  const { language, region = "" } = parseLocale(locale);
  // TMDB names regions by two letters; "419" (Latin America) is none of them.
  return { lang: language === "en" ? null : language, region: /^[A-Z]{2}$/.test(region) ? region : DEFAULT_REGION };
};

type TextField = keyof NonNullable<NonNullable<TmdbTranslations["translations"]>[number]["data"]>;

const localized = (details: TmdbDetails | null, field: TextField, locale: Locale): string => {
  if (!locale.lang) return details?.[field] || "";
  const matches = (details?.translations?.translations || []).filter((tr) => tr.iso_639_1 === locale.lang && tr.data?.[field]);
  const match = matches.find((tr) => tr.iso_3166_1 === locale.region) || matches[0];
  return match?.data?.[field] || details?.[field] || "";
};

const imgUrl = (path: unknown, size: string) => {
  const p = typeof path === "string" ? path.trim() : "";
  if (!p || !state.signProxy) return "";
  return state.signProxy(`${IMAGE_BASE}/${size}${p.startsWith("/") ? p : "/" + p}`);
};

const year = (item?: TmdbItem | null) => String(item?.release_date || item?.first_air_date || "").slice(0, 4);
export const creditsKey = (mediaType: string) => (mediaType === "tv" ? "aggregate_credits" : "credits");
const castHeading = (mediaType: string) => t(mediaType === "tv" ? "seriesCast" : "topBilledCast");

/** TMDB's departments and their label keys; one it adds later shows in English. */
const DEPARTMENTS = new Map(
  ["Acting", "Directing", "Writing", "Production", "Camera", "Editing", "Art", "Sound", "Lighting", "Costume & Make-Up", "Visual Effects", "Crew"].map(
    (name) => [name, `department.${name.toLowerCase().replaceAll(/[^a-z]/g, "")}`],
  ),
);
const department = (name: string) => {
  const key = DEPARTMENTS.get(name);
  return key ? t(key) : esc(name);
};
const formatDate = (iso: string, locale: string) =>
  new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(new Date(iso));

export const tabLabel = (item: TmdbItem, mediaType: string) => {
  const title = item.title || item.name || "";
  const y = year(item);
  const type = mediaType === "tv" ? "TV" : "Movie";
  return y ? `${title} (${type}, ${y})` : `${title} (${type})`;
};

const castStrip = (cast: TmdbCredit[]) =>
  cast
    .slice(0, 24)
    .map((c) => {
      const initial = String(c.name || "").trim().charAt(0).toUpperCase();
      const photo = imgUrl(c.profile_path, PROFILE_SIZE);
      const img = photo ? `<img src="${esc(photo)}" alt="" loading="lazy" class="imdb-cast-photo" data-initial="${esc(initial)}">` : "";
      const character = c.character || c.roles?.[0]?.character || "";
      const inner =
        `<div class="imdb-cast-photo-wrap"><span class="imdb-cast-initial">${esc(initial)}</span>${img}</div>` +
        `<span class="imdb-cast-name">${esc(c.name || "")}</span>` +
        (character ? `<span class="imdb-cast-character">${esc(character)}</span>` : "");
      return c.id
        ? `<a href="https://www.themoviedb.org/person/${esc(c.id)}" target="_blank" rel="noopener" class="imdb-cast-card">${inner}</a>`
        : `<div class="imdb-cast-card">${inner}</div>`;
    })
    .join("");

const castBlock = (cast: TmdbCredit[]) => `<div class="imdb-cast-scroll"><div class="imdb-cast-strip">${castStrip(cast)}</div></div>`;

const movieCards = (movies: TmdbItem[]) =>
  movies
    .slice(0, 30)
    .map((m) => {
      const title = esc(m.title || m.name || "");
      const poster = imgUrl(m.poster_path, POSTER_SIZE);
      const posterInner = poster
        ? `<img src="${esc(poster)}" alt="" loading="lazy" class="imdb-movie-poster-img">`
        : `<span class="imdb-movie-poster-placeholder">${(title || "?").charAt(0)}</span>`;
      return `<a href="https://www.themoviedb.org/${esc(m.media_type || "movie")}/${esc(m.id)}" target="_blank" rel="noopener" class="imdb-movie-card"><div class="imdb-movie-poster">${posterInner}</div><span class="imdb-movie-title">${title}</span><span class="imdb-movie-year">${year(m)}</span></a>`;
    })
    .join("");

const seasons = (details: TmdbDetails, tmdbId: number | undefined) => {
  const list = (details?.seasons || []).filter((s) => (s.season_number ?? 0) > 0);
  if (!list.length) return "";
  const items = list
    .map((s) => {
      const eps = s.episode_count || 0;
      const meta = [String(s.air_date || "").slice(0, 4), `${eps} episode${eps !== 1 ? "s" : ""}`].filter(Boolean).join(" · ");
      const poster = imgUrl(s.poster_path, POSTER_SIZE);
      const posterImg = poster ? `<img src="${esc(poster)}" alt="" loading="lazy" class="tmdb-season-poster">` : "";
      const link = esc(`https://www.themoviedb.org/tv/${tmdbId}/season/${s.season_number}`);
      const overview = s.overview ? `<p class="tmdb-season-overview">${esc(s.overview)}</p>` : "";
      const body =
        `<div class="tmdb-season-detail">${posterImg}<div class="tmdb-season-info">${overview}` +
        `<a href="${link}" target="_blank" rel="noopener" class="tmdb-season-link">View episodes</a></div></div>`;
      return accordion(esc(s.name || `Season ${s.season_number}`), esc(meta), body);
    })
    .join("");
  return accordion("Seasons", `${list.length} seasons`, items);
};

const certification = (details: TmdbDetails, mediaType: string, region: string) => {
  const certOf = (r?: TmdbRating) => (mediaType === "tv" ? r?.rating : r?.release_dates?.find((d) => d.certification)?.certification);
  const results = (mediaType === "tv" ? details?.content_ratings : details?.release_dates)?.results || [];
  return certOf(results.find((r) => r.iso_3166_1 === region)) || certOf(results.find((r) => r.iso_3166_1 === DEFAULT_REGION)) || "";
};

const plural = (n: number, word: string) => `${n} ${t(n === 1 ? word : word + "s")}`;

const length = (details: TmdbDetails, mediaType: string) => {
  if (mediaType === "tv") {
    const s = details?.number_of_seasons;
    const e = details?.number_of_episodes;
    return [s && plural(s, "season"), e && plural(e, "episode")].filter(Boolean).join(" · ");
  }
  const total = details?.runtime;
  if (!total) return "";
  const h = Math.floor(total / 60);
  return h ? `${h}${t("hoursShort")} ${total % 60}${t("minutesShort")}` : `${total}${t("minutesShort")}`;
};

const crew = (details: TmdbDetails, mediaType: string) => {
  const byJob = (jobs: string[]) =>
    [...new Set((details?.credits?.crew || []).filter((c) => jobs.includes(c.job ?? "")).map((c) => c.name))].slice(0, 3).join(", ");
  const parts =
    mediaType === "tv"
      ? [[t("createdBy"), (details?.created_by || []).map((c) => c.name).slice(0, 3).join(", ")]]
      : [[t("director"), byJob(["Director"])], [t("writer"), byJob(["Screenplay", "Writer"])]];
  return parts
    .filter(([, names]) => names)
    .map(([label, names]) => `<span class="media-label">${label}</span> ${esc(names)}`)
    .join(" · ");
};

const collectionLink = (details: TmdbDetails, collection: TmdbCollection | null, itemId: number | undefined) => {
  const ref = details?.belongs_to_collection;
  if (!ref?.id) return "";
  const name = collection?.name || ref.name || "";
  const parts = [...(collection?.parts || [])].sort((a, b) => (a.release_date || "9999").localeCompare(b.release_date || "9999"));
  const n = parts.findIndex((p) => p.id === itemId) + 1;
  const text = n ? `${name} (${n}/${parts.length})` : name;
  return `<a href="https://www.themoviedb.org/collection/${esc(ref.id)}" target="_blank" rel="noopener" class="tmdb-collection">${esc(text)}</a>`;
};

/**
 * "1991 · R · 1h 58m · Crime, Thriller": year, plus details when that setting is on; the tab label names the type.
 * A Wikidata description ("2010 film directed by …") replaces the year and the genres.
 */
const metaLine = (item: TmdbItem, details: TmdbDetails, mediaType: string, locale: Locale, description: string) => {
  const status = details?.status && details.status !== "Released" ? details.status : "";
  const genres = (details?.genres || []).map((g) => g.name).join(", ");
  const extra = state.opts.details
    ? [esc(certification(details, mediaType, locale.region)), length(details, mediaType), esc(status), esc(description || genres)]
    : [];
  return [description ? "" : esc(year(item) || year(details)), ...extra].filter(Boolean).join(" · ");
};

export const itemPanel = (item: TmdbItem, details: TmdbDetails, mediaType: string, collection: TmdbCollection | null, { locale }: View, description = "") => {
  const opts = state.opts;
  const title = item.title || item.name || details?.title || details?.name || "";
  const original = item.original_title || item.original_name || details?.original_title || details?.original_name || "";
  const cast = details?.[creditsKey(mediaType)]?.cast || [];
  const tagline = opts.details ? localized(details, "tagline", locale) : "";
  const crewHtml = opts.crew ? crew(details, mediaType) : "";
  const people = `${cast.length} ${cast.length === 1 ? "person" : "people"}`;
  return card({
    poster: imgUrl(item.poster_path || details?.poster_path, POSTER_SIZE),
    meta: [metaLine(item, details, mediaType, locale, description)],
    title,
    href: item.id ? `https://www.themoviedb.org/${mediaType}/${item.id}` : undefined,
    lines: [
      opts.details && original && original !== title ? `<div class="media-sub">${esc(original)}</div>` : "",
      tagline ? `<p class="tmdb-tagline">${esc(tagline)}</p>` : "",
      crewHtml ? `<div class="media-line">${crewHtml}</div>` : "",
      opts.collection ? collectionLink(details, collection, item.id) : "",
    ],
    plot: esc(localized(details, "overview", locale)),
    body:
      (cast.length ? accordion(castHeading(mediaType), people, castBlock(cast), true) : "") +
      (mediaType === "tv" ? seasons(details, item.id) : ""),
  });
};

/** "X cast": a compact card for the first movie or show, with its cast. */
export const castPanel = (item: TmdbItem, mediaType: string, cast: TmdbCredit[]) =>
  card({
    compact: true,
    poster: imgUrl(item.poster_path, POSTER_SIZE),
    meta: [esc(year(item))],
    title: item.title || item.name || "",
    href: `https://www.themoviedb.org/${mediaType}/${item.id}`,
    body: cast.length ? `<h4 class="imdb-section-heading">${castHeading(mediaType)}</h4>${castBlock(cast)}` : "",
  });

// A guest in fewer episodes than this counts for less of the show's votes.
const REGULAR_EPISODES = 10;
/** How known someone is for a credit: the title's votes, shared out by their place in the cast or their episodes. */
const fame = (c: TmdbCredit) =>
  ((c.vote_count || 0) * Math.min(1, (c.episode_count ?? REGULAR_EPISODES) / REGULAR_EPISODES)) / (1 + (c.order ?? 0));

/** A person's credits in their department (cast for actors): all films, all shows, and the 30 best known of both. */
export const filmography = (info: TmdbDetails | null, person: TmdbItem) => {
  const dept = info?.known_for_department || person.known_for_department || "Acting";
  const inDept = (c: TmdbCredit) => c.department === dept;
  const useCrew = dept !== "Acting" && [info?.movie_credits, info?.tv_credits].some((l) => l?.crew?.some(inDept));
  const credits = (list?: TmdbCredits) => {
    const seen = new Set<number | undefined>();
    return ((useCrew ? list?.crew?.filter(inDept) : list?.cast) || []).filter((c) => !seen.has(c.id) && seen.add(c.id));
  };
  const date = (c: TmdbItem) => c.first_air_date || c.release_date || "";
  const movies = credits(info?.movie_credits).map((c) => ({ ...c, media_type: "movie" })).filter((c) => c.title && c.release_date);
  const shows = credits(info?.tv_credits).map((c) => ({ ...c, media_type: "tv" })).filter((c) => c.name && date(c));
  const best = (a: TmdbCredit, b: TmdbCredit) => fame(b) - fame(a) || date(b).localeCompare(date(a));
  return { dept, movies, shows, items: [...movies, ...shows].toSorted(best).slice(0, 30) };
};

const today = () => new Date().toISOString().slice(0, 10);

/** Whole years between two ISO dates, as " (88 years old)"; "" when either is unusable. */
const age = (birthday: string, on: string) => {
  const years = Number(on.slice(0, 4)) - Number(birthday.slice(0, 4)) - (on.slice(5) < birthday.slice(5) ? 1 : 0);
  return years > 0 ? ` (${years} ${t("yearsOld")})` : "";
};

// Talk shows, award nights and old clips are no part someone played.
const AS_THEMSELVES = /(?:^(?:self|himself|herself|themsel(?:f|ves))\b)|(?:\barchive\b)/i;

/** Two short lines: the years of the first and last film or first episode of a show, then how many films and shows, and Oscars won. */
const career = (movies: TmdbCredit[], shows: TmdbCredit[], oscars: number, deathday?: string) => {
  const until = deathday || today();
  const date = (c: TmdbCredit) => c.first_air_date || c.release_date || "";
  const played = (c: TmdbCredit) => date(c) <= today() && !AS_THEMSELVES.test(c.character ?? "");
  const [films, series] = [movies.filter(played), shows.filter(played)];
  // A show without the person's own date is left out: Anthony Hopkins was in one that began in 1951, when he was 13.
  const dates = [...films.map(date), ...series.map((c) => c.first_credit_air_date || "")].filter(Boolean);
  // A title released after their death does not stretch the career.
  const years = dates.filter((d) => d <= until).map((d) => Number(d.slice(0, 4))).toSorted((a, b) => a - b);
  const span = [...new Set([years.at(0), years.at(-1)])].filter(Boolean).join("–");
  const counts = [films.length && plural(films.length, "film"), series.length && plural(series.length, "show"), oscars && plural(oscars, "oscar")];
  return [labelled(t("yearsActive"), esc(span)), counts.filter(Boolean).join(" · ")];
};

export const personPanel = (info: TmdbDetails | null, person: TmdbItem, name: string, { locale, dateLocale }: View, oscars = 0) => {
  const { dept, movies, shows, items } = filmography(info, person);
  if (!items.length) return null;
  const href = `https://www.themoviedb.org/person/${person.id}`;
  const strip = `<h4 class="imdb-section-heading">${t("filmography")}</h4><div class="imdb-filmography-scroll"><div class="imdb-filmography-strip">${movieCards(items)}</div></div>`;
  if (!state.opts.personBio) return `${titleLink(href, name)}${strip}`;
  const bio = localized(info, "biography", locale);
  const { birthday, deathday } = info ?? {};
  const ageNow = birthday && !deathday ? age(birthday, today()) : "";
  const ageThen = birthday && deathday ? age(birthday, deathday) : "";
  const born = birthday ? [esc(formatDate(birthday, dateLocale)) + ageNow, esc(info?.place_of_birth ?? "")].filter(Boolean).join(", ") : "";
  const died = deathday ? esc(formatDate(deathday, dateLocale)) + ageThen : "";
  const life = [labelled(t("born"), born), labelled(t("died"), died)].filter(Boolean).join(" · ");
  return card({
    poster: imgUrl(info?.profile_path || person.profile_path, PROFILE_SIZE),
    meta: [department(dept)],
    title: name,
    href,
    lines: [life, ...career(movies, shows, oscars, deathday)].filter(Boolean).map((line) => `<div class="media-line">${line}</div>`),
    body: (bio ? `<p class="media-plot tmdb-bio">${esc(bio)}</p>` : "") + strip,
  });
};
