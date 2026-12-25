import { join } from "node:path";
import { createApi, type Fetch, GAP_MS, type Get } from "./api.ts";
import { renderCard } from "./card.ts";
import { type Details, toDetails } from "./details.ts";
import { createList, type Rated, type Site } from "./list.ts";
import { label, type Lang, pickLanguage } from "./text.ts";

type Cache = { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<unknown> };
type InitCtx = { dir: string; fetch?: Fetch; useCache: (namespace: string, ttlMs: number) => Cache };

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_HOSTS = 200;
// A click behind the list's download waits a turn or two for its own; past this the card comes without details.
const MAX_WAIT_MS = 6000;

let view: "badge" | "icon" = "badge";
let plugin: { get: Get; list: ReturnType<typeof createList>; cache: Cache } | null = null;

const isRated = (site: Site | null | undefined): site is Rated => site?.grade != null;

/** What ToS;DR says about a service, asked once a day per language; null when it does not answer. */
const detailsOf = async (id: number, lang: Lang): Promise<Details | null> => {
  const { get, cache } = plugin!;
  const key = `${lang}:${id}`;
  try {
    const known = await cache.get(key);
    // degoog's cache answers null for what it does not have.
    if (known != null) return known as Details;
    const details = toDetails(await get(`/service/v3?id=${id}&lang=${lang}`, MAX_WAIT_MS));
    await cache.set(key, details);
    return details;
  } catch (error) {
    console.warn(`[tosdr-badges] no details for service ${id}:`, error);
    return null;
  }
};

/** Leaves every search as it is: it is here so degoog loads the plugin's script and lists it under Plugins. */
export const interceptor = {
  isClientExposed: false,
  name: "ToS;DR badges",
  description: "Shows a site's ToS;DR grade (A-E) next to search results; click it for the most important points of its terms.",

  settingsSchema: [
    {
      key: "view",
      label: "Where to show the grade",
      type: "select",
      options: ["badge", "icon"],
      optionLabels: ["Badge at the right edge", "Behind the site's icon"],
      default: "badge",
      description: "Behind the icon nothing is added to the results: point at a site's icon, or tap it, to open the card.",
    },
  ],

  configure(settings: Record<string, unknown>) {
    view = settings.view === "icon" ? "icon" : "badge";
  },

  async init(ctx: InitCtx, gapMs = GAP_MS) {
    const get = createApi(ctx.fetch ?? ((url, init) => fetch(url, init)), gapMs);
    // Beside degoog's plugins folder, which is replaced on every update.
    const list = createList({ get, file: join(ctx.dir, "../../cache/tosdr-badges/list.json") });
    await list.load();
    plugin = { get, list, cache: ctx.useCache("ext:tosdr-badges:details", DAY_MS) };
    void list.refreshIfStale();
  },

  async intercept(query: string) {
    return { query };
  },
};

export const routes = [
  {
    method: "get",
    path: "/view",
    handler: async () => new Response(view, { headers: { "Cache-Control": "no-store" } }),
  },
  {
    // Hosts as plain text, one a line: a web application firewall can take a long JSON list for an attack.
    method: "post",
    path: "/grades",
    async handler(req: Request) {
      const lang = pickLanguage(req.headers.get("accept-language"));
      const hosts = (await req.text()).split("\n", MAX_HOSTS);
      void plugin?.list.refreshIfStale();
      const found = hosts.flatMap((host) => {
        const site = plugin?.list.find(host);
        return isRated(site) ? [[host, { id: site.id, grade: site.grade, label: label(site, lang) }]] : [];
      });
      return Response.json(Object.fromEntries(found));
    },
  },
  {
    method: "get",
    path: "/card",
    rateLimit: true,
    async handler(req: Request) {
      const site = plugin?.list.byId(Number(new URL(req.url).searchParams.get("id")));
      if (!isRated(site)) return new Response(null, { status: 404 });
      const lang = pickLanguage(req.headers.get("accept-language"));
      return new Response(renderCard(site, await detailsOf(site.id, lang), lang), {
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
      });
    },
  },
];
