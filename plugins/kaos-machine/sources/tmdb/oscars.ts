import type { HttpOptions } from "../../core/http.ts";
import { claimIds, entities, wikidata, type Claim } from "../../core/wikidata.ts";

// wbgetentities takes at most this many ids.
const BATCH = 50;

/**
 * How many Academy Awards Wikidata lists for this person. Only a named category counts ("Academy Award for Best
 * Actor"): some items also carry the bare "Academy Awards" for a win already listed, and honorary awards are apart.
 * Throws rather than count too few: Wikidata reports its own errors with status 200, without claims or entities.
 */
export const oscarWins = async (qid: string, options: HttpOptions & { timeoutMs: number }): Promise<number> => {
  const until = Date.now() + options.timeoutMs;
  const claims: Record<string, Claim[]> | undefined = (await wikidata({ action: "wbgetclaims", entity: qid, property: "P166" }, options))?.claims;
  if (!claims) throw new Error("Wikidata gave no claims");
  const awards = claimIds(claims.P166?.filter((claim) => claim.rank !== "deprecated"));
  const ids = [...new Set(awards)];
  const batches = Array.from({ length: Math.ceil(ids.length / BATCH) }, (_, i) => ids.slice(i * BATCH, (i + 1) * BATCH));
  // The names get only the time the claims left.
  const timeoutMs = until - Date.now();
  if (timeoutMs <= 0) throw new Error("no time left for the award names");
  const answers = await Promise.all(batches.map((batch) => entities(batch, { props: "labels", languages: "en" }, { ...options, timeoutMs })));
  if (answers.some((answer) => !Object.keys(answer).length)) throw new Error("Wikidata gave no award names");
  const items = Object.assign({}, ...answers);
  return awards.filter((id) => String(items[id]?.labels?.en?.value ?? "").startsWith("Academy Award for ")).length;
};
