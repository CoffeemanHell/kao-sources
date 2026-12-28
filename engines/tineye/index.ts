type SearchImage = { bytes: Uint8Array<ArrayBuffer>; mime: string };
type EngineContext = {
  fetch: (
    url: string,
    init: { method: string; headers: Record<string, string>; body: Uint8Array<ArrayBuffer> },
  ) => Promise<Response>;
  image?: SearchImage;
  sentinel: (response: Response, engine: string) => void;
  engineError: (status: string, message: string, opts: { engine: string }) => Error;
  pagination?: (info: { total: number }) => void;
};
type Match = {
  /** TinEye's own thumbnail of the picture. */
  image_url: string;
  domain: string;
  width: number;
  height: number;
  format: string;
  first_crawl_date: string | null;
  /** `backlink` is the page, `url` the picture on it. */
  backlinks: { url: string; backlink: string }[];
};
type Answer = { page: number; total_pages: number; matches?: Match[] };

const NAME = "TinEye";
// The website's own endpoint, not the paid API: it can change without notice.
const SEARCH = "https://tineye.com/api/v1/result_json/";

const isWeb = (url: unknown): url is string => typeof url === "string" && /^https?:\/\//i.test(url);

export default {
  name: NAME,
  settingsSchema: [
    {
      key: "privacy",
      label: "Where the image goes",
      type: "info",
      description:
        "This engine uploads every image searched with it to TinEye, a third party. TinEye sees this server's IP address, not the visitor's. It uses the website's own endpoint, which TinEye's robots.txt closes to bots, so TinEye may block a busy server.",
    },
  ],

  async executeSearch(_query: string, page: number, _timeFilter: unknown, context: EngineContext) {
    const { image } = context;
    if (!image) return [];

    const form = new FormData();
    form.append("image", new Blob([image.bytes], { type: image.mime }), "image");
    const upload = new Response(form);
    const res = await context.fetch(`${SEARCH}?sort=score&order=desc&page=${page}`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": upload.headers.get("content-type")!,
        "User-Agent": "degoog",
      },
      body: new Uint8Array(await upload.arrayBuffer()),
    });
    if (res.status === 422) throw context.engineError("parse_error", `${NAME} could not read the image`, { engine: NAME });
    context.sentinel(res, NAME);

    const answer = (await res.json().catch(() => null)) as Answer | null;
    if (!Array.isArray(answer?.matches)) {
      throw context.engineError("parse_error", `${NAME} changed its answer`, { engine: NAME });
    }
    context.pagination?.({ total: answer.total_pages });
    // Past the end TinEye repeats its last page.
    if (answer.page !== page) return [];

    return answer.matches.flatMap((match) => {
      const link = match.backlinks?.find(({ backlink }) => isWeb(backlink));
      if (!link || !isWeb(match.image_url)) return [];
      return {
        title: match.domain,
        url: link.backlink,
        snippet: [`${match.width}×${match.height}`, match.format?.trim(), match.first_crawl_date].filter(Boolean).join(" · "),
        source: NAME,
        thumbnail: match.image_url,
        imageUrl: isWeb(link.url) ? link.url : undefined,
      };
    });
  },
};

export const type = "images";
export const input = "image";
export const description = "Finds the pages that use a picture, also when it was resized, cropped or edited. No key needed.";
