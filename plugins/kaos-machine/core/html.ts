export const esc = (value: string | number | null | undefined): string =>
  value == null
    ? ""
    : String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;")
      .replaceAll("{{", "&#123;&#123;");

/** English on a page in any language: a Turkish page would upper-case "PlayStation" as "PLAYSTATİON". */
export const inEnglish = (html: string) => (html ? `<span lang="en">${html}</span>` : "");

/** A word to show; `english`: there is none in the page's language. */
export type Term = { text: string; english: boolean };

export const termList = (terms: Term[]) => terms.map(({ text, english }) => (english ? inEnglish(esc(text)) : esc(text))).join(", ");

export const fill = (template: string, values: Record<string, string>): string =>
  template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => values[key] ?? "");

const MAX_TEXT = 600;

/** The first 600 characters, cut at a word; text without spaces (Chinese, Japanese) is cut where it is. */
export const shorten = (text: string) => {
  if (text.length <= MAX_TEXT) return text;
  const cut = text.slice(0, MAX_TEXT);
  const space = cut.lastIndexOf(" ");
  return `${space > 0 ? cut.slice(0, space) : cut}…`;
};

/** Text of an HTML attribute or element, as a page escaped it. */
export const decode = (value: string) =>
  value
    .replaceAll(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replaceAll(/&#x([\da-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&nbsp;", " ")
    .replaceAll("&amp;", "&")
    .trim();
