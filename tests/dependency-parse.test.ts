// Synthetic questions only. A committed tree is not added here.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { askedTokens } from "../lib/ai/ask";
import { structuredAskedActs, structuredGoverning } from "../lib/ai/structured-authority";

const PARSER_ENV = "OPEN_ORDER_DEPENDENCY_PARSER";
const live = "May a member accept a closure motion today?";
const blocked = "May a member accept a closure motion tomorrow?";
const supplied = "May a member accept a closure motion this afternoon?";
const selectorOff = "May a member present a petition tonight?";

const closureTokens = [
  { i: 0, text: "May", lemma: "may", pos: "AUX", tag: "MD", dep: "aux", head: 3, morph: "VerbForm=Fin" },
  { i: 1, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 2, morph: "Definite=Ind|PronType=Art" },
  { i: 2, text: "member", lemma: "member", pos: "NOUN", tag: "NN", dep: "nsubj", head: 3, morph: "Number=Sing" },
  { i: 3, text: "accept", lemma: "accept", pos: "VERB", tag: "VB", dep: "ROOT", head: 3, morph: "VerbForm=Inf" },
  { i: 4, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 6, morph: "Definite=Ind|PronType=Art" },
  { i: 5, text: "closure", lemma: "closure", pos: "ADJ", tag: "JJ", dep: "compound", head: 6, morph: "Degree=Pos" },
  { i: 6, text: "motion", lemma: "motion", pos: "NOUN", tag: "NN", dep: "dobj", head: 3, morph: "Number=Sing" },
  { i: 7, text: "today", lemma: "today", pos: "NOUN", tag: "NN", dep: "npadvmod", head: 3, morph: "Number=Sing" },
  { i: 8, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 3, morph: "PunctType=Peri" },
];

function configuredParser(): string {
  return process.env[PARSER_ENV] || "python3";
}

function parserReady(command: string): boolean {
  const script = fileURLToPath(new URL("../lib/ai/dependency_parser.py", import.meta.url));
  const probe = spawnSync(command, [script], {
    input: JSON.stringify({ question: "Ready?" }),
    encoding: "utf8",
    timeout: 30000,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONNOUSERSITE: "1" },
  });
  if (probe.status !== 0) return false;
  try {
    const parsed = JSON.parse(probe.stdout) as { tokens?: unknown[] };
    return Array.isArray(parsed.tokens) && parsed.tokens.length > 0;
  } catch {
    return false;
  }
}

test("a question with no stored tree follows the configured parser and a missed parse does not stick", () => {
  const recovery = process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
  const parser = process.env[PARSER_ENV];
  const extra = process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;
  try {
    process.env.OPEN_ORDER_AUTHORITY_RECOVERY = "1";
    delete process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;
    const ready = parserReady(configuredParser());

    if (ready) {
      const tokens = askedTokens(live);
      assert.ok(tokens && tokens.length > 1);
      assert.equal(tokens.some((token) => token.dep === "ROOT"), true);
      assert.deepEqual(structuredAskedActs(live), ["pa-258"]);
      assert.deepEqual(structuredGoverning(live), ["68/1"]);
    } else {
      assert.equal(askedTokens(live), null);
      assert.deepEqual(structuredAskedActs(live), []);
      assert.deepEqual(structuredGoverning(live), []);
    }

    process.env[PARSER_ENV] = "false";
    assert.equal(askedTokens(blocked), null);
    assert.deepEqual(structuredAskedActs(blocked), []);
    assert.deepEqual(structuredGoverning(blocked), []);
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
    if (ready) {
      assert.deepEqual(structuredAskedActs(blocked), ["pa-258"]);
      assert.deepEqual(structuredGoverning(blocked), ["68/1"]);
    } else {
      assert.deepEqual(structuredAskedActs(blocked), []);
      assert.deepEqual(structuredGoverning(blocked), []);
    }

    process.env[PARSER_ENV] = "false";
    const dir = mkdtempSync(join(tmpdir(), "dependency-extra-"));
    const path = join(dir, "extra.json");
    writeFileSync(path, JSON.stringify({ questions: [{ question: supplied, tokens: closureTokens }] }));
    process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA = path;
    assert.deepEqual(structuredAskedActs(supplied), ["pa-258"]);
    assert.deepEqual(structuredGoverning(supplied), ["68/1"]);

    delete process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
    delete process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
    assert.deepEqual(structuredAskedActs(selectorOff), []);
    assert.deepEqual(structuredGoverning(selectorOff), []);
  } finally {
    if (recovery === undefined) delete process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
    else process.env.OPEN_ORDER_AUTHORITY_RECOVERY = recovery;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
    if (extra === undefined) delete process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;
    else process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA = extra;
  }
});
