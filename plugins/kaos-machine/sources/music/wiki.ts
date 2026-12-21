import { cachedIn } from "../../core/cache.ts";
import { wikipediaPageSummary } from "../../core/http.ts";
import { wikiCode } from "../../core/locale.ts";
import type { Fetch } from "../../core/types.ts";
import { entities, isQid } from "../../core/wikidata.ts";
import { state, TTL } from "./state.ts";

export type Summary = { text: string; url: string };

const MAX_CHARS = 600;

const shorten = (text: string) => {
  if (text.length <= MAX_CHARS) return text;
  const cut = text.slice(0, MAX_CHARS);
  // Text without spaces (Chinese, Japanese) is cut where it is.
  const space = cut.lastIndexOf(" ");
  return `${space > 0 ? cut.slice(0, space) : cut}…`;
};

/**
 * The Wikipedia summary of a Wikidata item (from MusicBrainz's link) in the visitor's language, else English;
 * null when neither wiki has a page.
 */
export const wikiSummary = async (qid: string, language: string, fetcher?: Fetch): Promise<Summary | null> => {
  if (!isQid(qid)) return null;
  const wikis = [...new Set([wikiCode(language), "en"])];
  return cachedIn(state.disk, `wiki:${wikis[0]}:${qid}`, async () => {
    const item = (await entities([qid], { props: "sitelinks", sitefilter: wikis.map((w) => `${w}wiki`).join("|") }, { fetcher }))[qid];
    for (const wiki of wikis) {
      const page = item?.sitelinks?.[`${wiki}wiki`]?.title;
      if (!page) continue;
      const data = await wikipediaPageSummary(wiki, page, { fetcher });
      const text = String(data?.extract ?? "").trim();
      if (data?.type === "standard" && text) {
        const url = String(data.content_urls?.desktop?.page ?? "");
        return { text: shorten(text), url: url.startsWith(`https://${wiki}.wikipedia.org/`) ? url : "" };
      }
    }
    return null;
  }, TTL.wiki);
};
