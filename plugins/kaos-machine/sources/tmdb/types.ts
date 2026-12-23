/** The parts of TMDB answers this plugin reads. TMDB may leave out any field, so all are optional. */

export type TmdbItem = {
  id?: number;
  media_type?: string;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  release_date?: string;
  first_air_date?: string;
  popularity?: number;
  vote_count?: number;
  poster_path?: string;
  profile_path?: string;
  known_for_department?: string;
};

export type TmdbCredit = TmdbItem & {
  character?: string;
  roles?: { character?: string }[];
  job?: string;
  department?: string;
  /** Place in a film's cast, 0 for the lead. */
  order?: number;
  /** How many episodes of a show the person was in. */
  episode_count?: number;
  /** When the person's first episode of a show aired; `first_air_date` is the show's own start. */
  first_credit_air_date?: string | null;
};

export type TmdbCredits = { cast?: TmdbCredit[]; crew?: TmdbCredit[] };

export type TmdbList = { results?: TmdbItem[] };

/** Translated text fields, as in `translations` (append_to_response) and `{type}/{id}/translations`. */
export type TmdbTranslations = {
  translations?: {
    iso_639_1?: string;
    iso_3166_1?: string;
    data?: Partial<Record<"title" | "name" | "tagline" | "overview" | "biography", string>>;
  }[];
};

export type TmdbSeason = {
  season_number?: number;
  episode_count?: number;
  air_date?: string;
  poster_path?: string;
  overview?: string;
  name?: string;
};

/** One country's rating: `rating` for a show, `release_dates[].certification` for a film. */
export type TmdbRating = { iso_3166_1?: string; rating?: string; release_dates?: { certification?: string }[] };

export type TmdbCollection = { name?: string; parts?: TmdbItem[] };

/** A movie, show or person with the parts asked for in append_to_response. */
export type TmdbDetails = TmdbItem & {
  tagline?: string;
  overview?: string;
  status?: string;
  runtime?: number;
  number_of_seasons?: number;
  number_of_episodes?: number;
  genres?: { name?: string }[];
  created_by?: { name?: string }[];
  seasons?: TmdbSeason[];
  belongs_to_collection?: { id?: number; name?: string };
  credits?: TmdbCredits;
  aggregate_credits?: TmdbCredits;
  content_ratings?: { results?: TmdbRating[] };
  release_dates?: { results?: TmdbRating[] };
  external_ids?: { wikidata_id?: string };
  translations?: TmdbTranslations;
  biography?: string;
  birthday?: string;
  deathday?: string;
  place_of_birth?: string;
  movie_credits?: TmdbCredits;
  tv_credits?: TmdbCredits;
};
