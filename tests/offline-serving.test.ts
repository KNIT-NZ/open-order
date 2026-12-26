// Offline serving counts from synthetic drafts. No provider call.
import assert from "node:assert/strict";
import test from "node:test";
import { renderOfflineServingReport, runOfflineServingReport } from "../scripts/offline-serving-harness";

test("offline serving counts stays on stubs and reports both answer forms", async () => {
  const report = await runOfflineServingReport();
  const [off, threePart, recovery] = report;
  assert.equal(off.providerCalls, 0);
  assert.equal(threePart.providerCalls, 0);
  assert.equal(recovery.providerCalls, 0);
  assert.equal(off.servedDraws, off.servedBottomLine + off.servedPart3);
  assert.equal(threePart.servedDraws, threePart.servedBottomLine + threePart.servedPart3);
  assert.deepEqual(off, {
    arm: "off",
    servedBottomLine: 4,
    servedPart3: 0,
    servedDraws: 4,
    governingServedUnits: 4,
    nongoverningServedUnits: 0,
    falseAuthority: 0,
    falseWithholding: 2,
    unitsGained: 0,
    unitsLost: 0,
    providerCalls: 0,
    stopStages: { no_grounded_claims: 2, unchecked_draft: 1 },
    unstoredServed: 1,
    unstoredStop: null,
  });
  assert.deepEqual(threePart, {
    arm: "three_part",
    servedBottomLine: 4,
    servedPart3: 2,
    servedDraws: 6,
    governingServedUnits: 6,
    nongoverningServedUnits: 0,
    falseAuthority: 0,
    falseWithholding: 0,
    unitsGained: 2,
    unitsLost: 0,
    providerCalls: 0,
    stopStages: { unchecked_draft: 1 },
    unstoredServed: 1,
    unstoredStop: null,
  });
  assert.deepEqual(recovery, {
    arm: "authority_recovery",
    servedBottomLine: 4,
    servedPart3: 2,
    servedDraws: 6,
    governingServedUnits: 6,
    nongoverningServedUnits: 0,
    falseAuthority: 0,
    falseWithholding: 0,
    unitsGained: 2,
    unitsLost: 0,
    providerCalls: 0,
    stopStages: { unchecked_draft: 1 },
    unstoredServed: 1,
    unstoredStop: null,
  });
  const text = renderOfflineServingReport(report);
  assert.equal(text.includes("May the"), false);
  assert.match(text, /served_bottom_line 4\nserved_part3 2\nserved_draws 6\n/);
  assert.match(text, /unstored_served 1\n/);
  assert.match(text, /provider_calls 0\n/);
});
