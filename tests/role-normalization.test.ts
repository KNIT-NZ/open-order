// Synthetic questions only. A committed tree is not added here.
import test from "node:test";
import assert from "node:assert/strict";
import { structuredAskedActs, structuredGoverning } from "../lib/ai/structured-authority";

function recovery(question: string): { acts: string[]; units: string[] } {
  return { acts: structuredAskedActs(question), units: structuredGoverning(question) };
}

test("passive and permission frames use the roles of the plain active modal clause", () => {
  const recoveryEnv = process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
  const extra = process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;
  try {
    process.env.OPEN_ORDER_AUTHORITY_RECOVERY = "1";
    delete process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;

    const adjourn = recovery("May a member adjourn the sitting?");
    assert.deepEqual(recovery("May the sitting be adjourned by a member?"), adjourn);

    const moved = recovery("May a member move a closure motion?");
    assert.deepEqual(recovery("Can a closure motion be moved?"), moved);

    const accept = recovery("May a member accept a closure motion?");
    assert.deepEqual(recovery("Is a member permitted to accept a closure motion?"), accept);
    assert.deepEqual(recovery("Is a member allowed to accept a closure motion?"), accept);
    assert.deepEqual(recovery("Is a member able to accept a closure motion?"), accept);
    assert.ok(accept.acts.length > 0);
  } finally {
    if (recoveryEnv === undefined) delete process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
    else process.env.OPEN_ORDER_AUTHORITY_RECOVERY = recoveryEnv;
    if (extra === undefined) delete process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;
    else process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA = extra;
  }
});
