import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createElement } from "react";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AnswerStatusLine } from "../components/open-order/AnswerStatusLine";
import { loadEditionFacts } from "../lib/edition-facts";
import { formatAiDebugSnapshot } from "../lib/open-order/format";
import { EMPTY_AI_DIAGNOSTICS } from "../lib/open-order/types";
import provenance from "../data/sources/standing-orders-2026.provenance.json";
import {
  EDITION_CAVEAT,
  SR_SEGMENT,
  STATUS_LINE_TEMPLATE,
  buildStatusLine,
  parseStatusLine,
  statusLineDisplay,
  statusLineFromEvents,
  type DisplayStatus,
  type EditionFacts,
  type StatusLine,
} from "../lib/open-order/status-line";
import { EF_OK, QUOTE, answerDraft, askRoute, authority } from "./answer-route-harness";

// The caveat about later amendments and sessional orders stays on the status line in every
// edition-check state, in the one existing wording, and reaches every place the line is shown.

const CAVEAT = "does not cover later amendments or sessional orders";
const CAVEAT_SHA256 = "9a4a0d50daf57935457e0ea25555bc43fb0c410c2fdb552568dca82ff75eda34";
const PACK = "34b592454f44b03c69159aff140868c6c3c8b0b05faa91266676c21333533a80";
const STATUSES: DisplayStatus[] = ["supported", "partial", "not_verified"];

function row(overrides: Record<string, unknown> = {}) {
  return {
    edition: "2026",
    source_checksum: PACK,
    metadata: { effectiveDate: "2026-10-02" },
    updated_at: "2026-11-28T19:50:00.000Z",
    ...overrides,
  };
}

const query = (rows: unknown[]) => async () => ({ rows });

/** The line text, the rendered card, the client parse of the done event, and the debug copy all carry the caveat once. */
function assertCarried(line: StatusLine, label: string) {
  assert.equal(line.text.split(CAVEAT).length, 2, `${label}: line text`);
  if (line.text.includes(SR_SEGMENT)) assert.ok(line.text.indexOf(CAVEAT) < line.text.indexOf(SR_SEGMENT), `${label}: caveat before the SR clause`);
  assert.ok(statusLineDisplay(line).details.includes(CAVEAT), `${label}: displayed edition line`);
  const html = renderToStaticMarkup(createElement(AnswerStatusLine, { line }));
  assert.equal(html.split(CAVEAT).length, 2, `${label}: rendered card`);
  const parsed = statusLineFromEvents([{ event: "done", data: JSON.parse(JSON.stringify({ statusLine: line })) }]);
  assert.ok(parsed, label);
  assert.equal(parsed.text, line.text, `${label}: client parse keeps the line`);
  const copy = formatAiDebugSnapshot({ ...EMPTY_AI_DIAGNOSTICS, statusLine: parsed });
  assert.ok(copy.includes(`STATUS LINE\n-----------\n${line.text}`), `${label}: debug copy`);
}

function assertAllShapes(facts: EditionFacts, label: string) {
  for (const displayStatus of STATUSES) {
    for (const srCited of [false, true]) {
      const line = buildStatusLine({ editionFacts: facts, displayStatus, srCited, unansweredPart: true });
      assertCarried(line, `${label} ${displayStatus} sr=${srCited}`);
    }
  }
}

test("edition caveat: the string is byte-exact and is the one in the edition line template", () => {
  const bytes = Buffer.from(EDITION_CAVEAT, "utf8");
  assert.equal(EDITION_CAVEAT, CAVEAT);
  assert.equal(bytes.length, 51);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), CAVEAT_SHA256);
  assert.ok(STATUS_LINE_TEMPLATE.includes(` · ${EDITION_CAVEAT}{srSegment} · Status: {status}`));
});

test("edition caveat: check passed", async () => {
  const facts = await loadEditionFacts({ query: query([row()]) });
  assert.equal(facts.ok, true);
  assertAllShapes(facts, "passed");
});

test("edition caveat: check passed with a load-date warning", async () => {
  const facts = await loadEditionFacts({ query: query([row({ updated_at: "2026-11-30T03:00:00.000Z" })]) });
  assert.equal(facts.ok && facts.warning, "load_date_differs_from_updated_at");
  assertAllShapes(facts, "passed-warning");
});

test("edition caveat: check failed on a checksum or date mismatch", async () => {
  const old = await loadEditionFacts({
    query: query([row({ source_checksum: "34771e4a6102b996fc0a9cfc5d3663e06d32cd62395af7d00702a42e0b6eb100" })]),
  });
  assert.equal(!old.ok && old.reason, "checksum_mismatch");
  assertAllShapes(old, "checksum");
  const dated = await loadEditionFacts({ query: query([row({ metadata: { effectiveDate: "2026-10-03" } })]) });
  assert.equal(!dated.ok && dated.reason, "checksum_mismatch");
  assertAllShapes(dated, "date");
});

test("edition caveat: check unavailable because the query failed", async () => {
  const facts = await loadEditionFacts({ query: () => Promise.reject(new Error("x")) });
  assert.equal(!facts.ok && facts.reason, "query_failed");
  assertAllShapes(facts, "query_failed");
});

test("edition caveat: edition unknown because there is no document row", async () => {
  const facts = await loadEditionFacts({ query: query([]) });
  assert.equal(!facts.ok && facts.reason, "no_row");
  assertAllShapes(facts, "no_row");
});

test("edition caveat: edition unknown because the edition field is empty", async () => {
  const facts = await loadEditionFacts({ query: query([row({ edition: "" })]) });
  assert.equal(!facts.ok && facts.reason, "edition_missing");
  assertAllShapes(facts, "edition_missing");
});

test("edition caveat: edition unknown because the load date is missing", async () => {
  const { productionLoad: _ignored, ...withoutLoad } = provenance;
  void _ignored;
  const facts = await loadEditionFacts({ query: query([row()]), provenance: withoutLoad });
  assert.equal(!facts.ok && facts.reason, "load_date_missing");
  assertAllShapes(facts, "load_date_missing");
});

test("edition caveat: status line missing or malformed on the client (check state unknown)", () => {
  for (const value of [undefined, null, { text: 1 }, { text: "x", status: "confirmed", tooltip: "y" }]) {
    const line = parseStatusLine(value);
    assert.equal(line.status, "not_verified");
    assertCarried(line, `fallback ${JSON.stringify(value)}`);
  }
  const done = statusLineFromEvents([{ event: "done", data: {} }]);
  assert.ok(done);
  assertCarried(done, "done event without a status line");
});

test("edition caveat: the route done event carries it in every edition-check state", async () => {
  const draft = answerDraft([
    ["Bottom line:", [`${QUOTE} [SO 1]`]],
    ["What this means:", [`${QUOTE} [SO 1]`]],
  ]);
  const states: EditionFacts[] = [
    EF_OK,
    { ok: true, edition: "2026", inForce: "2 Oct 2026", asAt: "29 Nov 2026", corpusId: "34b59245", warning: "load_date_differs_from_updated_at" },
    { ok: false, reason: "checksum_mismatch", edition: "2026", corpusId: "34771e4a" },
    { ok: false, reason: "query_failed" },
    { ok: false, reason: "no_row" },
    { ok: false, reason: "edition_missing" },
    { ok: false, reason: "load_date_missing", edition: "2026", corpusId: "34b59245" },
  ];
  for (const facts of states) {
    const { done } = await askRoute({ draft, authorities: [authority("SO 1", "s1")], facts });
    assertCarried(done.statusLine as StatusLine, `route ${facts.ok ? "ok" : facts.reason}`);
  }
});
