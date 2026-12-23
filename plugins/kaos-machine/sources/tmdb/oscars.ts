import type { HttpOptions } from "../../core/http.ts";
import { claimIds, entities, isQid, wikidata, type Claim } from "../../core/wikidata.ts";

// wbgetentities takes at most this many ids.
const BATCH = 50;

/**
 * How many Academy Awards Wikidata lists for this person. Only a named category counts ("Academy Award for Best
 * Actor"): some items also carry the bare "Academy Awards" for a win already listed, and honorary awards are apart.
 */
export const oscarWins = async (qid: unknown, options: HttpOptions): Promise<number> => {
  if (!isQid(qid)) return 0;
  const claims: Claim[] = (await wikidata({ action: "wbgetclaims", entity: qid, property: "P166" }, options))?.claims?.P166 ?? [];
  const awards = claimIds(claims.filter((claim) => claim.rank !== "deprecated"));
  const ids = [...new Set(awards)];
  const batches = Array.from({ length: Math.ceil(ids.length / BATCH) }, (_, i) => ids.slice(i * BATCH, (i + 1) * BATCH));
  const items = Object.assign({}, ...(await Promise.all(batches.map((batch) => entities(batch, { props: "labels", languages: "en" }, options)))));
  return awards.filter((id) => String(items[id]?.labels?.en?.value ?? "").startsWith("Academy Award for ")).length;
};
