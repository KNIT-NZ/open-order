// Gate word-list pins, one named row per list entry: each row is a minimal case that withholds on the head and would
// stop withholding if that one entry were dropped. Rows for the exported forum part list are generated from the list
// itself, joined with a floor of the entries it holds today, so a later entry gets a row and a dropped entry still
// fails its row instead of losing it. The communicate verbs, clause modal words, not-agent nouns and able-to forms are not exported by the gate
// modules, so their rows use a copy of each list below; keep each copy in step with the module list. A direct gate
// call pins that whitespace-only unit text withholds. Synthetic units with invented text; invented labels only.
import assert from "node:assert/strict";
import test from "node:test";
import type { VerifierUnit } from "../lib/ai/claim-support-verifier";
import type { Qc1Draft, Qc1Item, VerifiedDraft } from "../lib/ai/qc1-drafter";
import { HOLDER_WIDENED, rowHolderCode } from "../lib/ai/qc1-row-holder";
import { loadXunitTable, xunitGate, XUNIT_FORUM_PARTS, XUNIT_SCOPE_OVERREACH, XUNIT_UNPARSED } from "../lib/ai/qc1-xunit";

type Unit = VerifierUnit & { path?: string[] };
const unit = (key: string, content: string, part?: string): Unit => ({
  sectionId: key, citationLabel: key.toUpperCase(), documentCorpus: "standing_orders", heading: "Invented heading", sectionContent: content,
  ...(part ? { path: ["Chapter 9", "Invented chapter", part, key.toUpperCase(), "Invented heading"] } : {}),
});
const it = (unitId: string, leaf: string, claim = "Invented plain claim.", span = "invented span words for this fixture here"): Qc1Item => ({ claim, unit_id: unitId, leaf_id: leaf, evidence_span: span, second: null });
const draft = (bottom: string, claims: Qc1Item[]): Qc1Draft => ({ bottom_line: bottom, claims, qualifications: [], partials: [] });
const verified = (d: Qc1Draft): VerifiedDraft => ({
  items: d.claims.map((_, index) => ({ kind: "claim" as const, index, ok: true, code: null, stage: null, spans: [] })),
  bottomLine: { ok: true, code: null, via: 0 },
});
const TABLE = loadXunitTable();
const gate = (d: Qc1Draft, pack: Unit[]) => xunitGate(d, verified(d), pack, "Invented question about the rule?", TABLE);

// Exported list: every forum part heading scopes a cited unit, so an uncited unit in another part sharing two object
// lemmas withholds when the Bottom line has no forum limiter.
const FORUM_PARTS_FLOOR = ["RULES OF DEBATE", "QUESTIONS TO MINISTERS AND MEMBERS"];
for (const part of [...new Set([...FORUM_PARTS_FLOOR, ...XUNIT_FORUM_PARTS])].sort()) {
  test(`forum parts: the heading ${part} makes a cited unit forum-scoped`, () => {
    const forum = unit("so-116", "Invented rule on committee proceedings.", part);
    const other = unit("so-900", "Invented text: each committee keeps its proceedings.", "INVENTED GENERAL PART");
    assert.equal(gate(draft("A member may not do the invented act.", [it("so-116", "")]), [forum, other]).code, XUNIT_SCOPE_OVERREACH);
    assert.equal(gate(draft("A member may not do the invented act.", [it("so-116", "")]), [{ ...forum, path: ["Chapter 9", "INVENTED GENERAL PART", "SO 116"] }, other]).code, null, "control: a non-forum part");
  });
}

const FORUM_CITE = unit("so-117", "Invented text with no listed nouns.", "QUESTIONS TO MINISTERS AND MEMBERS");
const overlap = (bottom: string, clause: string) => gate(draft(bottom, [it("so-117", "")]), [FORUM_CITE, unit("so-902", `(1) Invented: ${clause}`, "INVENTED GENERAL PART")]).code;

// Copy of the communicate-class verb list in the gate module.
const COMMUNICATE_WORDS = ["refer", "disclose", "divulge", "reveal", "publish", "release", "mention", "discuss", "talk", "share", "tell", "leak", "told"];
for (const verb of COMMUNICATE_WORDS) {
  test(`communicate verbs: ${verb} opens the overlap check`, () => {
    assert.equal(overlap(`A member may not ${verb} the invented report.`, `a member must not ${verb} the report.`), XUNIT_SCOPE_OVERREACH);
    assert.equal(overlap("A member may not keep the invented report.", "a member must not keep the report."), null, "control: no communicate verb");
  });
}

// Copy of the clause modal list in the gate module, each with an uncited clause that holds only that modal word.
const CLAUSE_MODAL_CASES: ReadonlyArray<readonly [string, string]> = [
  ["may", "a member may disclose the report."],
  ["must", "a member must disclose the report."],
  ["shall", "a member shall disclose the report."],
  ["cannot", "a member cannot disclose the report."],
  ["not", "members do not disclose the report."],
  ["confidential", "any report disclosed stays confidential."],
];
for (const [word, clause] of CLAUSE_MODAL_CASES) {
  test(`clause modal words: an uncited clause with only ${word} counts in the overlap check`, () => {
    assert.equal(overlap("A member may not mention the invented report.", clause), XUNIT_SCOPE_OVERREACH);
    assert.equal(overlap("A member may not mention the invented report.", "members disclose the report."), null, "control: no modal word");
  });
}

const U1 = unit("so-950", "(1) Invented rule text.");
const NO_ASKED = "What does the rule provide on this matter?";
const holderCode = (span: string, claim: string) => {
  const d = draft("Invented claim about the matter.", [it("so-950", "(1)", claim, span)]);
  return rowHolderCode(d, verified(d), [U1], NO_ASKED);
};

// Copy of the not-agent noun list in the row holder module: by NOUN of a body names no agent.
const NOT_AGENT_WORDS = ["leave", "motion", "resolution", "virtue", "notice", "means", "way", "reason"];
for (const noun of NOT_AGENT_WORDS) {
  test(`not-agent nouns: by ${noun} of a body names no agent`, () => {
    const span = `A member may table the invented paper by ${noun} of the House.`;
    assert.equal(holderCode(span, `The House may table the invented paper, citing ${noun}.`), HOLDER_WIDENED);
    assert.equal(holderCode(span, `A member may table the invented paper, citing ${noun}.`), null, "control: the named member");
  });
}

// Copy of the able-to form list in the row holder module: is FORM to is a modal form naming its subject.
const ABLE_WORDS = ["entitled", "able", "permitted", "allowed", "required", "obliged"];
for (const form of ABLE_WORDS) {
  test(`able-to forms: is ${form} to names its subject as holder`, () => {
    const span = `The Clerk is ${form} to keep the invented roll.`;
    assert.equal(holderCode(span, "Any member may keep the invented roll."), HOLDER_WIDENED);
    assert.equal(holderCode(span, "The Clerk may keep the invented roll."), null, "control: the named holder");
  });
}

test("unit text: a cited unit whose text is only whitespace withholds as verify_unparsed", () => {
  const cited = draft("A member may not do the invented act.", [it("so-118", "")]);
  assert.equal(gate(cited, [unit("so-118", "   \n\t ", "INVENTED GENERAL PART")]).code, XUNIT_UNPARSED);
  assert.equal(gate(cited, [unit("so-118", "", "INVENTED GENERAL PART")]).code, XUNIT_UNPARSED, "empty text");
  assert.equal(gate(cited, [unit("so-118", "Invented text.", "INVENTED GENERAL PART")]).code, null, "control: text present");
});
