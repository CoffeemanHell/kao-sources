import { fold, GROUPS, keyOf, kindNamed, KINDS } from "./kinds.ts";
import { lettersIn } from "./letters.ts";
import { ICONS, type Lang, langOf, SAMPLES, TEXT } from "./text.ts";

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
type Cache = { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<unknown> };
type InitCtx = { routeUrl: (path: string) => string; fetch?: Fetch; useCache: (namespace: string, ttlMs: number) => Cache };
type RunCtx = { locale?: string; nojs?: boolean; page?: number };
type Font = {
  id: string;
  family: string;
  weights: number[];
  styles: string[];
  subsets: string[];
  defSubset: string;
  category: string;
  license: string;
  type: string;
  variable?: boolean;
  unicodeRange: Record<string, string | undefined>;
  variants: Record<string, Record<string, Record<string, unknown>>>;
};
/** A font in Fontsource's list: what a sample of it takes. */
type Listed = { id: string; family: string; weight: number; style: string; subsets: string[]; category: string };

const API = "https://api.fontsource.org/v1/fonts";
const DOWNLOAD = "https://api.fontsource.org/v1/download";
const AXES = "https://api.fontsource.org/v1/variable";
const TAGS = "https://raw.githubusercontent.com/google/fonts/main/tags/all/families.csv";
const CDN = "https://cdn.jsdelivr.net/fontsource/fonts";
const TIMEOUT_MS = 8000;
/** The body counts too, and a whole Chinese font or the coloured emoji are megabytes. */
const FILE_TIMEOUT_MS = 60_000;
const DAY_S = 24 * 60 * 60;
/** Compared with folded text: "yazı tipi" is "yazi tipi" there. */
const WORD = "(?:fonts?|fontu|typeface|yazi tip(?:i|leri))";
const QUERY = new RegExp(String.raw`^(.+)\s${WORD}$`, "u");
/** The curators' mark from 0 to 100: below this a font only hints at the kind. */
const MIN_MARK = 50;
const PAGE = 12;
const SIMILAR = 6;
/** A Chinese font has tens of thousands. */
const MAX_LETTERS = 2000;
/** What the samples need. The list has no ranges; these are the same for every family from Google Fonts. */
const RANGES = {
  latin: "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
  "latin-ext": "U+0100-0130,U+0132-0151,U+0154-02BA,U+1E00-1E9F,U+1EF2-1EFF,U+20A0-20AB,U+20AD-20C0",
};
/** A font without latin-ext can have those letters in its extra file or in the Latin one: the browser looks in both. */
const RANGES_NO_EXT = { latin: undefined, extra: RANGES["latin-ext"] };
const rangesOf = (subsets: string[]): Record<string, string | undefined> => (subsets.includes("latin-ext") ? RANGES : RANGES_NO_EXT);
/** Japanese, Chinese and Korean letters. */
const EAST_ASIAN = "U+1100-11FF,U+2E80-FE0F,U+FE30-FEFE,U+FF00-FFEF,U+20000-3FFFF";
/** degoog's page without JavaScript does not load style.css. */
const PLAIN_CSS = ".ffont-sample,.ffont-text{font-size:1.625rem;line-height:1.5}.ffont-name,.ffont-text{font-family:var(--fp-family),sans-serif;font-weight:var(--fp-weight)}";

let plugin: { fetch: Fetch; cache: Cache; fileUrl: string } | null = null;

/** Whether the card is on. Its switch is the plugin's only one. */
let on = false;
/** Whether degoog is making the list for its settings. */
let forSettings = false;

const init = (ctx: InitCtx) => {
  plugin = {
    fetch: ctx.fetch ?? ((url, init) => fetch(url, init)),
    // The number goes up with KINDS or Listed: what an older version left has no fonts for a new kind.
    cache: ctx.useCache("ext:ffont:3", DAY_S * 1000),
    // Relative, for a degoog under a base path; so are the links ("?q="), which stay on /search or /nojs/search.
    fileUrl: ctx.routeUrl("file").replace(/^\//, ""),
  };
};

const esc = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** The font a search names: "inter font", "inter yazı tipi". The word comes last: "font inter" is an ordinary search. */
const nameIn = (query: string): string | null => {
  return QUERY.exec(fold(query.trim()))?.[1] ?? null;
};

/** What is being asked for now: searches at the same time share it. */
const pending = new Map<string, Promise<unknown>>();

/** What `read` makes of the answer, asked for once a day. */
const load = <T>(url: string, read: (res: Response) => Promise<T>): Promise<T> => {
  const task = pending.get(url) ?? ask(url, read).finally(() => pending.delete(url));
  pending.set(url, task);
  return task as Promise<T>;
};

const ask = async <T>(url: string, read: (res: Response) => Promise<T>): Promise<T> => {
  const { fetch, cache } = plugin!;
  const known = await cache.get(url);
  if (known != null) return known as T;
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`${url} ${res.status}`, { cause: res.status });
  const value = await read(res);
  await cache.set(url, value);
  return value;
};

/** What goes into styles and addresses as it came: anything but plain names and numbers would be markup of Fontsource's making. */
const isPlain = ({ id, weights, styles }: Pick<Font, "id" | "weights" | "styles">) =>
  /^[a-z0-9-]+$/.test(id) && weights.every(Number.isInteger) && styles.every((style) => style === "normal" || style === "italic");

/** Fontsource's fonts under the key of their name. */
const loadList = () => load(API, async (res): Promise<Record<string, Listed>> =>
  Object.fromEntries(((await res.json()) as Font[]).filter(isPlain).map(({ id, family, weights, styles, subsets, category }) => [keyOf(family), {
    id, family, category, weight: weights.includes(400) ? 400 : weights[0], style: styles.includes("normal") ? "normal" : styles[0],
    subsets: subsets.includes("latin") ? subsets.filter((subset) => subset in rangesOf(subsets)) : [],
  }])));

/** For each kind the keys of its fonts, best first. */
const loadKinds = () => load(TAGS, async (res): Promise<Record<string, string[]>> => {
  const marks = Object.fromEntries(Object.keys(KINDS).map((id) => [id, new Map<string, number>()]));
  for (const line of (await res.text()).split("\n")) {
    // Family,axes,/Group/Tag,mark: the axes can have commas of their own ("wdth,wght@75,400").
    const fields = line.split(",");
    const [family, tag, given] = [fields[0], fields.at(-2) ?? "", fields.at(-1)];
    const mark = Number(given) || 0;
    if (mark < MIN_MARK) continue;
    const key = keyOf(family);
    for (const [id, { tags }] of Object.entries(KINDS)) {
      if (tags.some((wanted) => (wanted.endsWith("/") ? tag.startsWith(wanted) : tag === wanted))) marks[id].set(key, Math.max(mark, marks[id].get(key) ?? 0));
    }
  }
  return Object.fromEntries(Object.entries(marks).map(([id, fonts]) => [id, [...fonts].sort((a, b) => b[1] - a[1]).map(([key]) => key)]));
});

const everyVariant = (weights: number[], styles: string[], subsets: string[]): Font["variants"] => {
  const files = Object.fromEntries(subsets.map((subset) => [subset, {}]));
  return Object.fromEntries(weights.map((weight) => [weight, Object.fromEntries(styles.map((style) => [style, files]))]));
};

const loadFont = async (id: string): Promise<Font | null> => {
  const font = await load(`${API}/${id}`, (res) => res.json() as Promise<Font>);
  if (!isPlain(font)) return null;
  const { weights, styles, subsets, category } = font;
  // Most fonts from outside Google Fonts come with no variants, and icons with a wrong one: their files are there under the usual names.
  if (category === "icons" || Object.keys(font.variants).length === 0) return { ...font, variants: everyVariant(weights, styles, subsets) };
  if (!subsets.includes("extra") || subsets.includes("latin-ext")) return font;
  // The variants do not name the extra file. It has the letters past Latin and some signs of the Latin range: the browser looks in both.
  const variants = Object.fromEntries(Object.entries(font.variants).map(([weight, byStyle]) =>
    [weight, Object.fromEntries(Object.entries(byStyle).map(([style, files]) => [style, { ...files, extra: {} }]))]));
  return { ...font, variants, unicodeRange: { ...font.unicodeRange, latin: undefined } };
};

const findFont = async (name: string): Promise<Font | null> => {
  const list = await loadList();
  const key = keyOf(name);
  if (!Object.hasOwn(list, key)) return null;
  return loadFont(list[key].id);
};

type Face = { id: string; subset: string; weight: number | string; style: string; range?: string; family?: string; css?: { weight: string; style: string } };

/** `css` where the file's name does not say what it has: a variable font's covers a range. */
const fontFace = (nojs: boolean, { id, subset, weight, style, range, family = `fp-${id}`, css = { weight: `${weight}`, style } }: Face) => {
  if (!/^[a-z0-9-]+$/.test(`${subset}-${weight}-${style}`) || (range && !/^[U+0-9A-F?,\s-]+$/i.test(range))) return "";
  const url = `${nojs ? "../" : ""}${plugin!.fileUrl}?font=${id}&name=${subset}-${weight}-${style}`;
  const only = range ? `;unicode-range:${range}` : "";
  return `@font-face{font-family:"${family}";font-style:${css.style};font-weight:${css.weight};font-display:swap;src:url("${url}") format("woff2")${only}}`;
};

/** The lightest and boldest weight of a variable font, and how far it leans in degrees where that is not fixed either. */
type Reach = { weight: [number, number]; slant?: [number, number] };

const loadAxes = () => load(AXES, async (res) => (await res.json()) as Record<string, { axes: Record<string, { min: string; max: string }> }>);

/** Whole numbers inside an axis; none if it is no range. */
const within = (axis?: { min: string; max: string }): [number, number] | undefined => {
  const [min, max] = [Math.ceil(Number(axis?.min)), Math.floor(Number(axis?.max))];
  return min < max ? [min, max] : undefined;
};

const reachOf = async ({ id, variable }: Font): Promise<Reach | null> => {
  if (!variable) return null;
  try {
    const axes = (await loadAxes())[id]?.axes;
    const [weight, lean] = [within(axes?.wght), within(axes?.slnt)];
    // The axis counts against the clock, CSS with it.
    return weight ? { weight, slant: lean && [0 - lean[1], 0 - lean[0]] } : null;
  } catch (error) {
    console.warn("[ffont]", error);
    return null;
  }
};

/** The files of a variable font: one for every weight, and for every lean. */
const variableFaces = ({ id, variants, unicodeRange }: Font, { weight, slant }: Reach, nojs: boolean) => {
  const styles = Object.entries(Object.values(variants)[0] ?? {}).filter(([style]) => !slant || style === "normal");
  return styles.flatMap(([style, subsets]) => wholeSubsets(subsets).map((subset) => fontFace(nojs, {
    id, subset, style, weight: slant ? "slnt" : "wght", range: rangeOf(subset, subsets, unicodeRange),
    css: { weight: weight.join(" "), style: slant ? `oblique ${slant[0]}deg ${slant[1]}deg` : style },
  }))).join("");
};

/** The numbered parts of Japanese, Chinese and Korean fonts, a hundred per weight, are also there as one file of about a megabyte. */
const wholeSubsets = (subsets: Record<string, unknown>) => Object.keys(subsets).filter((subset) => !/^\d+$/.test(subset));

/** Fontsource gives no range for that one file: with one, Latin text leaves it alone. */
const rangeOf = (subset: string, subsets: Record<string, unknown>, ranges: Font["unicodeRange"]) =>
  ranges[subset] ?? ("latin" in subsets && /^(?:japanese|korean|chinese-)/.test(subset) ? EAST_ASIAN : undefined);

/** One rule per file; the browser downloads only those the text on the page needs. */
const fontFaces = ({ id, variants, unicodeRange }: Font, nojs: boolean) =>
  Object.entries(variants).flatMap(([weight, styles]) => Object.entries(styles).flatMap(([style, subsets]) =>
    wholeSubsets(subsets).map((subset) => fontFace(nojs, { id, subset, weight, style, range: rangeOf(subset, subsets, unicodeRange) })))).join("");

const searchUrl = (query: string) => `?q=${encodeURIComponent(query)}`;

const startOf = (weights: number[]) => (weights.includes(400) ? 400 : weights[0]);

/** The fonts of a kind that have Latin letters. */
const fontsOf = (kind: string, list: Record<string, Listed>, kinds: Record<string, string[]>): Listed[] => {
  // Google Fonts has no tags for a third of them: those come after, by Fontsource's category.
  const untagged = Object.keys(list).filter((key) => KINDS[kind].tags.includes(list[key].category));
  return [...new Set([...kinds[kind], ...untagged])].filter((key) => Object.hasOwn(list, key) && list[key].subsets.length > 0).map((key) => list[key]);
};

/** The fonts one under the other, each in its own letters. */
const renderRows = (fonts: Listed[], lang: Lang, nojs = false) => {
  const faces = fonts.flatMap(({ id, weight, style, subsets }) => subsets.map((subset) => fontFace(nojs, { id, subset, weight, style, range: rangesOf(subsets)[subset] })));
  const rows = fonts.map(({ id, family, weight, style }) => `<div class="ffont-row">
<a class="ffont-link" href="${searchUrl(family + " font")}">${esc(family)}</a>
<div class="ffont-sample" style="font-family:'fp-${id}',sans-serif;font-weight:${weight};font-style:${style}">${TEXT[lang].sample}</div>
</div>`);
  return `<style>${nojs ? PLAIN_CSS : ""}${faces.join("")}</style>${rows.join("")}`;
};

/** The fonts that share the most kinds with this one; a kind counts for more the fewer fonts it has. */
const renderSimilar = async (id: string, lang: Lang): Promise<string | null> => {
  const [list, kinds] = await Promise.all([loadList(), loadKinds()]);
  const all = Object.values(list);
  const own = all.findIndex((font) => font.id === id);
  if (own < 0) return null;
  const shared = new Map<Listed, number>();
  for (const kind of Object.keys(KINDS)) {
    const fonts = fontsOf(kind, list, kinds);
    if (fonts.includes(all[own])) for (const font of fonts) shared.set(font, (shared.get(font) ?? 0) + 1 / fonts.length);
  }
  // From its own place on: fonts that only share a category are all alike, and would be the same six under every font.
  const similar = [...all.slice(own + 1), ...all.slice(0, own)].filter((font) => shared.has(font)).sort((a, b) => shared.get(b)! - shared.get(a)!).slice(0, SIMILAR);
  return similar.length > 0 ? renderRows(similar, lang) : `<p class="ffont-note">${TEXT[lang].alone}</p>`;
};

/** Every letter the font draws, read from its files: Fontsource's ranges also name letters a font lacks. */
const readLetters = async (id: string) => {
  const font = await loadFont(id);
  if (!font) return null;
  const weight = startOf(font.weights);
  const styles = font.variants[weight] ?? {};
  const [style, subsets] = Object.entries(styles).find(([name]) => name === "normal") ?? Object.entries(styles)[0] ?? ["", {}];
  const names = Object.keys(subsets).filter((subset) => /^[a-z][a-z0-9-]*$/.test(subset));
  const files = names.map((subset) =>
    load(`${CDN}/${id}@latest/${subset}-${weight}-${style}.woff2`, async (res) => lettersIn(Buffer.from(await res.arrayBuffer()))).catch((error: Error) => {
      // Fontsource also names files it does not have. After any other error its letters are not known, and must not look missing.
      if (error.cause === 404) return null;
      throw error;
    }));
  const read = (await Promise.all(files)).filter((letters) => letters !== null);
  if (read.length === 0) throw new Error(`${id}: no file to read`);
  return { weight, style, names, codes: [...new Set(read.flat())].sort((a, b) => a - b) };
};

/** The letters as runs, [first, last]: the script tells the reader which of theirs are not there. */
const renderCoverage = async (id: string): Promise<string | null> => {
  const font = await readLetters(id);
  if (!font) return null;
  const runs: [number, number][] = [];
  for (const code of font.codes) {
    const last = runs.at(-1);
    if (last?.[1] === code - 1) last[1] = code;
    else runs.push([code, code]);
  }
  return JSON.stringify(runs);
};

const renderLetters = async (id: string, lang: Lang): Promise<string | null> => {
  const font = await readLetters(id);
  if (!font) return null;
  const { weight, style, names, codes } = font;
  const letters = codes.filter((code) => /[\p{L}\p{M}\p{N}\p{P}\p{S}\p{Co}]/u.test(String.fromCodePoint(code)));
  const number = (value: number) => value.toLocaleString(lang);
  const note = letters.length > MAX_LETTERS ? TEXT[lang].first.replace("{}", number(MAX_LETTERS)).replace("{}", number(letters.length)) : TEXT[lang].count.replace("{}", number(letters.length));
  const cells = letters.slice(0, MAX_LETTERS).map((code) => `<span title="U+${code.toString(16).toUpperCase().padStart(4, "0")}">${esc(String.fromCodePoint(code))}</span>`);
  // Without ranges: some files have letters that Fontsource's ranges leave out.
  const faces = names.map((subset) => fontFace(false, { id, subset, weight, style, family: "fp-letters" }));
  return `<style>${faces.join("")}</style><p class="ffont-note">${note}</p><div class="ffont-letters">${cells.join("")}</div>`;
};

/** One page of a kind's fonts. */
const renderFonts = async (kind: string, page: number, lang: Lang, nojs = false) => {
  const [list, kinds] = await Promise.all([loadList(), loadKinds()]);
  const fonts = fontsOf(kind, list, kinds);
  // Without latin-ext most have no ğ and ş; the list does not say which do.
  if (lang === "tr") fonts.sort((a, b) => Number(b.subsets.includes("latin-ext")) - Number(a.subsets.includes("latin-ext")));
  return { html: renderRows(fonts.slice((page - 1) * PAGE, page * PAGE), lang, nojs), pages: Math.ceil(fonts.length / PAGE) };
};

/** renderFonts() and a button for the next page. */
const renderMore = async (kind: string, page: number, lang: Lang) => {
  const { html, pages } = await renderFonts(kind, page, lang);
  return page < pages ? `${html}<button type="button" class="ffont-field" data-fp-page="${page + 1}">${TEXT[lang].more}</button>` : html;
};

const kindsByGroup = (lang: Lang) =>
  [...Map.groupBy(Object.entries(KINDS), ([, { group }]) => group)].map(([group, kinds]) => ({
    group: lang === "tr" ? GROUPS[group] : group,
    kinds: kinds.map(([id, { label }]) => ({ id, label: label[lang] })),
  }));

const renderOption = (value: string | number, label: string | number, selected: boolean) =>
  `<option value="${value}"${selected ? " selected" : ""}>${label}</option>`;

const renderSelect = (label: string, name: string, options: string[]) =>
  `<label class="ffont-field">${label} <select name="${name}">${options.join("")}</select></label>`;

const renderBrowse = async (kind: string, lang: Lang, note = "") => {
  const text = TEXT[lang];
  const options = kindsByGroup(lang).map(({ group, kinds }) => {
    const ofGroup = kinds.map(({ id, label }) => renderOption(id, label, id === kind));
    return `<optgroup label="${group}">${ofGroup.join("")}</optgroup>`;
  });
  return `<div class="ffont" data-lang="${lang}">${note}
<div class="ffont-controls">
${renderSelect(text.kind, "kind", options)}
<input type="text" class="ffont-field" name="text" placeholder="${text.ownText}" aria-label="${text.ownText}" autocomplete="off" spellcheck="false">
</div>
<div class="ffont-list">${await renderMore(kind, 1, lang)}</div>
</div>`;
};

/** Without JavaScript: a link for each kind, and degoog's own links to the pages. */
const renderPlain = async (kind: string, page: number, lang: Lang, note = "") => {
  const { html, pages } = await renderFonts(kind, page, lang, true);
  const links = kindsByGroup(lang).map(({ group, kinds }) => {
    const ofGroup = kinds.map(({ id, label }) => (id === kind ? `<b>${label}</b>` : `<a href="${searchUrl("!font " + id)}">${label}</a>`));
    return `<p class="ffont-kinds">${group}: ${ofGroup.join(" · ")}</p>`;
  });
  return { html: `<div class="ffont">${note}${links.join("")}${html}</div>`, totalPages: pages };
};

type Labels = (typeof TEXT)[Lang];

/** Bold and italic only where the font has them: a slanted or thickened copy is not the font. A slider says how much instead. */
const renderToggles = ({ weights, styles }: Font, reach: Reach | null, text: Labels) => {
  const has = { b: !reach && Math.max(...weights) > startOf(weights), i: !reach?.slant && styles.length > 1, u: true };
  const toggles = (["b", "i", "u"] as const).filter((tag) => has[tag]).map((tag) =>
    `<label class="degoog-checkbox-wrap ffont-field" title="${text[tag]}"><input type="checkbox" name="${tag}" aria-label="${text[tag]}"><${tag}>${tag.toUpperCase()}</${tag}></label>`);
  return `<div class="ffont-toggles">${toggles.join("")}</div>`;
};

const renderSlider = (label: string, name: string, unit: string, [min, max]: [number, number], value: number) =>
  `<label class="ffont-field ffont-slider" style="--fp:var(--fp-${name})" data-unit="${unit}">${label} <input type="range" name="--fp-${name}" min="${min}" max="${max}" value="${value}"></label>`;

/** The names of the weights, as Google Fonts and most fonts have them; the same in every language. */
const WEIGHTS: Readonly<Record<number, string | undefined>> = {
  100: "Thin", 200: "ExtraLight", 300: "Light", 400: "Regular", 500: "Medium", 600: "SemiBold", 700: "Bold", 800: "ExtraBold", 900: "Black",
};
const nameOfWeight = (weight: number) => [WEIGHTS[weight], weight].filter(Boolean).join(" ");

const renderWeight = (weights: number[], reach: Reach | null, text: Labels) => {
  const start = startOf(weights);
  if (reach) return renderSlider(text.weight, "weight", "", reach.weight, start);
  return weights.length > 1 ? renderSelect(text.weight, "--fp-weight", weights.map((weight) => renderOption(weight, nameOfWeight(weight), weight === start))) : "";
};

/** Upright, or as near as the font gets. */
const uprightOf = ([min, max]: [number, number]) => Math.min(Math.max(0, min), max);

const renderControls = (weights: number[], reach: Reach | null, text: Labels) => `<div class="ffont-controls ffont-columns">
${renderWeight(weights, reach, text)}
${reach?.slant ? renderSlider(text.i, "slant", "°", reach.slant, uprightOf(reach.slant)) : ""}
${renderSlider(text.size, "size", "px", [12, 96], 32)}
${renderSlider(text.spacing, "spacing", "%", [-10, 50], 0)}
${renderSlider(text.line, "line", "%", [80, 250], 130)}
</div>`;

/** The script waits for the download to be ready; a plain link could show Fontsource's "not yet" instead. */
const renderActions = (id: string, text: Labels) => `<div class="ffont-controls">
<button type="button" class="ffont-field" data-fp-copy data-done="${text.copied}">${text.copy}</button>
<a class="ffont-field ffont-download" href="${DOWNLOAD}/${id}" data-wait="${text.preparing}">${text.download}</a>
</div>`;

/** The browser gets a weight's files once its row shows. */
const renderWeights = (weights: number[], sample: string, text: Labels) => {
  if (weights.length < 2) return "";
  const rows = weights.map((weight) => `<div class="ffont-row"><span class="ffont-weight">${nameOfWeight(weight)}</span><div class="ffont-sample" style="font-family:var(--fp-family),sans-serif;font-style:var(--fp-style,normal);font-weight:${weight}">${sample}</div></div>`);
  return `<details class="ffont-more ffont-weights"><summary>${text.weights}</summary>${rows.join("")}</details>`;
};

/** The script asks for these when they open. */
const renderLater = (text: Labels) =>
  (["letters", "similar"] as const).map((part) => `<details class="ffont-more" data-fp-load="${part}"><summary>${text[part]}</summary><div></div></details>`).join("");

/** What the script and the styles need to know of a variable font. */
const reachAttributes = (id: string, start: number, reach: Reach | null) => {
  const look = `--fp-family:'fp-${id}';--fp-weight:${start}`;
  if (!reach) return ` style="${look}"`;
  if (!reach.slant) return ` data-axis="wght" style="${look}"`;
  return ` data-axis="slnt" style="${look};--fp-slant:${uprightOf(reach.slant)};--fp-style:oblique calc(var(--fp-slant) * 1deg)"`;
};

const renderFont = async (font: Font, lang: Lang, nojs = false) => {
  const reach = await reachOf(font);
  const { id, family, weights, defSubset, category, license, type } = font;
  const text = TEXT[lang];
  const sample = category === "icons" ? ICONS : (SAMPLES[defSubset] ?? text.sample);
  const [url, site] = type === "google" ? [`https://fonts.google.com/specimen/${encodeURIComponent(family).replaceAll("%20", "+")}`, "Google Fonts"] : [`https://fontsource.org/fonts/${id}`, "Fontsource"];
  const withScript = (html: string) => (nojs ? "" : html);
  return `<style>${nojs ? PLAIN_CSS : ""}${reach ? variableFaces(font, reach, nojs) : fontFaces(font, nojs)}</style>
<div class="ffont" data-font="${id}" data-lang="${lang}"${reachAttributes(id, startOf(weights), reach)}>
<div class="ffont-head">
<p class="ffont-name"${category === "icons" ? ' style="font-family:inherit"' : ""}>${esc(family)}</p>
${withScript(renderToggles(font, reach, text))}
</div>
<div class="ffont-text"${withScript(` contenteditable="plaintext-only" role="textbox" aria-multiline="true" aria-label="${text.ownText}" spellcheck="false"`)}>${sample}</div>
${withScript(`<p class="ffont-missing" role="status" data-one="${text.missing}" data-many="${text.missingMany}"></p>`)}
${withScript(renderControls(weights, reach, text))}
${withScript(renderActions(id, text))}
${renderWeights(weights, sample, text)}${withScript(renderLater(text))}
<p class="ffont-foot">${esc(category)} · ${esc(license)} · <a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${site} ↗</a> · <a href="${searchUrl("!font")}">${text.byKind}</a></p>
</div>`;
};

export const slot = {
  name: "ffont",
  description: "\"inter font\" shows the font on the page: type your own text, make it bold or italic, change its weight, size and spacing. !font lists fonts by kind, !font pixel one kind. From Google Fonts and Fontsource, no key.",
  position: "above-results",
  slotPositions: ["above-results", "above-sidebar"],
  supportsNojs: true,

  // degoog starts a slot only when it is on.
  init(ctx: InitCtx) {
    init(ctx);
    on = true;
  },

  // Called at every change in the settings, the switch included.
  configure({ disabled }: { disabled?: unknown }) {
    on = String(disabled) !== "true";
  },

  trigger: (query: string) => nameIn(query) !== null,

  async execute(query: string, { locale = "", nojs }: RunCtx = {}) {
    const name = nameIn(query);
    if (name === null || !plugin) return { html: "" };
    try {
      const font = await findFont(name);
      return { html: font ? await renderFont(font, langOf(locale), nojs) : "" };
    } catch (error) {
      console.warn("[ffont]", error);
      return { html: "" };
    }
  },
};

export const command = {
  name: "ffont",
  description: "Fonts by kind: !font opens the list, !font pixel one kind, !font inter one font. From Google Fonts and Fontsource, no key.",
  trigger: "font",
  aliases: ["fonts"],
  supportsNojs: true,
  init,

  // Hidden in the settings, where it would be a second ffont, but not in !help. degoog asks isConfigured for both lists;
  // only for the settings it reads this mark, right before it asks.
  get hideWhenUnconfigured() {
    forSettings = true;
    return true;
  },

  isConfigured() {
    const listed = on && !forSettings;
    forSettings = false;
    return Promise.resolve(listed);
  },

  async execute(args: string, { locale = "", nojs, page = 1 }: RunCtx = {}) {
    const lang = langOf(locale);
    const text = TEXT[lang];
    if (!on) return { title: text.title, html: `<p class="ffont-note">${text.off}</p>` };
    const name = nameIn(args) ?? args.trim();
    const kind = name ? kindNamed(name) : Object.keys(KINDS)[0];
    try {
      const font = kind ? null : await findFont(name);
      if (font) return { title: font.family, html: await renderFont(font, lang, nojs) };
      const note = kind ? "" : `<p class="ffont-note">${text.none.replace("{}", () => esc(name))}</p>`;
      const shown = kind ?? Object.keys(KINDS)[0];
      return { title: text.title, ...(nojs ? await renderPlain(shown, page, lang, note) : { html: await renderBrowse(shown, lang, note) }) };
    } catch (error) {
      console.warn("[ffont]", error);
      return { title: text.title, html: `<p class="ffont-note">${text.down}</p>` };
    }
  },
};

/** A part of a font's card that is asked for when it opens. */
const partOfCard = (path: string, render: (id: string, lang: Lang) => Promise<string | null>, type = "text/html") => ({
  method: "get",
  path,
  async handler(req: Request) {
    const { searchParams } = new URL(req.url);
    const [id, lang] = [searchParams.get("font") ?? "", langOf(searchParams.get("lang") ?? "")];
    if (!plugin || !/^[a-z0-9-]{1,80}$/.test(id)) return new Response(null, { status: 400 });
    const headers = { "Content-Type": `${type}; charset=utf-8` };
    try {
      const html = await render(id, lang);
      return new Response(html, { status: html === null ? 404 : 200, headers });
    } catch (error) {
      console.warn("[ffont]", error);
      return new Response(`<p class="ffont-note">${TEXT[lang].down}</p>`, { status: 503, headers });
    }
  },
});

export const routes = [
  partOfCard("/letters", renderLetters),
  partOfCard("/similar", renderSimilar),
  partOfCard("/coverage", renderCoverage, "application/json"),
  {
    // Fontsource packs a font when it is first asked for: 202 until then. degoog keeps the page from asking it.
    method: "get",
    path: "/packed",
    async handler(req: Request) {
      const id = new URL(req.url).searchParams.get("font") ?? "";
      if (!plugin || !/^[a-z0-9-]{1,80}$/.test(id)) return new Response(null, { status: 400 });
      try {
        const { status } = await plugin.fetch(`${DOWNLOAD}/${id}`, { method: "HEAD", signal: AbortSignal.timeout(TIMEOUT_MS) });
        return new Response(null, { status: status === 200 || status === 202 ? status : 502 });
      } catch (error) {
        console.warn("[ffont]", error);
        return new Response(null, { status: 502 });
      }
    },
  },
  {
    method: "get",
    path: "/browse",
    async handler(req: Request) {
      const { searchParams } = new URL(req.url);
      const [kind, page, lang] = [searchParams.get("kind") ?? "", searchParams.get("page") ?? "1", langOf(searchParams.get("lang") ?? "")];
      if (!plugin || !Object.hasOwn(KINDS, kind) || !/^[1-9]\d{0,2}$/.test(page)) return new Response(null, { status: 400 });
      const headers = { "Content-Type": "text/html; charset=utf-8" };
      try {
        return new Response(await renderMore(kind, Number(page), lang), { headers });
      } catch (error) {
        console.warn("[ffont]", error);
        return new Response(`<p class="ffont-note">${TEXT[lang].down}</p>`, { status: 503, headers });
      }
    },
  },
  {
    // degoog can forbid pages to load fonts from elsewhere, and this way the font's host does not see the visitor.
    method: "get",
    path: "/file",
    async handler(req: Request) {
      const { searchParams } = new URL(req.url);
      const [font, name] = [searchParams.get("font") ?? "", searchParams.get("name") ?? ""];
      if (!plugin || !/^[a-z0-9-]{1,80}$/.test(font) || !/^[a-z0-9-]{1,40}-(?:\d{1,4}|wght|slnt)-(?:normal|italic)$/.test(name)) return new Response(null, { status: 400 });
      try {
        const variable = /-(?:wght|slnt)-[a-z]+$/.test(name) ? ":vf" : "";
        const res = await plugin.fetch(`${CDN}/${font}${variable}@latest/${name}.woff2`, { signal: AbortSignal.timeout(FILE_TIMEOUT_MS) });
        if (!res.ok) return new Response(null, { status: res.status === 404 ? 404 : 502 });
        return new Response(res.body, { headers: { "Content-Type": "font/woff2", "Cache-Control": `public, max-age=${30 * DAY_S}` } });
      } catch (error) {
        console.warn("[ffont]", error);
        return new Response(null, { status: 502 });
      }
    },
  },
];
