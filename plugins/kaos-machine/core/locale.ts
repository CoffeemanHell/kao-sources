import english from "../locales/en.json" with { type: "json" };
import { esc } from "./html.ts";
import { toggle } from "./settings.ts";

/** The shared "Use browser language" setting; the slot's configure() sets it for every source. */
export const language = { browser: true };

/** On unless set to false (" FALSE " too): every source reads this one value. */
export const setBrowserLanguage = (value: unknown) => {
  language.browser = toggle(value);
};

/** The visitor's locale ("tr-TR", "zh_Hant_TW"), read the same way for every source; en-US when missing or malformed. */
export const parseLocale = (locale: unknown): Intl.Locale => {
  try {
    const parsed = new Intl.Locale((typeof locale === "string" ? locale : "").trim().replaceAll("_", "-"));
    if (parsed.language.length <= 3) return parsed;
  } catch {
    // not a locale
  }
  return new Intl.Locale("en-US");
};

/** "tr-TR", "zh-Hant-TW" → "tr", "zh"; "en" when the locale is missing or not a language code. */
export const wikiLanguage = (locale: unknown) => parseLocale(locale).language;

const WIKI_CODES: Readonly<Record<string, string>> = { nb: "no", fil: "tl" };

/** Wikipedia's code for a language: Norwegian Bokmål's wiki is "no", not "nb"; Filipino's is "tl" (Tagalog). */
export const wikiCode = (language: string) => WIKI_CODES[language] ?? language;

/** The language for fetched text (Wikipedia, Wikidata): the visitor's, or English with the setting off. */
export const contentLanguage = (locale: unknown) => (language.browser ? wikiLanguage(locale) : "en");

const lookup = (path: string) =>
  path.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], english);

/**
 * The plugin's own labels: a `{{ t:namespace.key }}` tag degoog fills in the visitor's language,
 * or the English text right away when the setting is off.
 */
export const translator = (namespace: string) => (key: string) => {
  const text = language.browser ? null : lookup(`${namespace}.${key}`);
  return typeof text === "string" ? esc(text) : `{{ t:${namespace}.${key} }}`;
};
