/**
 * Offline grantee check. Reads a label from the local fixture pack, then the
 * vendored corpus. Prints only status, fires, and reason. No body text.
 *
 *   node --import tsx scripts/grantee-precision-check.ts --label "QX 1" --question "..."
 *
 * OPEN_ORDER_GRANTEE_PRECISION=1 enables the precision reading. Default is off.
 */
import { readFileSync } from "node:fs";
import { evaluateCandidateBody, granteePrecisionFromEnv } from "../lib/ai/grantee-precision";

type Row = { citation_label?: string; content?: string; sectionContent?: string };

function rows(file: URL): Map<string, string> {
  const parsed = JSON.parse(readFileSync(file, "utf8")) as { sections?: Row[] };
  const map = new Map<string, string>();
  for (const row of parsed.sections ?? []) {
    const label = String(row.citation_label ?? "").trim();
    const body = String(row.content ?? row.sectionContent ?? "");
    if (label && body) map.set(label, body);
  }
  return map;
}

function arg(name: string): string {
  const index = process.argv.indexOf(name);
  return index >= 0 ? String(process.argv[index + 1] ?? "") : "";
}

const fixtures = rows(new URL("../tests/fixtures/so-pack.json", import.meta.url));
const corpus = [...rows(new URL("../data/sources/standing-orders-2026-old-pack-sections.json", import.meta.url)).entries()]
  .map(([citationLabel, sectionContent]) => ({ citationLabel, sectionContent }));
const result = evaluateCandidateBody({
  label: arg("--label"),
  question: arg("--question"),
  fixtures,
  corpus,
  precision: granteePrecisionFromEnv(),
  askedBody: arg("--actor"),
});
process.stdout.write(`${JSON.stringify({ status: result.status, fires: result.fires, reason: result.reason })}\n`);
