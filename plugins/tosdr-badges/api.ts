/** Any fetch: degoog's own (it follows the outgoing proxy settings), the global one, or a test fake. */
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
export type Get = (path: string, maxWaitMs?: number) => Promise<any>;

const HOST = "api.tosdr.org";
const USER_AGENT = "tosdr-badges (+https://github.com/CoffeemanHell/kao-sources/issues)";
const TIMEOUT_MS = 8000;
// ToS;DR answers five requests in ten seconds, then 429.
const BURST = 5;
export const GAP_MS = 2100;

/**
 * JSON from ToS;DR, at most five requests in five gaps. One that would wait longer than `maxWaitMs` is refused and takes
 * no turn; one without a limit (a page of the list) also keeps a gap to the last, so a click among them finds a turn soon.
 */
export const createApi = (fetcher: Fetch, gapMs = GAP_MS): Get => {
  /** When the last five were sent or will be, oldest first. */
  let turns = new Array<number>(BURST).fill(0);
  return async (path, maxWaitMs = Infinity) => {
    const now = Date.now();
    const turn = Math.max(now, turns[0] + BURST * gapMs, turns[BURST - 1] + (maxWaitMs === Infinity ? gapMs : 0));
    const wait = turn - now;
    if (wait > maxWaitMs) throw new Error(`${HOST} busy`);
    turns = [...turns.slice(1), turn];
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    const response = await fetcher(`https://${HOST}${path}`, {
      headers: { Accept: "application/json", "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`${HOST} ${response.status}`);
    return response.json();
  };
};
