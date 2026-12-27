import { resolvePs1Card, searchPs1 } from "./ps1.ts";
import { resolvePs2Card, searchPs2 } from "./ps2.ts";
import { resolvePs3Card, searchPs3Local } from "./ps3.ts";
import { resolvePs4Card, searchPs4 } from "./ps4.ts";
import { azaharCompat, cemuCompat, type NamedCompat } from "./compat.ts";
import { resolveTdbCard, searchTdb, type TdbConsole } from "./gametdb.ts";
import type { Console, ConsoleCard, Fetch, Row } from "../types.ts";

const MAX_NAME_RESULTS = 8;

type ConsolePlatform = {
  adoptArtworkTitle: boolean;
  resolve(id: string, fetcher: Fetch | null, until?: number): Promise<ConsoleCard | null>;
  compat?(name: string, fetcher: Fetch | null): Promise<NamedCompat | null>;
};

const tdb = (platform: TdbConsole, compat?: ConsolePlatform["compat"]): ConsolePlatform => ({
  adoptArtworkTitle: true,
  resolve: (id, fetcher) => resolveTdbCard(platform, id, fetcher),
  compat,
});

const tdbSearch = (platform: TdbConsole) => (key: string, fetcher: Fetch | null) => searchTdb(platform, key, fetcher);

export const PLATFORMS: Readonly<Record<Console, ConsolePlatform>> = Object.freeze({
  ps1: { adoptArtworkTitle: true, resolve: resolvePs1Card },
  // PS1 and PS2 share serial prefixes: a serial the PS2 list lacks may be a PS1 game.
  ps2: { adoptArtworkTitle: true, resolve: async (id, fetcher) => (await resolvePs2Card(id, fetcher)) ?? resolvePs1Card(id, fetcher) },
  ps3: { adoptArtworkTitle: false, resolve: resolvePs3Card },
  ps4: { adoptArtworkTitle: true, resolve: resolvePs4Card },
  gc: tdb("gc"),
  wii: tdb("wii"),
  wiiu: tdb("wiiu", cemuCompat),
  ds: tdb("ds"),
  "3ds": tdb("3ds", azaharCompat),
  switch: tdb("switch"),
});

const NAME_SEARCHERS: Readonly<Record<Console, (key: string, fetcher: Fetch | null) => Promise<Row[]>>> = Object.freeze({
  ps1: searchPs1, ps2: searchPs2, ps3: searchPs3Local, ps4: searchPs4,
  gc: tdbSearch("gc"), wii: tdbSearch("wii"), wiiu: tdbSearch("wiiu"), ds: tdbSearch("ds"), "3ds": tdbSearch("3ds"), switch: tdbSearch("switch"),
});

export const searchTitles = async (platform: Console, key: string, fetcher: Fetch | null, limit = MAX_NAME_RESULTS) =>
  (await NAME_SEARCHERS[platform](key, fetcher)).slice(0, limit);
