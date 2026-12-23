import { DAY_MS, HOUR_MS, MINUTE_MS } from "../../core/time.ts";
import type { Fetch, UseCache } from "./types.ts";

export const PLUGIN_ID = "media/games";

export const I18N_NAMESPACE = "plugin-media.games";

export const CARD_TIMEOUT_MS = 8 * 1000;

export const ERROR_TTL_MS = 5 * MINUTE_MS;

const ttl = (hit: number, miss = HOUR_MS) => ({ hit, miss, error: ERROR_TTL_MS });

export const TTL = Object.freeze({
  rpcs3: ttl(DAY_MS),
  wiki: ttl(DAY_MS, 6 * HOUR_MS),
  emuWiki: ttl(DAY_MS, 6 * HOUR_MS),
  artwork: ttl(DAY_MS),
  steam: ttl(DAY_MS),
  proton: ttl(DAY_MS),
  gog: ttl(DAY_MS),
});

export const MAX_TABS = 5;

type Field = {
  key: string;
  label: string;
  type: "toggle" | "password" | "number";
  default: string;
  fieldset: string;
  description: string;
  secret?: boolean;
  min?: string;
  visibleWhen?: { key: string; equals: string };
};

export const SETTINGS_SCHEMA: Field[] = [
  {
    key: "showCover",
    label: "Show cover art",
    type: "toggle",
    default: "true",
    fieldset: "Cover art",
    description: "Show the game's cover art from SteamGridDB. Requires an API key.",
  },
  {
    key: "steamGridDbApiKey",
    label: "SteamGridDB API key",
    type: "password",
    secret: true,
    default: "",
    fieldset: "Cover art",
    description: "Required for cover art. Cover art stays disabled while this is empty.",
    visibleWhen: { key: "showCover", equals: "true" },
  },
  {
    key: "showDescription",
    label: "Show Wikipedia description",
    type: "toggle",
    default: "true",
    fieldset: "Content",
    description: "Show the short Wikipedia summary for the title.",
  },
  {
    key: "showDetails",
    label: "Show details",
    type: "toggle",
    default: "true",
    fieldset: "Content",
    description: "List the detail rows (compatibility, genre, platforms) below the title.",
  },
  {
    key: "showCompatibility",
    label: "Show emulator compatibility",
    type: "toggle",
    default: "true",
    fieldset: "Content",
    description: "RPCS3, PCSX2, ShadPS4, DuckStation, Azahar and Cemu compatibility for PS1, PS2, PS3, PS4, 3DS and Wii U games. Games with no data show no line.",
    visibleWhen: { key: "showDetails", equals: "true" },
  },
  {
    key: "showSeries",
    label: "Show series",
    type: "toggle",
    default: "true",
    fieldset: "Content",
    description: "Name the game's series and its entry number (from Wikidata).",
    visibleWhen: { key: "showDetails", equals: "true" },
  },
  {
    key: "showCredits",
    label: "Show credits",
    type: "toggle",
    default: "true",
    fieldset: "Content",
    description: "List the developer, publisher, director, producer and artist (from the stores, Wikipedia and Wikidata).",
    visibleWhen: { key: "showDetails", equals: "true" },
  },
  {
    key: "pcPlainSearch",
    label: "PC games on plain searches",
    type: "toggle",
    default: "true",
    fieldset: "PC",
    description:
      "Show a game card when a search is a game's name: a popular Steam or GOG game, or a console game (\"mario kart wii\"). Name searches ask Steam. Off: only title IDs (BLUS30464, RMCE01) open a game card.",
  },
  {
    key: "pcLooseMatches",
    label: "Similar names on plain searches",
    type: "toggle",
    default: "true",
    fieldset: "PC",
    description:
      "Also show popular games whose name only starts with or shares words with the search (\"dark souls\" → Dark Souls III). Off: the exact name only.",
    visibleWhen: { key: "pcPlainSearch", equals: "true" },
  },
  {
    key: "pcMinReviews",
    label: "Minimum Steam reviews",
    type: "number",
    min: "0",
    default: "1000",
    fieldset: "PC",
    description: "A plain search only shows games with at least this many Steam reviews.",
    visibleWhen: { key: "pcPlainSearch", equals: "true" },
  },
  {
    key: "itchMinRatings",
    label: "Minimum itch.io ratings",
    type: "number",
    min: "0",
    default: "100",
    fieldset: "PC",
    description: "A game sold only on itch.io gets a card with at least this many ratings. The itch.io icon on Steam and GOG cards has no limit.",
    visibleWhen: { key: "pcPlainSearch", equals: "true" },
  },
];

export type Settings = {
  showCover: boolean;
  steamGridDbApiKey: string;
  showDescription: boolean;
  showDetails: boolean;
  showCompatibility: boolean;
  showSeries: boolean;
  showCredits: boolean;
  pcPlainSearch: boolean;
  pcLooseMatches: boolean;
  pcMinReviews: string;
  itchMinRatings: string;
};

export const toSettings = (read: (field: Field) => boolean | string) =>
  Object.fromEntries(SETTINGS_SCHEMA.map((field) => [field.key, read(field)])) as Settings;

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze(
  toSettings((field) => (field.type === "toggle" ? field.default === "true" : field.default)),
);

export const state: { fetch: Fetch | null; cacheFactory: UseCache | null; settings: Settings } = {
  fetch: null,
  cacheFactory: null,
  settings: { ...DEFAULT_SETTINGS },
};

import { debug } from "../../core/log.ts";

export { debug };

export const safely = async <T>(task: () => Promise<T>): Promise<T | undefined> => {
  try {
    return await task();
  } catch (error) {
    debug("non-fatal error:", error);
    return undefined;
  }
};
