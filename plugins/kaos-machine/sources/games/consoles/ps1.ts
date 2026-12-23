import { regionOf, rowsNamed } from "./common.ts";
import { parseYamlScalar } from "./ps2.ts";
import { createRemoteDb } from "../util/remote-db.ts";
import { state } from "../state.ts";
import type { ConsoleCard, Fetch, Row } from "../types.ts";

const DUCKSTATION_DB_URL = "https://raw.githubusercontent.com/stenzek/duckstation/master/data/resources/gamedb.yaml";

/** DuckStation ratings; anything else (or none) means no compatibility line. */
const DUCKSTATION_TONES: Readonly<Record<string, string>> = Object.freeze({
  NoIssues: "perfect",
  GraphicalAudioIssues: "playable",
  CrashesInGame: "ingame",
  CrashesInIntro: "intro",
  DoesntBoot: "nothing",
});

type Ps1Entry = { id: string; name: string; rating: string };

export const parseDuckStationDb = (text: unknown) => {
  const db = new Map<string, Ps1Entry>();
  let entry: Ps1Entry | null = null;
  let inCompat = false;
  for (const line of (typeof text === "string" ? text : "").split(/\r?\n/)) {
    // DuckStation has a few mixed-case serials ("SCEs-03880"); each still starts its own entry.
    const header = /^([A-Za-z][A-Za-z0-9-]+):\s*$/.exec(line);
    if (header) {
      const id = header[1].toUpperCase();
      entry = { id, name: id, rating: "" };
      inCompat = false;
      db.set(entry.id, entry);
      continue;
    }
    if (!entry) continue;
    const top = /^ {2}([\w-]+):(.*)$/.exec(line);
    if (top) {
      inCompat = top[1] === "compatibility";
      // One entry per disc: "Metal Gear Solid (Disc 1)" is the game "Metal Gear Solid".
      if (top[1] === "name") entry.name = parseYamlScalar(top[2]).replace(/ \(Disc \d+\)$/i, "");
      continue;
    }
    const rating = inCompat ? /^ {4}rating:(.*)$/.exec(line) : null;
    if (rating) entry.rating = parseYamlScalar(rating[1]);
  }
  return db;
};

export const ps1Db = createRemoteDb({
  name: "duckstation",
  urls: [DUCKSTATION_DB_URL],
  parse: parseDuckStationDb,
  empty: () => new Map<string, Ps1Entry>(),
});

const toneOf = (entry: Ps1Entry) => DUCKSTATION_TONES[entry.rating] ?? "unknown";

export const resolvePs1Card = async (id: string, fetcher: Fetch | null): Promise<ConsoleCard | null> => {
  const info = (await ps1Db.load(fetcher)).get(id);
  if (!info) return null;
  const tone = DUCKSTATION_TONES[info.rating];
  return {
    id,
    platform: "ps1",
    region: regionOf("ps1", id),
    name: info.name || id,
    compat: state.settings.showCompatibility && tone ? { labelKey: "compatibilityDuckstation", tone, url: "" } : null,
    links: (wiki) => ({ page: wiki?.url ?? "", more: wiki?.url ?? "" }),
  };
};

export const searchPs1 = async (key: string, fetcher: Fetch | null) =>
  rowsNamed(await ps1Db.load(fetcher), key, (db) =>
    [...db.values()].map((entry): Row => ({ id: entry.id, platform: "ps1", name: entry.name, region: regionOf("ps1", entry.id), tone: toneOf(entry) })));
