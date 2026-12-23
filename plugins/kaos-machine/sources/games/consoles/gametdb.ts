import { regionOf, rowsNamed } from "./common.ts";
import { createRemoteDb } from "../util/remote-db.ts";
import type { ConsoleCard, Fetch, Row } from "../types.ts";

export type TdbConsole = "gc" | "wii" | "wiiu" | "ds" | "3ds" | "switch";

/** GameTDB file and page folder per console; GameCube and Wii share one file. */
const FILES: Readonly<Record<TdbConsole, { file: string; folder: string }>> = Object.freeze({
  gc: { file: "wii", folder: "Wii" },
  wii: { file: "wii", folder: "Wii" },
  wiiu: { file: "wiiu", folder: "WiiU" },
  ds: { file: "ds", folder: "DS" },
  "3ds": { file: "3ds", folder: "3DS" },
  switch: { file: "switch", folder: "Switch" },
});

const isNintendoId = (id: string) => /^[A-Z0-9]{4,6}$/.test(id);

/** "RMCE01 = Mario Kart Wii" lines whose id `isId` accepts; the first line names the list. */
export const parseTdb = (text: unknown, isId = isNintendoId) => {
  const db = new Map<string, string>();
  for (const line of (typeof text === "string" ? text : "").split(/\r?\n/)) {
    const match = /^([A-Z0-9]+)\s*=(.+)$/.exec(line.trim());
    const name = match?.[2].trim();
    if (match && name && isId(match[1])) db.set(match[1], name);
  }
  return db;
};

const databases = new Map(
  [...new Set(Object.values(FILES).map(({ file }) => file))].map((file) => [
    file,
    createRemoteDb({
      name: `gametdb-${file}`,
      urls: [`https://www.gametdb.com/${file}tdb.txt?LANG=EN`],
      parse: (text: string) => parseTdb(text),
      empty: () => new Map<string, string>(),
    }),
  ]),
);

/** In the shared Wii file, disc IDs starting with G or D are GameCube games. */
const belongs = (platform: TdbConsole, id: string) => {
  if (platform === "gc") return /^[GD]/.test(id);
  return platform !== "wii" || !/^[GD]/.test(id);
};

const OTHER_IN_FILE: Partial<Record<TdbConsole, TdbConsole>> = { gc: "wii", wii: "gc" };

const load = (platform: TdbConsole, fetcher: Fetch | null) => databases.get(FILES[platform].file)!.load(fetcher);

export const resolveTdbCard = async (platform: TdbConsole, id: string, fetcher: Fetch | null): Promise<ConsoleCard | null> => {
  const name = (await load(platform, fetcher)).get(id);
  if (!name || !belongs(platform, id)) return null;
  const tdbPage = `https://www.gametdb.com/${FILES[platform].folder}/${id}`;
  // Dolphin's wiki redirects a disc ID to the game's page.
  const dolphin = platform === "gc" || platform === "wii" ? `https://wiki.dolphin-emu.org/index.php?title=${id}` : "";
  return {
    id,
    platform,
    region: regionOf(platform, id),
    name,
    compat: null,
    links: (wiki, emuWiki) => {
      // The title opens Wikipedia; "more" is the emulator's or the database's page.
      const more = emuWiki || dolphin || tdbPage;
      return { page: wiki?.url || more, more };
    },
  };
};

export const searchTdb = async (platform: TdbConsole, key: string, fetcher: Fetch | null) => {
  const db = await load(platform, fetcher);
  // One index per file: the Wii file's rows name their own console.
  const rows = rowsNamed(db, key, (titles) =>
    [...titles].map(([id, name]): Row => {
      const system = belongs(platform, id) ? platform : OTHER_IN_FILE[platform] ?? platform;
      return { id, platform: system, name, region: regionOf(system, id), tone: "unknown" };
    }));
  return rows.filter((row) => row.platform === platform);
};
