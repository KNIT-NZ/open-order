// R5 (Option A): an absence claim about the Standing Orders, the rulings or the pack keeps
// its words but its citations become the existing [citation not verified] marker.
// CONSTRUCTED inputs and mocks only. No provider, database or network call is made.
import assert from "node:assert/strict";
import { canonicalCitationBrackets } from "../lib/citations/canonical-brackets";
import { UNANSWERED_PART_NOTICE } from "../lib/open-order/status-line";
import { absenceCitationEdit, isAbsenceClaimSentence, withholdAbsenceClaimCitations } from "../lib/procedural-reasoning";
import test from "node:test";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";
import { P807_ABSTAIN_TEXT } from "../lib/p807cq/apply";
import { EF_OK, QUOTE, authority } from "./answer-route-harness";

type RunAnswerRoute = typeof import("../lib/open-order/answer-route").runAnswerRoute;
let runAnswerRoute: RunAnswerRoute | undefined;
async function loadAnswerRoute(): Promise<RunAnswerRoute> {
  runAnswerRoute ??= (await import("../lib/open-order/answer-route")).runAnswerRoute;
  return runAnswerRoute;
}

// Model-written facet text. It must never reach any streamed event.
const FACET = "Zephyr facet about the quorum bell";
const CITED = `Bottom line:\n${QUOTE} [SO 1]\n\nWhat this means:\n${QUOTE} [SO 1]\n\nSettlement: supported`;

type Case = {
  draft?: string;
  answers?: boolean;
  unaddressed?: string[];
  reject?: string[];
  pack?: ProceduralSearchResult[];
  selects?: string[];
  role?: string;
};
type Event = { event: string; data: Record<string, unknown> };

async function ask(input: Case): Promise<{ events: Event[]; done: Record<string, unknown>; validatorCalls: number }> {
  const pack = input.pack ?? [authority("SO 1", "s1")];
  const draft = input.draft ?? CITED;
  let validatorCalls = 0;
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    const ok = (value: unknown): T => {
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    };
    if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
      return ok({
        selected: (input.selects ?? [pack[0].citationLabel]).map((citationLabel) => ({
          citationLabel, role: input.role ?? "governing", exactQuote: QUOTE,
          actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "governs the sitting",
        })),
        remainingUncertainties: [], explanation: "quoted",
      });
    }
    if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
      return ok({
        intent: "explain_rule", preferredCorpus: null, searchQueries: ["suspension of the sitting"],
        salientTerms: ["suspension"], notes: "synthetic",
        situation: {
          kind: "incident", actor: "member", setting: "Chamber", action: "suspend the sitting", affectedPerson: "",
          proceduralMoment: "debate", decisionQuestion: "May the House suspend the sitting?",
          materialFacts: ["an occurrence was recorded"], verb: "suspend", object: "sitting",
        },
      });
    }
    if (request.systemInstruction.includes("repair a missing Bottom line")) return ok({ bottomLine: "" });
    if (request.systemInstruction.includes("strict evidence-entailment validator")) validatorCalls += 1;
    const rejected = new Set(input.reject ?? []);
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    return ok({
      claims: found.map((match) => ({ id: match[1], supported: !rejected.has(match[1]), reason: "checked" })),
      responsiveness: {
        answersUserQuestion: input.answers ?? true,
        reason: "fits",
        unaddressedParts: input.unaddressed ?? [],
      },
    });
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
    return draft;
  };
  const response = await (await loadAnswerRoute())(
    new NextRequest("http://localhost/api/ai/answer", {
      method: "POST",
      body: JSON.stringify({ question: "May the House suspend the sitting?" }),
    }),
    {
      generateJson,
      streamText,
      loadEditionFacts: async () => EF_OK,
      searchProceduralAuthorities: async (): Promise<ProceduralSearchResponse> => ({
        query: "suspension", corpus: null, limit: 10, offset: 0, total: pack.length, hasMore: false, results: pack,
      }),
      loadHeadings: async () => [],
      selectV517ProductionAuthorities: async () => ({
        finalAuthorities: pack, prePruneLabels: [], selectedLabels: [], prunedRedundant: [],
        minObligationCoverage: 1, allObligationsComplete: true,
        obligationDetails: [{ coverage: 1, complete: true }],
        candidateCount: pack.length, evidenceAdmission: "synthetic", rejectedAuthorities: [],
      }),
    },
  );
  const text = await response.text();
  const events: Event[] = [];
  for (const block of text.split("\n\n")) {
    let event = "";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) event = line.slice(7).trim();
      else if (line.startsWith("data: ")) data.push(line.slice(6));
    }
    if (event && data.length > 0) events.push({ event, data: JSON.parse(data.join("\n")) as Record<string, unknown> });
  }
  const done = events.find((item) => item.event === "done")?.data;
  assert.ok(done, "the route sent a done event");
  return { events, done, validatorCalls };
}

const MARK = "[citation not verified]";
const w = (text: string) => withholdAbsenceClaimCitations(text);
const section = (heading: string, line: string) => `${heading}\n${line}`;
const SECTIONS = ["Bottom line:", "What this means:", "Your options:", "Risks or constraints:"];

const POSITIVE: Array<[string, string, string]> = [
  ["P1", "The Standing Orders do not provide for proxy voting in a select committee [SO 2].", `The Standing Orders do not provide for proxy voting in a select committee ${MARK}.`],
  ["P1 curly n\u2019t", "The Standing Orders don\u2019t expressly address a recall of the House [SO 2].", `The Standing Orders don\u2019t expressly address a recall of the House ${MARK}.`],
  ["P1 pack", "The retrieved sources do not mention a casting vote [SO 2].", `The retrieved sources do not mention a casting vote ${MARK}.`],
  ["P2", "The Speakers\u2019 Rulings are silent on this point [SR 48/2].", `The Speakers\u2019 Rulings are silent on this point ${MARK}.`],
  ["P3", "There is no express provision for a recorded abstention [SO 2].", `There is no express provision for a recorded abstention ${MARK}.`],
  ["P4", "No Standing Order deals with a remote division [SO 2].", `No Standing Order deals with a remote division ${MARK}.`],
  ["P4 found", "No provision in the retrieved sources was found on remote voting [SO 2].", `No provision in the retrieved sources was found on remote voting ${MARK}.`],
  ["P5", "Nothing in the Standing Orders expressly governs a recall [SO 2].", `Nothing in the Standing Orders expressly governs a recall ${MARK}.`],
  ["P6", "A recall is not provided for in the Standing Orders [SO 2].", `A recall is not provided for in the Standing Orders ${MARK}.`],
];

test("R5 detector: one positive per pattern, in every substantive section", () => {
  for (const [name, input, output] of POSITIVE) {
    assert.equal(isAbsenceClaimSentence(input), true, name);
    for (const heading of SECTIONS) {
      const line = heading === "Your options:" || heading === "Risks or constraints:" ? `- ${input}` : input;
      const expected = heading === "Your options:" || heading === "Risks or constraints:" ? `- ${output}` : output;
      const result = w(section(heading, line));
      assert.equal(result.text, section(heading, expected), `${name} ${heading}`);
      assert.equal(result.withheld, 1, `${name} ${heading}`);
    }
  }
  for (const [pattern, rows] of [["P1", 3], ["P2", 1], ["P3", 1], ["P4", 2], ["P5", 1], ["P6", 1]] as const) {
    assert.equal(POSITIVE.filter(([name]) => name.split(" ")[0] === pattern).length, rows, pattern);
  }
});

test("R5 detector: normative sentences are not caught", () => {
  const lines = [
    "The Standing Orders do not allow proxy voting [SO 2].",
    "The Standing Orders do not permit a member to vote twice [SO 2].",
    "The Standing Orders require notice of the motion [SO 2].",
    "A member must not vote by proxy [SO 2].",
    "A member may not speak twice in the same debate [SO 2].",
    "The Speaker must put the question [SO 2].",
    "The House cannot suspend the sitting without a motion [SO 2].",
    "The Standing Orders prohibit a member from interrupting [SO 2].",
  ];
  for (const line of lines) {
    assert.equal(isAbsenceClaimSentence(line), false, line);
    const text = section("What this means:", line);
    assert.deepEqual(w(text), { text, withheld: 0 }, line);
  }
});

test("R5 detector: absence claims about a specific Standing Order subject are not caught", () => {
  const lines = [
    "This Standing Order does not apply to a provision of a bill [SO 263].",
    "Standing Order 98 does not provide for notice in that case [SO 98].",
    "SO 40 does not specify a time limit [SO 40].",
    "Nothing in this Standing Order requires a member to declare that interest [SO 166].",
    "This Standing Order is silent on the timing [SO 40].",
    "This Standing Order does not provide for a time limit [SO 40].",
    "The Standing Order does not specify the form of notice [SO 40].",
    "Standing Order 41 does not mention a casting vote [SO 41].",
  ];
  for (const line of lines) {
    assert.equal(isAbsenceClaimSentence(line), false, line);
    const text = section("Bottom line:", line);
    assert.deepEqual(w(text), { text, withheld: 0 }, line);
  }
});

test("R5 detector: quoted text, Best authorities, sentence scope, several brackets and idempotence", () => {
  const quoted = section("What this means:", "The ruling records that \"the Standing Orders do not provide for it\" [SR 48/2].");
  assert.deepEqual(w(quoted), { text: quoted, withheld: 0 });
  const best = "Best authorities to inspect or cite:\n- [SO 2] The Standing Orders do not provide for proxy voting";
  assert.deepEqual(w(best), { text: best, withheld: 0 });
  const mixed = w(section("What this means:", "The Speaker may set a time limit [SO 1]. The Standing Orders do not specify one [SO 2]."));
  assert.equal(mixed.text, section("What this means:", `The Speaker may set a time limit [SO 1]. The Standing Orders do not specify one ${MARK}.`));
  assert.equal(mixed.withheld, 1);
  const several = w(section("What this means:", "The Standing Orders do not provide for it [SO 2] [SR 48/2]."));
  assert.equal(several.text, section("What this means:", `The Standing Orders do not provide for it ${MARK}.`));
  assert.equal(several.withheld, 1);
  const mixedMark = w(section("What this means:", `The Standing Orders do not provide for it [SO 2] ${MARK}.`));
  assert.equal(mixedMark.text, section("What this means:", `The Standing Orders do not provide for it ${MARK}.`));
  for (const row of POSITIVE) {
    const once = w(section("What this means:", row[1]));
    assert.deepEqual(w(once.text), { text: once.text, withheld: 0 }, row[0]);
  }
  const markOnly = section("Bottom line:", `The Standing Orders do not provide for proxy voting ${MARK}.`);
  assert.deepEqual(w(markOnly), { text: markOnly, withheld: 0 });
  const uncited = section("Bottom line:", "The Standing Orders do not provide for proxy voting.");
  assert.deepEqual(w(uncited), { text: uncited, withheld: 0 });
  assert.equal(absenceCitationEdit(0), null);
  assert.equal(absenceCitationEdit(2), "withheld_absence_citations=2");
  assert.equal(absenceCitationEdit(250), "withheld_absence_citations=99");
});

test("R5 detector: R3 canonical-bracket splitting leaves the marker untouched", () => {
  const auth = [
    { citationLabel: "SO 1", sectionContent: QUOTE },
    { citationLabel: "SO 2", sectionContent: QUOTE },
    { citationLabel: "48/2", sectionContent: QUOTE, documentCorpus: "speakers_rulings" },
  ];
  const draft = [
    "Bottom line:",
    `${QUOTE} [SO 1, 2].`,
    "",
    "What this means:",
    "The Standing Orders do not provide for proxy voting [SO 1, 2].",
    "The Speakers\u2019 Rulings are silent on it [SO 2; 48/2].",
  ].join("\n");
  const withheld = w(draft);
  assert.equal(withheld.withheld, 2);
  const canonical = canonicalCitationBrackets(withheld.text, auth);
  assert.match(canonical, /\[SO 1\] \[SO 2\]\./);
  assert.ok(canonical.includes(`The Standing Orders do not provide for proxy voting ${MARK}.`));
  assert.ok(canonical.includes(`The Speakers\u2019 Rulings are silent on it ${MARK}.`));
  assert.equal(canonical.split(MARK).length, 3);
  assert.equal(canonicalCitationBrackets(canonical, auth), canonical);
});

const PACK2 = () => [authority("SO 1", "s1"), authority("SO 2", "s2")];
const REPRO = [
  "Bottom line:",
  `${QUOTE} [SO 1].`,
  "",
  "What this means:",
  "The Standing Orders do not provide for proxy voting in a select committee [SO 2].",
  "",
  "Best authorities to inspect or cite:",
  "- [SO 1] Suspension",
  "- [SO 2] Suspension",
  "",
  "Settlement: supported",
].join("\n");
const listed = (done: Record<string, unknown>) =>
  ((done.authorities ?? []) as Array<{ citationLabel?: string }>).map((item) => item.citationLabel).sort();
const line = (done: Record<string, unknown>) => done.statusLine as { status?: string; unansweredPart?: unknown };

test("R5 route: an absence line loses its off-topic source, keeps its words, and the answer is partial", async () => {
  const { done, events } = await ask({ pack: PACK2(), selects: ["SO 1", "SO 2"], draft: REPRO, unaddressed: [] });
  const answer = String(done.answerText);
  assert.equal(done.fallbackCode, "none");
  assert.ok(answer.includes(`The Standing Orders do not provide for proxy voting in a select committee ${MARK}.`));
  assert.equal(answer.includes("[SO 2]"), false);
  assert.deepEqual(listed(done), ["SO 1"]);
  assert.equal(done.answerState, "partial");
  assert.equal(line(done).status, "partial");
  assert.ok((done.answerEdits as string[]).includes("withheld_absence_citations=1"));
  // The R4b notice is not raised by an R5 partial alone.
  assert.equal(Object.prototype.hasOwnProperty.call(line(done), "unansweredPart"), false);
  assert.equal(JSON.stringify(events).includes(UNANSWERED_PART_NOTICE), false);
  const panel = (events.find((item) => item.event === "authorities")?.data.authorities ?? []) as Array<{ citationLabel?: string }>;
  assert.deepEqual(panel.map((item) => item.citationLabel), ["SO 1"]);
});

test("R5 route: an absence-only Bottom line is still served, with the marker, as partial", async () => {
  const { done } = await ask({
    pack: PACK2(), selects: ["SO 1", "SO 2"], unaddressed: [],
    draft: `Bottom line:\nNo. The Standing Orders do not provide for proxy voting in a select committee [SO 1].\n\nSettlement: supported`,
  });
  assert.equal(done.fallbackCode, "none");
  assert.equal(done.answerState, "partial");
  assert.ok(String(done.answerText).includes(`The Standing Orders do not provide for proxy voting in a select committee ${MARK}.`));
  assert.equal(Object.prototype.hasOwnProperty.call(line(done), "unansweredPart"), false);
});

test("R5 route: it applies on the R4 facet-only honest partial too, and the R4b notice still shows", async () => {
  const { done, events } = await ask({ pack: PACK2(), selects: ["SO 1", "SO 2"], draft: REPRO, unaddressed: [FACET] });
  const answer = String(done.answerText);
  assert.equal(done.fallbackCode, "none");
  assert.equal(done.answerState, "partial");
  assert.ok(answer.includes(`The Standing Orders do not provide for proxy voting in a select committee ${MARK}.`));
  assert.equal(answer.includes("[SO 2]"), false);
  assert.deepEqual(listed(done), ["SO 1"]);
  assert.ok((done.answerEdits as string[]).includes("withheld_absence_citations=1"));
  assert.equal(line(done).status, "partial");
  assert.equal(line(done).unansweredPart, true);
  assert.equal(JSON.stringify(events).includes(FACET), false);
  // The facet-only partial without an absence line still shows the notice and has no R5 edit.
  const plain = await ask({ unaddressed: [FACET] });
  assert.equal(line(plain.done).unansweredPart, true);
  assert.equal((plain.done.answerEdits as string[]).some((edit) => edit.startsWith("withheld_absence_citations=")), false);
});

test("R5 route: answers without absence wording are unchanged", async () => {
  const control = await ask({ unaddressed: [] });
  assert.equal(control.done.answerState, "supported");
  assert.deepEqual(control.done.answerEdits, []);
  const normative = await ask({
    pack: PACK2(), selects: ["SO 1", "SO 2"], unaddressed: [],
    draft: `Bottom line:\n${QUOTE} [SO 1].\n\nWhat this means:\nThe Standing Orders do not allow proxy voting [SO 2].\n\nSettlement: supported`,
  });
  assert.equal(normative.done.answerState, "supported");
  assert.deepEqual(listed(normative.done), ["SO 1", "SO 2"]);
  assert.ok(String(normative.done.answerText).includes("The Standing Orders do not allow proxy voting [SO 2]."));
});

test("R5 v3 C1: a sentence naming a specific unit outside its brackets is never caught", () => {
  const lines = [
    "There is no provision for proxy voting in SO 40 [SO 40].",
    "Under Standing Order 98, there is no procedure for a second reading debate [SO 98].",
    "There is no provision for proxy voting in S.O. 40 [SO 40].",
    "There is no provision for a recall in Standing Order 98(2)(a) [SO 98].",
    "There is no express provision for that in this Standing Order [SO 40].",
    "That Standing Order is silent on the timing [SO 40].",
    "There is no provision for a casting vote in the Standing Order [SO 40].",
    "There is no provision for it in SR 48/2 [SR 48/2].",
    "There is no express provision for it in Speakers ruling 48/2 [SR 48/2].",
    "There is no express provision for it in Speakers\u2019 ruling 48/2 [SR 48/2].",
    "There is no provision for a time limit in Appendix A [SO 2].",
  ];
  for (const text of lines) {
    assert.equal(isAbsenceClaimSentence(text), false, text);
    const body = section("What this means:", text);
    assert.deepEqual(w(body), { text: body, withheld: 0 }, text);
  }
  // The same sentences with the unit named only inside the bracket, and plural
  // "the Standing Orders", are still caught.
  const caught = [
    ["There is no provision for proxy voting [SO 40].", `There is no provision for proxy voting ${MARK}.`],
    ["There is no provision for proxy voting in the Standing Orders [SO 40].", `There is no provision for proxy voting in the Standing Orders ${MARK}.`],
    ["The Standing Orders do not provide for proxy voting [SO 40].", `The Standing Orders do not provide for proxy voting ${MARK}.`],
    ["There is no provision for it in the Speakers\u2019 Rulings [SR 48/2].", `There is no provision for it in the Speakers\u2019 Rulings ${MARK}.`],
  ];
  for (const [input, output] of caught) {
    assert.equal(isAbsenceClaimSentence(input), true, input);
    assert.deepEqual(w(section("What this means:", input)), { text: section("What this means:", output), withheld: 1 }, input);
  }
});

test("R5 v3 C2: a bracket after sentence-end punctuation closes that sentence, and the next keeps its citation", () => {
  const after = w(section("What this means:", "The Standing Orders do not provide for proxy voting. [SO 2] The House may suspend the sitting [SO 1]."));
  assert.equal(after.text, section("What this means:", `The Standing Orders do not provide for proxy voting. ${MARK} The House may suspend the sitting [SO 1].`));
  assert.equal(after.withheld, 1);
  const before = w(section("What this means:", "The Standing Orders do not provide for proxy voting [SO 2]. The House may suspend the sitting [SO 1]."));
  assert.equal(before.text, section("What this means:", `The Standing Orders do not provide for proxy voting ${MARK}. The House may suspend the sitting [SO 1].`));
  assert.equal(before.withheld, 1);
  for (const end of ["?", "!"]) {
    const other = w(section("What this means:", `Is there no provision for proxy voting${end} [SO 2] The House may suspend the sitting [SO 1].`));
    assert.ok(other.text.endsWith("The House may suspend the sitting [SO 1]."), end);
  }
  const twoBrackets = w(section("What this means:", "The Standing Orders do not provide for it. [SO 2] [SO 3] A member may move a motion [SO 1]."));
  assert.equal(twoBrackets.text, section("What this means:", `The Standing Orders do not provide for it. ${MARK} A member may move a motion [SO 1].`));
  // A normative sentence first and an absence sentence second: only the second loses its source.
  const reversed = w(section("What this means:", "The House may suspend the sitting. [SO 1] The Standing Orders do not provide for proxy voting [SO 2]."));
  assert.equal(reversed.text, section("What this means:", `The House may suspend the sitting. [SO 1] The Standing Orders do not provide for proxy voting ${MARK}.`));
  // A bracket at the end of the line after the stop stays with that sentence.
  const tail = w(section("What this means:", "The Standing Orders do not provide for proxy voting. [SO 2]"));
  assert.equal(tail.text, section("What this means:", `The Standing Orders do not provide for proxy voting. ${MARK}`));
  for (const row of [after, before, twoBrackets, reversed, tail]) assert.deepEqual(w(row.text), { text: row.text, withheld: 0 });
});

test("R5 v3 C2 route: a source cited only by the sentence after an absence sentence stays listed", async () => {
  for (const middle of [
    "The Standing Orders do not provide for proxy voting in a select committee. [SO 2] The House may suspend the sitting [SO 3].",
    "The Standing Orders do not provide for proxy voting in a select committee [SO 2]. The House may suspend the sitting [SO 3].",
  ]) {
    const { done } = await ask({
      pack: [authority("SO 1", "s1"), authority("SO 2", "s2"), authority("SO 3", "s3")],
      selects: ["SO 1", "SO 2", "SO 3"], unaddressed: [],
      draft: `Bottom line:\n${QUOTE} [SO 1].\n\nWhat this means:\n${middle}\n\nSettlement: supported`,
    });
    const answer = String(done.answerText);
    assert.equal(done.fallbackCode, "none", middle);
    assert.ok(answer.includes("The House may suspend the sitting [SO 3]."), answer);
    assert.equal(answer.includes("[SO 2]"), false, middle);
    assert.deepEqual(listed(done), ["SO 1", "SO 3"], middle);
    assert.equal(done.answerState, "partial", middle);
    assert.ok((done.answerEdits as string[]).includes("withheld_absence_citations=1"), middle);
  }
});

test("R5 v4 C4: a unit name split by an abbreviation stop is still seen, and No. forms are units", () => {
  const lines = [
    "Under Standing Order No. 98, there is no procedure for a second debate [SO 98].",
    "Under S.O. No. 98, there is no procedure for a second debate [SO 98].",
    "Under SO No. 98, there is no procedure for a second debate [SO 98].",
    "There is no provision for proxy voting in Standing Order No. 98(2) [SO 98].",
    "The Standing Orders do not provide for proxy voting, as S.O. 40 shows [SO 40].",
  ];
  for (const text of lines) {
    const body = section("What this means:", text);
    assert.deepEqual(w(body), { text: body, withheld: 0 }, text);
  }
  for (const text of ["There is no provision for proxy voting in S.O. No. 98 [SO 98].", "There is no provision for proxy voting in SO No. 98 [SO 98]."]) {
    assert.equal(isAbsenceClaimSentence(text), false, text);
  }
  // V4 re-pin: the unit is named before an instrument-wide absence clause, so the claim is about the instrument and is caught.
  const unitFirst = "Under S.O. 98, the Standing Orders do not provide for proxy voting [SO 98].";
  assert.deepEqual(w(section("What this means:", unitFirst)), { text: section("What this means:", unitFirst.replace("[SO 98]", MARK)), withheld: 1 });
  // The joins do not hide a real absence claim: an abbreviation inside it keeps it whole,
  // "No." before a word still ends a sentence, and the next sentence keeps its citation.
  const eg = w(section("What this means:", "The Standing Orders do not provide for proxy voting, e.g. in a select committee [SO 2]."));
  assert.equal(eg.text, section("What this means:", `The Standing Orders do not provide for proxy voting, e.g. in a select committee ${MARK}.`));
  const cl = w(section("What this means:", "The Standing Orders do not provide for it under cl. 3 of the bill [SO 2]. The House may sit [SO 1]."));
  assert.equal(cl.text, section("What this means:", `The Standing Orders do not provide for it under cl. 3 of the bill ${MARK}. The House may sit [SO 1].`));
  const no = w(section("Bottom line:", "No. The Standing Orders do not provide for proxy voting [SO 2]. The House may sit [SO 1]."));
  assert.equal(no.text, section("Bottom line:", `No. The Standing Orders do not provide for proxy voting ${MARK}. The House may sit [SO 1].`));
  const answerNo = w(section("What this means:", "The answer under SO 40 is no. The Standing Orders do not provide for proxy voting [SO 2]."));
  assert.equal(answerNo.text, section("What this means:", `The answer under SO 40 is no. The Standing Orders do not provide for proxy voting ${MARK}.`));
  for (const row of [eg, cl, no, answerNo]) {
    assert.equal(row.withheld, 1);
    assert.deepEqual(w(row.text), { text: row.text, withheld: 0 });
  }
});

test("R5 v4 C4 route: both C4 sentences keep their citation and source, and the answer stays supported", async () => {
  for (const middle of [
    "Under Standing Order No. 98, there is no procedure for a second debate [SO 98].",
  ]) {
    const { done } = await ask({
      pack: [authority("SO 1", "s1"), authority("SO 98", "s98")],
      selects: ["SO 1", "SO 98"], unaddressed: [],
      draft: `Bottom line:\n${QUOTE} [SO 1].\n\nWhat this means:\n${middle}\n\nSettlement: supported`,
    });
    const answer = String(done.answerText);
    assert.equal(done.fallbackCode, "none", middle);
    assert.ok(answer.includes(middle), answer);
    assert.equal(answer.includes(MARK), false, middle);
    assert.deepEqual(listed(done), ["SO 1", "SO 98"], middle);
    assert.equal(done.answerState, "supported", middle);
    assert.equal((done.answerEdits as string[]).some((edit) => edit.startsWith("withheld_absence_citations=")), false, middle);
  }
  for (const middle of [
    "Under S.O. 98, the Standing Orders do not provide for proxy voting [SO 98].", // V4 re-pin: the unit is named before an instrument-wide absence clause, so the claim is about the instrument and is caught.
  ]) {
    const { done } = await ask({
      pack: [authority("SO 1", "s1"), authority("SO 98", "s98")],
      selects: ["SO 1", "SO 98"], unaddressed: [],
      draft: `Bottom line:\n${QUOTE} [SO 1].\n\nWhat this means:\n${middle}\n\nSettlement: supported`,
    });
    const answer = String(done.answerText);
    assert.equal(done.fallbackCode, "none", middle);
    assert.ok(answer.includes(middle.replace("[SO 98]", MARK)), answer);
    assert.equal(answer.includes("[SO 98]"), false, middle);
    assert.deepEqual(listed(done), ["SO 1"], middle);
    assert.equal(done.answerState, "partial", middle);
    assert.ok((done.answerEdits as string[]).includes("withheld_absence_citations=1"), middle);
  }
});

const CASING_ROWS = [
  "Under s.o. 98, the Standing Orders do not provide for proxy voting [SO 98].", // V4 re-pin: the unit is named before an instrument-wide absence clause, so the claim is about the instrument and is caught.
  "Under s.o. 98 the Standing Orders do not provide for proxy voting [SO 98].", // V4 re-pin: the unit is named before an instrument-wide absence clause, so the claim is about the instrument and is caught.
  "Under S.o. 98, there is no procedure for a second debate [SO 98].",
  "Under s. o. 98, there is no procedure for a second debate [SO 98].",
  "Under S. O. 98, there is no procedure for a second debate [SO 98].",
  "Under S.O. no. 98, there is no procedure for a second debate [SO 98].",
  "Under s.o. No. 98, there is no procedure for a second debate [SO 98].",
  "Under SO. 98, there is no procedure for a second debate [SO 98].",
  "Under SO NO. 98, there is no procedure for a second debate [SO 98].",
  "Under standing order 98, there is no procedure for a second debate [SO 98].",
  "Under Standing order No. 98, there is no procedure for a second debate [SO 98].",
  "Under STANDING ORDER NO. 98, there is no procedure for a second debate [SO 98].",
  "There is no provision for proxy voting in this standing order [SO 98].",
  "There is no provision for proxy voting in THE STANDING ORDER [SO 98].",
  "There is no provision for proxy voting in sr 48/2 [SO 98].",
  "There is no provision for proxy voting in speakers ruling 48/2 [SO 98].",
  "There is no provision for proxy voting in SPEAKER\u2019S RULING 48/2 [SO 98].",
  "There is no provision for proxy voting in appendix A [SO 98].",
  "There is no provision for proxy voting in APPENDIX B [SO 98].",
];

test("R5 v5 casing: every specific-unit form is seen in any case where it cannot be ordinary English", () => {
  for (const text of CASING_ROWS.slice(2)) {
    const body = section("What this means:", text);
    assert.deepEqual(w(body), { text: body, withheld: 0 }, text);
  }
  for (const text of CASING_ROWS.slice(0, 2)) {
    assert.deepEqual(w(section("What this means:", text)), { text: section("What this means:", text.replace("[SO 98]", MARK)), withheld: 1 }, text);
  }
  // Ordinary English stays ordinary: lower-case "so 5", sentence-start "So 40", a sentence
  // ending in "so." and "appendix a member" do not name a unit, so these are still caught
  // or keep the next sentence apart.
  const caught = [
    "The Standing Orders do not provide for proxy voting, so 5 members cannot vote by proxy [SO 2].",
    "So 40 members may object, as there is no provision for proxy voting [SO 2].",
    "There is no provision for proxy voting in the appendix a member cites [SO 2].",
  ];
  for (const text of caught) {
    const result = w(section("What this means:", text));
    assert.equal(result.withheld, 1, text);
    assert.ok(result.text.includes(MARK), text);
  }
  const saidSo = section("What this means:", "The Standing Orders do not provide for proxy voting, and the Speaker has said so. 40 members may still vote in person [SO 1].");
  assert.deepEqual(w(saidSo), { text: saidSo, withheld: 0 });
  const spacedS = w(section("What this means:", "He signed as Mr s. Others say there is no provision for proxy voting [SO 2]."));
  assert.equal(spacedS.withheld, 1);
});

test("R5 v5 casing route: lower-case and mixed-case unit names keep their citation and source", async () => {
  for (const middle of [CASING_ROWS[0], CASING_ROWS[1]]) {
    const { done } = await ask({
      pack: [authority("SO 1", "s1"), authority("SO 98", "s98")],
      selects: ["SO 1", "SO 98"], unaddressed: [],
      draft: `Bottom line:\n${QUOTE} [SO 1].\n\nWhat this means:\n${middle}\n\nSettlement: supported`,
    });
    const answer = String(done.answerText);
    assert.equal(done.fallbackCode, "none", middle);
    assert.ok(answer.includes(middle.replace("[SO 98]", MARK)), answer);
    assert.equal(answer.includes("[SO 98]"), false, middle);
    assert.deepEqual(listed(done), ["SO 1"], middle);
    assert.equal(done.answerState, "partial", middle);
    assert.ok((done.answerEdits as string[]).includes("withheld_absence_citations=1"), middle);
  }
  for (const middle of [
    CASING_ROWS[6], CASING_ROWS[5], CASING_ROWS[9], CASING_ROWS[10], CASING_ROWS[11], CASING_ROWS[12],
  ]) {
    const { done } = await ask({
      pack: [authority("SO 1", "s1"), authority("SO 98", "s98")],
      selects: ["SO 1", "SO 98"], unaddressed: [],
      draft: `Bottom line:\n${QUOTE} [SO 1].\n\nWhat this means:\n${middle}\n\nSettlement: supported`,
    });
    const answer = String(done.answerText);
    assert.equal(done.fallbackCode, "none", middle);
    assert.ok(answer.includes(middle), answer);
    assert.equal(answer.includes(MARK), false, middle);
    assert.deepEqual(listed(done), ["SO 1", "SO 98"], middle);
    assert.equal(done.answerState, "supported", middle);
  }
  // A ruling named in lower case, with that ruling in the pack.
  for (const middle of [
    "There is no provision for proxy voting in speakers ruling 48/2 [SR 48/2].",
    "There is no provision for proxy voting in sr 48/2 [SR 48/2].",
  ]) {
    const { done } = await ask({
      pack: [authority("SO 1", "s1"), authority("48/2", "r48", "speakers_rulings")],
      selects: ["SO 1", "48/2"], unaddressed: [],
      draft: `Bottom line:\n${QUOTE} [SO 1].\n\nWhat this means:\n${middle}\n\nSettlement: supported`,
    });
    const answer = String(done.answerText);
    assert.equal(done.fallbackCode, "none", middle);
    assert.equal(answer.includes(MARK), false, answer);
    assert.ok(answer.includes("[SR 48/2]"), answer);
    assert.deepEqual(listed(done), ["48/2", "SO 1"], middle);
    assert.equal(done.answerState, "supported", middle);
  }
});

const BARE_ABBREVIATIONS = ["SO.", "S.O.", "s.o.", "s. o."];
const bareRow = (abbreviation: string, normative: string) =>
  `The Speaker must call the member to order [${normative}] under the ${abbreviation} The Standing Orders do not provide for proxy voting in a select committee [SO 2].`;

test("R5 v6 B1: a unit abbreviation with no number after it does not join the next sentence", () => {
  for (const abbreviation of BARE_ABBREVIATIONS) {
    const result = w(section("What this means:", bareRow(abbreviation, "SO 1")));
    assert.equal(
      result.text,
      section("What this means:", `The Speaker must call the member to order [SO 1] under the ${abbreviation} The Standing Orders do not provide for proxy voting in a select committee ${MARK}.`),
      abbreviation,
    );
    assert.equal(result.withheld, 1, abbreviation);
    assert.deepEqual(w(result.text), { text: result.text, withheld: 0 }, abbreviation);
  }
  const mr = w(section("What this means:", "He signed as Mr s. o. The Standing Orders do not provide for proxy voting [SO 2]."));
  assert.equal(mr.text, section("What this means:", `He signed as Mr s. o. The Standing Orders do not provide for proxy voting ${MARK}.`));
  // The spaced form joins its "o." only before a number, even when the "o." fragment runs on.
  const runOn = w(section("What this means:", "The Speaker must call the member to order [SO 1] under the s. o. (as it is called) there is no provision for proxy voting [SO 2]."));
  assert.equal(runOn.text, section("What this means:", `The Speaker must call the member to order [SO 1] under the s. o. (as it is called) there is no provision for proxy voting ${MARK}.`));
  assert.equal(runOn.withheld, 1);
  // With a number after them (directly or after No.) the joins still happen.
  // V4 re-pin: the unit is named before an instrument-wide absence clause, so the claim is about the instrument and is caught.
  for (const abbreviation of BARE_ABBREVIATIONS) {
    for (const number of ["98", "No. 98", "no. 98"]) {
      const text = `Under ${abbreviation} ${number}, the Standing Orders do not provide for proxy voting [SO 98].`;
      assert.deepEqual(w(section("What this means:", text)), { text: section("What this means:", text.replace("[SO 98]", MARK)), withheld: 1 }, text);
    }
  }
});

test("R5 v6 B1 route: the normative sentence before a bare abbreviation keeps its citation and source", async () => {
  for (const abbreviation of BARE_ABBREVIATIONS) {
    const { done } = await ask({
      pack: [authority("SO 1", "s1"), authority("SO 2", "s2"), authority("SO 3", "s3")],
      selects: ["SO 1", "SO 2", "SO 3"], unaddressed: [],
      draft: `Bottom line:\n${QUOTE} [SO 1].\n\nWhat this means:\n${bareRow(abbreviation, "SO 3")}\n\nSettlement: supported`,
    });
    const answer = String(done.answerText);
    assert.equal(done.fallbackCode, "none", abbreviation);
    // The earlier prose prune drops the lone "o." fragment of the spaced form (base behaviour);
    // the normative bracket and the caught absence sentence are what this test pins.
    const kept = abbreviation === "s. o." ? "s." : abbreviation;
    assert.ok(answer.includes(`The Speaker must call the member to order [SO 3] under the ${kept} The Standing Orders do not provide for proxy voting in a select committee ${MARK}.`), answer);
    assert.equal(answer.includes("[SO 2]"), false, abbreviation);
    assert.deepEqual(listed(done), ["SO 1", "SO 3"], abbreviation);
    assert.equal(done.answerState, "partial", abbreviation);
    assert.ok((done.answerEdits as string[]).includes("withheld_absence_citations=1"), abbreviation);
  }
});

const ABS = "the Standing Orders do not provide for proxy voting in a select committee";
const C3_ROWS: Array<[string, string, string, number]> = [
  ["e.g.", "The Speaker must call the member to order [SO 1] e.g. The Standing Orders do not provide for proxy voting in a select committee [SO 2].", `The Speaker must call the member to order [SO 1] e.g. The Standing Orders do not provide for proxy voting in a select committee ${MARK}.`, 1],
  ["i.e.", `The Speaker must call the member to order [SO 1], i.e. ${ABS} [SO 2].`, `The Speaker must call the member to order [SO 1], i.e. ${ABS} ${MARK}.`, 1],
  ["semicolon", `The Speaker must call the member to order [SO 1]; ${ABS} [SO 2].`, `The Speaker must call the member to order [SO 1]; ${ABS} ${MARK}.`, 1],
  ["but", `The Speaker may set a time limit [SO 1], but ${ABS} [SO 2].`, `The Speaker may set a time limit [SO 1], but ${ABS} ${MARK}.`, 1],
  // C3 v2: everything from the first absence clause on is withheld as one span (one marker).
  ["absence first (residual: the later normative clause is withheld too)", "The Standing Orders do not provide for proxy voting [SO 2], but a member may be paired [SO 1].", `The Standing Orders do not provide for proxy voting ${MARK}, but a member may be paired.`, 1],
  ["two absence segments", "The Standing Orders do not provide for proxy voting [SO 2], and there is no procedure for a recall [SO 3].", `The Standing Orders do not provide for proxy voting ${MARK}, and there is no procedure for a recall.`, 1],
  ["grouped brackets", `The Speaker must call the member to order [SO 1] e.g. The Standing Orders do not provide for it [SO 2] [SR 48/2].`, `The Speaker must call the member to order [SO 1] e.g. The Standing Orders do not provide for it ${MARK}.`, 1],
  ["three segments", `A member may move a motion [SO 1]; ${ABS} [SO 2]; the Speaker decides [SO 3].`, `A member may move a motion [SO 1]; ${ABS} ${MARK}; the Speaker decides.`, 1],
];

test("C3 unit: in a mixed sentence only the absence clause loses its citation; normative clauses keep theirs", () => {
  for (const [name, input, output, count] of C3_ROWS) {
    const result = w(section("What this means:", input));
    assert.equal(result.text, section("What this means:", output), name);
    assert.equal(result.withheld, count, name);
    assert.deepEqual(w(result.text), { text: result.text, withheld: 0 }, name);
  }
  // Conservative cases keep the whole-sentence behaviour.
  const whole: Array<[string, string, string]> = [
    // One citation group, conjunction (decision 2): the whole sentence is caught.
    ["single bracket, normative first", "The Speaker may set a time limit, but the Standing Orders do not specify one [SO 2].", `The Speaker may set a time limit, but the Standing Orders do not specify one ${MARK}.`],
    ["single bracket, absence first", "The Standing Orders do not specify a limit, but the Speaker may set one [SO 2].", `The Standing Orders do not specify a limit, but the Speaker may set one ${MARK}.`],
    // The claim spans a bracket, so no segment is an absence clause alone: all groups go.
    ["claim spans a bracket", "The Standing Orders [SO 2] do not provide for proxy voting [SO 3].", `The Standing Orders ${MARK} do not provide for proxy voting.`],
    // An absence tail after the last group withholds that group only.
    ["absence tail", "A member may move a motion [SO 1], and the Speaker may allow it [SO 3] because there is no provision for proxy voting.", `A member may move a motion [SO 1], and the Speaker may allow it ${MARK} because there is no provision for proxy voting.`],
  ];
  for (const [name, input, output] of whole) {
    const result = w(section("What this means:", input));
    assert.equal(result.text, section("What this means:", output), name);
    assert.equal(result.withheld, 1, name);
  }
  // Untouched: no absence clause, or a sentence naming a specific unit (the scope rule is sentence-level).
  for (const text of [
    "The Speaker must call the member to order [SO 1]; a member may be paired [SO 2].",
    "Under SO 40 the Speaker may rule [SO 40]; there is no provision for proxy voting [SO 2].",
  ]) {
    const body = section("What this means:", text);
    assert.deepEqual(w(body), { text: body, withheld: 0 }, text);
  }
});

const PACK4 = () => [authority("SO 1", "s1"), authority("SO 2", "s2"), authority("SO 3", "s3"), authority("SO 4", "s4")];
const c3Draft = (middle: string) => `Bottom line:\n${QUOTE} [SO 1].\n\nWhat this means:\n${middle}\n\nSettlement: supported`;

test("C3 route: the normative clause keeps its pill and source; only the absence clause source drops", async () => {
  for (const middle of [
    "The Speaker must call the member to order [SO 3] e.g. The Standing Orders do not provide for proxy voting in a select committee [SO 2].",
    `The Speaker must call the member to order [SO 3], i.e. ${ABS} [SO 2].`,
    `The Speaker must call the member to order [SO 3]; ${ABS} [SO 2].`,
    `The Speaker may set a time limit [SO 3], but ${ABS} [SO 2].`,
  ]) {
    const { done } = await ask({ pack: PACK4(), selects: ["SO 1", "SO 2", "SO 3", "SO 4"], draft: c3Draft(middle), unaddressed: [] });
    const answer = String(done.answerText);
    assert.equal(done.fallbackCode, "none", middle);
    assert.ok(answer.includes("[SO 3]"), answer);
    assert.equal(answer.includes("[SO 2]"), false, answer);
    assert.equal(answer.split(MARK).length, 2, answer);
    assert.deepEqual(listed(done), ["SO 1", "SO 3"], middle);
    assert.equal(done.answerState, "partial", middle);
    assert.ok((done.answerEdits as string[]).includes("withheld_absence_citations=1"), middle);
  }
  // Two absence segments: both sources drop, one marker for the span, count 1 (C3 v2).
  const two = await ask({
    pack: PACK4(), selects: ["SO 1", "SO 2", "SO 3", "SO 4"], unaddressed: [],
    draft: c3Draft("The Standing Orders do not provide for proxy voting [SO 2], and there is no procedure for a recall [SO 4]."),
  });
  assert.equal(String(two.done.answerText).split(MARK).length, 2, String(two.done.answerText));
  assert.deepEqual(listed(two.done), ["SO 1"]);
  assert.equal(two.done.answerState, "partial");
  assert.ok((two.done.answerEdits as string[]).includes("withheld_absence_citations=1"));
  // A source withheld from an absence clause stays listed when another line still cites it.
  const shared = await ask({
    pack: PACK4(), selects: ["SO 1", "SO 2", "SO 3", "SO 4"], unaddressed: [],
    draft: c3Draft(`The Speaker must call the member to order [SO 3]; ${ABS} [SO 2].\nA member may move that the House suspend the sitting [SO 2].`),
  });
  assert.ok(String(shared.done.answerText).includes("[SO 3]"), String(shared.done.answerText));
  assert.deepEqual(listed(shared.done), ["SO 1", "SO 2", "SO 3"]);
  assert.equal(shared.done.answerState, "partial");
  // Nothing withheld: two normative clauses keep both pills and the answer stays supported.
  const none = await ask({
    pack: PACK4(), selects: ["SO 1", "SO 2", "SO 3", "SO 4"], unaddressed: [],
    draft: c3Draft("The Speaker must call the member to order [SO 3]; a member may be paired [SO 2]."),
  });
  assert.deepEqual(listed(none.done), ["SO 1", "SO 2", "SO 3"]);
  assert.equal(none.done.answerState, "supported");
  assert.equal(String(none.done.answerText).includes(MARK), false);
});

const B1_ROWS: Array<[string, string, string]> = [
  ["nor", "There is no provision for proxy voting [SO 2], nor for pairing [SO 3].", `There is no provision for proxy voting ${MARK}, nor for pairing.`],
  ["or", "The Standing Orders do not provide for proxy voting [SO 2] or for pairing [SO 3].", `The Standing Orders do not provide for proxy voting ${MARK} or for pairing.`],
  ["let alone", "The Standing Orders do not provide for proxy voting [SO 2], let alone for pairing [SO 3].", `The Standing Orders do not provide for proxy voting ${MARK}, let alone for pairing.`],
  ["and on", "The Standing Orders are silent on proxy voting in committee [SO 2] and on proxies in the House [SO 3].", `The Standing Orders are silent on proxy voting in committee ${MARK} and on proxies in the House.`],
  ["and chain", "There is no procedure for proxy voting [SO 2] and pairing [SO 3] and members vote in person [SO 1].", `There is no procedure for proxy voting ${MARK} and pairing and members vote in person.`],
  // The dangling "and" is the existing bracket removal, identical to the merged whole-sentence output.
  ["brackets joined by and", "The Standing Orders do not provide for proxy voting [SO 2] and [SR 48/2]; the Speaker decides [SO 1].", `The Standing Orders do not provide for proxy voting ${MARK} and; the Speaker decides.`],
  ["normative first, then a continuation", "The Speaker must call the member to order [SO 1] e.g. The Standing Orders do not provide for proxy voting [SO 2], nor for pairing [SO 3].", `The Speaker must call the member to order [SO 1] e.g. The Standing Orders do not provide for proxy voting ${MARK}, nor for pairing.`],
  ["reversed order (documented residual)", "The Standing Orders do not provide for proxy voting [SO 2]; the Speaker decides [SO 1].", `The Standing Orders do not provide for proxy voting ${MARK}; the Speaker decides.`],
  ["R25 existing marker is not a group", `Under a provision ${MARK}, there is no procedure for a second debate [SO 98].`, `Under a provision ${MARK}, there is no procedure for a second debate.`],
];

test("C3 v2 unit: nothing at or after the first absence clause keeps a pill, and the marker is never a group", () => {
  for (const [name, input, output] of B1_ROWS) {
    const result = w(section("What this means:", input));
    assert.equal(result.text, section("What this means:", output), name);
    assert.equal(result.withheld, 1, name);
    assert.equal(result.text.split(MARK).length, 2, name);
    assert.deepEqual(w(result.text), { text: result.text, withheld: 0 }, name);
  }
  // Groups before the first absence clause are kept, including brackets joined by "and".
  const before = w(section("What this means:", "A member may move a motion [SO 1] and [SO 4]; there is no provision for proxy voting [SO 2]."));
  assert.equal(before.text, section("What this means:", `A member may move a motion [SO 1] and [SO 4]; there is no provision for proxy voting ${MARK}.`));
  // Brackets joined by "and" or "or", or with an existing marker between them, are one group,
  // so an absence tail after them withholds the whole group, not just its last bracket.
  for (const [input, output] of [
    ["The Speaker may allow it [SO 1] and [SO 4] because there is no provision for proxy voting.", `The Speaker may allow it ${MARK} and because there is no provision for proxy voting.`],
    ["The Speaker may allow it [SO 1] or [SO 4] because there is no provision for proxy voting.", `The Speaker may allow it ${MARK} or because there is no provision for proxy voting.`],
    [`The Speaker may allow it [SO 1] ${MARK} [SO 4] because there is no provision for proxy voting.`, `The Speaker may allow it ${MARK} because there is no provision for proxy voting.`],
  ]) {
    const result = w(section("What this means:", input));
    assert.equal(result.text, section("What this means:", output), input);
    assert.deepEqual(w(result.text), { text: result.text, withheld: 0 }, input);
  }
  // An absence tail that already carries the marker has its own slot: the normative group stays.
  const marked = section("What this means:", `The Speaker may rule [SO 1]; there is no provision for proxy voting in a provision ${MARK}.`);
  assert.deepEqual(w(marked), { text: marked, withheld: 0 });
});

test("C3 v2 route: continuations and the reversed order drop their sources; R25 keeps one marker", async () => {
  // Four sources per pack: with five, the harness selection leaves one out and the line is
  // pruned before this step (at base and head alike).
  const ruling = () => [authority("SO 1", "s1"), authority("SO 2", "s2"), authority("SO 3", "s3"), authority("48/2", "r48", "speakers_rulings")];
  const rows: Array<[string, string[]]> = [
    ["There is no provision for proxy voting [SO 2], nor for pairing [SO 3].", ["SO 1"]],
    ["The Standing Orders are silent on proxy voting in committee [SO 2] and on proxies in the House [SO 3].", ["SO 1"]],
    ["The Speaker must call the member to order [SO 4] e.g. The Standing Orders do not provide for proxy voting [SO 2], nor for pairing [SO 3].", ["SO 1", "SO 4"]],
    ["The Standing Orders do not provide for proxy voting [SO 2] and [SR 48/2]; the Speaker decides [SO 3].", ["SO 1"]],
    ["The Standing Orders do not provide for proxy voting [SO 2]; the Speaker decides [SO 3].", ["SO 1"]],
  ];
  for (const [middle, expected] of rows) {
    const pack = middle.includes("[SO 4]") ? PACK4() : ruling();
    const { done } = await ask({ pack, selects: pack.map((item) => item.citationLabel), unaddressed: [], draft: c3Draft(middle) });
    const answer = String(done.answerText);
    assert.equal(done.fallbackCode, "none", middle);
    assert.equal(answer.split(MARK).length, 2, `${middle} => ${answer}`);
    assert.equal(/\[SO [23]\]|\[SR 48\/2\]/.test(answer), false, answer);
    assert.deepEqual(listed(done), expected, middle);
    assert.equal(done.answerState, "partial", middle);
    assert.ok((done.answerEdits as string[]).includes("withheld_absence_citations=1"), middle);
  }
  // R25: the unretrieved SO 40 is rewritten to the marker first; the sentence keeps one marker.
  const r25 = await ask({
    pack: [authority("SO 1", "s1"), authority("SO 98", "s98")], selects: ["SO 1", "SO 98"], unaddressed: [],
    draft: c3Draft("Under SO 40, there is no procedure for a second debate [SO 98]."),
  });
  const answer = String(r25.done.answerText);
  assert.ok(answer.includes(`Under a provision ${MARK}, there is no procedure for a second debate.`), answer);
  assert.equal(answer.split(MARK).length, 2, answer);
  assert.deepEqual(listed(r25.done), ["SO 1"]);
  assert.equal(r25.done.answerState, "partial");
});

const B3_ROWS: Array<[string, string]> = [
  [`The Standing Orders [SO 2] are silent, and there is no procedure for it in a provision ${MARK}.`, `The Standing Orders ${MARK} are silent, and there is no procedure for it in a provision.`],
  [`The Standing Orders [SO 2] are silent on this, and there is no procedure for it in a provision ${MARK}.`, `The Standing Orders ${MARK} are silent on this, and there is no procedure for it in a provision.`],
  [`Proxy voting [SO 2] is not provided for, as there is no provision for it in a provision ${MARK}.`, `Proxy voting ${MARK} is not provided for, as there is no provision for it in a provision.`],
  [`There is no [SO 2] procedure, since there is no provision for proxy voting in a provision ${MARK}.`, `There is no ${MARK} procedure, since there is no provision for proxy voting in a provision.`],
  [`The Standing Orders do not [SO 2] provide for it, and there is no procedure for it in a provision ${MARK}.`, `The Standing Orders do not ${MARK} provide for it, and there is no procedure for it in a provision.`],
  [`No provision [SO 2] covers proxies, and there is no procedure for it in a provision ${MARK}.`, `No provision ${MARK} covers proxies, and there is no procedure for it in a provision.`],
  // Same class without the marker, and a first clause with no normative word.
  ["Proxy voting [SO 2] is not provided for, as there is no provision for it [SO 3].", `Proxy voting ${MARK} is not provided for, as there is no provision for it.`],
  [`Members vote in person [SO 2], and there is no procedure for proxies in a provision ${MARK}.`, `Members vote in person ${MARK}, and there is no procedure for proxies in a provision.`],
  ["The Speaker may rule [SO 1]; proxy voting [SO 4] lacks a procedure, and there is no provision for it [SO 2].", `The Speaker may rule [SO 1]; proxy voting ${MARK} lacks a procedure, and there is no provision for it.`],
  // The clause starts before the bracket although the words before it are normative: position decides.
  [`The Speaker may say the Standing Orders are [SO 2] silent on proxies, and there is no procedure for it in a provision ${MARK}.`, `The Speaker may say the Standing Orders are ${MARK} silent on proxies, and there is no procedure for it in a provision.`],
  [`The Speaker may hold that proxies are [SO 2] not provided for by the Standing Orders in a provision ${MARK}.`, `The Speaker may hold that proxies are ${MARK} not provided for by the Standing Orders in a provision.`],
];

test("C3 v3 unit: a bracket inside or after the first absence claim is withheld, whatever the marker in the tail", () => {
  for (const [input, output] of B3_ROWS) {
    const result = w(section("What this means:", input));
    assert.equal(result.text, section("What this means:", output), input);
    assert.equal(result.withheld, 1, input);
    assert.equal(result.text.split(MARK).length, 2, input);
  }
  // The normative-first marker-in-tail row still keeps [SO 1] (v2 D4).
  const marked = section("What this means:", `The Speaker may rule [SO 1]; there is no provision for proxy voting in a provision ${MARK}.`);
  assert.deepEqual(w(marked), { text: marked, withheld: 0 });
  // A first clause with a negation word is not kept even when it has a normative word.
  const mayNot = w(section("What this means:", "A member may not vote by proxy [SO 1]; there is no provision for pairing [SO 2]."));
  assert.equal(mayNot.text, section("What this means:", `A member may not vote by proxy ${MARK}; there is no provision for pairing.`));
  // An earlier marker is not a group, so it never decides which clause a kept bracket belongs to.
  const earlyMark = w(section("What this means:", `The House sits ${MARK}; the Speaker may rule [SO 1]; there is no provision for pairing [SO 2].`));
  assert.equal(earlyMark.text, section("What this means:", `The House sits ${MARK}; the Speaker may rule [SO 1]; there is no provision for pairing ${MARK}.`));
  assert.deepEqual(w(earlyMark.text), { text: earlyMark.text, withheld: 0 });
  // Withholding twice is stable on every C3 row in this file.
  const all = [...C3_ROWS.map((row) => row[1]), ...B1_ROWS.map((row) => row[1]), ...B3_ROWS.map((row) => row[0]),
    `The Speaker may rule [SO 1]; there is no provision for proxy voting in a provision ${MARK}.`,
    `The Speaker may rule [SO 1] ${MARK} [SO 2]; there is no provision for pairing in a provision ${MARK}.`,
    "The Speaker may rule [SO 1]; there is no procedure for proxies [SO 2]; the House sits [SO 3]; there is no provision for pairing.",
  ];
  for (const row of all) {
    const once = w(section("What this means:", row));
    assert.deepEqual(w(once.text), { text: once.text, withheld: 0 }, row);
  }
});

test("C3 v3 route: X4 and the spanning forms drop their source; a normative first clause keeps its own", async () => {
  const pack = () => [authority("SO 1", "s1"), authority("SO 2", "s2"), authority("SO 3", "s3")];
  for (const middle of [
    "The Standing Orders [SO 2] are silent, and there is no procedure for it in SO 40.",
    "Proxy voting [SO 2] is not provided for, as there is no provision for it in SO 40.",
    "No provision [SO 2] covers proxies, and there is no procedure for it in SO 40.",
  ]) {
    const { done } = await ask({ pack: pack(), selects: ["SO 1", "SO 2", "SO 3"], unaddressed: [], draft: c3Draft(middle) });
    const answer = String(done.answerText);
    assert.equal(done.fallbackCode, "none", middle);
    assert.equal(answer.includes("[SO 2]"), false, answer);
    assert.equal(answer.split(MARK).length, 2, answer);
    assert.deepEqual(listed(done), ["SO 1"], middle);
    assert.equal(done.answerState, "partial", middle);
    assert.ok((done.answerEdits as string[]).includes("withheld_absence_citations=1"), middle);
  }
  const normative = await ask({
    pack: pack(), selects: ["SO 1", "SO 2", "SO 3"], unaddressed: [],
    // (With ";" the existing trailing-clause prune drops the uncited clause before this step.)
    draft: c3Draft("The Speaker may rule [SO 3] since there is no provision for proxy voting in SO 40."),
  });
  const answer = String(normative.done.answerText);
  assert.ok(answer.includes(`The Speaker may rule [SO 3] since there is no provision for proxy voting in a provision ${MARK}.`), answer);
  assert.deepEqual(listed(normative.done), ["SO 1", "SO 3"]);
  assert.equal(normative.done.answerState, "partial");
});

// C3 v4: one clause per absence-sense word or phrase. Each clause has a normative word, so
// v3 kept its pill; the later absence clause makes the sentence caught.
const V4_WORD_ROWS: Array<[string, string]> = [
  ["unregulated", "Proxy voting may be unregulated [SO 1]"],
  ["unaddressed", "The Standing Orders leave proxies unaddressed, so the Speaker must decide [SO 1]"],
  ["unspecified", "The method may be unspecified [SO 1]"],
  ["uncovered", "Proxies may be uncovered by the rules [SO 1]"],
  ["unmentioned", "Proxies may be unmentioned in the rules [SO 1]"],
  ["unprovided", "Proxies may be unprovided for [SO 1]"],
  ["unstated", "The rule may be unstated [SO 1]"],
  ["unclear", "The rule may be unclear [SO 1]"],
  ["undefined", "The method may be undefined [SO 1]"],
  ["unhelpful", "Members may find the Standing Orders unhelpful on proxies [SO 1]"],
  ["silent", "The rules may be silent [SO 1]"],
  ["silence", "The Speaker may read the silence as permissive [SO 1]"],
  ["quiet", "The Standing Orders are quiet on proxies, and the Speaker may decide [SO 1]"],
  ["absent", "A rule may be absent [SO 1]"],
  ["absence", "In the absence of a rule the Speaker may decide [SO 1]"],
  ["lacks", "The House may decide what the rule lacks [SO 1]"],
  ["lacking", "Guidance may be lacking [SO 1]"],
  ["gap", "The Speaker may fill the gap [SO 1]"],
  ["gaps", "The Speaker may fill the gaps [SO 1]"],
  ["outside", "The matter may fall outside the Standing Orders [SO 1]"],
  ["missing", "A rule may be missing [SO 1]"],
  ["would have to provide", "The Standing Orders would have to provide for proxy voting [SO 1]"],
  ["would need to provide", "The Standing Orders would need to provide for it [SO 1]"],
  ["has to be inferred", "The power has to be inferred [SO 1]"],
  ["have to be inferred", "The powers have to be inferred [SO 1]"],
  ["had to be inferred", "The Speaker may say the power had to be inferred [SO 1]"],
  ["would have to be inferred", "The power would have to be inferred [SO 1]"],
  ["would need to be inferred", "The power would need to be inferred [SO 1]"],
  ["must be inferred", "The power must be inferred [SO 1]"],
  ["not covered", "Proxies are not covered, so the Speaker may decide [SO 1]"],
  ["not addressed", "Proxies are not addressed, so the Speaker may decide [SO 1]"],
  ["not mentioned", "Proxies are not mentioned, so the Speaker may decide [SO 1]"],
];
// Normative wording that now loses its pill because it contains one of the words (safe
// direction: the base result). Documented residual.
const V4_RESIDUAL_ROWS: Array<[string, string]> = [
  ["outside", "Outside the Chamber the Speaker may rule [SO 1]"],
  ["absence", "In the Speaker's absence the Deputy Speaker may preside [SO 1]"],
  ["unclear", "Where the rule is unclear the Speaker may decide [SO 1]"],
  ["missing", "A member missing the division may ask for it to be recorded [SO 1]"],
  ["gap", "The House may fill a gap in its sitting hours [SO 1]"],
  ["silence", "The Speaker may call for silence [SO 1]"],
  ["quiet", "The Speaker may ask for a quiet Chamber [SO 1]"],
];
const V4_TAIL = "; there is no procedure for proxies [SO 2].";

test("C3 v4 unit: an absence-sense word or phrase in a clause withholds its pill", () => {
  for (const [word, clause] of [...V4_WORD_ROWS, ...V4_RESIDUAL_ROWS]) {
    const result = w(section("What this means:", clause + V4_TAIL));
    assert.equal(result.text, section("What this means:", `${clause.replace("[SO 1]", MARK)}; there is no procedure for proxies.`), word);
    assert.equal(result.withheld, 1, word);
    assert.deepEqual(w(result.text), { text: result.text, withheld: 0 }, word);
  }
  // Normative-first rows without those words still keep their pill.
  const plain = w(section("What this means:", "The Speaker may rule [SO 1]; there is no procedure for proxies [SO 2]."));
  assert.equal(plain.text, section("What this means:", `The Speaker may rule [SO 1]; there is no procedure for proxies ${MARK}.`));
  const marked = section("What this means:", `The Speaker may rule [SO 1]; there is no provision for proxy voting in a provision ${MARK}.`);
  assert.deepEqual(w(marked), { text: marked, withheld: 0 });
  // Word boundaries: "quietly", "gapped", "outsider", "absentee", "disquiet" and "stopgap" are not cue words.
  const bounded = w(section("What this means:", "The House may sit quietly, and an outsider or absentee may voice disquiet at a stopgap and be gapped [SO 1]; there is no procedure for proxies [SO 2]."));
  assert.ok(bounded.text.includes("gapped [SO 1];"), bounded.text);
});

test("C3 v4 route: an absence-sense clause drops its source, a plain normative clause keeps it", async () => {
  const pack = () => [authority("SO 1", "s1"), authority("SO 2", "s2"), authority("SO 3", "s3")];
  for (const middle of [
    "Proxy voting may be unregulated [SO 3], and there is no procedure for it [SO 2].",
    "Outside the Chamber the Speaker may rule [SO 3]; there is no provision for proxy voting [SO 2].",
  ]) {
    const { done } = await ask({ pack: pack(), selects: ["SO 1", "SO 2", "SO 3"], unaddressed: [], draft: c3Draft(middle) });
    const answer = String(done.answerText);
    assert.equal(answer.includes("[SO 3]") || answer.includes("[SO 2]"), false, answer);
    assert.equal(answer.split(MARK).length, 2, answer);
    assert.deepEqual(listed(done), ["SO 1"], middle);
    assert.equal(done.answerState, "partial", middle);
    assert.ok((done.answerEdits as string[]).includes("withheld_absence_citations=1"), middle);
  }
  const kept = await ask({
    pack: pack(), selects: ["SO 1", "SO 2", "SO 3"], unaddressed: [],
    draft: c3Draft("The Speaker may rule [SO 3]; there is no provision for proxy voting [SO 2]."),
  });
  assert.ok(String(kept.done.answerText).includes("The Speaker may rule [SO 3]"), String(kept.done.answerText));
  assert.deepEqual(listed(kept.done), ["SO 1", "SO 3"]);
});

// C3 v5: one clause per new form (hyphenated and capitalised too). v4 kept each pill.
const V5_WORD_ROWS: Array<[string, string]> = [
  ["unresolved", "The question may be unresolved [SO 1]"],
  ["unsettled", "The practice may be unsettled [SO 1]"],
  ["unanswered", "The point may be left unanswered by the rules [SO 1]"],
  ["undetermined", "The method may be undetermined [SO 1]"],
  ["undecided", "The question may be undecided [SO 1]"],
  ["un-addressed", "Proxy voting may be un-addressed [SO 1]"],
  ["un-regulated", "Proxy voting may be un-regulated [SO 1]"],
  ["UNRESOLVED", "The question MAY BE UNRESOLVED [SO 1]"],
  ["Un-Settled", "The Practice May Be Un-Settled [SO 1]"],
  ["un‑provided (non-breaking hyphen)", "Proxies may be un‑provided for [SO 1]"],
  ["uncertain", "The position may be uncertain [SO 1]"],
  ["unknown", "The answer may be unknown [SO 1]"],
  ["un-clear", "The rule may be un-clear [SO 1]"],
  ["Un-Helpful", "The rules may be Un-Helpful on proxies [SO 1]"],
  ["underspecified", "The method may be underspecified [SO 1]"],
  ["underdetermined", "The answer may be underdetermined [SO 1]"],
  ["beyond (scope)", "Proxy voting may be beyond the scope of the Standing Orders [SO 1]"],
  ["beyond (fall)", "Proxy voting may fall beyond the Standing Orders [SO 1]"],
  ["BEYOND", "Proxy voting MAY BE BEYOND the rules [SO 1]"],
  ["omit", "The Standing Orders may omit proxy voting [SO 1]"],
  ["omit (so must)", "The Standing Orders omit proxy voting, so the Speaker must decide [SO 1]"],
  ["omits", "The rule omits proxies, so the Speaker must decide [SO 1]"],
  ["omitted", "Proxy voting may have been omitted [SO 1]"],
  ["omitting", "By omitting proxies the rules leave the Speaker to decide, who may rule [SO 1]"],
  ["omission", "The omission may be deliberate [SO 1]"],
  ["omissions", "The omissions may be deliberate [SO 1]"],
  ["lacuna", "The rules may be read as leaving a lacuna [SO 1]"],
  ["lacunae", "The rules may contain lacunae [SO 1]"],
  ["lacunas", "The rules may contain lacunas [SO 1]"],
  ["vacuum", "The Speaker may fill the vacuum [SO 1]"],
  ["inapplicable", "The rule would be inapplicable [SO 1]"],
  ["inoperative", "The rule may be inoperative [SO 1]"],
  ["inexistent", "A procedure may be inexistent [SO 1]"],
  ["irrelevant", "The rule may be irrelevant [SO 1]"],
  ["non-existent", "A procedure may be non-existent [SO 1]"],
  ["nonexistent", "A procedure may be nonexistent [SO 1]"],
  ["Non-Existent", "A Procedure May Be Non-Existent [SO 1]"],
  ["non-applicable", "The rule may be non-applicable [SO 1]"],
  ["remains open", "The question remains open, and the Speaker may decide [SO 1]"],
  ["remain open", "The question may remain open [SO 1]"],
  ["remained open", "The point remained open, so the Speaker may decide [SO 1]"],
  ["left open", "The point is left open, so the Speaker may decide [SO 1]"],
  ["not applicable (existing not)", "The rule may be not applicable [SO 1]"],
  ["falls outside (existing outside)", "Proxy voting falls outside the rules, so the Speaker may decide [SO 1]"],
  ["does not reach (existing not)", "The rule does not reach proxies, so the Speaker may decide [SO 1]"],
];
// Word-boundary and judged-normative rows: still keep their pill.
const V5_KEPT_ROWS: Array<[string, string]> = [
  ["united (kept)", "Members united behind the motion may vote for it [SO 1]"],
  ["United (kept)", "The United Kingdom practice may guide the Speaker [SO 1]"],
  ["unanimous (kept)", "A unanimous House may suspend the rule [SO 1]"],
  ["under (kept)", "Under this rule the Speaker may decide [SO 1]"],
  ["underlined (kept)", "As the Speaker underlined, a member may speak [SO 1]"],
  ["undertaken/understood (kept)", "Work undertaken and understood by members may continue [SO 1]"],
  ["excluded (kept, judged normative)", "A member may be excluded from the Chamber [SO 1]"],
  ["open (kept, not listed)", "The question is open, and the Speaker may decide [SO 1]"],
  ["funded/grounded (kept: un inside a word)", "A funded and grounded motion may proceed [SO 1]"],
  ["unpredictable (kept: ed inside a word)", "An unpredictable vote may be held [SO 1]"],
];
// Normative wording now withheld by a broad entry (safe direction: the base result).
const V5_RESIDUAL_ROWS: Array<[string, string]> = [
  ["unlimited (residual)", "A member may speak for an unlimited time [SO 1]"],
  ["unopposed (residual)", "An unopposed motion may be put at once [SO 1]"],
  ["unamended (residual)", "An unamended bill may proceed [SO 1]"],
  ["unchallenged (residual)", "An unchallenged ruling may stand [SO 1]"],
  ["omitted (residual)", "Words may be omitted by amendment [SO 1]"],
  ["beyond (residual)", "The sitting may continue beyond midnight [SO 1]"],
  ["irrelevant (residual)", "The Speaker may stop irrelevant debate [SO 1]"],
  ["left open (residual)", "The lobbies may be left open during the division [SO 1]"],
  ["inoperative (residual)", "A suspended rule is inoperative, and the House may proceed [SO 1]"],
];

test("C3 v5 unit: un-participles, in-/non-/ir- forms, beyond, omission, lacuna and remain open withhold the pill", () => {
  for (const [word, clause] of [...V5_WORD_ROWS, ...V5_RESIDUAL_ROWS]) {
    const result = w(section("What this means:", clause + V4_TAIL));
    assert.equal(result.text, section("What this means:", `${clause.replace("[SO 1]", MARK)}; there is no procedure for proxies.`), word);
    assert.equal(result.withheld, 1, word);
    assert.deepEqual(w(result.text), { text: result.text, withheld: 0 }, word);
  }
  for (const [word, clause] of V5_KEPT_ROWS) {
    const result = w(section("What this means:", clause + V4_TAIL));
    assert.equal(result.text, section("What this means:", `${clause}; there is no procedure for proxies ${MARK}.`), word);
    assert.deepEqual(w(result.text), { text: result.text, withheld: 0 }, word);
  }
});

test("C3 v5 route: an omission or hyphenated un-word drops its source; united keeps it", async () => {
  const pack = () => [authority("SO 1", "s1"), authority("SO 2", "s2"), authority("SO 3", "s3")];
  for (const middle of [
    "The Standing Orders may omit proxy voting [SO 3], and there is no procedure for it [SO 2].",
    "Proxy voting may be un-addressed [SO 3]; there is no provision for proxy voting [SO 2].",
  ]) {
    const { done } = await ask({ pack: pack(), selects: ["SO 1", "SO 2", "SO 3"], unaddressed: [], draft: c3Draft(middle) });
    const answer = String(done.answerText);
    assert.equal(answer.includes("[SO 3]") || answer.includes("[SO 2]"), false, answer);
    assert.equal(answer.split(MARK).length, 2, answer);
    assert.deepEqual(listed(done), ["SO 1"], middle);
    assert.equal(done.answerState, "partial", middle);
    assert.ok((done.answerEdits as string[]).includes("withheld_absence_citations=1"), middle);
  }
  const kept = await ask({
    pack: pack(), selects: ["SO 1", "SO 2", "SO 3"], unaddressed: [],
    draft: c3Draft("Members united behind the motion may vote for it [SO 3]; there is no provision for proxy voting [SO 2]."),
  });
  assert.ok(String(kept.done.answerText).includes("Members united behind the motion may vote for it [SO 3]"), String(kept.done.answerText));
  assert.deepEqual(listed(kept.done), ["SO 1", "SO 3"]);
});

// C3 v6 (B5): one clause per new phrase form; v5 kept each pill. The first seven are the B5 rows.
const V6_WORD_ROWS: Array<[string, string]> = [
  ["fail to address (B5)", "The Standing Orders may fail to address proxy voting [SO 1]"],
  ["fail to provide (B5)", "The Standing Orders may fail to provide for proxies [SO 1]"],
  ["leave the question open (B5)", "The Standing Orders may leave the question open [SO 1]"],
  ["leave it open (B5)", "The Standing Orders may leave it open [SO 1]"],
  ["an open question (B5)", "Proxy voting may be an open question [SO 1]"],
  ["say little (B5)", "The Standing Orders may say little about proxies [SO 1]"],
  ["little guidance (B5)", "The Standing Orders may give little guidance on proxies [SO 1]"],
  ["fails to", "The rule fails to deal with proxies, so the Speaker must decide [SO 1]"],
  ["failed to", "The drafters failed to cover proxies, so the Speaker must decide [SO 1]"],
  ["failing to", "By failing to mention proxies the rules leave the Speaker, who may decide [SO 1]"],
  ["FAIL TO", "The Standing Orders MAY FAIL TO address proxies [SO 1]"],
  ["leaves ... open", "The rule leaves the matter of proxies open, so the Speaker may decide [SO 1]"],
  ["leaving ... open", "The rules may be read as leaving it open [SO 1]"],
  ["left ... open", "The drafters left the point open, so the Speaker may decide [SO 1]"],
  ["remains ... open", "The question remains very much open, so the Speaker may decide [SO 1]"],
  ["open questions", "Proxies may raise open questions [SO 1]"],
  ["Open Question", "Proxy Voting May Be An Open Question [SO 1]"],
  ["little direction", "The rules may give little direction on proxies [SO 1]"],
  ["says little", "The rule says little about proxies, so the Speaker may decide [SO 1]"],
  ["said little", "The Speaker may note the rules said little about proxies [SO 1]"],
  ["saying little", "The rules, saying little about proxies, may leave it to the Speaker [SO 1]"],
  ["leaves ... five words ... open", "The rule leaves the question of proxy voting open, so the Speaker may decide [SO 1]"],
];
const V6_KEPT_ROWS: Array<[string, string]> = [
  ["bare open (kept)", "The question is open, and the Speaker may decide [SO 1]"],
  ["open Chamber (kept)", "The Speaker may sit in the open Chamber [SO 1]"],
  ["opened (kept)", "The Speaker may declare the sitting opened [SO 1]"],
  ["leave ... six words ... open (kept: over the window)", "The Speaker may leave the doors of the old Chamber open [SO 1]"],
  ["little (kept)", "A little time may be allowed [SO 1]"],
  ["failure (kept: not fail to)", "The Speaker may rule on a failure of quorum [SO 1]"],
];
// Normative wording now withheld by a new phrase (safe direction: the base result).
const V6_RESIDUAL_ROWS: Array<[string, string]> = [
  ["fails to (residual)", "A member who fails to withdraw may be named [SO 1]"],
  ["failing to (residual)", "A member failing to obey the chair may be suspended [SO 1]"],
  ["leave ... open (residual)", "The Speaker may leave the division open for two minutes [SO 1]"],
];
const V6_TAIL = "; there is no procedure for it [SO 2].";

test("C3 v6 unit: fail to, leave ... open, open question, little guidance and say little withhold the pill", () => {
  for (const [word, clause] of [...V6_WORD_ROWS, ...V6_RESIDUAL_ROWS]) {
    const result = w(section("What this means:", clause + V6_TAIL));
    assert.equal(result.text, section("What this means:", `${clause.replace("[SO 1]", MARK)}; there is no procedure for it.`), word);
    assert.equal(result.withheld, 1, word);
    assert.deepEqual(w(result.text), { text: result.text, withheld: 0 }, word);
  }
  for (const [word, clause] of V6_KEPT_ROWS) {
    const result = w(section("What this means:", clause + V6_TAIL));
    assert.equal(result.text, section("What this means:", `${clause}; there is no procedure for it ${MARK}.`), word);
    assert.deepEqual(w(result.text), { text: result.text, withheld: 0 }, word);
  }
});

test("C3 v6 route: each B5 wording drops its source", async () => {
  const pack = () => [authority("SO 1", "s1"), authority("SO 2", "s2"), authority("SO 3", "s3")];
  for (const [word, clause] of V6_WORD_ROWS.slice(0, 7)) {
    const middle = `${clause.replace("[SO 1]", "[SO 3]")}; there is no provision for proxy voting [SO 2].`;
    const { done } = await ask({ pack: pack(), selects: ["SO 1", "SO 2", "SO 3"], unaddressed: [], draft: c3Draft(middle) });
    const answer = String(done.answerText);
    assert.equal(answer.includes("[SO 3]") || answer.includes("[SO 2]"), false, `${word}: ${answer}`);
    assert.equal(answer.split(MARK).length, 2, `${word}: ${answer}`);
    assert.deepEqual(listed(done), ["SO 1"], word);
    assert.equal(done.answerState, "partial", word);
    assert.ok((done.answerEdits as string[]).includes("withheld_absence_citations=1"), word);
  }
});

// C3 v7 (B6): the scarcity class. One clause per B6 wording (first six) and per new entry.
const V7_WORD_ROWS: Array<[string, string]> = [
  ["say very little (B6)", "The Standing Orders may say very little about proxies [SO 1]"],
  ["provide little on (B6)", "The Standing Orders may provide little on proxies [SO 1]"],
  ["do little to address (B6)", "The Standing Orders may do little to address proxies [SO 1]"],
  ["limited guidance (B6)", "The Standing Orders may provide limited guidance [SO 1]"],
  ["minimal guidance (B6)", "The Standing Orders may give minimal guidance [SO 1]"],
  ["nowhere (B6)", "The Standing Orders may nowhere mention proxies [SO 1]"],
  ["little", "Little may be said about proxies [SO 1]"],
  ["only a little", "The rules may give only a little help on proxies [SO 1]"],
  ["LITTLE", "The Standing Orders MAY SAY LITTLE about proxies [SO 1]"],
  ["minimal", "Guidance on proxies may be minimal [SO 1]"],
  ["Minimal", "Minimal Guidance May Be Found [SO 1]"],
  ["nowhere", "Proxies may be mentioned nowhere [SO 1]"],
  ["barely", "The rules may barely address proxies [SO 1]"],
  ["hardly", "The rules may hardly touch on proxies [SO 1]"],
  ["scarcely", "The rules may scarcely deal with proxies [SO 1]"],
  ["limited guidance", "The rules may offer limited guidance on proxies [SO 1]"],
  ["limited direction", "The rules may give limited direction on proxies [SO 1]"],
  ["limited provision", "The rules may make limited provision for proxies [SO 1]"],
  ["short of", "The rules may stop short of providing for proxies [SO 1]"],
  ["grey area", "Proxy voting may be a grey area [SO 1]"],
  ["gray area", "Proxy voting may be a gray area [SO 1]"],
  ["grey areas", "Proxies may raise grey areas [SO 1]"],
  ["thin on", "The rules may be thin on proxies [SO 1]"],
  ["passing reference", "The rules may make only passing reference to proxies [SO 1]"],
  ["passing mention", "The rules may give proxies a passing mention [SO 1]"],
  ["passing references", "The rules may contain passing references to proxies [SO 1]"],
  ["neglect", "The rules may neglect proxies [SO 1]"],
  ["neglects", "The rule neglects proxies, so the Speaker must decide [SO 1]"],
  ["neglected", "Proxies may have been neglected [SO 1]"],
  ["neglecting", "By neglecting proxies the rules may leave it to the Speaker [SO 1]"],
  ["overlook", "The rules may overlook proxies [SO 1]"],
  ["overlooks", "The rule overlooks proxies, so the Speaker must decide [SO 1]"],
  ["overlooked", "Proxies may have been overlooked [SO 1]"],
  ["overlooking", "By overlooking proxies the rules may leave it to the Speaker [SO 1]"],
];
// Bare "limited", "a little" and word-boundary rows keep their pill.
const V7_KEPT_ROWS: Array<[string, string]> = [
  ["limited to (kept: bare limited)", "Voting may be limited to in-person voting [SO 1]"],
  ["limited debate (kept: bare limited)", "The Speaker may allow a limited debate [SO 1]"],
  ["a little time (kept: a little)", "A little time may be allowed [SO 1]"],
  ["a little longer (kept: a little)", "The Speaker may allow a member to speak a little longer [SO 1]"],
  ["belittle (kept: word boundary)", "The Speaker may ask a member to withdraw a remark meant to belittle the chair [SO 1]"],
  ["shortly (kept)", "The Speaker may shortly put the question [SO 1]"],
];
// Normative wording now withheld by a scarcity entry (safe direction: the base result).
const V7_RESIDUAL_ROWS: Array<[string, string]> = [
  ["short of (residual)", "Short of a quorum the Speaker may adjourn the House [SO 1]"],
  ["neglects (residual)", "A member who neglects to attend may be named [SO 1]"],
  ["overlook (residual)", "The public gallery may overlook the Chamber [SO 1]"],
  ["hardly (residual)", "The Speaker may hardly be expected to intervene, but may rule [SO 1]"],
  ["little (residual)", "The Speaker may allow little time for debate [SO 1]"],
];

test("C3 v7 unit: scarcity wording (little, minimal, nowhere, limited guidance, ...) withholds the pill", () => {
  for (const [word, clause] of [...V7_WORD_ROWS, ...V7_RESIDUAL_ROWS]) {
    const result = w(section("What this means:", clause + V6_TAIL));
    assert.equal(result.text, section("What this means:", `${clause.replace("[SO 1]", MARK)}; there is no procedure for it.`), word);
    assert.equal(result.withheld, 1, word);
    assert.deepEqual(w(result.text), { text: result.text, withheld: 0 }, word);
  }
  for (const [word, clause] of V7_KEPT_ROWS) {
    const result = w(section("What this means:", clause + V6_TAIL));
    assert.equal(result.text, section("What this means:", `${clause}; there is no procedure for it ${MARK}.`), word);
    assert.deepEqual(w(result.text), { text: result.text, withheld: 0 }, word);
  }
});

test("C3 v7 route: each B6 wording drops its source; limited to in-person voting keeps it", async () => {
  const pack = () => [authority("SO 1", "s1"), authority("SO 2", "s2"), authority("SO 3", "s3")];
  for (const [word, clause] of V7_WORD_ROWS.slice(0, 6)) {
    const middle = `${clause.replace("[SO 1]", "[SO 3]")}; there is no provision for proxy voting [SO 2].`;
    const { done } = await ask({ pack: pack(), selects: ["SO 1", "SO 2", "SO 3"], unaddressed: [], draft: c3Draft(middle) });
    const answer = String(done.answerText);
    assert.equal(answer.includes("[SO 3]") || answer.includes("[SO 2]"), false, `${word}: ${answer}`);
    assert.equal(answer.split(MARK).length, 2, `${word}: ${answer}`);
    assert.deepEqual(listed(done), ["SO 1"], word);
    assert.equal(done.answerState, "partial", word);
    assert.ok((done.answerEdits as string[]).includes("withheld_absence_citations=1"), word);
  }
  // "limited to" is an unsupported restriction in the closing, so the answer check
  // regenerates and then serves the abstain sentence. The scarcity filter's keep is
  // pinned by the unit test above.
  const kept = await ask({
    pack: pack(), selects: ["SO 1", "SO 2", "SO 3"], unaddressed: [],
    draft: c3Draft("Voting may be limited to in-person voting [SO 3]; there is no provision for proxy voting [SO 2]."),
  });
  assert.equal(String(kept.done.answerText), P807_ABSTAIN_TEXT);
  assert.equal(String(kept.done.answerText).includes("[SO 2]"), false);
});
