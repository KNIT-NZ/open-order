// Conditional list item withhold: a plain No that restates a list item standing under a conditional lead-in, and
// carries none of the condition, is withheld on every serve path. Scoped to the witness table in
// lib/ai/conditional-item.ts. Units marked REAL are public Standing Orders text read from tests/fixtures/so-pack.json;
// units marked SYNTHETIC are made up for the test. Every answer line is a SYNTHETIC scripted draft; the SO 296A(4)(d)
// line is the one the requirement-exclusion probe of the public sections asks with.
// Search returns the unit and the selector, planner, adjudicator, recovery, drafter and validator are scripted, with
// the validator supporting every claim. No model is called.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { selectV517ProductionAuthorities } from "../lib/procedural-reasoning";
import { CONDITION_DROPPED_CODE, CONDITIONAL_ITEM_WITNESSES, conditionalItemDropped, conditionalItemRead } from "../lib/ai/conditional-item";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResult } from "../lib/procedural-search";

if (!process.env.DATABASE_URL) process.env.DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";

function so(citationLabel: string, heading: string, sectionContent: string, path = ["SYNTHETIC chapter"]): ProceduralSearchResult {
  const sectionId = `sec-${citationLabel.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return {
    sectionId, sectionKey: sectionId, citationLabel, heading, path, pathText: path.join(" > "),
    documentSlug: "standing-orders", documentTitle: "Standing Orders", documentCorpus: "standing_orders",
    sourceUrl: null, sourceAnchor: null, rank: 0.9, sectionRank: 0.9, pathRank: 0, bodyRank: 0, chunkRank: null,
    clusterSupportCount: 1, sectionContent,
    matchSignals: { exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false, headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false },
  };
}
const bottom = (line: string) => ["Bottom line:", line, "", "Settlement: supported"].join("\n");

type Mode = "rule" | "options" | "adjudicated" | "recovery" | "qualification";
type Case = {
  question: string; rows: ProceduralSearchResult[]; target: string; draft: string; action: string; actor: string; relations?: string[];
  /** The code-admitted pack a scripted selector returns; the real selector when absent. */
  admitted?: ProceduralSearchResult[];
};
type Done = { abstained?: boolean; answerText?: string; fallbackCode?: string | null; trace?: { claimRemovalCounts?: Record<string, number>; actorAttribution?: { code?: string } } };
const words = (text: string) => String(text).toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((word) => word.length > 2);

/** A selector that admits exactly the given units. */
function scriptedSelector(units: ProceduralSearchResult[], candidates: number): typeof selectV517ProductionAuthorities {
  return (async () => ({
    finalAuthorities: units, prePruneLabels: [], selectedLabels: [], prunedRedundant: [], minObligationCoverage: 1, allObligationsComplete: true,
    obligationDetails: [{ coverage: 1, complete: true }], candidateCount: candidates, evidenceAdmission: "synthetic", rejectedAuthorities: [],
  })) as unknown as typeof selectV517ProductionAuthorities;
}

async function ask(c: Case, mode: Mode) {
  const { runAnswerRoute } = await import("../lib/open-order/answer-route");
  const incident = mode === "adjudicated" || mode === "recovery" || mode === "qualification";
  const plan = {
    intent: mode === "options" ? "options" : "explain_rule", preferredCorpus: null, searchQueries: [c.question], salientTerms: ["synthetic"], notes: "fixture",
    situation: {
      kind: incident ? "incident" : "procedure", actor: c.actor, setting: "Chamber", action: c.action, affectedPerson: "", proceduralMoment: "debate",
      decisionQuestion: c.question, materialFacts: incident ? ["A synthetic motion was put to the vote."] : [], evidenceQueries: [],
      ...(c.relations ? { relations: c.relations } : {}),
    },
  };
  const asked = new Set(words(`${c.action} ${c.question}`));
  const pick = (sources: Array<{ citationLabel: string; text: string }>, role: string) => {
    const chosen = sources.find((source) => source.citationLabel === c.target);
    if (!chosen) return [];
    const quote = String(chosen.text).split(/(?<=\.)\s+|\n+/).map((s) => s.trim()).filter(Boolean)
      .map((s): [number, string] => [words(s).filter((w) => asked.has(w)).length, s]).sort((a, b) => b[0] - a[0])[0]?.[1] ?? "";
    return [{ citationLabel: chosen.citationLabel, role, exactQuote: quote, actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "scripted" }];
  };
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("scripted");
    const ok = (value: unknown): T => { request.validate?.(value); request.onProviderAttempt?.({ model: "scripted", outcome: "ok" }); return value as T; };
    if (request.task === "query.plan") return ok(plan);
    if (request.task === "scenario.adjudication" || request.task === "source.recovery") {
      let sources: Array<{ citationLabel: string; text: string }> = [];
      try { sources = (JSON.parse(request.prompt) as { sources?: typeof sources }).sources ?? []; } catch { sources = []; }
      const selected = request.task === "scenario.adjudication"
        ? (mode === "adjudicated" ? pick(sources, "governing") : mode === "qualification" ? pick(sources, "qualification") : [])
        : (mode === "recovery" ? pick(sources, "governing") : []);
      return ok({ selected, remainingUncertainties: [], explanation: "scripted" });
    }
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    return ok({ claims: found.map((match) => ({ id: match[1], supported: true, reason: "checked" })),
      responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] } });
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    request.onProviderAttemptStart?.("scripted");
    request.onProviderAttempt?.({ model: "scripted", outcome: "ok" });
    return c.draft;
  };
  const response = await runAnswerRoute(
    new NextRequest("http://localhost/api/ai/answer", { method: "POST", body: JSON.stringify({ question: c.question }) }),
    {
      generateJson, streamText,
      searchProceduralAuthorities: async () => ({ query: "q", corpus: null, limit: 10, offset: 0, total: c.rows.length, hasMore: false, results: c.rows }),
      loadHeadings: async () => [],
      loadEditionFacts: async () => ({ ok: true, edition: "2026", inForce: "2 Oct 2026", asAt: "29 Nov 2026", corpusId: "34b59245" }),
      selectV517ProductionAuthorities: c.admitted ? scriptedSelector(c.admitted, c.rows.length) : selectV517ProductionAuthorities,
    },
  );
  let done = null as Done | null;
  for (const block of (await response.text()).split("\n\n")) {
    let event = "";
    let data = "";
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) event = line.slice(7).trim();
      else if (line.startsWith("data: ")) data += line.slice(6);
    }
    if (event === "done") done = JSON.parse(data) as Done;
  }
  const answer = String(done?.answerText ?? "");
  return {
    served: done !== null && done.abstained === false && answer.length > 0 && answer.includes(c.target),
    code: done?.fallbackCode ?? null,
    removals: Object.keys(done?.trace?.claimRemovalCounts ?? {}).sort(),
    attribution: done?.trace?.actorAttribution?.code ?? null,
    abstained: done?.abstained ?? null,
  };
}


const outcome = (result: { served: boolean; code: string | null; removals: string[] }) =>
  `${result.served ? "served" : String(result.code)}${result.removals.length > 0 ? `:${result.removals.join(",")}` : ""}`;
const MODES: Mode[] = ["rule", "options", "adjudicated", "recovery", "qualification"];
const WITHHELD = `validation_rejected:${CONDITION_DROPPED_CODE}`;

// REAL: public Standing Orders text by citation label.
type Section = { citation_label: string; heading: string; content: string; path: string[] };
const PACK = (JSON.parse(readFileSync(new URL("./fixtures/so-pack.json", import.meta.url), "utf8")) as { sections: Section[] }).sections;
function real(label: string): ProceduralSearchResult {
  const section = PACK.find((item) => item.citation_label === label);
  assert.ok(section, label);
  return so(label, section.heading, section.content, section.path);
}
const contentOf = (label: string) => real(label).sectionContent;
/** A case on one REAL unit, asked with no act in the plan. */
const onReal = (label: string, question: string, line: string, actor = "member"): Case => {
  const unit = real(label);
  return { question, rows: [unit], admitted: [unit], target: label, draft: bottom(line), action: "", actor, relations: ["requirement"] };
};
const unpin = (line: string, label: string) => line.replace(new RegExp(`\\[${label.replace(/[()]/g, "\\$&")}\\([^\\]]*\\]`, "g"), `[${label}]`);
const asAsked = async (c: Case) => { const got: string[] = []; for (const mode of MODES) got.push(outcome(await ask(c, mode))); return got; };
/** The five outcomes with the done payload abstained flag. */
const asAskedFlag = async (c: Case) => { const got: string[] = []; for (const mode of MODES) { const r = await ask(c, mode); got.push(`${outcome(r)}|${String(r.abstained)}`); } return got; };

const Q296 = "Is written notice required for a nomination of another committee under subparagraph (c)?";
const NO_296 = "No. A nomination under subparagraph (b)(i) or (c) does not require written notice [SO 296A(4)(d)].";
const Q18 = "Is the Registrar required to include in the summary information that is not required to be declared by the member?";
const NO_18 = "No. The information is not required to be declared by the member [Appendix B cl 18(2)(a)].";

test("witness table: exactly SO 296A(4)(d) and Appendix B cl 18(2)(a), and each REAL unit still sets its condition", () => {
  assert.deepEqual(CONDITIONAL_ITEM_WITNESSES, [{ label: "SO 296A", pin: "(4)(d)" }, { label: "Appendix B cl 18", pin: "(2)(a)" }]);
  assert.deepEqual(conditionalItemRead(contentOf("SO 296A"), "SO 296A", "(4)(d)"), {
    item: "a nomination under subparagraph (b)(i) or (c) does not require written notice",
    carriers: new Set(["if", "house", "agree", "motion", "moved", "paragraph", "such"]),
  });
  assert.deepEqual(conditionalItemRead(contentOf("Appendix B cl 18"), "Appendix B cl 18", "(2)(a)"), {
    item: "the information is not required to be declared by the member", carriers: new Set(["if", "registrar", "opinion"]),
  });
});

// REAL unit SO 296A; the answer drops "If the House does not agree to a motion moved under paragraph (1), or if no such
// motion is moved". Main serves it in all five modes.
test("SO 296A(4)(d): a plain No that drops the lead-in condition is withheld in all five modes, pinned and unpinned", async () => {
  for (const line of [NO_296, unpin(NO_296, "SO 296A")]) {
    assert.deepEqual(await asAskedFlag(onReal("SO 296A", Q296, line)), Array(5).fill(`${WITHHELD}|true`), line);
  }
});

// REAL unit Appendix B cl 18; SYNTHETIC answer that drops the Registrar's opinion and limb (b), and speaks of the
// member's declaration instead of the Registrar's discretion. Main serves it in all five modes.
test("Appendix B cl 18(2)(a): a plain No on limb (a) alone is withheld in all five modes, pinned and unpinned", async () => {
  for (const line of [NO_18, unpin(NO_18, "Appendix B cl 18")]) {
    assert.deepEqual(await asAskedFlag(onReal("Appendix B cl 18", Q18, line, "Registrar")), Array(5).fill(`${WITHHELD}|true`), line);
  }
});

test("asked with the act in the plan, both answers stay as main (no authority selected)", async () => {
  for (const [label, question, line, actor] of [["SO 296A", Q296, NO_296, "member"], ["Appendix B cl 18", Q18, NO_18, "Registrar"]]) {
    const c = { ...onReal(label, question, line, actor), action: label === "SO 296A" ? "give written notice of a nomination" : "include information in the summary" };
    assert.deepEqual(await asAsked(c), Array(5).fill("no_authority_selected"), label);
  }
});

// Served as main in all five modes: answers that carry the condition, cite another item, answer Yes, paraphrase the item,
// or rest on another provision. REAL units, SYNTHETIC lines.
const SERVED: Array<[string, string, string]> = [
  ["SO 296A", Q296, "No. If the House does not agree to a motion moved under paragraph (1), or if no such motion is moved, a nomination under subparagraph (b)(i) or (c) does not require written notice [SO 296A(4)(d)]."],
  ["SO 296A", Q296, "No, if no such motion is moved, a nomination under subparagraph (b)(i) or (c) does not require written notice [SO 296A(4)(d)]."],
  ["SO 296A", Q296, "No. Where the House does not agree to the motion under paragraph (1), a nomination under subparagraph (b)(i) or (c) does not require written notice [SO 296A(4)(d)]."],
  ["SO 296A", Q296, "No. A nomination under subparagraph (b)(i) or (c) does not require written notice [SO 296A(4)(d)]. That applies only if the House does not agree to a motion moved under paragraph (1), or if no such motion is moved [SO 296A(4)]."],
  ["SO 296A", Q296, "No. Once the House has declined the urgency motion, a nomination under subparagraph (b)(i) or (c) does not require written notice [SO 296A(4)(d)]."],
  ["SO 296A", Q296, "No. A nomination under subparagraph (b)(i) or (c) does not require written notice [SO 296A(4)(c)]."],
  ["SO 296A", Q296, "Yes. A nomination under subparagraph (b)(i) or (c) does not require written notice [SO 296A(4)(d)]."],
  ["SO 296A", Q296, "No. Written notice is not required for a nomination under subparagraph (b)(i) or (c) [SO 296A(4)(d)]."],
  ["SO 296A", "If the member in charge never moves the paragraph (1) motion, does their own nomination of a select committee for the bill need written notice?", "No. Because no motion was moved under paragraph (1), a nomination under subparagraph (b)(i) or (c) does not require written notice [SO 296A(4)(d)]."],
  ["SO 296A", "Is debate required on the question on a motion moved under paragraph (1)?", "No. The question is put on a motion moved under paragraph (1) without amendment or debate [SO 296A(2)(b)]."],
  ["Appendix B cl 18", Q18, "No. In preparing the summary, the Registrar may exclude information that a member has included in the member’s return if, in the Registrar’s opinion, the information is not required to be declared by the member and publication of the information would not promote the purpose of the register [Appendix B cl 18(2)]."],
  ["Appendix B cl 18", Q18, "No. The Registrar may exclude the information if, in the Registrar’s opinion, the information is not required to be declared by the member [Appendix B cl 18(2)(a)]."],
  ["Appendix B cl 18", Q18, "No. In the Registrar’s opinion the information is not required to be declared by the member, and publication of the information would not promote the purpose of the register [Appendix B cl 18(2)]."],
  ["Appendix B cl 18", Q18, "Yes. The information is not required to be declared by the member [Appendix B cl 18(2)(a)]."],
  ["Appendix B cl 18", Q18, "No. Publication of the information would not promote the purpose of the register [Appendix B cl 18(2)(b)]."],
  ["Appendix B cl 18", "Is the summary published under the authority of the Registrar?", "No. The summary is published under the authority of the House [Appendix B cl 18(4)]."],
];
test("answers that carry the condition, or are not the witness item, are served in all five modes, as main", async () => {
  for (const [label, question, line] of SERVED) {
    assert.deepEqual(await asAsked(onReal(label, question, line, label === "SO 296A" ? "member" : "Registrar")), Array(5).fill("served"), line);
  }
});

// The same answer shape on a REAL unit outside the table (SO 146(3), an "if ...—" lead-in) is not read: served as main.
test("a plain No on a conditional item of a unit outside the table is served in all five modes, as main", async () => {
  const line = "No. The permission of the Speaker granted under Standing Order 39(1) [SO 146(3)(a)].";
  assert.deepEqual(await asAsked(onReal("SO 146", "Is it required that the permission of the Speaker granted under Standing Order 39(1)?", line)),
    Array(5).fill("served"));
  assert.equal(conditionalItemDropped(bottom(line), [real("SO 146")]), false);
});

// An answer another check already withholds is left to that check: the code is not added. SYNTHETIC SO 997 prohibits
// the act the second sentence grants; the first sentence is the SO 296A(4)(d) answer on the REAL unit.
test("an answer already withheld by an earlier check does not get this code as well", async () => {
  const unit = real("SO 296A");
  const other = so("SO 997", "Synthetic papers", "(1) A member may not table a synthetic paper.");
  const c: Case = { question: Q296, rows: [unit, other], admitted: [unit, other], target: "SO 296A", action: "", actor: "member", relations: ["requirement"],
    draft: bottom(`${NO_296} A member may table a synthetic paper [SO 997(1)].`) };
  for (const mode of MODES) {
    const result = await ask(c, mode);
    assert.equal(result.removals.includes(CONDITION_DROPPED_CODE), false, `${mode} ${JSON.stringify(result)}`);
  }
});

// Direct reads. SYNTHETIC unit bodies under the witness labels, built to the REAL shapes.
const S296 = { citationLabel: "SO 296A", sectionContent: "(1) A motion may be moved.\n\n(2) The question is put.\n\n(3) The bill is set down.\n\n(4) If the House does not agree to a motion moved under paragraph (1),—\n\n(a) the bill stands referred, and\n\n(b) the member nominates, and\n\n(c) a member may nominate, and\n\n(d) a nomination under subparagraph (c) does not require written notice." };
const B = (line: string) => bottom(line);
test("read: the No opener, the sentence that restates the item and its citation", () => {
  const no = "A nomination under subparagraph (c) does not require written notice";
  assert.equal(conditionalItemDropped(B(`No. ${no} [SO 296A(4)(d)].`), [S296]), true);
  assert.equal(conditionalItemDropped(B(`No, ${no.toLowerCase()} [SO 296A(4)(d)].`), [S296]), true);
  assert.equal(conditionalItemDropped(B(`no . ${no} [SO 296A(4)(d)].`), [S296]), true);
  assert.equal(conditionalItemDropped(B(`No.\n${no} [SO 296A(4)(d)].`), [S296]), true);
  assert.equal(conditionalItemDropped(B(`No ${no} [SO 296A(4)(d)].`), [S296]), false);
  assert.equal(conditionalItemDropped(B(`Nothing says otherwise. ${no} [SO 296A(4)(d)].`), [S296]), false);
  assert.equal(conditionalItemDropped(B(`Not so. ${no} [SO 296A(4)(d)].`), [S296]), false);
  assert.equal(conditionalItemDropped(B(`Yes. ${no} [SO 296A(4)(d)].`), [S296]), false);
  assert.equal(conditionalItemDropped(`Bottom line:\n  No. ${no} [SO 296A(4)(d)].`, [S296]), true);
  // The citation must reach the item: the unit, (4) or (4)(d), spaced or not, alone or with others.
  for (const cite of ["SO 296A", "SO 296A(4)", "SO 296A (4)(d)", "SO 295; SO 296A(4)(d)", "SO 296A(4)(d), SO 295"]) {
    assert.equal(conditionalItemDropped(B(`No. ${no} [${cite}].`), [S296]), true, cite);
  }
  for (const cite of ["SO 296A(4)(c)", "SO 296A(3)", "SO 296A(4)(d)(i)", "SO 296", "SO 295"]) {
    assert.equal(conditionalItemDropped(B(`No. ${no} [${cite}].`), [S296]), false, cite);
  }
  // The cite on another sentence does not reach the restating sentence.
  assert.equal(conditionalItemDropped(B(`No. ${no}. See [SO 296A(4)(d)].`), [S296]), false);
  assert.equal(conditionalItemDropped(B(`No; ${no} [SO 296A(4)(d)].`), [S296]), false);
  assert.equal(conditionalItemDropped(B(`No. ${no}; see [SO 296A(4)(d)].`), [S296]), false);
  // Folding: quote, dash and whitespace glyphs and case.
  assert.equal(conditionalItemDropped(B(`No. A  nomination under subparagraph (c) does not require WRITTEN notice [SO 296A(4)(d)].`), [S296]), true);
  assert.equal(conditionalItemDropped(B(`No. A\u00A0nomination under subparagraph (c) does not require written notice [SO 296A(4)(d)].`), [S296]), true);
  assert.equal(conditionalItemDropped(B(`No. A nomination under subparagraph (c) does not require written notices [SO 296A(4)(d)].`), [S296]), true);
  assert.equal(conditionalItemDropped(B(`No. A nomination under subparagraph (c) does not require notice [SO 296A(4)(d)].`), [S296]), false);
});

test("read: any carrier word anywhere in the bottom line keeps the answer; words outside it do not", () => {
  const no = "No. A nomination under subparagraph (c) does not require written notice [SO 296A(4)(d)].";
  for (const extra of ["This is so if asked.", "The House decides.", "Agree first.", "A motion is pending.", "It was moved.", "See paragraph one."]) {
    assert.equal(conditionalItemDropped(B(`${no} ${extra}`), [S296]), false, extra);
  }
  for (const extra of ["It is under review.", "It does apply.", "Iffy.", "Houses differ.", "The rule stands."]) {
    assert.equal(conditionalItemDropped(B(`${no} ${extra}`), [S296]), true, extra);
  }
  // A carrier inside a citation bracket is not said.
  assert.equal(conditionalItemDropped(B(`${no} [SO 296A(4) motion]`), [S296]), true);
  // A carrier after the bottom line (a note paragraph) is not read.
  assert.equal(conditionalItemDropped(`Bottom line:\n${no}\n\nNote: if the House agrees, the bill is set down.`, [S296]), true);
});

test("read: the unit must be the witness label and still set the condition", () => {
  const line = B("No. A nomination under subparagraph (c) does not require written notice [SO 296A(4)(d)].");
  assert.equal(conditionalItemDropped(line, []), false);
  assert.equal(conditionalItemDropped(line, [{ ...S296, citationLabel: "SO 996" }]), false);
  assert.equal(conditionalItemDropped(line, [{ ...S296, citationLabel: null }]), false);
  assert.equal(conditionalItemDropped(line, [{ ...S296, sectionContent: null }]), false);
  assert.equal(conditionalItemDropped(line, [{ citationLabel: "SO 296A", sectionContent: "unrelated" }, S296]), true);
  // No if in the lead-in, or a lead-in that does not open a list: not a conditional item.
  assert.equal(conditionalItemDropped(line, [{ ...S296, sectionContent: S296.sectionContent.replace("If the House", "When the House") }]), false);
  assert.equal(conditionalItemDropped(line, [{ ...S296, sectionContent: S296.sectionContent.replace("(1),—", "(1).") }]), false);
  assert.equal(conditionalItemDropped(line, [{ ...S296, sectionContent: S296.sectionContent.replace("(1),—", "(1):") }]), true);
  assert.equal(conditionalItemDropped(line, [{ ...S296, sectionContent: S296.sectionContent.replace("If the House", "Gift. If the House") }]), true);
  assert.equal(conditionalItemDropped(line, [{ ...S296, sectionContent: S296.sectionContent.replace("If the House", "Ifthe House") }]), false);
  assert.equal(conditionalItemDropped(line, [{ ...S296, sectionContent: S296.sectionContent.replace("If the House", "Motif: the House") }]), false);
  // An item the unit no longer has under that pin.
  assert.equal(conditionalItemDropped(line, [{ ...S296, sectionContent: S296.sectionContent.replace("(d) a nomination", "(e) a nomination") }]), false);
  assert.equal(conditionalItemRead(S296.sectionContent, "SO 296A", "(4)"), null);
  assert.equal(conditionalItemRead("(1) If so,—\n\n(a) the thing is done.", "SO 1", "(1)"), null);
  assert.equal(conditionalItemRead(S296.sectionContent, "SO 296A", ""), null);
  assert.equal(conditionalItemRead("(4) If so,—\n\n(d) .", "SO 296A", "(4)(d)"), null);
});

test("read: item text loses its marker, trailing connector and stop, and carriers skip short and item words", () => {
  const body = "(2) The Registrar may exclude a record if, in the Registrar’s opinion,—\n\n(a) the record is old, and\n\n(b) the record is spent.";
  assert.deepEqual(conditionalItemRead(body, "Appendix B cl 18", "(2)(a)"), { item: "the record is old", carriers: new Set(["if", "registrar", "opinion"]) });
  assert.deepEqual(conditionalItemRead(body.replace("old, and", "old; or"), "Appendix B cl 18", "(2)(a)")?.item, "the record is old");
  assert.deepEqual(conditionalItemRead(body.replace("old, and", "old or"), "Appendix B cl 18", "(2)(a)")?.item, "the record is old");
  assert.deepEqual(conditionalItemRead(body, "Appendix B cl 18", "(2)(b)")?.item, "the record is spent");
  assert.deepEqual(conditionalItemRead(body.replace("opinion", "view of the record"), "Appendix B cl 18", "(2)(a)")?.carriers, new Set(["if", "registrar", "view"]));
  // The whole item is the restatement read, a line break inside it included.
  const wrapped = { citationLabel: "Appendix B cl 18", sectionContent: body.replace("old, and", "old\nand spent, and") };
  assert.equal(conditionalItemRead(wrapped.sectionContent, "Appendix B cl 18", "(2)(a)")?.item, "the record is old and spent");
  assert.equal(conditionalItemDropped(B("No. The record is old [Appendix B cl 18(2)(a)]."), [wrapped]), false);
  assert.equal(conditionalItemDropped(B("No. The record is old and spent [Appendix B cl 18(2)(a)]."), [wrapped]), true);
  const line = B("No. The record is old [Appendix B cl 18(2)(a)].");
  const unit = { citationLabel: "Appendix B cl 18", sectionContent: body };
  assert.equal(conditionalItemDropped(line, [unit]), true);
  assert.equal(conditionalItemDropped(B("No. The record is old [Appendix B cl 18(2)]."), [unit]), true);
  assert.equal(conditionalItemDropped(B("No. The record is old [Appendix B cl 18(2)(b)]."), [unit]), false);
  assert.equal(conditionalItemDropped(B("No. The record is old, in the Registrar’s view [Appendix B cl 18(2)(a)]."), [unit]), false);
  assert.equal(conditionalItemDropped(B("No. The record is old, in the opinion held [Appendix B cl 18(2)(a)]."), [unit]), false);
});

// The withhold code is a fixed wire value in the trace: the tests above import the constant, so it is pinned here as
// text. REAL unit SO 296A; SYNTHETIC question and line.
test("the withhold code is the literal wire value verify_bottom_line_open_condition, directly and in the route trace", async () => {
  assert.equal(CONDITION_DROPPED_CODE, "verify_bottom_line_open_condition");
  const c = onReal("SO 296A", "Is written notice needed for a member’s nomination under subparagraph (b)(i)?",
    "No. A nomination under subparagraph (b)(i) or (c) does not require written notice [SO 296A(4)].");
  for (const mode of MODES) {
    const result = await ask(c, mode);
    assert.deepEqual([result.served, result.code, result.removals], [false, "validation_rejected", ["verify_bottom_line_open_condition"]], mode);
  }
});

// A citation placed inside the restated item is not part of the item. REAL units, SYNTHETIC lines.
test("a citation inside the restated item still reads as the item: withheld on both REAL units, directly and in all five modes", async () => {
  const cases: Array<[string, string, string, string]> = [
    ["SO 296A", "Is written notice needed for a member’s nomination under subparagraph (b)(i)?",
      "No. A nomination under subparagraph (b)(i) or (c) does not [SO 296A(4)(d)] require written notice.", "member"],
    ["Appendix B cl 18", "Must the Registrar put in the summary information the member was not required to declare?",
      "No. The information is not required to be declared [Appendix B cl 18(2)(a)] by the member.", "Registrar"],
  ];
  for (const [label, question, line, actor] of cases) {
    assert.equal(conditionalItemDropped(bottom(line), [real(label)]), true, line);
    assert.deepEqual(await asAsked(onReal(label, question, line, actor)), Array(5).fill(WITHHELD), line);
  }
  // Bracket placement and spacing around it: at the start, middle or end of the item, with or without spaces.
  const unit = real("Appendix B cl 18");
  for (const line of [
    "No. The information [Appendix B cl 18(2)(a)] is not required to be declared by the member.",
    "No. The information is not required to be declared by the member [Appendix B cl 18(2)(a)].",
    "No. The information is not required to be declared by the[Appendix B cl 18(2)(a)]member.",
    "No. The information is not required [Appendix B cl 18] to be declared by the member.",
  ]) {
    assert.equal(conditionalItemDropped(bottom(line), [unit]), true, line);
  }
});

// SYNTHETIC unit bodies under a witness label, built to the REAL Appendix B cl 18(2) shape.
const entryBody = (end: string) =>
  `(2) The Registrar may withhold an entry if, in the Registrar’s opinion,—\n\n(a) the entry is stale${end}\n\n(b) the entry is minor.`;
test("read: an item ending in a semicolon, colon or comma with no connector loses that stop", () => {
  const line = bottom("No. The entry is stale [Appendix B cl 18(2)(a)].");
  for (const end of [";", ":", ",", ".", ", and", "; or"]) {
    assert.equal(conditionalItemRead(entryBody(end), "Appendix B cl 18", "(2)(a)")?.item, "the entry is stale", end);
    assert.equal(conditionalItemDropped(line, [{ citationLabel: "Appendix B cl 18", sectionContent: entryBody(end) }]), true, end);
  }
});

test("read: an item whose stop or connector is set off by a space is trimmed after the strip", () => {
  const line = bottom("No. The entry is stale, see [Appendix B cl 18(2)(a)].");
  for (const end of [" .", " ;", " :", " ,", " , and", " ; or"]) {
    assert.equal(conditionalItemRead(entryBody(end), "Appendix B cl 18", "(2)(a)")?.item, "the entry is stale", end);
    assert.equal(conditionalItemDropped(line, [{ citationLabel: "Appendix B cl 18", sectionContent: entryBody(end) }]), true, end);
  }
});

// Current reading pinned as it stands. SYNTHETIC unit bodies under a witness label, built to the REAL Appendix B
// cl 18(2) shape. One trailing stop is stripped, not a run of them; the marker and the space after it are stripped
// before the trailing connector is read.
const deskBody = (item: string) =>
  `(2) The Registrar may set aside a desk if, in the Registrar’s opinion,—\n\n(a) ${item}\n\n(b) the desk is unused.`;
test("read: only the last of a run of stops is stripped, so the item keeps the stop before it", () => {
  for (const [end, item] of [["..", "the desk is broken."], [".;", "the desk is broken."], [";.", "the desk is broken;"], [",,", "the desk is broken,"]]) {
    const unit = { citationLabel: "Appendix B cl 18", sectionContent: deskBody(`the desk is broken${end}`) };
    assert.equal(conditionalItemRead(unit.sectionContent, "Appendix B cl 18", "(2)(a)")?.item, item, end);
    assert.equal(conditionalItemDropped(bottom("No. The desk is broken [Appendix B cl 18(2)(a)]."), [unit]), false, end);
  }
});

test("read: an item that is only a connector word is read as that word, and a sentence containing it is withheld", () => {
  for (const word of ["and", "or"]) {
    const unit = { citationLabel: "Appendix B cl 18", sectionContent: deskBody(word) };
    assert.equal(conditionalItemRead(unit.sectionContent, "Appendix B cl 18", "(2)(a)")?.item, word, word);
  }
  const unit = { citationLabel: "Appendix B cl 18", sectionContent: deskBody("and") };
  assert.equal(conditionalItemDropped(bottom("No. The grandstand is shut [Appendix B cl 18(2)(a)]."), [unit]), true);
  assert.equal(conditionalItemDropped(bottom("No. The desk is shut [Appendix B cl 18(2)(a)]."), [unit]), false);
});

// Current marker reading pinned as it stands. SYNTHETIC unit bodies under a witness label, built to the REAL Appendix B
// cl 18(2) shape: a marker with no space before its text is still stripped, and a marker with no text is no item.
const shutterBody = (item: string) =>
  `(2) The Registrar may close a shutter if, in the Registrar’s opinion,—\n\n${item}\n\n(b) the shutter is unused.`;
test("read: a marker with no space before the item text is stripped, and the plain No restating it is withheld", () => {
  const unit = { citationLabel: "Appendix B cl 18", sectionContent: shutterBody("(a)the shutter is stuck.") };
  assert.equal(conditionalItemRead(unit.sectionContent, "Appendix B cl 18", "(2)(a)")?.item, "the shutter is stuck");
  assert.equal(conditionalItemDropped(bottom("No. The shutter is stuck [Appendix B cl 18(2)(a)]."), [unit]), true);
});

test("read: a marker with no item text is no item, so nothing is withheld on it", () => {
  for (const item of ["(a) ", "(a)"]) {
    const unit = { citationLabel: "Appendix B cl 18", sectionContent: shutterBody(item) };
    assert.equal(conditionalItemRead(unit.sectionContent, "Appendix B cl 18", "(2)(a)"), null, JSON.stringify(item));
    assert.equal(conditionalItemDropped(bottom("No. Under limb (a) the shutter stays open [Appendix B cl 18(2)(a)]."), [unit]), false, JSON.stringify(item));
  }
});
