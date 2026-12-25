import { debug } from "../../core/log.ts";
import { DAY_MS } from "../../core/time.ts";
import type { Store } from "../../core/types.ts";

export const MARKER_TTL_MS = 365 * DAY_MS;

/**
 * Follows degoog's "clear cache" for a store degoog does not know: a marker is kept in degoog's own cache, and a
 * missing marker means degoog was cleared since the last look, so `empty` runs. A missing marker before any was
 * seen is a fresh start (a restart), not a clear. When `empty` throws, the marker stays away and the next look
 * tries again. `ready` is waited for before every look.
 */
export const watchClears = (marker: Store, key: string, empty: () => Promise<unknown>, ready?: () => Promise<unknown>) => {
  let seen = false;
  // Clears handled so far: a write that saw another call handle one while it waited drops its answer.
  let clears = 0;

  const mark = async () => {
    seen = true;
    await marker.set(key, 1, MARKER_TTL_MS).catch(() => { });
  };

  /** true when this call found and handled a clear. */
  const follow = async (): Promise<boolean> => {
    await ready?.();
    if (await marker.get(key).catch(() => 1)) {
      seen = true;
      return false;
    }
    // Counted before any await: a write waiting on an older marker read sees the clear at once.
    const crossed = seen;
    seen = true;
    if (crossed) clears++;
    try {
      await empty();
    } catch (error) {
      debug("music cache: could not empty after a clear:", error);
      return crossed;
    }
    await mark();
    return crossed;
  };

  return {
    mark,
    follow,
    /**
     * Runs `store` unless a clear came since this write began: its answer is then from before the clear. The last
     * check and `store` share one step, so no other call's clear can come between them.
     */
    async write(store: () => unknown): Promise<void> {
      const before = clears;
      if ((await follow()) || clears !== before) return;
      await store();
    },
  };
};
