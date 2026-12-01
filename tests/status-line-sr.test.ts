import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import {
  FORBIDDEN_STATUS_WORDS,
  SR_SEGMENT,
  STATUS_LINE_EDITION_UNVERIFIED,
  assertStatusVocabulary,
  buildStatusLine,
  type StatusLine,
} from "../lib/open-order/status-line";
import { EF_OK, QUOTE, answerDraft, askRoute, authority } from "./answer-route-harness";

// The wording is pinned by digest because the strings may live only in status-line.ts.
test("approved wording: SR_SEGMENT value is byte-exact", () => {
  const bytes = Buffer.from(SR_SEGMENT, "utf8");
  assert.equal(bytes.length, 81);
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    "f7ef396e551a6e6b98e411fe82a33959a940010280a03845792bdfe5c26ee250",
  );
});

test("SR clause avoids forbidden words and stays in one module", () => {
  for (const pattern of FORBIDDEN_STATUS_WORDS) assert.equal(pattern.test(SR_SEGMENT), false);
  assert.doesNotThrow(() => assertStatusVocabulary(SR_SEGMENT));
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(entry.name) && !path.endsWith("lib/open-order/status-line.ts")) files.push(path);
    }
  };
  for (const root of ["app", "components", "hooks", "lib"]) walk(root);
  const distinctive = SR_SEGMENT.trim();
  for (const path of files) {
    assert.equal(readFileSync(path, "utf8").includes(distinctive), false, `${path} contains the SR clause`);
  }
});

test("SR clause shows on the edition-ok line only, and only when srCited", () => {
  const on = buildStatusLine({ editionFacts: EF_OK, displayStatus: "supported", srCited: true });
  assert.equal(
    on.text,
    `Standing Orders 2026, in force 2 Oct 2026 · as at 29 Nov 2026 · corpus 34b59245 · does not cover later amendments or sessional orders${SR_SEGMENT} · Status: supported`,
  );
  const off = buildStatusLine({ editionFacts: EF_OK, displayStatus: "supported", srCited: false });
  assert.equal(off.text.includes(SR_SEGMENT), false);
  assert.equal(buildStatusLine({ editionFacts: EF_OK, displayStatus: "partial" }).text.includes(SR_SEGMENT), false);
  const unverified = buildStatusLine({ editionFacts: { ok: false, reason: "query_failed" }, displayStatus: "supported", srCited: true });
  assert.equal(unverified.text, STATUS_LINE_EDITION_UNVERIFIED);
  const mismatch = buildStatusLine({
    editionFacts: { ok: false, reason: "checksum_mismatch", edition: "2026", corpusId: "34771e4a" },
    displayStatus: "supported", srCited: true,
  });
  assert.equal(mismatch.text.includes(SR_SEGMENT), false);
});

const SO = authority("SO 1", "s1");
const SR = authority("49/5", "r1", "speakers_rulings");
const CITES_SR = answerDraft([
  ["Bottom line:", [`${QUOTE} [SO 1]`]],
  ["What this means:", [`${QUOTE} [49/5]`]],
]);
const SO_ONLY = answerDraft([
  ["Bottom line:", [`${QUOTE} [SO 1]`]],
  ["What this means:", [`${QUOTE} [SO 1]`]],
]);

function srState(done: Record<string, unknown>) {
  const line = done.statusLine as StatusLine;
  const listed = (done.authorities as Array<{ documentCorpus?: string; unconfirmed?: boolean }>)
    .filter((item) => item.documentCorpus === "speakers_rulings");
  return { line, listed, shown: line.text.includes(SR_SEGMENT) };
}

test("SR cited and confirmed: the clause shows", async () => {
  const { done } = await askRoute({ draft: CITES_SR, authorities: [SO, SR] });
  const { line, listed, shown } = srState(done);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].unconfirmed, false);
  assert.equal(shown, true);
  assert.equal(line.text.endsWith(`sessional orders${SR_SEGMENT} · Status: supported`), true);
});

test("SR cited and unconfirmed: the clause shows", async () => {
  const { done } = await askRoute({ draft: CITES_SR, authorities: [SO, SR], incident: true, adjudicator: "throw" });
  const { line, listed, shown } = srState(done);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].unconfirmed, true);
  assert.equal(shown, true);
  assert.equal(line.status, "not_verified");
});

test("SR in the pack but not cited: no clause", async () => {
  const { done } = await askRoute({ draft: SO_ONLY, authorities: [SO, SR] });
  const { listed, shown } = srState(done);
  assert.equal(listed.length, 0);
  assert.equal(shown, false);
});

test("fallback with no SR in the final list: no clause, even when its text names one", async () => {
  const { done } = await askRoute({ draft: CITES_SR, authorities: [SO, SR], incident: true, adjudicator: "throw", validator: "throw" });
  const { listed, shown } = srState(done);
  assert.equal(done.fallbackCode, "validation_unavailable");
  assert.equal(String(done.answerText).includes("[49/5]"), true);
  assert.equal(listed.length, 0);
  assert.equal(shown, false);
});
