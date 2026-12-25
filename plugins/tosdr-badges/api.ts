/** Any fetch: degoog's own (it follows the outgoing proxy settings), the global one, or a test fake. */
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
export type Get = (path: string, maxWaitMs?: number) => Promise<any>;

const HOST = "api.tosdr.org";
const USER_AGENT = "tosdr-badges (+https://github.com/CoffeemanHell/kao-sources/issues)";
const TIMEOUT_MS = 8000;
// ToS;DR answers five requests in ten seconds, then 429.
export const GAP_MS = 2100;

/** JSON from ToS;DR, one request every `gapMs`; one that would wait longer than `maxWaitMs` is refused and takes no turn. */
export const createApi = (fetcher: Fetch, gapMs = GAP_MS): Get => {
  let next = 0;
  return async (path, maxWaitMs = Infinity) => {
    const wait = Math.max(0, next - Date.now());
    if (wait > maxWaitMs) throw new Error(`${HOST} busy`);
    next = Date.now() + wait + gapMs;
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    const response = await fetcher(`https://${HOST}${path}`, {
      headers: { Accept: "application/json", "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`${HOST} ${response.status}`);
    return response.json();
  };
};
