// Synthetic questions only. A committed tree is not added here.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { askedTokens } from "../lib/ai/ask";
import { structuredAskedActs, structuredGoverning } from "../lib/ai/structured-authority";

const live = "May a member accept a closure motion today?";
const unavailable = "May a member accept a closure motion tomorrow?";
const supplied = "May a member accept a closure motion this afternoon?";
const selectorOff = "May a member present a petition tonight?";

test("a question with no stored tree is parsed on the selector-on path and abstains when the parser cannot run", () => {
  const recovery = process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
  const parser = process.env.OPEN_ORDER_DEPENDENCY_PARSER;
  const extra = process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;
  try {
    process.env.OPEN_ORDER_AUTHORITY_RECOVERY = "1";
    delete process.env.OPEN_ORDER_DEPENDENCY_PARSER;
    delete process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;

    const tokens = askedTokens(live);
    assert.ok(tokens && tokens.length > 1);
    assert.equal(tokens.some((token) => token.dep === "ROOT"), true);
    assert.deepEqual(structuredAskedActs(live), ["pa-258"]);
    assert.deepEqual(structuredGoverning(live), ["68/1"]);

    process.env.OPEN_ORDER_DEPENDENCY_PARSER = "false";
    assert.equal(askedTokens(unavailable), null);
    assert.deepEqual(structuredAskedActs(unavailable), []);
    assert.deepEqual(structuredGoverning(unavailable), []);

    const dir = mkdtempSync(join(tmpdir(), "dependency-extra-"));
    const path = join(dir, "extra.json");
    writeFileSync(path, JSON.stringify({ questions: [{ question: supplied, tokens }] }));
    process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA = path;
    assert.deepEqual(structuredAskedActs(supplied), ["pa-258"]);
    assert.deepEqual(structuredGoverning(supplied), ["68/1"]);

    delete process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
    delete process.env.OPEN_ORDER_DEPENDENCY_PARSER;
    delete process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;
    assert.deepEqual(structuredAskedActs(selectorOff), []);
    assert.deepEqual(structuredGoverning(selectorOff), []);
  } finally {
    if (recovery === undefined) delete process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
    else process.env.OPEN_ORDER_AUTHORITY_RECOVERY = recovery;
    if (parser === undefined) delete process.env.OPEN_ORDER_DEPENDENCY_PARSER;
    else process.env.OPEN_ORDER_DEPENDENCY_PARSER = parser;
    if (extra === undefined) delete process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;
    else process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA = extra;
  }
});
