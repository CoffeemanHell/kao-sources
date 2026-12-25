// Run: bun run test:live  (two requests to the real ToS;DR API: one page of its list, one service)
import assert from "node:assert/strict";
import { createApi } from "../plugins/ToS;DR-Badges/tosdr-badges/api.ts";
import { toDetails } from "../plugins/ToS;DR-Badges/tosdr-badges/details.ts";
import { toIndex } from "../plugins/ToS;DR-Badges/tosdr-badges/list.ts";

const get = createApi(fetch);

const { services, page } = await get("/service/v3?page=1");
assert.ok(page.end > 1, "the number of pages");
const sites = [...toIndex(services).values()];
assert.ok(sites.length > services.length / 2, "most services have a host");
assert.ok(sites.some((site) => site.grade !== null), "some have a grade");
assert.equal(typeof services[0].is_comprehensively_reviewed, "boolean");
assert.equal(typeof services[0].updated_at, "string");

const { points, counts } = toDetails(await get("/service/v3?id=194&lang=de"));
assert.equal(points.length, 5, "Reddit has more points than a card shows");
assert.ok(points.every(({ title }) => title));
assert.ok(counts.bad > 0 && counts.good > 0);

console.log("tosdr selftest: ok");
