import { cachedIn } from "../../core/cache.ts";
import { shorten } from "../../core/html.ts";
import type { Fetch } from "../../core/types.ts";
import { sameWords, words } from "../../core/match.ts";
import {
  articleSummary, claimIds, entities, isQid, pagesOf, searchItems, siteFilter, wikidata, wikisFor, type Entity,
} from "../../core/wikidata.ts";
import type { MusicQuery } from "./query.ts";
import { state, TTL } from "./state.ts";

export type Summary = { text: string; url: string };

const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The Wikidata item that names this MusicBrainz id (P434 artist, P436 release group), found without asking
 * MusicBrainz; null when no item has it.
 */
export const wikidataOf = async (property: "P434" | "P436", mbid: string, fetcher?: Fetch): Promise<string | null> =>
  MBID.test(mbid)
    ? cachedIn(state.disk, `wd:${property}:${mbid}`, async () =>
      (await searchItems(`haswbstatement:${property}=${mbid}`, 1, { fetcher }))[0] ?? null, TTL.wiki)
    : null;

/**
 * The Wikipedia summary of a Wikidata item (from MusicBrainz's link) in the visitor's language, else English;
 * null when neither wiki has a page.
 */
export const wikiSummary = async (qid: string, language: string, fetcher?: Fetch): Promise<Summary | null> => {
  if (!isQid(qid)) return null;
  const wikis = wikisFor(language);
  return cachedIn(state.disk, `wiki:${wikis[0]}:${qid}`, async () => {
    const item = (await entities([qid], { props: "sitelinks", sitefilter: siteFilter(wikis) }, { fetcher }))[qid];
    for (const page of pagesOf(item, wikis)) {
      const summary = await articleSummary(page, { fetcher });
      if (summary) return { text: shorten(summary.text), url: summary.url };
    }
    return null;
  }, TTL.wiki);
};

// Singer, singer-songwriter, songwriter, rapper. Not musician or composer: Wikidata calls Tom Hanks and Anthony Hopkins that.
const MUSICIANS = new Set(["Q177220", "Q488205", "Q753110", "Q2252262"]);

/** Whether Wikidata knows this artist as a musician, by occupation or record label; null when it does not say. */
export const isMusician = async (mbid: string, fetcher?: Fetch): Promise<boolean | null> => {
  const qid = await wikidataOf("P434", mbid, fetcher);
  if (!qid) return null;
  return cachedIn(state.disk, `wd:musician:${qid}`, async () => {
    const claims = (await entities([qid], { props: "claims" }, { fetcher }))[qid]?.claims;
    const jobs = claimIds(claims?.P106);
    if (claimIds(claims?.P264).length || jobs.some((job) => MUSICIANS.has(job))) return true;
    return jobs.length ? false : null;
  }, TTL.wiki);
};

/** A MusicBrainz artist named on Wikidata: what search and song lookups need when MusicBrainz is busy or unhelpful. */
export type WikiArtist = { mbid: string; name: string };

// Song, single, musical work: the types a song's item carries.
const SONG_TYPES = new Set(["Q7366", "Q134556", "Q105543609", "Q2188189"]);
// wbsearchentities' most; famous items are seldom past it.
const SEARCH_LIMIT = "50";

const stringClaim = (item: Entity | undefined, property: string) =>
  String((item?.claims?.[property]?.[0]?.mainsnak?.datavalue?.value as string | undefined) ?? "");
const fame = (item: Entity | undefined) => Object.keys(item?.sitelinks ?? {}).length;
// Many names now sit only in the multilingual label ("mul"), not in English.
const LABEL_LANGUAGES = "en|mul";
const nameOf = (item: Entity | undefined, fallback = "") => String(item?.labels?.en?.value ?? item?.labels?.mul?.value ?? fallback);

/** Items labelled exactly `text`, the most linked first: Lennon's "Imagine", not Ariana Grande's. */
const labelled = async (text: string, fetcher?: Fetch, timeoutMs?: number): Promise<Entity[]> => {
  const hits: any[] = (await wikidata({ action: "wbsearchentities", search: text, language: "en", uselang: "en", type: "item", limit: SEARCH_LIMIT }, { fetcher, timeoutMs }))?.search ?? [];
  const ids = hits.filter((hit) => sameWords(String(hit?.match?.text ?? hit?.label ?? ""), text)).map((hit) => hit?.id).filter(isQid);
  if (!ids.length) return [];
  const items = await entities(ids, { props: "claims|sitelinks|labels", languages: LABEL_LANGUAGES }, { fetcher, timeoutMs });
  return ids.map((id) => items[id]).filter((item): item is Entity => Boolean(item)).toSorted((a, b) => fame(b) - fame(a));
};

/** The best-known artist with this exact name and a MusicBrainz id; null when Wikidata has none. */
export const wikiArtist = (name: string, fetcher?: Fetch): Promise<WikiArtist | null> =>
  cachedIn(state.disk, `wd:artist:${name.toLowerCase()}`, async () => {
    const item = (await labelled(name, fetcher)).find((candidate) => MBID.test(stringClaim(candidate, "P434")));
    return item ? { mbid: stringClaim(item, "P434"), name: nameOf(item, name) } : null;
  }, TTL.wiki);

const isSong = (item: Entity) => claimIds(item.claims?.P31).some((type) => SONG_TYPES.has(type)) && claimIds(item.claims?.P175).length > 0;

/** How long a search waits for musicNamed. Its requests end then too: they would keep Wikimedia slots from the cards. */
export const NAME_MS = 1500;

/**
 * What the best-known music with exactly this name is: a song ("your song") or an artist or album ("roxy music", "the
 * black album"); null when Wikidata has none. Songs first: a single has a release group (P436) too.
 */
export const musicNamed = (name: string, fetcher?: Fetch): Promise<MusicQuery["kind"] | null> =>
  cachedIn(state.disk, `wd:named:${name.toLowerCase()}`, async () => {
    for (const item of await labelled(name, fetcher, NAME_MS)) {
      if (isSong(item)) return "track";
      if (["P434", "P436"].some((property) => MBID.test(stringClaim(item, property)))) return "plain";
    }
    return null;
  }, TTL.wiki);

/**
 * Who first performed the best-known song with this title (its first performer, P175), with their MusicBrainz id;
 * null when Wikidata has no such song. MusicBrainz cannot tell: its search ranks by text, and covers outnumber the original.
 */
export const songArtist = (title: string, fetcher?: Fetch): Promise<WikiArtist | null> =>
  cachedIn(state.disk, `wd:song:${title.toLowerCase()}`, async () => {
    const song = (await labelled(title, fetcher)).find(isSong);
    const performer = claimIds(song?.claims?.P175)[0];
    if (!performer) return null;
    const artist = (await entities([performer], { props: "claims|labels", languages: LABEL_LANGUAGES }, { fetcher }))[performer];
    const mbid = stringClaim(artist, "P434");
    return MBID.test(mbid) ? { mbid, name: nameOf(artist) } : null;
  }, TTL.wiki);

/** An album named on Wikidata, when MusicBrainz's "artist album" search is busy. */
export type WikiAlbum = { mbid: string; title: string; artist: string; year: string };

/**
 * "sezen aksu gülümse": the album item whose label is one end of the query and whose English description names the
 * rest ("1991 studio album by Sezen Aksu"), with its release-group MBID; null when none.
 */
export const wikiAlbum = (text: string, fetcher?: Fetch): Promise<WikiAlbum | null> =>
  cachedIn(state.disk, `wd:album:${text.toLowerCase()}`, async () => {
    const ids = await searchItems(`${text} haswbstatement:P436`, 3, { fetcher });
    if (!ids.length) return null;
    const items = await entities(ids, { props: "claims|labels|descriptions", languages: LABEL_LANGUAGES }, { fetcher });
    const query = words(text);
    for (const id of ids) {
      const item = items[id];
      const title = nameOf(item);
      const own = words(title);
      const description = String(item?.descriptions?.en?.value ?? "");
      const first = own.every((word, i) => query[i] === word);
      const last = own.every((word, i) => query[query.length - own.length + i] === word);
      let rest: string[] = [];
      if (own.length && own.length < query.length && first) rest = query.slice(own.length);
      else if (own.length && own.length < query.length && last) rest = query.slice(0, -own.length);
      const said = new Set(words(description));
      const mbid = stringClaim(item, "P436");
      if (!rest.length || !rest.every((word) => said.has(word)) || !MBID.test(mbid)) continue;
      const time = String((item?.claims?.P577?.[0]?.mainsnak?.datavalue?.value as { time?: string } | undefined)?.time ?? "");
      return { mbid, title, artist: description.split(" by ").at(-1)?.trim() || rest.join(" "), year: time.slice(1, 5) };
    }
    return null;
  }, TTL.wiki);
