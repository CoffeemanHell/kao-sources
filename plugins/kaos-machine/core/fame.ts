import { createCache } from "./cache.ts";
import { sameName } from "./match.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "./time.ts";
import type { Fetch, InitCtx, Tab } from "./types.ts";
import { entities, fame, isQid, searchItems, type Entity } from "./wikidata.ts";

const TTL = { hit: DAY_MS, miss: 6 * HOUR_MS, error: 5 * MINUTE_MS };
const TIMEOUT_MS = 5000;
/** Items come with all their claims and names; a famous band's alone can pass 500 KB. */
const MAX_ITEMS_BYTES = 6 * 1024 * 1024;

/**
 * The cards that can share a name, by kind, with the property that holds their id. A game's id is its item already.
 * An item is about the first kind it has: a game's also holds its soundtrack's MusicBrainz id (P436).
 */
const KINDS = [
  { kind: "game", property: "P400" },
  { kind: "screen", property: "P4947" },
  { kind: "screen", property: "P4983" },
  { kind: "artist", property: "P434" },
  { kind: "album", property: "P436" },
];
const PROPERTY: Readonly<Record<string, string>> = { movie: "P4947", tv: "P4983", artist: "P434", album: "P436" };

let cached = createCache(undefined, "", TTL).cached;
let initFetch: Fetch | undefined;
export const setupFame = (ctx: InitCtx) => {
  initFetch = ctx?.fetch;
  cached = createCache(ctx?.useCache, "ext:fame", TTL).cached;
};

const kindOf = ({ ref }: Tab) => (ref?.type === "movie" || ref?.type === "tv" ? "screen" : ref?.type ?? "");

const has = (item: Entity, property: string, id: string) => (item.claims?.[property] ?? []).some((claim) => claim.mainsnak?.datavalue?.value === id);

/** Whether Wikidata calls the item what was searched for: "Muse Dash" is not "muse". */
const isNamed = (item: Entity, name: string) =>
  [...Object.values(item.labels ?? {}), ...Object.values(item.aliases ?? {}).flat()].some((known) => sameName(known?.value ?? "", name));

/** How well known each kind's best known card of the searched name is: the number of wikis with a page about it. */
const fameByKind = (name: string, tabs: Tab[], fetcher?: Fetch): Promise<Record<string, number>> => {
  const cards = tabs.flatMap((tab) => {
    const id = tab.ref?.id ?? "";
    const property = PROPERTY[tab.ref?.type ?? ""] ?? "";
    // An id goes into a search: only what an id can be ("nd:…" is Navidrome's own).
    return isQid(id) || (property && /^[\w-]+$/.test(id)) ? [{ kind: kindOf(tab), property, id }] : [];
  });
  const statements = cards.filter((card) => card.property).map((card) => `${card.property}=${card.id}`);
  return cached(`${name.toLowerCase()}|${cards.map((card) => `${card.property}=${card.id}`).join()}`, async () => {
    const options = { fetcher: fetcher ?? initFetch, timeoutMs: TIMEOUT_MS };
    const found = statements.length ? await searchItems(`haswbstatement:${statements.join("|")}`, 20, options) : [];
    const ids = [...new Set([...cards.map((card) => card.id).filter(isQid), ...found])];
    if (!ids.length) return {};
    const items = await entities(ids, { props: "labels|aliases|claims|sitelinks" }, { ...options, maxBytes: MAX_ITEMS_BYTES });
    const known: Record<string, number> = {};
    for (const { kind, property, id } of cards) {
      const item = property
        ? Object.values(items).find((it) => has(it, property, id) && KINDS.find((k) => it.claims?.[k.property])?.kind === kind)
        : items[id];
      if (item && isNamed(item, name)) known[kind] = Math.max(known[kind] ?? 0, fame(item));
    }
    return known;
  }, {});
};

/**
 * The cards with the best known kind first ("disco elysium": the game, not its album; "journey": the band, not the
 * game); cards of one kind stay together. As given when there is nothing to choose, or a person is among them.
 */
export const byFame = async (name: string, tabs: Tab[], fetcher?: Fetch): Promise<Tab[]> => {
  const kinds = [...new Set(tabs.map(kindOf))];
  if (kinds.length < 2 || !kinds.every((kind) => KINDS.some((k) => k.kind === kind))) return tabs;
  const known = await fameByKind(name, tabs, fetcher);
  if (!Object.keys(known).length) return tabs;
  return kinds.toSorted((a, b) => (known[b] ?? 0) - (known[a] ?? 0)).flatMap((kind) => tabs.filter((tab) => kindOf(tab) === kind));
};
