// Rebuild data/sources/standing-orders-2026-old-pack-sections.json from the pack pinned at c4d61f4.
// Offline. Reads git only. Does not connect to a database.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { OLD_PACK_GIT, OLD_PACK_SHA256, baselineFromPack, loaderDocument, serialiseBaseline } from "./so-cutover-start-state.mjs";

const hash = (value) => createHash("sha256").update(value).digest("hex");
function gitShow(path) {
  const shown = spawnSync("git", ["show", `${OLD_PACK_GIT}:${path}`], { maxBuffer: 32 * 1024 * 1024 });
  if (shown.status !== 0) throw new Error(`Could not read ${path} from the pinned old pack`);
  return shown.stdout;
}
const raw = gitShow("tests/fixtures/so-pack.json");
if (hash(raw) !== OLD_PACK_SHA256) throw new Error("Pinned old pack checksum mismatch");
const pack = JSON.parse(raw.toString("utf8"));
const provenance = JSON.parse(gitShow("data/sources/standing-orders-2026.provenance.json").toString("utf8"));
const baseline = baselineFromPack(pack, OLD_PACK_SHA256, OLD_PACK_GIT, loaderDocument(provenance, pack.officialEffectiveDate));
const body = serialiseBaseline(baseline);
writeFileSync(new URL("../data/sources/standing-orders-2026-old-pack-sections.json", import.meta.url), body);
process.stdout.write(`${hash(body)}\n`);
