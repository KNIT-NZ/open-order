import assert from "node:assert/strict";
import test from "node:test";
import { buildGoverningRoleCases, type GoverningClause } from "../scripts/differential/corpora/governing-role-grid";
import { runRouteScenario } from "../scripts/differential/route-harness";

test("governing role grid decides each labelled case offline", async () => {
  const cases = buildGoverningRoleCases();
  assert.ok(cases.length >= 120 && cases.length <= 240, `case count ${cases.length}`);
  const seen = new Set<GoverningClause>();
  const failures: string[] = [];
  const byClause = new Map<GoverningClause, { serve: number; withhold: number }>();
  for (const item of cases) {
    seen.add(item.clause);
    const tally = byClause.get(item.clause) ?? { serve: 0, withhold: 0 };
    const result = await runRouteScenario(item);
    const got = result.served ? "serve" : "withhold";
    if (got !== item.expectedDecision) {
      failures.push(`${item.id} ${item.clause} ${item.note}: expected ${item.expectedDecision}, got ${got} (${result.fallbackCode ?? "none"})`);
    } else if (item.expectedDecision === "withhold" && (result.fallbackCode !== "no_authority_selected" || result.answerState !== "not_answered")) {
      failures.push(`${item.id} ${item.clause} ${item.note}: withhold was ${result.fallbackCode} / ${result.answerState}`);
    } else {
      tally[item.expectedDecision] += 1;
    }
    byClause.set(item.clause, tally);
  }
  assert.deepEqual(failures, []);
  for (const clause of ["act_facet", "absent_order", "verify", "verified_admission", "verify_failed", "nomination", "recovery", "overlooked", "none"] as const) {
    assert.equal(seen.has(clause), true, clause);
  }
  assert.equal(byClause.get("act_facet")?.withhold ?? 0, 0);
  assert.ok((byClause.get("act_facet")?.serve ?? 0) > 0);
  assert.ok((byClause.get("absent_order")?.withhold ?? 0) > 0);
  assert.ok((byClause.get("verified_admission")?.withhold ?? 0) > 0);
  assert.ok((byClause.get("verified_admission")?.serve ?? 0) > 0);
  assert.ok((byClause.get("verify_failed")?.withhold ?? 0) > 0);
  assert.ok((byClause.get("verify_failed")?.serve ?? 0) > 0);
  assert.equal(byClause.get("verify")?.withhold ?? 0, 0);
  assert.ok((byClause.get("verify")?.serve ?? 0) > 0);
  assert.equal(byClause.get("nomination")?.withhold ?? 0, 0);
  assert.ok((byClause.get("nomination")?.serve ?? 0) > 0);
  assert.equal(byClause.get("recovery")?.withhold ?? 0, 0);
  assert.ok((byClause.get("recovery")?.serve ?? 0) > 0);
  assert.equal(byClause.get("overlooked")?.withhold ?? 0, 0);
  assert.ok((byClause.get("none")?.serve ?? 0) > 0);
});
