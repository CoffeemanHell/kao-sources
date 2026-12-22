import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach } from "bun:test";
import { useStoreFolder } from "../plugins/kaos-machine/core/disk-store.ts";
import { forgetHostFailures } from "../plugins/kaos-machine/core/http.ts";

useStoreFolder(join(mkdtempSync(join(tmpdir(), "degoog-media-test-")), "cache", "media"));

// Each test starts with no host marked as down.
beforeEach(forgetHostFailures);

// Music answers almost any query; tests of the other sources keep it off unless they turn it on (music.test.mjs
// tests the source itself).
const { slot } = await import("../plugins/kaos-machine/index.ts");
const configure = slot.configure.bind(slot);
slot.configure = (settings) => configure({ showMusic: "false", ...settings });
