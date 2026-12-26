// Offline serving counts from synthetic drafts. No provider call.
import assert from "node:assert/strict";
import test from "node:test";
import { renderOfflineServingReport, runOfflineServingReport } from "../scripts/offline-serving-harness";

test("offline serving counts stays on stubs and reports both arms", async () => {
  const report = await runOfflineServingReport();
  const [off, threePart, recovery] = report;
  assert.equal(off.providerCalls, 0);
  assert.equal(threePart.providerCalls, 0);
  assert.equal(recovery.providerCalls, 0);
  assert.deepEqual(off, {
    arm: "off",
    servedDraws: 5,
    governingServedUnits: 0,
    nongoverningServedUnits: 5,
    falseAuthority: 5,
    falseWithholding: 1,
    unitsGained: 0,
    unitsLost: 0,
    providerCalls: 0,
    stopStages: { no_authority_selected: 1, no_grounded_claims: 2 },
  });
  assert.deepEqual(threePart, {
    arm: "three_part",
    servedDraws: 7,
    governingServedUnits: 0,
    nongoverningServedUnits: 7,
    falseAuthority: 7,
    falseWithholding: 1,
    unitsGained: 2,
    unitsLost: 0,
    providerCalls: 0,
    stopStages: { no_authority_selected: 1 },
  });
  assert.deepEqual(recovery, {
    arm: "authority_recovery",
    servedDraws: 8,
    governingServedUnits: 1,
    nongoverningServedUnits: 7,
    falseAuthority: 7,
    falseWithholding: 0,
    unitsGained: 3,
    unitsLost: 0,
    providerCalls: 0,
    stopStages: {},
  });
  const text = renderOfflineServingReport(report);
  assert.equal(text.includes("May the"), false);
  assert.match(text, /arm authority_recovery\nserved_draws 8\n/);
  assert.match(text, /provider_calls 0\n/);
});
