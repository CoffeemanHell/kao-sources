export type { Ctx, Fetch, Store, UseCache } from "../../core/types.ts";

export type { Ttl as Policy } from "../../core/cache.ts";

export type Console = "ps1" | "ps2" | "ps3" | "ps4" | "gc" | "wii" | "wiiu" | "ds" | "3ds" | "switch";

export type Platform = "pc" | Console;

export type Region = "us" | "eu" | "jp" | "kr" | "asia";

export type Target = { platform: Console; id: string };

/** One title ID found by a name search. */
export type Row = { id: string; platform: Console; name: string; region: Region | null; tone: string };

export type Compat = { labelKey: string; tone: string; url: string };

/** `untranslated`: in English only because the translation could not be looked up. */
export type Wiki = { extract: string; url: string; qid?: string; untranslated?: boolean };

/** What a console resolver knows about one title ID, before rendering. */
export type ConsoleCard = {
  id: string;
  platform: Console;
  region: Region | null;
  name: string;
  compat: Compat | null;
  links(wiki: Wiki | null, emuWiki: string | null): { page: string; more: string };
};

export type PcGame = {
  appid: number;
  name: string;
  /** The name the search went by: `name`, or only its Latin half ("Tale of Immortal" of "鬼谷八荒 Tale of Immortal"). */
  matchedName: string;
  year: string;
  tags: string[];
  platforms: { linux: boolean; mac: boolean; windows: boolean };
  deck: number;
  reviews: number;
  description: string;
  developers: string[];
  publishers: string[];
};

/** How a plain search judges a match: review floor, and whether the query named a game ("… game"). */
export type Plain = { minReviews: number; intent: boolean; hinted?: boolean; until?: number };
