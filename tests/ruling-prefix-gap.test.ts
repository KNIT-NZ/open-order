import assert from "node:assert/strict";
import test from "node:test";
import { validateAnswerCitations } from "../lib/procedural-reasoning";
import { mainValidateAnswerCitations } from "./frozen/main-citation-2ca3449";

/**
 * Main 2ca3449 rejects [SR 48/2] when the admitted label is the bare ruling 48/2.
 * The grammar check now accepts that long form, and still accepts the bare number.
 */
test("a long-form ruling is grounded when the admitted label is the bare number", (t) => {
  const authorities = [{ citationLabel: "48/2" }];
  const prefixed = "The ruling lets the House sit [SR 48/2].";
  const bare = "The ruling lets the House sit [48/2].";
  const mainPrefixed = mainValidateAnswerCitations({ answerText: prefixed, authorities });
  const mainBare = mainValidateAnswerCitations({ answerText: bare, authorities });
  const headPrefixed = validateAnswerCitations({ answerText: prefixed, authorities });
  const headBare = validateAnswerCitations({ answerText: bare, authorities });
  t.diagnostic(`main [SR 48/2] ok=${mainPrefixed.ok}; main [48/2] ok=${mainBare.ok}; head [SR 48/2] ok=${headPrefixed.ok}; head [48/2] ok=${headBare.ok}`);
  assert.equal(mainPrefixed.ok, false);
  assert.equal(mainBare.ok, true);
  assert.equal(headPrefixed.ok, true);
  assert.equal(headBare.ok, true);
});
