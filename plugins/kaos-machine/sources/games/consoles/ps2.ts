import { regionOf, rowsNamed } from "./common.ts";
import { createRemoteDb } from "../util/remote-db.ts";
import { state } from "../state.ts";
import type { ConsoleCard, Fetch, Row } from "../types.ts";

const PCSX2_INDEX_URL =
  "https://raw.githubusercontent.com/PCSX2/pcsx2/master/bin/resources/GameIndex.yaml";

const PCSX2_COMPAT_URL = "https://pcsx2.net/compatibility-list.html";

const PCSX2_TONES = ["unknown", "nothing", "intro", "menus", "ingame", "playable", "perfect"];

type Ps2Entry = { id: string; name: string; region: string; compat: number };

export const parseYamlScalar = (raw: string) => {
  const text = raw.trim();
  const quoted = /^"((?:[^"\\]|\\.)*)"/.exec(text);
  if (quoted) return quoted[1].replace(/\\(["\\])/g, "$1");
  return text.replace(/\s#.*/, "").trim();
};

export const parseGameIndex = (text: unknown) => {
  const db = new Map<string, Ps2Entry>();
  let entry: Ps2Entry | null = null;
  let hasEnglishName = false;
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const header = /^([A-Z][A-Z0-9-]+):\s*$/.exec(line);
    if (header) {
      entry = { id: header[1], name: header[1], region: "", compat: 0 };
      hasEnglishName = false;
      db.set(entry.id, entry);
      continue;
    }
    if (!entry) continue;
    const field = /^ {2}([\w-]+):(.*)$/.exec(line);
    if (!field) continue;
    const value = parseYamlScalar(field[2]);
    switch (field[1]) {
      case "name-en":
        entry.name = value;
        hasEnglishName = true;
        break;
      case "name":
        if (!hasEnglishName) entry.name = value;
        break;
      case "region":
        entry.region = value;
        break;
      case "compat":
        if (/^\d+$/.test(value)) entry.compat = Number(value);
        break;
      default:
    }
  }
  return db;
};

export const ps2Db = createRemoteDb({
  name: "pcsx2",
  urls: [PCSX2_INDEX_URL],
  parse: parseGameIndex,
  empty: () => new Map<string, Ps2Entry>(),
});

const lookupPs2 = async (id: string, fetcher: Fetch | null) => (await ps2Db.load(fetcher)).get(id) ?? null;

export const resolvePs2Card = async (id: string, fetcher: Fetch | null): Promise<ConsoleCard | null> => {
  const info = await lookupPs2(id, fetcher);
  if (!info) return null;
  return {
    id,
    platform: "ps2",
    region: regionOf("ps2", id, info.region),
    name: info.name || id,
    compat: state.settings.showCompatibility
      ? {
          labelKey: "compatibilityPcsx2",
          tone: PCSX2_TONES[Number(info.compat)] ?? "unknown",
          url: "",
        }
      : null,
    links: (wiki, emuWiki) => {
      const more = emuWiki || PCSX2_COMPAT_URL;
      return { page: wiki?.url || more, more };
    },
  };
};

export const searchPs2 = async (key: string, fetcher: Fetch | null) =>
  rowsNamed(await ps2Db.load(fetcher), key, (db) =>
    [...db.values()].map((entry): Row => ({
      id: entry.id,
      platform: "ps2",
      name: entry.name,
      region: regionOf("ps2", entry.id, entry.region),
      tone: PCSX2_TONES[entry.compat] ?? "unknown",
    })));
