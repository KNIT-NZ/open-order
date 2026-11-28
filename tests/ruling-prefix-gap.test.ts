import assert from "node:assert/strict";
import test from "node:test";
import { validateAnswerCitations } from "../lib/procedural-reasoning";
import { mainValidateAnswerCitations } from "./frozen/main-citation-2ca3449";

/**
 * OO-DEF-187. The frozen main checker still rejects [SR 48/2] for a bare 48/2 label.
 * The grammar check accepts that long form, and still accepts the bare number.
 */
test("OO-DEF-187 [SR 48/2] is the admitted ruling 48/2", (t) => {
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
