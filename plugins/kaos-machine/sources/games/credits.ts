import { cached } from "./util/cache.ts";
import { decode } from "../../core/html.ts";
import { getJson } from "../../core/http.ts";
import { answered } from "../../core/wikidata.ts";
import { TTL } from "./state.ts";
import type { Fetch } from "./types.ts";

/** In the order a card lists them. */
export const CREDIT_ROLES = ["developer", "publisher", "director", "producer", "artist"] as const;
export type Role = (typeof CREDIT_ROLES)[number];
export type Credits = Partial<Record<Role, string[]>>;

/** The roles read from the English Wikipedia infobox; developer and publisher come from the stores. */
const INFOBOX_ROLES = ["director", "producer", "artist"] as const;

/** Names shown per role; the Wikidata lookup asks for no more than these. */
export const MAX_CREDIT_NAMES = 3;

/** Templates that only format or link their first value: "{{ill|Yoko Taro|ja|…}}", "{{nowrap|Yosuke Saito}}". */
const TEXT_TEMPLATE = /^(ill|interlanguage link|nowrap|nobr|nihongo)$/i;

const LIST_TEMPLATE = /^(ubl|ubil|unbulleted list|unbulleted|plainlist|plain list|flatlist|hlist|bulleted list)$/i;

/** indexOf for calls with a growing start: a needle that is gone stays gone, so a whole scan stays linear. */
const finder = (lower: string, needle: string) => {
  let found = -2;
  return (from: number) => {
    if (found !== -1 && found < from) found = lower.indexOf(needle, from);
    return found;
  };
};

/** Drops each span from `open` to the end endIn finds; an unclosed one stays. One pass: regexes backtracked on many unclosed tags. */
const withoutSpans = (text: string, open: string, endIn: (lower: string) => (from: number) => number) => {
  // ASCII only: toLowerCase turns "İ" into two code units, and the offsets would no longer fit `text`.
  const lower = text.replaceAll(/[A-Z]+/g, (letters) => letters.toLowerCase());
  const opening = finder(lower, open);
  const endAfter = endIn(lower);
  let out = "";
  let kept = 0;
  for (let start = opening(0); start >= 0; start = opening(Math.max(kept, start + open.length))) {
    const end = endAfter(start + open.length);
    if (end < 0) continue;
    out += text.slice(kept, start);
    kept = end;
  }
  return out + text.slice(kept);
};

const commentEnd = (lower: string) => {
  const close = finder(lower, "-->");
  return (from: number) => {
    const at = close(from);
    return at < 0 ? -1 : at + 3;
  };
};

/** `<ref … />`, or `<ref …>` up to its `</ref>`. */
const refEnd = (lower: string) => {
  const tagEnd = finder(lower, ">");
  const close = finder(lower, "</ref>");
  return (from: number) => {
    const end = tagEnd(from);
    if (end < 0) return -1;
    if (lower[end - 1] === "/") return end + 1;
    const at = close(end);
    return at < 0 ? -1 : at + 6;
  };
};

const withoutNoise = (text: string) => withoutSpans(withoutSpans(text, "<!--", commentEnd), "<ref", refEnd);

/** `{{Infobox video game | key = value | …}}` as key → raw value, split at its own top-level pipes. */
const infoboxFields = (text: string) => {
  const start = text.search(/\{\{\s*Infobox video game/i);
  const fields: Record<string, string> = {};
  if (start < 0) return fields;
  const parts: string[] = [];
  let depth = 0;
  let part = "";
  for (let i = start; i < text.length; i++) {
    const pair = text.slice(i, i + 2);
    if (pair === "{{" || pair === "[[") {
      depth++;
      part += pair;
      i++;
    } else if (pair === "}}" || pair === "]]") {
      depth--;
      i++;
      if (depth === 0) {
        parts.push(part);
        break;
      }
      part += pair;
    } else if (text[i] === "|" && depth === 1) {
      parts.push(part);
      part = "";
    } else {
      part += text[i];
    }
  }
  for (const field of parts.slice(1)) {
    const equals = field.indexOf("=");
    if (equals > 0) fields[field.slice(0, equals).trim().toLowerCase()] = field.slice(equals + 1);
  }
  return fields;
};

/** [[Page|Shown name]] → "Shown name" (all after the first pipe, as Wikipedia shows it), in one pass (a regex backtracks on many unclosed "[["). */
const unlinked = (value: string) =>
  value
    .split("[[")
    .map((part, i) => {
      const end = part.indexOf("]]");
      if (i === 0) return part;
      if (end < 0) return "[[" + part;
      const link = part.slice(0, end);
      return link.slice(link.indexOf("|") + 1) + part.slice(end + 2);
    })
    .join("");

/**
 * Templates, innermost first, in one pass: a list becomes lines, anything else (efn, notes) goes; an
 * unclosed one stays. Each template keeps its name and values apart, so nothing is split twice.
 */
type Frame = { name: string; values: string[] };

const addTo = (frame: Frame, text: string) => {
  if (frame.values.length) frame.values[frame.values.length - 1] += text;
  else frame.name += text;
};

/** What a closed template leaves: a list's items as lines, a formatted name as it is, anything else nothing. */
const closedText = ({ name, values }: Frame) => {
  if (LIST_TEMPLATE.test(name.trim())) return `\n${values.join("\n")}\n`;
  if (!TEXT_TEMPLATE.test(name.trim())) return "";
  // The value named 1, else the first unnamed one: "lt=…" and "2=ja" are options.
  const first = values.find((value) => /^\s*1\s*=/.test(value)) ?? values.find((value) => value.trim() && !/^\s*\w+\s*=/.test(value));
  return (first ?? "").replace(/^\s*1\s*=/, "");
};

/** An unclosed template, given back as text. */
const unclosedText = ({ name, values }: Frame) => "{{" + name + (values.length ? "|" + values.join("\n") : "");

const withoutTemplates = (value: string) => {
  const outer: Frame[] = [];
  // The text around the templates: no name, and its pipes stay pipes.
  let frame: Frame = { name: "", values: [""] };
  for (let i = 0; i < value.length; i++) {
    const pair = value.slice(i, i + 2);
    if (pair === "{{") {
      outer.push(frame);
      frame = { name: "", values: [] };
      i++;
    } else if (pair === "}}" && outer.length) {
      const done = frame;
      frame = outer.pop() as Frame;
      addTo(frame, closedText(done));
      i++;
    } else if (value[i] === "|" && outer.length) {
      // The first pipe ends the name; the others part the values.
      frame.values.push("");
    } else {
      addTo(frame, value[i]);
    }
  }
  while (outer.length) {
    const open = frame;
    frame = outer.pop() as Frame;
    addTo(frame, unclosedText(open));
  }
  return frame.values[0];
};

/** "{{ubl|[[Shigenori Soejima]]|Mumon Usuda (''Royal'')}}{{efn|…}}" → ["Shigenori Soejima", "Mumon Usuda"]. */
const namesIn = (value: string) => {
  const text = withoutTemplates(unlinked(value));
  const names = text.split(/\n|<br\s*\/?>|,/i).map((item) =>
    decode(item)
      .replace(/\([^()]*\)/g, "") // "(Wii)", "(''Royal'')": platform and edition notes
      .replaceAll("''", "")
      .replace(/^[\s*]+/, "")
      .replace(/\s+/g, " ")
      .trim(),
  );
  return [...new Set(names.filter(Boolean))];
};

export const parseInfoboxCredits = (wikitext: string): Credits => {
  const fields = infoboxFields(withoutNoise(String(wikitext ?? "")));
  const credits: Credits = {};
  for (const role of INFOBOX_ROLES) {
    const names = namesIn(fields[role] ?? "");
    if (names.length) credits[role] = names;
  }
  return credits;
};

/** Director, producer and artist from the infobox of the English Wikipedia page `title`. */
export const infoboxCredits = async (title: string, fetcher: Fetch | null): Promise<Credits> =>
  (await cached(
    "infobox-credits",
    title,
    async () => {
      const query = new URLSearchParams({ action: "parse", page: title, prop: "wikitext", section: "0", redirects: "1", format: "json", formatversion: "2" });
      const data = answered(await getJson(`https://en.wikipedia.org/w/api.php?${query}`, { fetcher }), "en.wikipedia.org");
      return parseInfoboxCredits(String(data?.parse?.wikitext ?? ""));
    },
    TTL.wiki,
  )) ?? {};
