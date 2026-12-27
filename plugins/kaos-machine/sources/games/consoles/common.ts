import { pcMatchKey } from "../pc/steam.ts";
import { normalizeName } from "../util/url.ts";
import type { Console, Region, Row } from "../types.ts";

/** How well a game runs, worst first. */
export const COMPAT_TONES: readonly string[] = ["unknown", "nothing", "loadable", "intro", "boots", "menus", "ingame", "playable", "perfect"];

const PS2_REGION_BY_DISC: readonly [RegExp, Region][] = Object.freeze([
  [/^PAL/, "eu"],
  [/^NTSC-U/, "us"],
  [/^NTSC-J/, "jp"],
  [/^NTSC-K/, "kr"],
  [/^NTSC-(?:C|HK|T)/, "asia"],
]);

const PS2_REGION_BY_PREFIX: Readonly<Record<string, Region>> = Object.freeze({
  SLUS: "us", SCUS: "us",
  SLES: "eu", SCES: "eu", SCED: "eu", SLED: "eu", TCES: "eu", TLES: "eu",
  SLPS: "jp", SLPM: "jp", SCPS: "jp", SCPM: "jp", SCPN: "jp",
  SLAJ: "asia", SCAJ: "asia",
  SLKA: "kr", SCKA: "kr",
});

/** GameTDB IDs carry the region in their fourth character. */
const TDB_REGION_BY_LETTER: Readonly<Record<string, Region>> = Object.freeze({
  E: "us", P: "eu", D: "eu", F: "eu", S: "eu", I: "eu", X: "eu", Y: "eu", Z: "eu", U: "eu", J: "jp", K: "kr", W: "asia",
});

const PS3_REGION_BY_LETTER: Readonly<Record<string, Region>> = Object.freeze({ U: "us", E: "eu", J: "jp", A: "asia", H: "asia", K: "kr" });

export const toTone = (raw: unknown) => {
  const tone = String(raw ?? "")
    .toLowerCase()
    .replace(/^status-/, "")
    .replace(/[^a-z]/g, "");
  return COMPAT_TONES.includes(tone) ? tone : "unknown";
};

export const regionOf = (platform: Console, id: string, rawRegion = ""): Region | null => {
  if (platform === "ps3") return PS3_REGION_BY_LETTER[String(id)[2]] ?? null;
  if (platform === "switch") return null;
  if (!platform.startsWith("ps")) return TDB_REGION_BY_LETTER[String(id)[3]] ?? null;
  if (platform === "ps1") return PS2_REGION_BY_PREFIX[String(id).slice(0, 4).toUpperCase()] ?? null;
  if (platform === "ps2") {
    const region = String(rawRegion).trim().toUpperCase();
    // "NTSC-U-UNK" style regions are unknown: fall back to the serial prefix.
    const byRegion = region.endsWith("UNK") ? null : PS2_REGION_BY_DISC.find(([re]) => re.test(region))?.[1];
    return byRegion ?? PS2_REGION_BY_PREFIX[String(id).slice(0, 4).toUpperCase()] ?? null;
  }
  return null;
};

type Named = { row: Row; normalized: string; matchKey: string };

const { compare } = new Intl.Collator();

/** The rows by name with their normalized names, built once per loaded database instead of on every search. */
const nameIndex = new WeakMap<object, Named[]>();

/**
 * The games of `db` whose name holds `key`: first those named exactly that ("last guy" is "The Last Guy" too), then
 * those that start with it. `toRows` lists them all, and runs once per loaded database.
 */
export const rowsNamed = <D extends object>(db: D, key: string, toRows: (db: D) => Row[]): Row[] => {
  let index = nameIndex.get(db);
  if (!index) {
    index = toRows(db)
      .sort((a, b) => compare(a.name, b.name) || compare(a.id, b.id))
      .map((row) => ({ row, normalized: normalizeName(row.name), matchKey: pcMatchKey(row.name) }));
    nameIndex.set(db, index);
  }
  const ranked: [Row[], Row[], Row[]] = [[], [], []];
  for (const { row, normalized, matchKey } of index) {
    if (!normalized.includes(key)) continue;
    if (normalized === key || matchKey === key) ranked[0].push(row);
    else ranked[normalized.startsWith(key) ? 1 : 2].push(row);
  }
  return ranked.flat();
};
