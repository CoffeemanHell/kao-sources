import { rowsNamed, toTone } from "./common.ts";
import { createRemoteDb } from "../util/remote-db.ts";
import { state } from "../state.ts";
import type { ConsoleCard, Fetch, Row } from "../types.ts";

const SHAD_REPO_URL = "https://github.com/shadps4-compatibility/shadps4-game-compatibility";

const SHAD_DB_URLS = [`${SHAD_REPO_URL}/releases/latest/download/compatibility_data.json`];

const SHAD_STATUS_ORDER = ["nothing", "boots", "menus", "ingame", "playable"];

type ShadEntry = { os: string; name?: string; status?: string; issue_number?: string; last_tested?: string };

type ShadDb = Record<string, unknown>;

const shadStatusRank = (status: unknown) =>
  Math.max(0, SHAD_STATUS_ORDER.indexOf(String(status ?? "").replace(/^status-/, "")));

export const bestShadEntry = (record: unknown): ShadEntry | null => {
  if (!record || typeof record !== "object" || Array.isArray(record)) return null;
  const entries: ShadEntry[] = Object.entries(record)
    .filter(([, value]) => value && typeof value === "object")
    .map(([os, value]) => ({ os, ...value }));
  const [first, ...rest] = entries;
  if (!first) return null;
  return rest.reduce((best, current) => {
    const rankDiff = shadStatusRank(current.status) - shadStatusRank(best.status);
    if (rankDiff !== 0) return rankDiff > 0 ? current : best;
    const currentTime = Date.parse(current.last_tested || "") || 0;
    const bestTime = Date.parse(best.last_tested || "") || 0;
    return currentTime > bestTime ? current : best;
  }, first);
};

const parseShadDb = (text: string): ShadDb => {
  const data = JSON.parse(text);
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("unexpected ShadPS4 database shape");
  }
  return data;
};

export const shadDb = createRemoteDb({
  name: "shadps4",
  urls: SHAD_DB_URLS,
  parse: parseShadDb,
  empty: (): ShadDb => ({}),
  shared: true,
});

const lookupPs4 = async (id: string, fetcher: Fetch | null) => {
  const db = await shadDb.load(fetcher);
  const best = bestShadEntry(db[id]);
  if (!best) return null;
  return {
    id,
    name: String(best.name || id).trim() || id,
    status: String(best.status || "status-unknown").trim(),
    issueNumber: String(best.issue_number || "").trim(),
  };
};

export const resolvePs4Card = async (id: string, fetcher: Fetch | null): Promise<ConsoleCard | null> => {
  const info = await lookupPs4(id, fetcher);
  if (!info) return null;
  const issueUrl = info.issueNumber
    ? `${SHAD_REPO_URL}/issues/${encodeURIComponent(info.issueNumber)}`
    : SHAD_REPO_URL;
  return {
    id,
    platform: "ps4",
    region: null,
    name: info.name,
    compat: state.settings.showCompatibility
      ? { labelKey: "compatibilityShadps4", tone: toTone(info.status), url: "" }
      : null,
    links: (wiki, emuWiki) => ({ page: wiki?.url || emuWiki || issueUrl, more: issueUrl }),
  };
};

export const searchPs4 = async (key: string, fetcher: Fetch | null) =>
  rowsNamed(await shadDb.load(fetcher), key, (db) =>
    Object.keys(db)
      .filter((id) => /^CUSA\d{5}$/.test(id))
      .flatMap((id): Row[] => {
        const best = bestShadEntry(db[id]);
        return best?.name ? [{ id, platform: "ps4", name: String(best.name).trim(), region: null, tone: toTone(best.status) }] : [];
      }));
