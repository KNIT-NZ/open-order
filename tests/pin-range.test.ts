import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import { assessCitations, rewriteByGrammar, type RowVerdict, type RuleCode } from "../lib/citations/grammar";
import { runAnswerRoute } from "../lib/open-order/answer-route";
import { claimRemovalCode, normalizeAnswerCitationLabels, validateAnswerCitations } from "../lib/procedural-reasoning";
import type { ProceduralSearchResult } from "../lib/procedural-search";
import { EF_OK } from "./answer-route-harness";

const SO55 = ["SO 55(1)", "SO 55(2)", "SO 55(3)", "SO 55(3)(a)", "SO 55(3)(b)", "SO 55(4)"];
const SO39 = ["SO 39(1)", "SO 39(1)(a)", "SO 39(1)(b)", "SO 39(1)(c)", "SO 39(2)"];

function grade(input: string, admitted: string[], tree: Record<string, string[]>) {
  return assessCitations(input, admitted.map((citationLabel) => ({ citationLabel, sectionContent: "" })), { provisionTree: tree });
}

test("a grounded pin range reports every sibling, and a failing range keeps none of them", () => {
  const tree = { "SO 55": SO55, "SO 39": SO39 };
  const spanned = grade("The House may proceed [SO 55(2)-(4)].", ["SO 55"], tree);
  assert.equal(spanned.verdict, "yes");
  assert.deepEqual(spanned.ruleCodes.parts, ["grounded-pinpoint"]);
  assert.deepEqual([...spanned.groundedCpk], ["SO 55(2)", "SO 55(3)", "SO 55(4)"]);

  const missing = grade("The House may proceed [SO 39(2)-(3), 48/2].", ["SO 39", "48/2"], tree);
  assert.equal(missing.verdict, "partial");
  assert.deepEqual(missing.ruleCodes.parts, ["ungrounded-nonexistent", "grounded"]);
  assert.deepEqual([...missing.groundedCpk], ["R 48/2"]);

  const reversed = grade("The House may proceed [48/2, SO 55(4)-(2)].", ["SO 55", "48/2"], tree);
  assert.equal(reversed.verdict, "partial");
  assert.deepEqual(reversed.ruleCodes.parts, ["grounded", "ungrounded-range"]);
  assert.deepEqual([...reversed.groundedCpk], ["R 48/2"]);
});

test("pin ranges fail closed without crediting the start pin", () => {
  const tree = { "SO 55": SO55, "SO 3": ["SO 3", "SO 3(1)"], "SO 300": ["SO 300(1)", "SO 300(2)", "SO 300(3)", "SO 300(5)"] };
  const cases: Array<[string, RuleCode, string[]]> = [
    ["[SO 55(2)-(2)]", "ungrounded-range", []],
    ["[SO 55(2)-(b)]", "ungrounded-range", []],
    ["[SO 55(2)-(3)(a)]", "ungrounded-range", []],
    ["[SO 55(2)-]", "ungrounded-open-range", []],
    ["[SO 55(2) to]", "ungrounded-open-range", []],
    ["[SO 55(1), (3)-(4)]", "grounded-pinpoint", ["SO 55(1)"]],
    ["[48/2(1)-(2)]", "deferred-ruling-index", []],
    ["[SO 3(1)(a)-(c)]", "ambiguous-tree", []],
    ["[SO 300(3)-(5)]", "ungrounded-revoked", []],
  ];
  for (const [bracket, code, cpk] of cases) {
    const admitted = bracket.includes("48/2") ? ["48/2"] : bracket.includes("SO 300") ? ["SO 300"] : bracket.includes("SO 3") ? ["SO 3"] : ["SO 55"];
    const assessed = grade(`The House may proceed ${bracket}.`, admitted, tree);
    assert.equal(assessed.ruleCodes.parts.includes(code), true, bracket);
    assert.deepEqual([...assessed.groundedCpk], cpk, bracket);
  }
  const inserted = grade("The House may proceed [SO 35(2)-(3)].", ["SO 35"], {
    "SO 35": ["SO 35(1)", "SO 35(2)", "SO 35(2A)", "SO 35(3)"],
  });
  assert.deepEqual([...inserted.groundedCpk], ["SO 35(2)", "SO 35(2A)", "SO 35(3)"]);
});

test("a curly Speakers' ruling prefix grounds, and a bare N/M stays a ruling", () => {
  const speakers = grade("The House may proceed [Speakers\u2019 ruling 40/7].", ["40/7"], {});
  assert.equal(speakers.verdict, "yes");
  assert.deepEqual([...speakers.groundedCpk], ["R 40/7"]);
  const mixed = grade("The House may proceed [SO 39, 48/2].", ["SO 39", "48/2"], { "SO 39": SO39 });
  assert.deepEqual([...mixed.groundedCpk].sort(), ["R 48/2", "SO 39"]);
  assert.equal(mixed.groundedCpk.some((cpk) => cpk.startsWith("SO 48")), false);
});

test("a bare number continues the standing-order list when a ruling shares the bracket", () => {
  const input = "The House may proceed [SO 39, 40, 48/2].";
  const authorities = [
    { citationLabel: "SO 39", sectionContent: "(1) one\n(2) two" },
    { citationLabel: "SO 40", sectionContent: "The House proceeds." },
    { citationLabel: "48/2", sectionContent: "The Speaker rules." },
  ];
  const normalized = normalizeAnswerCitationLabels({ answerText: input, authorities });
  assert.match(normalized, /\[SO 39, 40\]/);
  assert.match(normalized, /\[48\/2\]/);
  assert.equal(normalized.includes("[40]"), false);
  const assessed = assessCitations(normalized, authorities);
  assert.equal(assessed.verdict, "yes");
  assert.deepEqual([...assessed.groundedCpk].sort(), ["R 48/2", "SO 39", "SO 40"]);
});

function source(label: string, content: string, corpus: "standing_orders" | "speakers_rulings" = "standing_orders"): ProceduralSearchResult {
  return {
    sectionId: label, sectionKey: label, citationLabel: label, heading: label,
    path: ["Chapter"], pathText: "Chapter", documentSlug: corpus, documentTitle: corpus,
    documentCorpus: corpus, sourceUrl: null, sourceAnchor: null, rank: 1, sectionRank: 1,
    pathRank: 0, bodyRank: 0, chunkRank: null, clusterSupportCount: 1, sectionContent: content,
    matchSignals: {
      exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false,
      headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false,
    },
  };
}

async function ask(draft: string, authorities: ProceduralSearchResult[]) {
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
      const value = {
        intent: "admissibility", preferredCorpus: null, searchQueries: ["sitting"],
        salientTerms: ["house"], notes: "synthetic",
        situation: {
          kind: "procedure", actor: "member", setting: "the House", action: "sit",
          affectedPerson: "", proceduralMoment: "debate", decisionQuestion: "May the House sit?",
          materialFacts: [], verb: "sit", object: "House",
        },
      };
      request.validate?.(value);
      return value as T;
    }
    if (request.systemInstruction.includes("repair a missing Bottom line")) {
      return { bottomLine: "" } as T;
    }
    if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
      return { selected: [], remainingUncertainties: [], explanation: "none" } as T;
    }
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    const value = {
      claims: found.map((match) => ({ id: match[1], supported: true, reason: "checked" })),
      responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
    };
    request.validate?.(value);
    return value as T;
  };
  const streamText = async (_request: AiStreamTextRequest): Promise<string> => draft;
  const response = await runAnswerRoute(
    new NextRequest("http://localhost/api/ai/answer", {
      method: "POST",
      body: JSON.stringify({ question: "May the House sit?" }),
    }),
    {
      generateJson,
      streamText,
      loadHeadings: async () => [],
      // Harness fixture: edition facts come from the shared harness, never from a database.
      loadEditionFacts: async () => EF_OK,
      searchProceduralAuthorities: async () => ({
        query: "sitting", corpus: "standing_orders", limit: 10, offset: 0, total: authorities.length,
        hasMore: false, results: authorities,
      }),
      selectV517ProductionAuthorities: async () => ({
        finalAuthorities: authorities,
        prePruneLabels: [], selectedLabels: authorities.map((item) => item.citationLabel),
        prunedRedundant: [], minObligationCoverage: 1, allObligationsComplete: true,
        obligationDetails: [{ coverage: 1, complete: true }],
        candidateCount: authorities.length, evidenceAdmission: "synthetic", rejectedAuthorities: [],
      }),
    },
  );
  const done = (await response.text()).split("\n\n").map((block) => {
    let event = "";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) event = line.slice(7).trim();
      else if (line.startsWith("data: ")) data.push(line.slice(6));
    }
    return event && data.length ? { event, data: JSON.parse(data.join("\n")) as Record<string, unknown> } : null;
  }).find((item) => item?.event === "done");
  assert.ok(done);
  return done.data;
}

const SO39_TEXT = (JSON.parse(readFileSync(new URL("./fixtures/so-pack.json", import.meta.url), "utf8")) as {
  sections: Array<{ citation_label: string; content: string }>;
}).sections.find((section) => section.citation_label === "SO 39")?.content ?? "";
const SO55_TEXT = "(1) first duty\n(2) second duty\n(3) third duty\n(4) fourth duty";
const RULING = "The Speaker rules on the point and states the decision to the House.";

test("a pin range beside a ruling is served in either order", async () => {
  const authorities = [
    source("SO 55", SO55_TEXT),
    source("48/2", RULING, "speakers_rulings"),
  ];
  for (const bracket of ["SO 55(2)-(4), 48/2", "48/2, SO 55(2)-(4)"]) {
    const done = await ask(
      `Bottom line:\nThe House may proceed in that order [${bracket}].\n\nSettlement: supported`,
      authorities,
    );
    assert.equal(done.fallbackCode ?? "none", "none", bracket);
    const answer = String(done.answerText);
    assert.ok(answer.includes("SO 55(2)-(4)"), bracket);
    assert.equal(answer.includes("SO 55(2), SO 55(3)"), false, bracket);
    assert.match(answer, /48\/2|Speakers' ruling 48\/2/, bracket);
  }
});

// SO 39 grants a power (a may-clause) that does not contain the planner act (sit), and the question names no act,
// so the procedure route removes it. The draft cites it, so the item is withheld.
test("a bare number in a mixed bracket: the may-clause standing order without the planner act is withheld at the route", async () => {
  const done = await ask(
    "Bottom line:\nThe House may proceed [SO 39, 40, 48/2].\n\nSettlement: supported",
    [
      source("SO 39", SO39_TEXT),
      source("SO 40", "The House proceeds when the Speaker so decides."),
      source("48/2", RULING, "speakers_rulings"),
    ],
  );
  const answer = String(done.answerText);
  assert.equal(done.fallbackCode, "no_authority_selected");
  assert.equal(done.abstained, true);
  assert.equal(done.answerState, "not_answered");
  assert.equal(answer.includes("[40]"), false);
});

test("survivor witnesses keep the unmutated pin-range result", () => {
  const so55 = ["SO 55(1)", "SO 55(2)", "SO 55(3)", "SO 55(3)(a)", "SO 55(3)(b)", "SO 55(4)", "SO 55(5)", "SO 55(6)", "SO 55(7)"];
  const cases: Array<[string, string[], Record<string, string[]>, RowVerdict, RuleCode, string[]]> = [
    ["The House may proceed [SO 55(2)-(4) (2019)].", ["SO 55"], { "SO 55": so55 }, "no", "ungrounded-edition", []],
    ["The House may proceed [SO 80(1)-(4)].", ["SO 80"], { "SO 80": ["SO 80(1)", "SO 80(2)", "SO 80(4)", "SO 80(5)"] }, "no", "ungrounded-nonexistent", []],
    ["The House may proceed [SO 81(a)-(c)].", ["SO 81"], { "SO 81": ["SO 81(a)", "SO 81(c)", "SO 81(d)"] }, "no", "ungrounded-nonexistent", []],
    ["The House may proceed [SO 82(2)-(3A)].", ["SO 82"], { "SO 82": ["SO 82(1)", "SO 82(2)", "SO 82(3)"] }, "no", "ungrounded-nonexistent", []],
    ["The House may proceed [SO 83(a)-(zz)].", ["SO 83"], { "SO 83": ["SO 83(a)", "SO 83(b)"] }, "no", "ungrounded-nonexistent", []],
    ["The House may proceed [SO 70(b)-(ii)].", ["SO 70"], { "SO 70": ["SO 70(i)", "SO 70(ii)", "SO 70(iii)"] }, "no", "ungrounded-range", []],
    ["The House may proceed [SO 135(aa)-(ab)].", ["SO 135"], { "SO 135": ["SO 135(1)"] }, "no", "ungrounded-revoked", []],
  ];
  for (const [input, admitted, tree, verdict, code, cpk] of cases) {
    const assessed = grade(input, admitted, tree);
    assert.equal(assessed.verdict, verdict, input);
    assert.deepEqual(assessed.ruleCodes.parts, [code], input);
    assert.deepEqual([...assessed.groundedCpk], cpk, input);
  }
  const input = "The House may proceed [SO 55(2)-(4)].";
  const readback = grade(input, ["SO 55"], { "SO 55": so55 });
  assert.equal(readback.brackets[0]?.text, "SO 55(2)-(4)");
  assert.deepEqual([...readback.groundedCpk], ["SO 55(2)", "SO 55(3)", "SO 55(4)"]);
  assert.deepEqual(readback.pinRangeReadback?.map((item) => item.text), ["SO 55(2), SO 55(3), SO 55(4)"]);
  assert.equal(rewriteByGrammar(input, readback).text, input);
  const inserted = grade("The House may proceed [SO 35(2)-(3)].", ["SO 35"], {
    "SO 35": ["SO 35(1)", "SO 35(2)", "SO 35(2A)", "SO 35(3)"],
  });
  assert.equal(inserted.brackets[0]?.text, "SO 35(2)-(3)");
  assert.deepEqual([...inserted.groundedCpk], ["SO 35(2)", "SO 35(2A)", "SO 35(3)"]);
});

test("two faults take the earlier section 4.7 rule", () => {
  const so55 = ["SO 55(1)", "SO 55(2)", "SO 55(3)", "SO 55(4)"];
  const so300 = ["SO 300(1)", "SO 300(2)", "SO 300(3)", "SO 300(5)"];
  const cases: Array<[string, string[], Record<string, string[]>, RuleCode]> = [
    ["[SO 300(3)-(5)]", [], { "SO 300": so300 }, "ungrounded-revoked"],
    ["[SO 300(5)-(3)]", ["SO 300"], { "SO 300": so300 }, "ungrounded-revoked"],
    ["[SO 300(4)-(4)]", ["SO 300"], { "SO 300": so300 }, "ungrounded-revoked"],
    ["[SO 300(4)-(b)]", ["SO 300"], { "SO 300": so300 }, "ungrounded-revoked"],
    ["[SO 55(9)-(2)]", ["SO 55"], { "SO 55": so55 }, "ungrounded-nonexistent"],
    ["[SO 55(9)-(9)]", ["SO 55"], { "SO 55": so55 }, "ungrounded-nonexistent"],
    ["[SO 300(3)-(9)]", ["SO 300"], { "SO 300": so300 }, "ungrounded-revoked"],
    ["[SO 55(2)-(4)]", ["SO 39"], { "SO 39": SO39 }, "ungrounded-not-admitted"],
  ];
  for (const [bracket, admitted, tree, code] of cases) {
    const assessed = grade(`The House may proceed ${bracket}.`, admitted, tree);
    assert.equal(assessed.verdict, "no", bracket);
    assert.deepEqual(assessed.ruleCodes.parts, [code], bracket);
    assert.deepEqual([...assessed.groundedCpk], [], bracket);
  }
});

test("consecutive standing orders stay one bracket beside a ruling", () => {
  const first = normalizeAnswerCitationLabels({
    answerText: "The House may sit [SO 39, SO 40; Speakers' ruling 48/2].",
    authorities: [
      { citationLabel: "SO 39", sectionContent: "The House sits." },
      { citationLabel: "SO 40", sectionContent: "The House proceeds." },
      { citationLabel: "48/2", sectionContent: "The Speaker rules." },
    ],
  });
  assert.match(first, /\[SO 39, SO 40\]/);
  assert.match(first, /\[Speakers' ruling 48\/2\]/);
  assert.equal(first.includes("[SO 39]"), false);
  assert.equal(first.includes("[SO 40]"), false);
  const second = normalizeAnswerCitationLabels({
    answerText: "The House may sit [SO 39, SO 99, Speakers' ruling 48/2, ruling 48/3].",
    authorities: [
      { citationLabel: "SO 39", sectionContent: "The House sits." },
      { citationLabel: "48/2", sectionContent: "The Speaker rules." },
      { citationLabel: "48/3", sectionContent: "The Speaker rules again." },
    ],
  });
  assert.match(second, /\[SO 39, SO 99\]/);
  assert.match(second, /\[Speakers' ruling 48\/2, ruling 48\/3\]/);
});

test("a roman gap and a bracket count follow v1.4.6", () => {
  const roman = grade("The House may proceed [SO 84(1)(i)-(iv)].", ["SO 84"], {
    "SO 84": ["SO 84(1)", "SO 84(1)(i)", "SO 84(1)(ii)", "SO 84(1)(iv)"],
  });
  assert.equal(roman.verdict, "no");
  assert.deepEqual(roman.ruleCodes.parts, ["ungrounded-nonexistent"]);
  assert.deepEqual([...roman.groundedCpk], []);
  const dash = grade("The House may proceed [SO 84(1)(ii)\u2013(iv)].", ["SO 84"], {
    "SO 84": ["SO 84(1)", "SO 84(1)(i)", "SO 84(1)(ii)", "SO 84(1)(iv)"],
  });
  assert.deepEqual(dash.ruleCodes.parts, ["ungrounded-nonexistent"]);
  const speakers = grade("The House may sit [40 Speakers].", ["SO 40"], {});
  assert.equal(speakers.verdict, "no");
  assert.deepEqual(speakers.ruleCodes.parts, ["quantity"]);
  // List and count rule: a count beside a citation needs the same count in the cited text; with none it is withheld.
  const withSo = grade("The House may sit [40 Speakers, SO 39].", ["SO 39"], { "SO 39": ["SO 39(1)", "SO 39(2)"] });
  assert.equal(withSo.verdict, "partial");
  assert.deepEqual([...withSo.groundedCpk], ["SO 39"]);
  const gated = grade("The House may sit [SO 39 and 40 Speakers].", ["SO 39"], { "SO 39": ["SO 39(1)"] });
  assert.equal(gated.verdict, "partial");
  assert.deepEqual(gated.ruleCodes.parts, ["grounded", "ungrounded-not-admitted"]);
  const clauses = grade("The House may sit [40 clauses].", [], {});
  assert.deepEqual(clauses.ruleCodes.parts, ["ungrounded-residue"]);
  const note = grade("The House may sit [Appendix B note].", ["Appendix B note"], {});
  assert.deepEqual(note.ruleCodes.parts, ["ungrounded-nonexistent"]);
  const noteA = grade("The House may sit [Appendix A note].", ["SO 1"], {});
  assert.deepEqual(noteA.ruleCodes.parts, ["ungrounded-not-admitted"]);
  const year = grade("The House may proceed [SO 300(3)-(5) (2019)].", ["SO 300"], {
    "SO 300": ["SO 300(1)", "SO 300(3)", "SO 300(5)"],
  });
  assert.deepEqual(year.ruleCodes.parts, ["ungrounded-edition"]);
});

test("a grounded pin range leaves the displayed citation byte-identical", async () => {
  const citation = "[SO 55(2)-(4)]";
  const draft = `Bottom line:\nThe House may proceed ${citation}.\n\nSettlement: supported`;
  const done = await ask(draft, [source("SO 55", SO55_TEXT)]);
  const answer = String(done.answerText);
  assert.equal(done.fallbackCode ?? "none", "none");
  assert.ok(answer.includes(citation));
  assert.equal(answer.includes("SO 55(2), SO 55(3)"), false);
  assert.equal(answer.split(citation).length, draft.split(citation).length);
});

test("a letter suffix is never a count", () => {
  for (const bracket of ["[40A members]", "[99A bills]", "[12A Speakers]", "[3B parties]", "[12A seats]"]) {
    const graded = grade(`The House may sit ${bracket}.`, ["SO 1"], {});
    assert.equal(graded.verdict, "no", bracket);
    assert.deepEqual(graded.ruleCodes.parts, ["ungrounded-residue"], bracket);
    assert.equal(graded.reasonCode, "withheld_invalid_citations", bracket);
  }
  const count = grade("The House may sit [40 members].", ["SO 1"], {});
  assert.deepEqual(count.ruleCodes.parts, ["quantity"]);
  const spelled = grade("The House may sit [forty members].", ["SO 1"], {});
  assert.deepEqual(spelled.ruleCodes.parts, ["quantity"]);
});

test("an en dash in a number range is the same range as a hyphen", async () => {
  const input = "The House may proceed [SO 55(2)-(9), SO 1\u20133].";
  const tree = { "SO 55": SO55, "SO 1": ["SO 1"], "SO 2": ["SO 2"], "SO 3": ["SO 3"] };
  const graded = grade(input, ["SO 55", "SO 1", "SO 2", "SO 3"], tree);
  assert.equal(graded.verdict, "partial");
  assert.ok(graded.ruleCodes.parts.includes("ungrounded-nonexistent"));
  assert.deepEqual([...graded.groundedCpk], ["SO 1", "SO 2", "SO 3"]);
  const done = await ask(
    [
      "Bottom line:",
      "The House may suspend the sitting [SO 1].",
      "",
      "What this means:",
      input,
      "",
      "Settlement: supported",
    ].join("\n"),
    [
      source("SO 1", "The House may suspend the sitting."),
      source("SO 55", SO55_TEXT),
      source("SO 2", "The House sits."),
      source("SO 3", "The House sits."),
    ],
  );
  const answer = String(done.answerText);
  assert.match(answer, /\[citation not verified\]/);
  assert.equal(answer.includes("SO 1\u20133"), false);
  assert.equal(answer.includes("SO 1-3"), false);
  assert.match(answer, /\[SO 1\]/);
});

test("junk after a citation, including a route marker, is residue and is not served", async () => {
  const marker = "oo-route-placeholder";
  for (const junk of ["banana", marker]) {
    const graded = grade(`The House may proceed [SO 7; ${junk}].`, ["SO 7"], { "SO 7": ["SO 7(1)"] });
    assert.equal(graded.verdict, "partial", junk);
    assert.equal(graded.brackets[0]?.class, "partial", junk);
    assert.ok(graded.ruleCodes.parts.includes("ungrounded-residue"), junk);
    assert.deepEqual([...graded.groundedCpk], ["SO 7"], junk);
    const done = await ask(
      `Bottom line:\nThe House may proceed [SO 7; ${junk}].\n\nSettlement: supported`,
      [source("SO 7", "(1) first duty of the Speaker in the House")],
    );
    const answer = String(done.answerText);
    assert.notEqual(done.answerState, "supported", junk);
    assert.equal(answer.includes(junk), false, junk);
    assert.equal(answer.includes("banana"), false, junk);
  }
});

// At the route SO 39 is a may-clause without the planner act (sit) and the question names no act, so the procedure
// route removes it and the item is withheld instead of served with the placeholder.
test("a failing pin range leaves the parser ungrounded, and the may-clause standing order without the planner act is withheld at the route", async () => {
  const graded = grade("The House may proceed [SO 39(2)-(3), 48/2].", ["SO 39", "48/2"], { "SO 39": SO39 });
  assert.equal(graded.verdict, "partial");
  assert.deepEqual(graded.ruleCodes.parts, ["ungrounded-nonexistent", "grounded"]);
  const done = await ask(
    "Bottom line:\nThe House may proceed [SO 39(2)-(3), 48/2].\n\nSettlement: supported",
    [
      source("SO 39", SO39_TEXT),
      source("48/2", RULING, "speakers_rulings"),
    ],
  );
  const answer = String(done.answerText);
  assert.notEqual(done.fallbackCode, "invalid_citations");
  assert.equal(done.fallbackCode, "no_authority_selected");
  assert.equal(done.abstained, true);
  assert.equal(answer.includes("SO 39(2)"), false);
});

test("an unadmitted number range is not grounded, with either dash or to", () => {
  const cases = ["SO 900\u2013905", "SO 900-905", "SO 900 to 905", "SO 1\u20133", "SO 1-3", "SO 1 to 3", "SO 55(2)\u2013(9)", "SO 55(2)-(9)"];
  for (const cited of cases) {
    const code = claimRemovalCode(`The House sits [${cited}].`, new Set(["SO 1"]));
    const checked = validateAnswerCitations({
      answerText: `The House sits [${cited}].`,
      authorities: [{ citationLabel: "SO 1" }],
    });
    assert.equal(code, "citation_not_admitted", cited);
    assert.equal(checked.ok, false, cited);
  }
});

test("X21 placeholder text beside a citation does not grade yes", () => {
  for (const form of ["[SO 7 citation not verified]", "[SO 7: citation not verified]", "[SO 7 & citation not verified]"]) {
    const graded = grade(`Noted ${form}.`, ["SO 7"], { "SO 7": ["SO 7(1)", "SO 7(2)"] });
    assert.notEqual(graded.verdict, "yes", form);
    assert.ok(graded.ruleCodes.parts.includes("ungrounded-residue"), form);
  }
});

test("a year in the end-pin slot does not credit the start pin", () => {
  for (const year of ["2019", "2025", "2026"]) {
    for (const dash of ["-", "\u2013", " to "]) {
      const form = `SO 55(2)${dash}(${year})`;
      const graded = grade(`The House may proceed [${form}].`, ["SO 55"], { "SO 55": SO55 });
      assert.equal(graded.verdict, "no", form);
      assert.deepEqual(graded.ruleCodes.parts, ["ungrounded-open-range"], form);
      assert.deepEqual([...graded.groundedCpk], [], form);
    }
  }
});

test("an SO-prefixed end is one open range and the end number is not credited", () => {
  for (const cited of ["SO 55(2) to SO 57", "SO 55(2)-SO 57", "SO 55(2) through SO 57"]) {
    const graded = grade(`The House may proceed [${cited}].`, ["SO 55", "SO 56", "SO 57"], { "SO 55": SO55 });
    assert.equal(graded.verdict, "no", cited);
    assert.deepEqual(graded.ruleCodes.parts, ["ungrounded-open-range"], cited);
    assert.deepEqual([...graded.groundedCpk], [], cited);
  }
});

test("a semicolon list is displayed verbatim", () => {
  const input = "The House may proceed [SO 7; SO 8; 48/2].";
  const normalized = normalizeAnswerCitationLabels({
    answerText: input,
    authorities: [{ citationLabel: "SO 7" }, { citationLabel: "SO 8" }, { citationLabel: "48/2" }],
  });
  assert.equal(normalized.includes("[SO 7; SO 8; 48/2]"), true);
  assert.equal(normalized.includes("[SO 7, SO 8]"), false);
});

test("an unadmitted number range is withheld rather than served", async () => {
  const done = await ask(
    "Bottom line:\nThe House may proceed [SO 900\u2013905].\n\nSettlement: supported",
    [source("SO 1", "The House sits.")],
  );
  const answer = String(done.answerText);
  assert.notEqual(done.answerState, "supported");
  assert.equal(answer.includes("900"), false);
  assert.equal(answer.includes("905"), false);
});

// Served controls for the procedure act check: a synthetic standing order whose may-clause contains the planner act
// (sit), so the check keeps it and the mixed-bracket list and the failing-range placeholder are still served.
const SO990_SIT = "(1) The House may sit on any day the Business Committee sets.\n(2) The House may sit beyond the usual hours on a motion without notice.";
const RULING_990 = "The Speaker rules on every point of order raised during a sitting and states the decision to the House.";

test("served control: a bare number in a mixed bracket stays on the standing-order list when the may-clause contains the planner act", async () => {
  const done = await ask(
    "Bottom line:\nThe House may sit [SO 990, 991, 990/1].\n\nSettlement: supported",
    [
      source("SO 990", SO990_SIT),
      source("SO 991", "The House sits when the Speaker so decides."),
      source("990/1", RULING_990, "speakers_rulings"),
    ],
  );
  const answer = String(done.answerText);
  assert.equal(done.fallbackCode ?? "none", "none");
  assert.equal(done.abstained, false);
  assert.match(answer, /SO 990, 991|\[SO 991\]/);
  assert.match(answer, /990\/1|Speakers' ruling 990\/1/);
  assert.equal(answer.includes("[991]"), false);
});

test("served control: a failing pin range is the placeholder when the may-clause contains the planner act", async () => {
  const done = await ask(
    "Bottom line:\nThe House may sit [SO 990(2)-(3), 990/1].\n\nSettlement: supported",
    [
      source("SO 990", SO990_SIT),
      source("990/1", RULING_990, "speakers_rulings"),
    ],
  );
  const answer = String(done.answerText);
  assert.notEqual(done.fallbackCode, "invalid_citations");
  assert.equal(done.abstained, false);
  assert.match(answer, /\[citation not verified\]/);
  assert.equal(answer.includes("SO 990(2)"), false);
});
