import { cachedIn } from "../../core/cache.ts";
import { shorten } from "../../core/html.ts";
import type { Fetch } from "../../core/types.ts";
import { sameName, sameWords, words } from "../../core/match.ts";
import {
  articleSummary, claimIds, entities, fame, isQid, musicianBy, pagesOf, searchItems, siteFilter, wikidata, wikisFor, type Entity,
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

/** Whether Wikidata knows this artist as a musician; null when it does not say. */
export const isMusician = async (mbid: string, fetcher?: Fetch): Promise<boolean | null> => {
  const qid = await wikidataOf("P434", mbid, fetcher);
  if (!qid) return null;
  return cachedIn(state.disk, `wd:musician:${qid}`, async () =>
    musicianBy((await entities([qid], { props: "claims" }, { fetcher }))[qid]?.claims), TTL.wiki);
};

/** A MusicBrainz artist named on Wikidata: what search and song lookups need when MusicBrainz is busy or unhelpful. */
export type WikiArtist = { mbid: string; name: string };

// Song, single, musical work: the types a song's item carries.
const SONG_TYPES = new Set(["Q7366", "Q134556", "Q105543609", "Q2188189"]);
// wbsearchentities' most; famous items are seldom past it.
const SEARCH_LIMIT = "50";

const stringClaim = (item: Entity | undefined, property: string) =>
  String((item?.claims?.[property]?.[0]?.mainsnak?.datavalue?.value as string | undefined) ?? "");
// Many names now sit only in the multilingual label ("mul"), not in English.
const LABEL_LANGUAGES = "en|mul";
const nameOf = (item: Entity | undefined, fallback = "") => String(item?.labels?.en?.value ?? item?.labels?.mul?.value ?? fallback);

/** Items labelled exactly `text`, the most linked first: Lennon's "Imagine", not Ariana Grande's. */
const labelled = async (text: string, fetcher?: Fetch, timeoutMs?: number): Promise<(Entity & { id: string })[]> => {
  const started = Date.now();
  const hits: any[] = (await wikidata({ action: "wbsearchentities", search: text, language: "en", uselang: "en", type: "item", limit: SEARCH_LIMIT }, { fetcher, timeoutMs }))?.search ?? [];
  const ids = hits.filter((hit) => sameWords(String(hit?.match?.text ?? hit?.label ?? ""), text)).map((hit) => hit?.id).filter(isQid);
  if (!ids.length) return [];
  // One timeout for both requests: the items get what the search left.
  const left = timeoutMs && Math.max(1, timeoutMs - (Date.now() - started));
  const items = await entities(ids, { props: "claims|sitelinks|labels|descriptions", languages: LABEL_LANGUAGES }, { fetcher, timeoutMs: left });
  return ids.flatMap((id) => (items[id] ? [{ ...items[id], id }] : [])).toSorted((a, b) => fame(b) - fame(a));
};

const isSong = (item: Entity) => claimIds(item.claims?.P31).some((type) => SONG_TYPES.has(type)) && claimIds(item.claims?.P175).length > 0;

/** How long a search waits for musicNamed. Its requests end then too: they would keep Wikimedia slots from the cards. */
export const NAME_MS = 1500;

/** An album named on Wikidata, when MusicBrainz's searches are busy. */
export type WikiAlbum = { mbid: string; title: string; artist: string; year: string };

const descriptionOf = (item: Entity | undefined) => String(item?.descriptions?.en?.value ?? "");
/** An album item's artist and year: "1991 studio album by Sezen Aksu" names the artist without another request. */
const artistIn = (description: string) => description.split(" by ").slice(1).at(-1)?.trim() ?? "";
const yearIn = (item: Entity | undefined) =>
  String((item?.claims?.P577?.[0]?.mainsnak?.datavalue?.value as { time?: string } | undefined)?.time ?? "").slice(1, 5);

/** What Wikidata has by exactly this name, the best known of each; `kind` is what the best-known music of all is. */
type Named = { kind: MusicQuery["kind"]; artist: WikiArtist | null; album: WikiAlbum | null };

/** Keeps an answer that came with another one. */
const remember = <T>(key: string, value: T) => cachedIn(state.disk, key, () => Promise.resolve(value), TTL.wiki);

const wikiNamed = (name: string, fetcher?: Fetch, timeoutMs?: number): Promise<Named | null> =>
  cachedIn(state.disk, `wd:named:${name.toLowerCase()}`, async () => {
    const items = await labelled(name, fetcher, timeoutMs);
    // A single has a release group (P436) too: it is a song.
    const best = items.find((item) => isSong(item) || ["P434", "P436"].some((property) => MBID.test(stringClaim(item, property))));
    if (!best) return null;
    // One by that name before one it is only another name of.
    const artists = items.filter((item) => MBID.test(stringClaim(item, "P434")));
    const artist = artists.find((item) => sameName(nameOf(item), name)) ?? artists[0];
    // By its title only, as on MusicBrainz: Metallica's "Metallica" is also labelled "The Black Album".
    const album = items.find((item) => MBID.test(stringClaim(item, "P436")) && !isSong(item) && sameWords(nameOf(item), name));
    // The item at hand answers what wikidataOf and isMusician would ask next.
    if (artist) {
      await remember(`wd:P434:${stringClaim(artist, "P434")}`, artist.id);
      await remember(`wd:musician:${artist.id}`, musicianBy(artist.claims));
    }
    if (album) await remember(`wd:P436:${stringClaim(album, "P436")}`, album.id);
    return {
      kind: isSong(best) ? "track" : "plain",
      artist: artist ? { mbid: stringClaim(artist, "P434"), name: nameOf(artist, name) } : null,
      album: album ? { mbid: stringClaim(album, "P436"), title: nameOf(album), artist: artistIn(descriptionOf(album)), year: yearIn(album) } : null,
    };
  }, TTL.wiki);

/**
 * What the best-known music with exactly this name is: a song ("your song") or an artist or album ("roxy music", "the
 * black album"); null when Wikidata has none.
 */
export const musicNamed = async (name: string, fetcher?: Fetch, timeoutMs = NAME_MS): Promise<MusicQuery["kind"] | null> =>
  (await wikiNamed(name, fetcher, timeoutMs))?.kind ?? null;

/** The best-known artist with this exact name and a MusicBrainz id; null when Wikidata has none. */
export const wikiArtist = async (name: string, fetcher?: Fetch): Promise<WikiArtist | null> => (await wikiNamed(name, fetcher))?.artist ?? null;

/** The best-known album with this exact title and a MusicBrainz id; null when Wikidata has none. */
export const wikiAlbumNamed = async (title: string, fetcher?: Fetch): Promise<WikiAlbum | null> => (await wikiNamed(title, fetcher))?.album ?? null;

/** An item's first performer; null without a MusicBrainz id. */
const performerOf = async (item: Entity | undefined, fetcher?: Fetch): Promise<WikiArtist | null> => {
  const performer = claimIds(item?.claims?.P175)[0];
  if (!performer) return null;
  const artist = (await entities([performer], { props: "claims|labels", languages: LABEL_LANGUAGES }, { fetcher }))[performer];
  const mbid = stringClaim(artist, "P434");
  return MBID.test(mbid) ? { mbid, name: nameOf(artist) } : null;
};

/**
 * Who first performed the best-known song with this title (its first performer, P175), with their MusicBrainz id;
 * null when Wikidata has no such song. MusicBrainz cannot tell: its search ranks by text, and covers outnumber the original.
 */
export const songArtist = (title: string, fetcher?: Fetch): Promise<WikiArtist | null> =>
  cachedIn(state.disk, `wd:song:${title.toLowerCase()}`, async () => {
    const song = (await labelled(title, fetcher)).find(isSong);
    return performerOf(song, fetcher);
  }, TTL.wiki);

/** What is left of a query once a title at either end of it is taken off; none when the title is not there. */
const restOf = (query: string[], title: string) => {
  const own = words(title);
  if (!own.length || own.length >= query.length) return [];
  if (own.every((word, i) => query[i] === word)) return query.slice(own.length);
  return own.every((word, i) => query[query.length - own.length + i] === word) ? query.slice(0, -own.length) : [];
};

/** "creep radiohead": the song whose label is one end of the query and whose performer's name holds the rest; null when none. */
export const wikiSong = (text: string, fetcher?: Fetch): Promise<{ title: string; artist: WikiArtist } | null> =>
  cachedIn(state.disk, `wd:song-by:${text.toLowerCase()}`, async () => {
    const ids = await searchItems(`${text} haswbstatement:P175`, 5, { fetcher });
    if (!ids.length) return null;
    const items = await entities(ids, { props: "claims|labels", languages: LABEL_LANGUAGES }, { fetcher });
    for (const id of ids) {
      const title = nameOf(items[id]);
      const rest = restOf(words(text), title);
      if (!rest.length || !isSong(items[id])) continue;
      const artist = await performerOf(items[id], fetcher);
      const name = new Set(words(artist?.name ?? ""));
      if (artist && rest.every((word) => name.has(word))) return { title, artist };
    }
    return null;
  }, TTL.wiki);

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
      const description = descriptionOf(item);
      const rest = restOf(query, title);
      const said = new Set(words(description));
      const mbid = stringClaim(item, "P436");
      if (!rest.length || !rest.every((word) => said.has(word)) || !MBID.test(mbid)) continue;
      return { mbid, title, artist: artistIn(description) || rest.join(" "), year: yearIn(item) };
    }
    return null;
  }, TTL.wiki);
