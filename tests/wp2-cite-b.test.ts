import assert from "node:assert/strict";
import test from "node:test";
import { ANSWER_BOTTOM_LINE_RECOVERY_SYSTEM_PROMPT, ANSWER_STREAM_SYSTEM_PROMPT } from "../lib/ai/prompts";
import { buildFallbackAnswer } from "../lib/procedural-reasoning";

test("WP2 B (E-1..E-3, F-5): the prompts teach [SR n/m], never the bare [n/m]", () => {
  for (const prompt of [ANSWER_STREAM_SYSTEM_PROMPT, ANSWER_BOTTOM_LINE_RECOVERY_SYSTEM_PROMPT]) {
    assert.equal(prompt.includes("[SR n/m]"), true);
    assert.equal(prompt.includes("[SR 48/2]"), true);
    assert.equal(/\[n\/m\]|\[48\/2\]/.test(prompt), false);
    assert.equal(prompt.includes("Do not add a prefix"), false);
  }
  assert.equal(ANSWER_BOTTOM_LINE_RECOVERY_SYSTEM_PROMPT.includes('{"bottomLine":"... [SR 48/2]."}'), true);
});

test("WP2 B (E-4): decline and withheld lines show a ruling with the SR cue", () => {
  const ruling = { citationLabel: "48/2", heading: "Ruling", path: ["Speakers' Rulings", "48/2"], sectionContent: "x" } as never;
  const standing = { citationLabel: "SO 104", heading: "Question proposed on motion", path: ["SO 104"], sectionContent: "x" } as never;
  const text = buildFallbackAnswer({ question: "q", planIntent: "i", authorities: [ruling, standing], effectiveCorpus: null, fallbackReason: "r" });
  assert.equal(text.includes("[SR 48/2]"), true, text);
  assert.equal(/\[48\/2\]/.test(text), false, text);
  assert.equal(text.includes("[SO 104]"), true, text);
});
