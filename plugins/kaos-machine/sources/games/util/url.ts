const text = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value) : "");

const hostMatches = (hostname: string, domain: string) => hostname === domain || hostname.endsWith(`.${domain}`);

export const safeUrl = (value: unknown, domain?: string) => {
  try {
    const url = new URL(text(value));
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    if (domain && !hostMatches(url.hostname, domain)) return "";
    return url.href;
  } catch {
    return "";
  }
};

/**
 * "Pokémon Sword" → ["pokemon", "sword"]: accents (U+0300 to U+036F) go first, so "pokemon" still matches. Letters of
 * every alphabet count, with the marks that make them other letters (ゼ, not セ): "ghost of tsushima 攻略" is not the
 * game's name. The one rule for game names.
 */
export const nameWords = (value: unknown): string[] =>
  text(value).normalize("NFD").replaceAll(/[\u0300-\u036f]/g, "").normalize("NFC").replaceAll("ı", "i").toLowerCase()
    .match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu) ?? [];

export const normalizeName = (value: unknown) => nameWords(value).join("");
