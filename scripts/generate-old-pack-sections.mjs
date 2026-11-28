// Rebuild data/sources/standing-orders-2026-old-pack-sections.json from the pack pinned at c4d61f4.
// Offline. Reads git only. Does not connect to a database.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { OLD_PACK_GIT, OLD_PACK_SHA256, baselineFromPack, serialiseBaseline } from "./so-cutover-start-state.mjs";

const hash = (value) => createHash("sha256").update(value).digest("hex");
const shown = spawnSync("git", ["show", `${OLD_PACK_GIT}:tests/fixtures/so-pack.json`], { maxBuffer: 32 * 1024 * 1024 });
if (shown.status !== 0) throw new Error("Could not read the pinned old pack from git");
const raw = shown.stdout;
if (hash(raw) !== OLD_PACK_SHA256) throw new Error("Pinned old pack checksum mismatch");
const baseline = baselineFromPack(JSON.parse(raw.toString("utf8")), OLD_PACK_SHA256, OLD_PACK_GIT);
const body = serialiseBaseline(baseline);
const target = new URL("../data/sources/standing-orders-2026-old-pack-sections.json", import.meta.url);
writeFileSync(target, body);
process.stdout.write(`${hash(body)}\n`);
