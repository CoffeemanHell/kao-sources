import { cached } from "../util/cache.ts";
import { nameWords, normalizeName } from "../util/url.ts";
import { getJson } from "../../../core/http.ts";
import { parseLocale } from "../../../core/locale.ts";
import { MAX_TABS, TTL, state } from "../state.ts";
import type { Fetch, PcGame, Plain } from "../types.ts";

type SteamApp = { appid: number; name: string };

type SteamItem = {
  appid: number;
  name?: string;
  type?: number;
  tagids?: number[];
  release?: { steam_release_date?: number };
  platforms?: { steamos_linux?: boolean; mac?: boolean; windows?: boolean; steam_deck_compat_category?: number };
  reviews?: { summary_filtered?: { review_count?: number } };
  basic_info?: { short_description?: string; developers?: { name?: string }[]; publishers?: { name?: string }[] };
};

const PC_MIN_SIMILARITY = 0.7;

const PC_PREFIX_SIMILARITY = 0.9;

const PC_PREFIX_REVIEW_FACTOR = 3;

const PC_OVERLAP_REVIEW_FACTOR = 8;

const STEAM_API_URL = "https://api.steampowered.com";

const PC_EDITIONS = [
  /^(?:Game of the Year|GOTY|Definitive|Enhanced|Complete|Deluxe|Ultimate|Anniversary|Special|Gold|PC)\s+Edition\b/i,
  /^(?:Remastered|Remaster|Redux|(?:The\s+)?(?:Final|Pristine)\s+Cut|Director'?s\s+Cut|GOTY)\b/i,
  // Film tie-ins: "Jurassic Park: The Game", "King Kong: The Official Game of the Movie".
  /^The\s+(?:Official\s+)?(?:Video\s+)?Game(?:\s+of\s+the\s+(?:Movie|Film))?$/i,
];

/** Film tie-ins and articles: "007: From Russia with Love", "Peter Jackson's King Kong", "The Call of Cthulhu". */
const LICENCE_PREFIX = /^(?:007\s?[:–-]|Disney'?s?|Peter\sJackson'?s)\s/i;

/** "Skyrim - Special Edition" → "Skyrim": cuts from the separator before an edition word to the end. */
const stripEdition = (name: string) => {
  for (const sep of name.matchAll(/[\s:–—-]+/g)) {
    const rest = name.slice(sep.index! + sep[0].length);
    if (PC_EDITIONS.some((re) => re.test(rest))) return name.slice(0, sep.index);
  }
  return name;
};

export const pcMatchKey = (name: unknown) =>
  normalizeName(
    stripEdition((typeof name === "string" ? name : "").replace(/[™®©]/g, "").trim())
      .replace(LICENCE_PREFIX, "")
      .replace(/^The\s(?=\S)/i, ""),
  );

/** "red dragon" is only the subtitle of "Wargame: Red Dragon"; "007: From Russia with Love" is the whole name. */
export const isSubtitleOf = (key: string, name: string) => {
  const subtitle = name.split(":").at(-1);
  return subtitle !== name && key === pcMatchKey(subtitle) && key !== pcMatchKey(name);
};

const steamGet = (path: string, input: unknown, fetcher: Fetch | null) =>
  getJson(`${STEAM_API_URL}/${path}?input_json=${encodeURIComponent(JSON.stringify(input))}`, { fetcher });

const steamTagNames = (fetcher: Fetch | null) =>
  cached<Record<number, string>>(
    "steam-tags",
    "en",
    async () => {
      const data = await getJson(`${STEAM_API_URL}/IStoreService/GetTagList/v1/?language=english`, { fetcher });
      const tags = data?.response?.tags ?? [];
      return tags.length
        ? Object.fromEntries((tags as { tagid: number; name: string }[]).map((tag) => [tag.tagid, String(tag.name)]))
        : null;
    },
    TTL.steam,
  );

const steamSearch = (title: string, fetcher: Fetch | null) =>
  cached<SteamApp[]>(
    "steam-search",
    // The term Steam receives, not the folded match key: Steam may answer "Pokémon" and "Pokemon" differently.
    title.trim().toLowerCase(),
    async () => {
      const data = await getJson(
        `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(title)}&cc=us&l=en`,
        { fetcher },
      );
      const apps: SteamApp[] = ((data?.items ?? []) as { type?: string; id: number; name?: string }[])
        .filter((item) => item?.type === "app" && Number.isInteger(item.id) && item.name)
        .map((item) => ({ appid: item.id, name: String(item.name) }));
      return apps.length ? apps : null;
    },
    TTL.steam,
  );

const STEAM_LANGUAGES: Readonly<Record<string, string>> = Object.freeze({
  ar: "arabic", bg: "bulgarian", cs: "czech", da: "danish", de: "german", el: "greek",
  en: "english", es: "spanish", fi: "finnish", fr: "french", hu: "hungarian", id: "indonesian",
  it: "italian", ja: "japanese", ko: "koreana", nb: "norwegian", nl: "dutch", no: "norwegian",
  pl: "polish", pt: "portuguese", ro: "romanian", ru: "russian", sv: "swedish", th: "thai",
  tr: "turkish", uk: "ukrainian", vi: "vietnamese", zh: "schinese",
});

export const steamLanguage = (locale: unknown) => {
  const parsed = parseLocale(locale);
  const { language, region } = parsed;
  if (language === "pt" && region === "BR") return "brazilian";
  // Traditional by name (zh-Hant) or by place (Taiwan, Hong Kong, Macau).
  if (language === "zh" && parsed.maximize().script === "Hant") return "tchinese";
  if (language === "es" && region && region !== "ES") return "latam";
  return STEAM_LANGUAGES[language] ?? "english";
};

const steamItems = async (appids: number[], fetcher: Fetch | null, language = "english"): Promise<PcGame[]> => {
  const [items, tagNames] = await Promise.all([
    cached<SteamItem[]>(
      "steam-items",
      `${language}:${appids.join(",")}`,
      async () => {
        const data = await steamGet(
          "IStoreBrowseService/GetItems/v1/",
          {
            ids: appids.map((appid) => ({ appid })),
            context: { language, country_code: "US" },
            data_request: {
              include_basic_info: true,
              include_tag_count: 3,
              include_reviews: true,
              include_platforms: true,
              include_release: true,
            },
          },
          fetcher,
        );
        const found = data?.response?.store_items ?? [];
        return found.length ? found : null;
      },
      TTL.steam,
    ),
    steamTagNames(fetcher),
  ]);
  return (items ?? [])
    // Steam item type 0 is a game; 1 demo, 4 DLC, 11 soundtrack would only crowd the tabs.
    .filter((item) => Number.isInteger(item?.appid) && item.name && (item.type ?? 0) === 0)
    .map((item) => {
      const released = Number(item.release?.steam_release_date);
      const platforms = item.platforms ?? {};
      return {
        appid: item.appid,
        name: String(item.name),
        matchedName: String(item.name),
        year: released > 0 ? String(new Date(released * 1000).getUTCFullYear()) : "",
        tags: (item.tagids ?? []).flatMap((id) => tagNames?.[id] ?? []).slice(0, 3),
        platforms: {
          linux: Boolean(platforms.steamos_linux),
          mac: Boolean(platforms.mac),
          windows: Boolean(platforms.windows),
        },
        deck: [1, 2, 3].includes(platforms.steam_deck_compat_category ?? 0) ? platforms.steam_deck_compat_category! : 0,
        reviews: Number(item.reviews?.summary_filtered?.review_count) || 0,
        description: String(item.basic_info?.short_description ?? "").replace(/\s+/g, " ").trim(),
        developers: names(item.basic_info?.developers),
        publishers: names(item.basic_info?.publishers),
      };
    });
};

const names = (list: { name?: string }[] | undefined) =>
  (list ?? []).flatMap((entry) => (typeof entry?.name === "string" && entry.name.trim() ? [entry.name.trim()] : []));

const pcWords = (name: string) => nameWords(stripEdition(String(name ?? "").replace(/[™®©]/g, "")));

const startsWith = (words: string[], prefix: string[]) => prefix.every((word, i) => words[i] === word);

const pcSimilarity = (query: string, name: string) => {
  if (pcMatchKey(query) && pcMatchKey(query) === pcMatchKey(name)) return 1;
  const [q, t] = [pcWords(query), pcWords(name)];
  if (!q.length || !t.length) return 0;
  if (startsWith(t, q) || startsWith(q, t)) return PC_PREFIX_SIMILARITY;
  const overlap = q.filter((word) => t.includes(word)).length / Math.max(q.length, t.length);
  // "skyrim special edition" → "The Elder Scrolls V: Skyrim Special Edition". Counts as a loose match
  // (needs PC_OVERLAP_REVIEW_FACTOR × reviews), and only for several words: a lone "origins" is too vague.
  const subtitleMatch = /\s/.test(query.trim()) && isSubtitleOf(pcMatchKey(query), name);
  return subtitleMatch ? Math.max(overlap, PC_MIN_SIMILARITY) : overlap;
};

/** "鬼谷八荒 Tale of Immortal" → "Tale of Immortal": Steam lists some games under both names. */
const latinPart = (name: string) =>
  /\p{Script=Latin}/u.test(name) ? name.replaceAll(/[^\p{Script=Latin}\P{L}]+/gu, " ").replace(/^[\s\p{P}]+/u, "") : name;

/** How well a Steam name fits the search, and by which name: the whole one unless its Latin half fits better. */
const bestMatch = (title: string, name: string) => {
  const latin = latinPart(name);
  const [whole, half] = [pcSimilarity(title, name), pcSimilarity(title, latin)];
  return half > whole ? { similarity: half, matchedName: latin } : { similarity: whole, matchedName: name };
};

/** "google" is who makes Google Earth VR, not the start of its name; "Microsoft Game Studios" is "microsoft" too. */
const isMaker = (query: string, games: PcGame[]) => {
  const words = pcWords(query);
  return words.length > 0 && games.some((game) => [...game.developers, ...game.publishers].some((maker) => startsWith(pcWords(maker), words)));
};

const isConfidentPcMatch = (similarity: number, reviews: number, { minReviews, intent }: Plain) =>
  (similarity >= 1 && reviews >= minReviews) ||
  (similarity >= PC_PREFIX_SIMILARITY && reviews >= minReviews * PC_PREFIX_REVIEW_FACTOR) ||
  (similarity >= PC_MIN_SIMILARITY && reviews >= minReviews * PC_OVERLAP_REVIEW_FACTOR) ||
  (intent && similarity >= PC_PREFIX_SIMILARITY) ||
  (intent && similarity >= PC_MIN_SIMILARITY && reviews >= minReviews);

export const searchPc = async (
  title: string,
  fetcher: Fetch | null,
  { plain, language = "english" }: { plain: Plain; language?: string },
): Promise<PcGame[]> => {
  // Steam's search finds nothing for a term with a spaced dash ("Slay the Princess — The Pristine Cut"):
  // it gets the name without its edition, and any other spaced dash as a space.
  const term = stripEdition(title.trim()).replaceAll(/\s[–—-]\s/g, " ");
  const found = (await steamSearch(term, fetcher)) ?? [];
  const ranked = found
    .map((app) => ({ ...app, ...bestMatch(title, app.name) }))
    .filter((app) => app.similarity >= (state.settings.pcLooseMatches ? PC_MIN_SIMILARITY : 1))
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, MAX_TABS);
  if (!ranked.length) return [];
  const items = await steamItems(ranked.map((app) => app.appid), fetcher, language);
  const byId = new Map(items.map((game) => [game.appid, game]));
  const exactOnly = !plain.intent && isMaker(title, items);
  return ranked
    .filter((app) => byId.has(app.appid))
    .map((app) => ({ game: { ...byId.get(app.appid)!, name: app.name, matchedName: app.matchedName }, similarity: app.similarity }))
    .filter(({ game, similarity }) => (similarity >= 1 || !exactOnly) && isConfidentPcMatch(similarity, game.reviews, plain))
    .sort((a, b) => b.similarity - a.similarity || b.game.reviews - a.game.reviews)
    .map(({ game }) => game);
};
