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
    "Under S.O. 98, the Standing Orders do not provide for proxy voting [SO 98].",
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
    "Under S.O. 98, the Standing Orders do not provide for proxy voting [SO 98].",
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
});

const CASING_ROWS = [
  "Under s.o. 98, the Standing Orders do not provide for proxy voting [SO 98].",
  "Under s.o. 98 the Standing Orders do not provide for proxy voting [SO 98].",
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
  for (const text of CASING_ROWS) {
    const body = section("What this means:", text);
    assert.deepEqual(w(body), { text: body, withheld: 0 }, text);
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
  for (const middle of [
    CASING_ROWS[0], CASING_ROWS[1], CASING_ROWS[6], CASING_ROWS[5], CASING_ROWS[9], CASING_ROWS[10], CASING_ROWS[11], CASING_ROWS[12],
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
  for (const abbreviation of BARE_ABBREVIATIONS) {
    for (const number of ["98", "No. 98", "no. 98"]) {
      const text = `Under ${abbreviation} ${number}, the Standing Orders do not provide for proxy voting [SO 98].`;
      const body = section("What this means:", text);
      assert.deepEqual(w(body), { text: body, withheld: 0 }, text);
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
