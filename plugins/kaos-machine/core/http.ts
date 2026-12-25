import { sleep } from "./time.ts";
import type { Fetch } from "./types.ts";
import { VERSION } from "./version.ts";

// Wikimedia rate-limits (429) bare UAs; its policy wants a name/version plus a URL. lrc.red and MusicBrainz ask for
// a way to reach the client's maintainers: the project's issue tracker, so no installation sends anyone's personal contact.
export const USER_AGENT = `kaos-machine/${VERSION} (+https://github.com/CoffeemanHell/kao-sources/issues)`;

const HTTP_TIMEOUT_MS = 5 * 1000;

const MAX_BODY_BYTES = 2 * 1024 * 1024;

export const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`timed out after ${ms}ms`), { timedOut: true })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

/** Waits for an optional lookup only until `until` (epoch ms); a late one gives null. */
export const optional = <T>(task: Promise<T> | T, until: number): Promise<T | null> =>
  withTimeout(Promise.resolve(task), Math.max(0, until - Date.now())).catch(() => null);

export type HttpResponse = { status: number; ok: boolean; text: string };

export type HttpOptions = {
  fetcher?: Fetch | null;
  method?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxBytes?: number;
  body?: string;
};

const readResponse = async (response: Response, maxBytes: number, headOnly = false): Promise<HttpResponse> => {
  if (!response) throw new Error("empty response");
  if (headOnly) {
    await response.body?.cancel?.().catch(() => { });
    const status = Number(response.status) || 0;
    return { status, ok: status >= 200 && status < 300, text: "" };
  }
  const declared = Number(response.headers?.get?.("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new Error(`response too large (${declared} bytes)`);
  }
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > maxBytes) throw new Error(`response too large (${buffer.byteLength} bytes)`);
  const status = Number(response.status) || 0;
  return {
    status,
    ok: typeof response.ok === "boolean" ? response.ok : status >= 200 && status < 300,
    text: new TextDecoder().decode(buffer),
  };
};

/** A request given up while it waited in our own queue: it never reached the host. */
const queued = (message: string) => Object.assign(new Error(message), { queued: true });

/** Wikidata and Wikipedia throttle bursts: a search with six game cards would send them 20+ requests at once. */
const WIKIMEDIA_HOST = /(?:^|\.)(?:wikidata|wikipedia)\.org$/;
const WIKIMEDIA_MAX_ACTIVE = 4;
let wikimediaActive = 0;
const wikimediaWaiting: (() => void)[] = [];

const releaseWikimedia = () => {
  const next = wikimediaWaiting.shift();
  if (next) next();
  else wikimediaActive--;
};

/**
 * Takes a Wikimedia slot within `waitMs`, else rejects. The release hands the slot straight to the
 * next waiter, so the limit holds; a waiter that gave up has left the queue and is never handed one.
 */
const wikimediaSlot = (waitMs: number) =>
  new Promise<() => void>((resolve, reject) => {
    if (wikimediaActive < WIKIMEDIA_MAX_ACTIVE) {
      wikimediaActive++;
      resolve(releaseWikimedia);
      return;
    }
    const grant = () => {
      clearTimeout(timer);
      resolve(releaseWikimedia);
    };
    const timer = setTimeout(() => {
      wikimediaWaiting.splice(wikimediaWaiting.indexOf(grant), 1);
      reject(queued(`timed out after ${waitMs}ms`));
    }, waitMs);
    wikimediaWaiting.push(grant);
  });

const isWikimedia = (url: string) => WIKIMEDIA_HOST.test(URL.parse(url)?.hostname ?? "");

/**
 * MusicBrainz allows one request a second per IP and, past that, refuses every request from it. Turns are
 * handed out MUSICBRAINZ_GAP_MS apart; a turn further away than the request's timeout is refused at once, so
 * a search that gave up never spends one later. A 503 (over the rate, or MusicBrainz busy, which happens often)
 * stops all requests for MUSICBRAINZ_PAUSE_MS.
 */
export const MUSICBRAINZ_GAP_MS = 1100;
export const MUSICBRAINZ_PAUSE_MS = MUSICBRAINZ_GAP_MS;
const MUSICBRAINZ_HOST = /(?:^|\.)musicbrainz\.org$/;
let musicbrainzNext = 0;
let musicbrainzLastSent = 0;
let musicbrainzPausedUntil = 0;
let musicbrainzGap = MUSICBRAINZ_GAP_MS;
let musicbrainzPause = MUSICBRAINZ_PAUSE_MS;

/** Tests start with a free queue; tests of other things can shorten the gap and the pause. */
export const resetMusicbrainzGate = (gapMs = MUSICBRAINZ_GAP_MS, pauseMs = MUSICBRAINZ_PAUSE_MS) => {
  musicbrainzNext = 0;
  musicbrainzLastSent = 0;
  musicbrainzPausedUntil = 0;
  musicbrainzGap = gapMs;
  musicbrainzPause = pauseMs;
};

/** How long until MusicBrainz may be asked again after a 503. */
export const musicbrainzPauseLeft = () => Math.max(0, musicbrainzPausedUntil - Date.now());

const isMusicbrainz = (url: string) => MUSICBRAINZ_HOST.test(URL.parse(url)?.hostname ?? "");

const musicbrainzTurn = async (waitMs: number) => {
  const deadline = Date.now() + waitMs;
  const now = Date.now();
  if (musicbrainzPausedUntil > now) throw queued("musicbrainz paused after a 503");
  // The reservation refuses early a turn that would come after the timeout.
  const at = Math.max(now, musicbrainzNext);
  if (at - now > waitMs) throw queued("musicbrainz queue is full");
  musicbrainzNext = at + musicbrainzGap;
  if (at > now) await sleep(at - now);
  // Timers can wake together after a stall: the gap is checked against the last request actually sent.
  for (; ;) {
    const left = musicbrainzLastSent + musicbrainzGap - Date.now();
    // A 503 that came in while this request waited stops it too.
    if (musicbrainzPausedUntil > Date.now()) throw queued("musicbrainz paused after a 503");
    if (left <= 0) break;
    if (Date.now() + left > deadline) throw queued("musicbrainz queue is full");
    await sleep(left);
  }
  // A stall can wake this request after its timeout: it is not sent with no time left.
  if (Date.now() >= deadline) throw queued("musicbrainz queue is full");
  musicbrainzLastSent = Date.now();
};

/**
 * A host that failed BREAK_AFTER times in a row (no answer, or 5xx) is skipped for BREAK_MS: during an
 * outage a search does not wait out every timeout, and the host is not flooded. Any answer resets the count.
 */
const BREAK_AFTER = 3;
const BREAK_MS = 60 * 1000;
const hostFailures = new Map<string, { count: number; until: number }>();

/** Tests fail the same hosts on purpose, one test after another. */
export const forgetHostFailures = () => hostFailures.clear();

const hostOf = (url: string) => URL.parse(url)?.host ?? "";

const noteAnswer = (host: string, failed: boolean) => {
  if (!failed) {
    hostFailures.delete(host);
    return;
  }
  const count = (hostFailures.get(host)?.count ?? 0) + 1;
  hostFailures.set(host, { count, until: count >= BREAK_AFTER ? Date.now() + BREAK_MS : 0 });
};

/**
 * The transport's error by host and reason only: Bun puts the whole URL in `path`, others in the message, a URL can
 * carry an API key, and errors reach the debug log.
 */
const withoutUrl = (error: unknown, host: string) => {
  const { code, message, name } = (error ?? {}) as { code?: unknown; message?: unknown; name?: unknown };
  const text = String(message ?? error);
  const reason = text.includes(host) || text.includes("?") ? name : text;
  return new Error(`${host}: ${typeof code === "string" ? code : reason}`);
};

export const httpGet = async (url: string, options: HttpOptions = {}) => {
  const host = hostOf(url);
  const broken = hostFailures.get(host);
  if (broken && broken.until > Date.now()) throw new Error(`${host} skipped after ${broken.count} failures in a row`);
  try {
    const response = await sendRequest(url, options);
    // MusicBrainz answers 503 when busy, often and briefly: the queue waits it out, the host is not down.
    const busy = response.status === 503 && isMusicbrainz(url);
    if (busy) musicbrainzPausedUntil = Date.now() + musicbrainzPause;
    noteAnswer(host, response.status >= 500 && !busy);
    return response;
  } catch (error) {
    // Not the host's failure: a wait in our own Wikimedia or MusicBrainz queue, or a request cut too early.
    const { queued: waiting, cut } = (error ?? {}) as { queued?: boolean; cut?: boolean };
    if (!waiting && !cut) noteAnswer(host, true);
    throw waiting || cut ? error : withoutUrl(error, host);
  }
};

/** What a request keeps for the host after a wait in our own queue (half its timeout when that is less); past it, it is not sent. */
const ANSWER_MS = 1000;
/** A host that did not answer within less than this is slow at most, not down. */
const FAIR_MS = 2000;

const sendRequest = async (url: string, options: HttpOptions) => {
  const {
    fetcher,
    method = "GET",
    headers = {},
    timeoutMs = HTTP_TIMEOUT_MS,
    maxBytes = MAX_BODY_BYTES,
    body,
  } = options;
  const requestHeaders = { "User-Agent": USER_AGENT, ...headers };
  const send: Fetch = typeof fetcher === "function" ? fetcher : (input, init) => globalThis.fetch(input, init);
  // timeoutMs covers the wait for a slot too, all but the time the host then needs. The slot is given back when the
  // timeout fires: a fetch that ignores its abort signal cannot hold it.
  const deadline = Date.now() + timeoutMs;
  const waitMs = timeoutMs - Math.min(ANSWER_MS, timeoutMs / 2);
  if (isMusicbrainz(url)) await musicbrainzTurn(waitMs);
  const release = isWikimedia(url) ? await wikimediaSlot(waitMs) : null;
  const left = Math.max(1, deadline - Date.now());
  const signal = AbortSignal.timeout(left);
  try {
    return await withTimeout(
      (async () =>
        readResponse(
          await send(url, {
            method,
            headers: requestHeaders,
            ...(body === undefined ? {} : { body }),
            signal,
          }),
          maxBytes,
          method === "HEAD",
        ))(),
      left,
    );
  } catch (error) {
    // Our own timer, whichever of the two fired first; the host's own late error stays its error.
    const timedOut = signal.aborted || (error as { timedOut?: boolean } | null)?.timedOut;
    if (left < FAIR_MS && timedOut) throw Object.assign(new Error(`timed out after ${left}ms`), { cut: true });
    throw error;
  } finally {
    release?.();
  }
};

export const getJson = async (url: string, options: HttpOptions = {}): Promise<any> => {
  const response = await httpGet(url, {
    ...options,
    headers: { Accept: "application/json", ...options.headers },
  });
  if (response.status === 404) return null;
  // Host and status only: a URL can carry an API key (TMDB api_key), and errors reach the debug log.
  if (!response.ok) throw new Error(`${new URL(url).host} ${response.status}`);
  return JSON.parse(response.text);
};

/** Wikipedia's page summary (REST v1) for `page` on the `language` wiki; null when the page does not exist. */
export const wikipediaPageSummary = (language: string, page: string, options: HttpOptions = {}) =>
  getJson(`https://${language}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(page.replaceAll(" ", "_"))}`, options);
