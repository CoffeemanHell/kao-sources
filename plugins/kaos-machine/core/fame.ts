import { createCache } from "./cache.ts";
import type { HttpOptions } from "./http.ts";
import { sameName } from "./match.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS, sleep } from "./time.ts";
import type { Fetch, InitCtx, Tab } from "./types.ts";
import { entities, fame, isQid, searchItems, type Entity } from "./wikidata.ts";

const TTL = { hit: DAY_MS, miss: 6 * HOUR_MS, error: 5 * MINUTE_MS };
const TIMEOUT_MS = 5000;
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

/** Whether Wikidata calls the item what was searched for: "Muse Dash" is not "muse". */
const isNamed = (item: Entity, name: string) =>
  [...Object.values(item.labels ?? {}), ...Object.values(item.aliases ?? {}).flat()].some((known) => sameName(known?.value ?? "", name));

/** One card's identity on Wikidata: `id` is its item, or with a `property` its id at another site. */
type Card = { kind: string; property: string; id: string };

const cardOf = (tab: Tab): Card[] => {
  const id = tab.ref?.id ?? "";
  const property = PROPERTY[tab.ref?.type ?? ""] ?? "";
  // An id goes into a search: only what an id can be ("nd:…" is Navidrome's own).
  return isQid(id) || (property && /^[\w-]+$/.test(id)) ? [{ kind: kindOf(tab), property, id }] : [];
};

/** The item about this card; the kinds before its own are left out in the search, for claims make the items' answer slow. */
const itemIdOf = async ({ kind, property, id }: Card, options: HttpOptions): Promise<string | undefined> => {
  if (!property) return id;
  const before = KINDS.slice(0, KINDS.findIndex((k) => k.kind === kind)).map((k) => k.property);
  const without = before.length ? ` -haswbstatement:${before.join("|")}` : "";
  return (await searchItems(`haswbstatement:${property}=${id}${without}`, 1, options))[0];
};

/** On how many wikis each card's item has a page; 0 for one Wikidata does not know by the searched name. */
const askFame = async (name: string, cards: Card[], fetcher?: Fetch): Promise<Map<Card, number>> => {
  const options = { fetcher: fetcher ?? initFetch, timeoutMs: TIMEOUT_MS };
  const ids = await Promise.all(cards.map((card) => itemIdOf(card, options)));
  const wanted = [...new Set(ids.filter(isQid))];
  const items = wanted.length ? await entities(wanted, { props: "labels|aliases|sitelinks" }, options) : {};
  return new Map(cards.map((card, i) => {
    const item = items[ids[i] ?? ""];
    return [card, item && isNamed(item, name) ? fame(item) : 0];
  }));
};

/** Each kind's best known card of the searched name; null when Wikidata did not say it of every card. */
const fameByKind = async (name: string, tabs: Tab[], fetcher?: Fetch): Promise<Record<string, number> | null> => {
  const cards = tabs.flatMap(cardOf);
  // Kept card by card: a card that is missing now and then (a busy MusicBrainz) must not have the others asked for
  // again. What the cache does not have is asked for together.
  let batch: { cards: Card[]; answer: Promise<Map<Card, number>> } | null = null;
  const ask = async (card: Card) => {
    if (!batch) {
      const waiting: Card[] = [];
      const answer = sleep(0).then(() => {
        batch = null;
        return askFame(name, waiting, fetcher);
      });
      batch = { cards: waiting, answer };
    }
    batch.cards.push(card);
    return (await batch.answer).get(card) ?? 0;
  };
  const counts = await Promise.all(cards.map((card) =>
    cached<number | null>([name.toLowerCase(), card.kind, card.property, card.id].join("|"), () => ask(card), null, (count) => (count ? "hit" : "miss"))));
  const known: Record<string, number> = {};
  for (const [i, { kind }] of cards.entries()) {
    const count = counts[i];
    if (count === null) return null;
    known[kind] = Math.max(known[kind] ?? 0, count);
  }
  return known;
};

/**
 * The cards with the best known kind first ("disco elysium": the game, not its album; "journey": the band, not the
 * game); cards of one kind stay together. As given when there is nothing to choose, or a person is among them.
 */
export const byFame = async (name: string, tabs: Tab[], fetcher?: Fetch): Promise<Tab[]> => {
  const kinds = [...new Set(tabs.map(kindOf))];
  if (kinds.length < 2 || !kinds.every((kind) => KINDS.some((k) => k.kind === kind))) return tabs;
  const known = await fameByKind(name, tabs, fetcher);
  if (!known || !Object.values(known).some(Boolean)) return tabs;
  return kinds.toSorted((a, b) => (known[b] ?? 0) - (known[a] ?? 0)).flatMap((kind) => tabs.filter((tab) => kindOf(tab) === kind));
};
