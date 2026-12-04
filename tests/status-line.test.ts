import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createElement } from "react";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AnswerStatusLine } from "../components/open-order/AnswerStatusLine";
import { loadEditionFacts } from "../lib/edition-facts";
import { formatAiDebugSnapshot } from "../lib/open-order/format";
import { EMPTY_AI_DIAGNOSTICS } from "../lib/open-order/types";
import { deriveDisplayStatus } from "../lib/procedural-mechanisms";
import { describeStandingOrders } from "../lib/sources-edition-label";
import provenance from "../data/sources/standing-orders-2026.provenance.json";
import {
  FORBIDDEN_STATUS_WORDS,
  OUTAGE_NOTICE_SECTION,
  OUTAGE_OPTIONS_LINE,
  REVIEWED_SO_PACK,
  STATUS_LINE_CHECKSUM_MISMATCH,
  STATUS_LINE_CLIENT_FALLBACK,
  STATUS_LINE_EDITION_UNVERIFIED,
  STATUS_LINE_TEMPLATE,
  STATUS_TOOLTIPS,
  STATUS_WORDS,
  assertStatusVocabulary,
  buildStatusLine,
  parseStatusLine,
  statusLineFromEvents,
  type EditionFacts,
} from "../lib/open-order/status-line";

const PACK = "34b592454f44b03c69159aff140868c6c3c8b0b05faa91266676c21333533a80";
const E1_LINE = "Standing Orders 2026, in force 2 Oct 2026 · as at 29 Nov 2026 · corpus 34b59245 · does not cover later amendments or sessional orders · Status: supported";
const EF_OK: EditionFacts = { ok: true, edition: "2026", inForce: "2 Oct 2026", asAt: "29 Nov 2026", corpusId: "34b59245" };

function row(overrides: Record<string, unknown> = {}) {
  return {
    edition: "2026",
    source_checksum: PACK,
    metadata: { effectiveDate: "2026-10-02" },
    updated_at: "2026-11-28T19:50:00.000Z",
    ...overrides,
  };
}

function query(rows: unknown[]) {
  return async () => ({ rows });
}

test("E1 the edition line matches the reviewed pack", async () => {
  const facts = await loadEditionFacts({ query: query([row()]) });
  assert.deepEqual(facts, EF_OK);
  const line = buildStatusLine({ editionFacts: facts, displayStatus: "supported", srCited: false });
  assert.equal(line.text, E1_LINE);
  assert.equal(line.status, "supported");
  const packBytes = readFileSync(new URL("./fixtures/so-pack.json", import.meta.url));
  const pack = JSON.parse(packBytes.toString("utf8")) as { edition: string; officialEffectiveDate: string };
  assert.equal(pack.edition, "2026");
  assert.equal(pack.officialEffectiveDate, "2026-10-02");
  assert.equal(createHash("sha256").update(packBytes).digest("hex").startsWith("34b59245"), true);
  assertStatusVocabulary(line.text);
});

test("E1-neg an old pack, a failed query, a date disagreement and a missing load date are not verified", async () => {
  const old = await loadEditionFacts({
    query: query([row({ source_checksum: "34771e4a6102b996fc0a9cfc5d3663e06d32cd62395af7d00702a42e0b6eb100" })]),
  });
  const oldLine = buildStatusLine({ editionFacts: old, displayStatus: "supported", srCited: false });
  assert.equal(oldLine.text, "Standing Orders 2026 · corpus 34771e4a does not match the reviewed pack · does not cover later amendments or sessional orders · Status: not verified");
  assert.equal(oldLine.status, "not_verified");

  const failed = await loadEditionFacts({ query: () => Promise.reject(new Error("x")) });
  assert.equal(buildStatusLine({ editionFacts: failed, displayStatus: "supported", srCited: false }).text, STATUS_LINE_EDITION_UNVERIFIED.replace(" · Status: ", " · does not cover later amendments or sessional orders · Status: "));

  const disagreed = await loadEditionFacts({
    query: query([row({ metadata: { effectiveDate: "2026-10-03" } })]),
  });
  const disagreedLine = buildStatusLine({ editionFacts: disagreed, displayStatus: "supported", srCited: false });
  assert.equal(disagreedLine.status, "not_verified");
  assert.match(disagreedLine.text, /does not match the reviewed pack/);

  const { productionLoad: _ignored, ...withoutLoad } = provenance;
  const missing = await loadEditionFacts({ query: query([row()]), provenance: withoutLoad });
  assert.equal(buildStatusLine({ editionFacts: missing, displayStatus: "supported", srCited: false }).text, STATUS_LINE_EDITION_UNVERIFIED.replace(" · Status: ", " · does not cover later amendments or sessional orders · Status: "));
});

test("E1-warn a later database timestamp does not change the load date", async () => {
  const facts = await loadEditionFacts({
    query: query([row({ updated_at: "2026-11-30T03:00:00.000Z" })]),
  });
  assert.equal(facts.ok && facts.asAt, "29 Nov 2026");
  assert.equal(facts.ok && facts.warning, "load_date_differs_from_updated_at");
  const snapshot = formatAiDebugSnapshot({
    ...EMPTY_AI_DIAGNOSTICS,
    statusLine: buildStatusLine({ editionFacts: facts, displayStatus: "supported", srCited: false }),
    pipelineTrace: {
      schemaVersion: 2,
      requestId: "r",
      buildCommit: null,
      stageTimeline: [],
      editionWarning: facts.ok ? facts.warning : undefined,
    },
  });
  assert.match(snapshot, /as at 29 Nov 2026/);
  assert.match(snapshot, /load_date_differs_from_updated_at/);
});

test("E5 a missing or malformed status line fails closed", () => {
  for (const value of [undefined, { text: 1 }, { text: "x", status: "confirmed", tooltip: "y" }]) {
    const parsed = parseStatusLine(value);
    assert.equal(parsed.text, "does not cover later amendments or sessional orders · Status: not verified");
    assert.equal(parsed.status, "not_verified");
  }
});

test("E6 an error event leaves the status line unset", () => {
  assert.equal(statusLineFromEvents([{ event: "error", data: { message: "stopped" } }]), null);
  assert.equal(statusLineFromEvents([]), null);
  assert.equal(renderToStaticMarkup(createElement(AnswerStatusLine, { line: null })), "");
});

test("E7 status wording stays in one module and avoids forbidden words", () => {
  const strings = [
    STATUS_LINE_TEMPLATE,
    STATUS_LINE_EDITION_UNVERIFIED,
    STATUS_LINE_CHECKSUM_MISMATCH,
    STATUS_LINE_CLIENT_FALLBACK,
    OUTAGE_NOTICE_SECTION,
    ...Object.values(STATUS_TOOLTIPS),
    ...Object.values(STATUS_WORDS),
    E1_LINE,
  ];
  for (const value of strings) {
    for (const pattern of FORBIDDEN_STATUS_WORDS) assert.equal(pattern.test(value), false, value);
  }
  // The outage options line names the official texts, so it is scanned for placement only.
  const distinctive = [...strings, OUTAGE_OPTIONS_LINE].filter((value) => value.length > 24);
  const roots = ["app", "components", "hooks", "lib"];
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(entry.name) && !path.endsWith("lib/open-order/status-line.ts")) files.push(path);
    }
  };
  for (const root of roots) walk(root);
  for (const path of files) {
    const source = readFileSync(path, "utf8");
    for (const value of distinctive) assert.equal(source.includes(value), false, `${path} contains a status-line string`);
  }
});

test("E8 the status line is a chip plus one quiet edition line (visible text item 1)", () => {
  const line = buildStatusLine({ editionFacts: EF_OK, displayStatus: "supported", srCited: false });
  const html = renderToStaticMarkup(createElement(AnswerStatusLine, { line }));
  assert.equal((html.match(/<p\b/g) ?? []).length, 2);
  assert.match(html, /data-status="supported"/);
  assert.equal(/\stitle=/.test(html), false);
  assert.equal(/tooltip/i.test(html), false);
  assert.equal(html.includes(STATUS_TOOLTIPS.supported), false);
  assert.ok(html.includes(">Status: supported</strong>"));
  assert.ok(html.includes("<p class=\"aiAnswerStatusDetails\">Standing Orders 2026, in force 2 Oct 2026 · as at 29 Nov 2026 · does not cover later amendments or sessional orders</p>"));
  assert.equal(html.includes("corpus 34b59245"), false);
  assert.equal(html.includes('role="alert"'), false);
  assert.equal(html.includes("<aside"), false);
  assert.equal(html.includes("<dialog"), false);
});

test("E9 deriveDisplayStatus folds outages and missing facts to not verified", () => {
  const ok = { ok: true as const };
  const cases: Array<[Parameters<typeof deriveDisplayStatus>[0], string]> = [
    [{ answerState: "supported", fallbackCode: "none", uncertainty: [], editionFacts: ok }, "supported"],
    [{ answerState: "supported", fallbackCode: "none", uncertainty: [], editionFacts: ok, hierarchyCaps: ["sr_only_basis"] }, "partial"],
    [{ answerState: "partial", editionFacts: ok }, "partial"],
    [{ answerState: "not_answered", editionFacts: ok }, "not_verified"],
    [{ answerState: "supported", fallbackCode: "validation_unavailable", editionFacts: ok }, "not_verified"],
    [{ answerState: "supported", fallbackCode: "none", uncertainty: [{ facet: "adjudication unavailable" }], editionFacts: ok }, "not_verified"],
    [{ answerState: "supported", fallbackCode: "none", uncertainty: [], editionFacts: { ok: false } }, "not_verified"],
    [{ answerState: undefined, editionFacts: ok }, "not_verified"],
  ];
  for (const [input, expected] of cases) assert.equal(deriveDisplayStatus(input), expected);
});

test("E10 the sources label still names the reconciled pack", () => {
  assert.equal(describeStandingOrders("2026", REVIEWED_SO_PACK.sha256).label, "2026 (reconciled source checksum recorded)");
});
