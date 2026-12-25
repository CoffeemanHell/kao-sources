import { isQuestion } from "../../core/match.ts";
import { minimum } from "../../core/settings.ts";
import { normalizeName } from "./util/url.ts";
import { CONSOLES } from "./platforms.ts";
import { DEFAULT_SETTINGS, state } from "./state.ts";
import type { Console, Platform, Target } from "./types.ts";

const PS2_PREFIXES = new Set([
  "ALCH", "CPCS", "FVGK", "GUST", "GWS", "PAPX", "PBGP", "PBPX", "PCPX", "PDPX", "PSXC",
  "PUPX", "SCAJ", "SCCS", "SCED", "SCES", "SCKA", "SCPM", "SCPN", "SCPS", "SCUS", "SLAJ",
  "SLED", "SLES", "SLKA", "SLPM", "SLPS", "SLUF", "SLUS", "SRPM", "TCES", "TCPS", "TLES",
]);

const PS4_PREFIXES = new Set(["CUSA"]);

/** First letter of a 6-character Nintendo disc ID: G/D GameCube, R/S Wii, A/B Wii U. */
const NINTENDO_SYSTEMS: Readonly<Record<string, Console>> = Object.freeze({ G: "gc", D: "gc", R: "wii", S: "wii", A: "wiiu", B: "wiiu" });

/** "RMCE01": system, game code, region letter, then a maker code with a digit in it. */
const identifyNintendo = (text: string): Target | null => {
  const match = /^([ABDGRS])[A-Z0-9]{2}[A-Z]([A-Z0-9]{2})$/.exec(text);
  return match && /\d/.test(match[2]) ? { platform: NINTENDO_SYSTEMS[match[1]], id: text } : null;
};

const ID_RULES: { platform: Console; prefixes?: Set<string>; pattern: RegExp; join(p: string, n: string): string }[] = [
  { platform: "ps2", prefixes: PS2_PREFIXES, pattern: /^([A-Z]{3,4})-?(\d{4,5})$/, join: (p: string, n: string) => `${p}-${n}` },
  { platform: "ps4", prefixes: PS4_PREFIXES, pattern: /^([A-Z]{4})-?(\d{5})$/, join: (p: string, n: string) => `${p}${n}` },
  // Discs are BC.. and BL.. (XC.. some of Sony's own), downloads NP..: the third letter is the region, the fourth one
  // of those GameTDB lists. "BLOB12345" is no id: an id keeps the other sources from answering.
  { platform: "ps3", pattern: /^(B[CL][AEJKU][ABDMNSTX]|NP[AEHIJKMRU][A-Z]|XC[EU]S)-?(\d{5})$/, join: (p: string, n: string) => `${p}${n}` },
];

const MAX_TARGETS = 4;

const NAME_MIN_LENGTH = 2;

const PC_QUERY_MAX_LENGTH = 100;

/**
 * Plain searches with no PC match look up PS2/PS4 by exact name in the local databases (no
 * request per search). A one-word name shorter than this needs "game"/"oyunu" too, so "cars"
 * or "up" do not open a game card; names of two or more words ("skate 3") do not.
 */
export const CONSOLE_PLAIN_PLATFORMS: readonly Platform[] = Object.freeze(Object.keys(CONSOLES) as Console[]);

export const CONSOLE_PLAIN_MIN_KEY = 8;

const GAME_QUERY_SUFFIX = /(?<=\s)(?:video\s?games?|games?|(?:video\s)?oyun(?:u|lar[ıi])?)$/i;

/** Words that name a console; bare "switch", "ds" and "gc" are too common to count. */
const HINTS: readonly [RegExp, Console][] = [
  [/\b(?:ps|playstation)\s?1\b|\bpsx\b/gi, "ps1"],
  [/\b(?:ps|playstation)\s?2\b/gi, "ps2"],
  [/\b(?:ps|playstation)\s?3\b/gi, "ps3"],
  [/\b(?:ps|playstation)\s?4\b/gi, "ps4"],
  [/\b(?:nintendo\s)?gamecube\b/gi, "gc"],
  [/\b(?:nintendo\s)?wii\s?u\b/gi, "wiiu"],
  [/\b(?:nintendo\s)?wii\b/gi, "wii"],
  [/\b(?:nintendo\s)?3ds\b/gi, "3ds"],
  [/\bnds\b|\bnintendo\sds\b/gi, "ds"],
  [/\bnintendo\sswitch\b/gi, "switch"],
];

const QUERY_NOISE_WORDS = new Set([
  "patch", "patches", "update", "updates", "id", "ids", "serial", "title", "compat", "compatibility",
]);

export const ALL_PLATFORMS: readonly Platform[] = Object.freeze(["pc", ...CONSOLE_PLAIN_PLATFORMS]);

export type Name = { title: string; key: string; intent: boolean };

export type Analysis =
  | { kind: "ids"; targets: Target[] }
  | { kind: "console"; platforms: Platform[]; title: string; key: string; whole: string }
  | { kind: "pc"; names: Name[] };

export const identify = (query: unknown): Target | null => {
  if (typeof query !== "string") return null;
  const text = query.trim().toUpperCase();
  if (text.length < 6 || text.length > 16) return null;
  for (const rule of ID_RULES) {
    const match = rule.pattern.exec(text);
    if (match && (rule.prefixes?.has(match[1]) ?? true)) {
      return { platform: rule.platform, id: rule.join(match[1], match[2]) };
    }
  }
  return identifyNintendo(text);
};

const splitQuery = (text: string) => {
  let hint: Console | null = null;
  let stripped = text;
  for (const [pattern, platform] of HINTS) {
    stripped = stripped.replace(pattern, () => {
      hint ??= platform;
      return " ";
    });
  }
  return { hint, words: stripped.split(/[\s,;]+/).filter(Boolean) };
};

const isNoise = (word: string) => QUERY_NOISE_WORDS.has(word.toLowerCase());

const idTargets = (words: string[]) => {
  const ids = words.filter((word) => !isNoise(word)).map(identify);
  return ids.length && ids.every((id) => id !== null) ? uniqueTargets(ids as Target[]) : null;
};

const nameWords = (words: string[]) => {
  let end = words.length;
  while (end > 1 && isNoise(words[end - 1])) end -= 1;
  return words.slice(0, end);
};

const uniqueTargets = (targets: Target[]) =>
  [...new Map(targets.map((target) => [target.id, target])).values()].slice(0, MAX_TARGETS);

export const analyzeQuery = (query: unknown): Analysis | null => {
  if (typeof query !== "string") return null;
  const text = query.trim();
  const targets = text.length >= 6 && text.length <= 100 ? idTargets(splitQuery(text).words) : null;
  return targets ? { kind: "ids", targets } : analyzeName(text);
};

/** The names a search asks for, whatever it looks like: "doom64" and "road96" have the form of a Nintendo disc ID. */
export const analyzeName = (text: string): Exclude<Analysis, { kind: "ids" }> | null => {
  const { hint, words } = splitQuery(text);
  if (!state.settings.pcPlainSearch || text.length > PC_QUERY_MAX_LENGTH || isQuestion(text)) return null;
  if (hint) {
    // "god of war ps2": the platform says it is a game search.
    const title = nameWords(words).join(" ").replace(GAME_QUERY_SUFFIX, "").trim();
    const key = normalizeName(title);
    // "mario kart wii": the console word can be part of the name, so the whole text is tried first.
    const whole = text.replace(GAME_QUERY_SUFFIX, "").trim();
    return key.length >= NAME_MIN_LENGTH ? { kind: "console", platforms: [hint], title, key, whole } : null;
  }
  const withoutGameWord = text.replace(GAME_QUERY_SUFFIX, "").trim();
  // Steam's search misses "Call of Cthulhu" for "The Call of Cthulhu": ask again without the article.
  const withoutArticle = withoutGameWord.replace(/^the\s+/i, "");
  const names: Name[] = [
    { title: text, intent: false },
    ...(withoutGameWord === text ? [] : [{ title: withoutGameWord, intent: true }]),
    ...(withoutArticle === withoutGameWord ? [] : [{ title: withoutArticle, intent: withoutGameWord !== text }]),
  ]
    .map((name) => ({ ...name, key: normalizeName(name.title) }))
    .filter(({ key }) => key.length >= NAME_MIN_LENGTH);
  return names.length ? { kind: "pc", names } : null;
};

export const itchMinRatings = () => minimum(state.settings.itchMinRatings, Number(DEFAULT_SETTINGS.itchMinRatings));

export const pcMinReviews = () => minimum(state.settings.pcMinReviews, Number(DEFAULT_SETTINGS.pcMinReviews));
