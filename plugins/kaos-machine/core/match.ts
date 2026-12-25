export type Weights = { exact: number; prefix: number; partialMax: number; separators?: RegExp };

const DEFAULT_WEIGHTS: Weights = { exact: 1, prefix: 0.9, partialMax: 1 };

const SEPARATORS = /[^\p{L}\p{N}\p{S}'#]+/u;

export const words = (s: string, separators = SEPARATORS): string[] =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replaceAll("ı", "i")
    .toLowerCase()
    .replace(/[‘’ʼ]/g, "'")
    .split(separators)
    .filter(Boolean);

const AND = /^(?:and|'?n'?)$/;

/**
 * Words as one text to compare. "&" is a separator, so an "and" (or "n'") between two words goes too; spaces and
 * apostrophes go as people leave them out: "acdc" is "AC/DC", "oceans eleven" is "Ocean's Eleven".
 */
const keyOf = (list: string[]) => list.filter((w, i) => i === 0 || i === list.length - 1 || !AND.test(w)).join("").replaceAll("'", "");

/** The same words in the same order, case, accents and punctuation aside; never true for empty text. */
export const sameWords = (a: string, b: string) => {
  const left = keyOf(words(a));
  return left !== "" && left === keyOf(words(b));
};

/** The same name, with or without its "The": "beatles" is The Beatles. */
export const sameName = (a: string, b: string) => {
  const [x, y] = [a, b].map((name) => name.trim().replace(/^the\s(?=\s*\S)/i, ""));
  return sameWords(x, y);
};

// Questions and tasks, not titles; "How to Train Your Dragon", "Code Geass" and "Weather Report" are titles.
// Several small patterns instead of one huge alternation.
const QUESTIONS = [
  /^what\s(?:is|are|does|do)\s(?:a|an|the)?\s?(?:best\s)?(?:way|method|difference|meaning|purpose|reason)/i,
  /^how\s(?:do|does|did|is|are|can|could|should|would|much|many|long|old|far|tall|often)\s/i,
  /^how\sto\s(?:fix|install|uninstall|use|change|remove|delete|disable|enable|update|upgrade|reset|download|connect|convert|configure|set|clean|cook)\s/i,
  /^why\s(?:is|are|do|does|did|can|can't|won't|isn't|doesn't)\s/i,
  /^(?:define|buy|download|install|error|debug|fix(?!\sit\b))\s/i,
  /^(?:where\s(?:can|do|is)|when\s(?:did|does|is|was)|(?:can|should)\si|price\sof)\s/i,
  /^(?:weather(?!\sreport$)|recipes?)(?:\s|$)/i,
  /^(?:www\.|https?:)/i,
];

/** Whether a search asks something instead of naming a title: no source looks it up. */
export const isQuestion = (query: string) => QUESTIONS.some((pattern) => pattern.test(query.trim()));

const startsWith = (a: string[], b: string[]) => b.every((w, i) => a[i] === w);

export const similarity = (a: string, b: string, w: Weights = DEFAULT_WEIGHTS): number => {
  const q = words(a, w.separators);
  const t = words(b, w.separators);
  if (!q.length || !t.length) return 0;
  if (keyOf(q) === keyOf(t)) return w.exact;
  if (startsWith(t, q) || startsWith(q, t)) return w.prefix;
  const common = [...new Set(q)].filter((x) => t.includes(x)).length;
  return Math.min(common / Math.max(q.length, t.length), w.partialMax);
};
