// Offline serving counts from synthetic drafts. No provider call.
import assert from "node:assert/strict";
import test from "node:test";
import { renderOfflineServingReport, runOfflineServingReport } from "../scripts/offline-serving-harness";

test("offline serving counts stays on stubs and reports three answer forms", async () => {
  const report = await runOfflineServingReport();
  const [off, threePart, recovery] = report;
  for (const arm of report) {
    assert.equal(arm.providerCalls, 0);
    assert.equal(arm.servedDraws, arm.servedBottomLine + arm.servedPart3 + arm.servedBareBody);
  }
  assert.deepEqual(off, {
    arm: "off",
    servedBottomLine: 4,
    servedPart3: 0,
    servedBareBody: 0,
    servedDraws: 4,
    governingServedUnits: 4,
    nongoverningServedUnits: 0,
    falseAuthority: 0,
    falseWithholding: 4,
    unitsGained: 0,
    unitsLost: 0,
    providerCalls: 0,
    stopStages: { no_grounded_claims: 4, unchecked_draft: 1 },
    unstoredServed: 1,
    unstoredStop: null,
    uncheckedDraftGoverning: 1,
  });
  assert.deepEqual(threePart, {
    arm: "three_part",
    servedBottomLine: 4,
    servedPart3: 2,
    servedBareBody: 2,
    servedDraws: 8,
    governingServedUnits: 8,
    nongoverningServedUnits: 0,
    falseAuthority: 0,
    falseWithholding: 0,
    unitsGained: 4,
    unitsLost: 0,
    providerCalls: 0,
    stopStages: { unchecked_draft: 1 },
    unstoredServed: 1,
    unstoredStop: null,
    uncheckedDraftGoverning: 1,
  });
  assert.deepEqual(recovery, {
    arm: "authority_recovery",
    servedBottomLine: 4,
    servedPart3: 2,
    servedBareBody: 2,
    servedDraws: 8,
    governingServedUnits: 8,
    nongoverningServedUnits: 0,
    falseAuthority: 0,
    falseWithholding: 0,
    unitsGained: 4,
    unitsLost: 0,
    providerCalls: 0,
    stopStages: { unchecked_draft: 1 },
    unstoredServed: 1,
    unstoredStop: null,
    uncheckedDraftGoverning: 1,
  });
  const text = renderOfflineServingReport(report);
  assert.equal(text.includes("May the"), false);
  assert.equal(text.includes("No answer"), false);
  assert.match(text, /served_bottom_line 4\nserved_part3 2\nserved_bare_body 2\nserved_draws 8\n/);
  assert.match(text, /unchecked_draft_governing 1\n/);
  assert.match(text, /provider_calls 0\n/);
});
