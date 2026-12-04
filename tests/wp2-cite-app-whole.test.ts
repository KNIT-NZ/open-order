import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { assessCitations, citationLabelToCpk, emissionLabel } from "../lib/citations/grammar";
import { checkWitnessCite } from "../lib/citations/witness-guards";
import { fixtureCorpus } from "./wp2-cite-runner";

// Whole-appendix cites (G-APP-WHOLE). The guard has no product caller, so these tests pin the
// emitter side instead: every stored appendix label is emitted at clause, row or note level,
// and a whole-appendix bracket in a draft is never grounded.

const APPENDIX_LEVEL = /^Appendix [A-F] (?:cl \S+|note|table \d+ row \d+|part \d+ row \d+)$/;

function storedAppendixLabels(): string[] {
  const pack = JSON.parse(readFileSync(new URL("./fixtures/so-pack.json", import.meta.url), "utf8")) as {
    sections: Array<{ citation_label: string }>;
  };
  return pack.sections.map((section) => section.citation_label).filter((label) => /^app/i.test(label));
}

test("WP2 appendix level: every stored appendix label is emitted at clause, row or note level", () => {
  const corpus = fixtureCorpus([]);
  const labels = storedAppendixLabels();
  assert.equal(labels.length, 116, "the vendored pack holds 116 appendix units");
  for (const label of labels) {
    const cpk = citationLabelToCpk(label);
    assert.ok(cpk, label);
    for (const form of [label, cpk]) {
      const shown = emissionLabel(form);
      assert.match(shown, APPENDIX_LEVEL, `${form} -> ${shown}`);
      const guards = checkWitnessCite(`[${shown}]`, corpus).guards;
      assert.equal(guards.includes("G-APP-WHOLE"), false, `${form} -> ${shown}: ${guards.join(",")}`);
    }
  }
});

test("WP2 appendix level: a whole-appendix bracket in a draft is never grounded", () => {
  const admitted = [
    { citationLabel: "Appendix D cl 1", sectionContent: null },
    { citationLabel: "Appendix A table 2 row 10", sectionContent: null },
  ];
  for (const cite of ["Appendix D", "Appendix A table 2"]) {
    const draft = `Bottom line:\nThe Speaker must decide this [${cite}].`;
    const brackets = assessCitations(draft, admitted, { provisionTree: {} }).brackets;
    const bracket = brackets.find((item) => item.text === cite);
    assert.ok(bracket, cite);
    assert.equal(bracket.class, "ungrounded", cite);
  }
});
