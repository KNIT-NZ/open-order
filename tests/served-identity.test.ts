// Served answers are unchanged from main. For every served case, each event except diagnostics and done is
// byte-identical (masked request id and timing only) to the stream main 924aaaad sent, the done payload is
// identical apart from its cite-target monitor, and the diagnostics payload is identical. Two changes are
// intended: the diagnostics event now waits for the served or withheld decision, so it comes just before the
// answer text event; and the cite-target monitor names only units that were served, with the label of any
// other unit null in place. Offline; synthetic labels and frozen in-repo fixtures.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { CiteTargetMonitor } from "../lib/ai/cite-target";
import { browserCiteTargetMonitor } from "../lib/open-order/withheld-payload";
import { captureServed, SERVED_HARNESS, SERVED_ROWS, type ServedCase } from "./served-identity-capture";
import { L2_STRIDE, questions, stride } from "./headD/identity-capture";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/served-identity-main.json", import.meta.url), "utf8")) as {
  base: string;
  cases: ServedCase[];
};

test("the served fixture was captured from main and covers every served row of the identity harness", () => {
  assert.equal(fixture.base, "924aaaad8e63b72753a9f99452e3fbcf87f286d5");
  assert.equal(fixture.cases.length, SERVED_ROWS.length * 2 + SERVED_HARNESS.length);
  for (const item of fixture.cases) assert.equal(item.abstained, false, `${item.id} was served on main`);
  // None of these rows is in the stride the headD manifest pins, so this check adds coverage.
  const pinned = new Set(stride(questions(), L2_STRIDE).map((row) => row.id));
  for (const id of SERVED_ROWS) assert.equal(pinned.has(id), false, `${id} is outside the headD manifest stride`);
  assert.ok(fixture.cases.some((item) => item.citeTarget !== null), "one case carries a cite-target monitor");
});

test("served content is byte-identical to main apart from the diagnostics position and unserved cite-target labels", async () => {
  const cases = await captureServed();
  assert.deepEqual(cases.map((item) => item.id), fixture.cases.map((item) => item.id));
  for (const [index, item] of cases.entries()) {
    const main = fixture.cases[index];
    assert.equal(item.abstained, false, `${item.id} is served`);
    const { diagnosticsIndex, citeTarget, ...content } = item;
    const { diagnosticsIndex: mainDiagnosticsIndex, citeTarget: mainCiteTarget, ...mainContent } = main;
    assert.deepEqual(content, mainContent, `${item.id}: served content equals main`);
    // The diagnostics event now waits for the decision: it comes just before the answer text event.
    assert.equal(diagnosticsIndex, item.events.indexOf("answer_delta"), `${item.id}: diagnostics just before answer_delta`);
    assert.ok(mainDiagnosticsIndex >= 0 && mainDiagnosticsIndex <= diagnosticsIndex, `${item.id}: main sent diagnostics no later`);
    // The monitor main sent, with the label of every unit that was not served null in place.
    const expected = mainCiteTarget === null ? null : JSON.parse(JSON.stringify(browserCiteTargetMonitor(mainCiteTarget as CiteTargetMonitor, true)));
    assert.deepEqual(citeTarget, expected, `${item.id}: cite-target monitor`);
  }
});
