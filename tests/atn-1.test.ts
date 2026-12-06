import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import { assessCitations, rewriteByGrammar } from "../lib/citations/grammar";
import { runAnswerRoute } from "../lib/open-order/answer-route";
import type { ProceduralSearchResult } from "../lib/procedural-search";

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

const PACK = [
  source("SO 3", "The House sits."),
  source("SO 4", "The House sits."),
  source("SO 5", "The House sits."),
  source("SO 6", "The House sits."),
  source("SO 1", "Standing Orders 1 and 2 apply to the House."),
  source("SO 2", "Standing Orders 1 and 2 apply to the House."),
  source("SO 12", "The House may sit under SO 12."),
  source("SO 55", "(1) first\n(2) second duty of the Speaker in the House\n(3) third\n(4) fourth"),
  source("SO 55(2)", "second duty of the Speaker in the House"),
  source("SO 39", "SO 39 governs the House."),
  source("2/9", "Speakers' ruling 2/9 lets the House sit.", "speakers_rulings"),
  source("2/10", "The Speaker rules on the point.", "speakers_rulings"),
];

const FORBIDDEN = ["[SO 12]", "[SO 55]", "[SO 55(2)]", "[2/9]", "[2/10]"];

/** The answer text the route built for the last ask, before a withheld answer drops it. Server memory only. */
let lastServerAnswerText: string | null = null;
async function ask(line: string, authorities: ProceduralSearchResult[] = PACK) {
  const draft = `Bottom line:\n${line}\n\nSettlement: supported`;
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
    if (request.systemInstruction.includes("repair a missing Bottom line")) return { bottomLine: "" } as T;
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
    new NextRequest("http://localhost/api/ai/answer", { method: "POST", body: JSON.stringify({ question: "May the House sit?" }) }),
    {
      generateJson,
      streamText,
      observeTerminal: (seen) => { lastServerAnswerText = seen.answerText; },
      loadHeadings: async () => [],
      loadEditionFacts: async () => ({ ok: false, reason: "query_failed" }),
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
  const text = await response.text();
  for (const block of text.split("\n\n")) {
    let event = "";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) event = line.slice(7).trim();
      else if (line.startsWith("data: ")) data.push(line.slice(6));
    }
    if (event === "done" && data.length > 0) return JSON.parse(data.join("\n")) as Record<string, unknown>;
  }
  throw new Error("no done event");
}

test("ATN-1 a mismatched prose mention is not given a bracket and is not supported", async () => {
  const triggers = [
    "The House may sit under SO 12 /9.",
    "The House may sit under SO 12\u20449.",
    "The House may sit under SO 12(3).",
    "The House may sit under SO 2/9.",
    "The House may sit under SO 55(2)-.",
    "The House may sit under SO 55(2) to.",
    "The House may sit under SO 55(2)\u2013(4).",
    "The House may sit under SO 12.9.",
  ];
  for (const line of triggers) {
    const done = await ask(line);
    const answer = String(done.answerText);
    assert.notEqual(done.answerState, "supported", line);
    assert.equal(answer.includes(line), false, line);
    for (const bracket of FORBIDDEN) assert.equal(answer.includes(bracket), false, `${line} ${bracket}`);
  }
});

test("ATN-1 a literal placeholder does not gain an admitted bracket", async () => {
  const done = await ask("The House may sit under SO 12. [citation not verified]");
  const answer = String(done.answerText);
  assert.notEqual(done.answerState, "supported");
  assert.equal(answer.includes("[SO 12]"), false);
  assert.equal(/\[citation not verified\][^\n]*\[SO 12\]/.test(answer), false);
});

test("ATN-1 an ungrounded mention blocks only the label it could be", async () => {
  for (const line of [
    "The House may sit under SO 12 / SO 13.",
    "The House may sit under SO 12 and SO 2/9.",
  ]) {
    const done = await ask(line);
    const answer = String(done.answerText);
    assert.match(answer, /\[SO 12\]/, line);
    assert.match(answer, /\[citation not verified\]/, line);
    assert.equal(answer.includes("[SO 13]"), false, line);
    assert.equal(answer.includes("[2/9]"), false, line);
  }
});

test("ATN-T9 a ruling date does not block the grounded standing order", async () => {
  const done = await ask("Speakers' ruling 2/10/2026 applied and SO 39 governs.");
  const answer = String(done.answerText);
  assert.match(answer, /A provision \[citation not verified\] applied and SO 39 governs\. \[SO 39\]/);
  assert.equal(answer.includes("[2/10]"), false);
});

test("ATN-1-RANGE an admitted range is attached as written and a partial range is withheld", async () => {
  const admitted = Array.from({ length: 8 }, (_, index) => source(`SO ${124 + index}`, "The standing order applies."));
  const kept = await ask("Standing Orders 124 to 131 apply.", admitted);
  const keptLine = String(kept.answerText).match(/Bottom line:\n([^\n]*)/)?.[1] ?? "";
  assert.equal(keptLine, "Standing Orders 124 to 131 apply. [Standing Orders 124 to 131]");
  const partial = await ask("Standing Orders 124 to 131 apply.", [source("SO 124", "The standing order applies.")]);
  assert.equal(partial.answerState, "not_answered");
  assert.equal(String(partial.answerText).includes("Standing Orders 124 to 131 apply."), false);
});

test("ATN-1 a year in the end-pin slot does not attach the start pin", async () => {
  for (const form of [
    "under SO 55(2)-(2026).",
    "under SO 55(2)\u2013(2026).",
    "under SO 55(2) to (2026).",
    "under SO 55(2)-(2019).",
    "under SO 55(2)-(2025).",
  ]) {
    const done = await ask(`The House may sit ${form}`);
    const answer = String(done.answerText);
    assert.notEqual(done.answerState, "supported", form);
    assert.equal(answer.includes("[SO 55]"), false, form);
    assert.equal(answer.includes("[SO 55(2)]"), false, form);
  }
});

test("ATN-1 a grounded pin serves the parent and the pin", async () => {
  const done = await ask("The House may sit under SO 55(2).");
  const answer = String(done.answerText);
  assert.equal(done.answerState, "supported");
  assert.match(answer, /\[SO 55\]/);
  assert.match(answer, /\[SO 55\(2\)\]/);
});

test("R01 a marker left beside a rewritten range is not served", async () => {
  const done = await ask("The House may sit under SO 7 and the note SO 7(1)-(9), oo-route-placeholder is wrong.", [
    source("SO 7", "(1) first duty\n(2) second duty"),
  ]);
  const answer = String(done.answerText);
  assert.equal(answer.includes("oo-route-placeholder"), false);
  assert.equal(answer.includes("(9)"), false);
  assert.notEqual(done.answerState, "supported");
});

test("ATN-1 a grounded prose mention still receives its bracket", async () => {
  const twelve = await ask("The House may sit under SO 12.");
  assert.equal(twelve.answerState, "supported");
  assert.match(String(twelve.answerText), /\[SO 12\]/);
  const orders = await ask("Standing Orders 1 and 2 apply.");
  assert.equal(orders.answerState, "supported");
  assert.match(String(orders.answerText), /\[SO 1\]/);
  assert.match(String(orders.answerText), /\[SO 2\]/);
  const ruling = await ask("Speakers' ruling 2/9 lets the House sit.");
  assert.equal(ruling.answerState, "supported");
  assert.match(String(ruling.answerText), /\[SR 2\/9\]/);
});

test("OO-DEF-313 a three-letter group after a join is not served, and a pinpoint still needs section content", async () => {
  const joined = await ask("The House may sit [SO 7(1) and (2) (abc)].", [
    source("SO 7", "(1) first duty of the Speaker\n(2) second duty of the Speaker"),
  ]);
  const joinedAnswer = String(joined.answerText);
  assert.notEqual(joined.answerState, "supported");
  assert.equal(joinedAnswer.includes("(abc)"), false);
  assert.equal(joinedAnswer.includes("[SO 7(1) and (2) (abc)]"), false);
  const appendix = await ask("The House may sit [Appendix C cl 16(4)(c) and (a)(abc)].", [
    source("Appendix C cl 16", "(4) clause\n(a) alpha\n(b) beta\n(c) gamma"),
  ]);
  assert.notEqual(appendix.answerState, "supported");
  assert.equal(String(appendix.answerText).includes("(abc)"), false);
  const pin = await ask("Standing Order 39(1)(a) applies.", [
    source("SO 39", "(1) one\n(a) alpha duty of the Speaker"),
  ]);
  assert.equal(pin.answerState, "supported");
  assert.match(String(pin.answerText), /\[SO 39\]/);
});

test("OO-DEF-314 an ungrounded pin blocks its parent label", async () => {
  const decoys = [source("SO 3", "sits"), source("SO 4", "sits"), source("SO 5", "sits"), source("SO 6", "sits")];
  const so7 = [...decoys, source("SO 7", "(1) first duty of the Speaker\n(2) second duty")];
  const so12 = [...decoys, source("SO 12", "The House may sit under SO 12.")];
  for (const [line, authorities, forbidden] of [
    ["SO 12(2) and SO 12.", so12, "[SO 12]"],
    ["SO 7(9) and SO 7.", so7, "[SO 7]"],
    ["SO 7(8) SO 7(9) and SO 7(1).", so7, "[SO 7]"],
    ["SO 7 and (9).", so7, "[SO 7]"],
    ["SO 12 /9 and SO 12 applies.", so12, "[SO 12]"],
  ] as const) {
    const done = await ask(line, authorities);
    assert.equal(String(done.answerText).includes(forbidden), false, line);
    assert.notEqual(done.answerState, "supported", line);
  }
  const dated = await ask("Speakers' ruling 2/10/2026 applied and ruling 2/10 governs.", [
    ...decoys,
    source("2/10", "The Speaker rules.", "speakers_rulings"),
  ]);
  assert.equal(String(dated.answerText).includes("[2/10]"), false);
  assert.notEqual(dated.answerState, "supported");
});

test("OO-DEF-314 a pin on a written range is not served, and dash ranges stay written", async () => {
  const admitted = Array.from({ length: 8 }, (_, index) => source(`SO ${124 + index}`, "The standing order applies."));
  const pinned = await ask("Standing Orders 124 to 131(2) apply.", admitted);
  assert.notEqual(pinned.answerState, "supported");
  assert.equal(String(pinned.answerText).includes("Standing Orders 124 to 131(2)"), false);
  assert.equal(String(pinned.answerText).includes("[Standing Orders 124 to 131(2)]"), false);
  for (const dash of ["-", "\u2013", "\u2014"]) {
    const line = `Standing Orders 124${dash}131 apply.`;
    const done = await ask(line, admitted);
    const bottom = String(done.answerText).match(/Bottom line:\n([^\n]*)/)?.[1] ?? "";
    assert.equal(bottom, `Standing Orders 124${dash}131 apply. [Standing Orders 124${dash}131]`, dash);
    assert.equal(bottom.includes("[SO 124]"), false, dash);
  }
});

test("OO-DEF-314 adjacent ungrounded mentions collapse to one placeholder", () => {
  const text = "Standing Order 99 (referred to in SO 1) lets the Speaker adjourn the House [SO 1].";
  const graded = assessCitations(text, [{ citationLabel: "SO 1", sectionContent: "The House sits." }]);
  const rewritten = rewriteByGrammar(text, graded, "citation not verified", []);
  assert.equal(rewritten.text, "A provision [citation not verified] lets the Speaker adjourn the House [SO 1].");
  assert.equal(rewritten.text.split("[citation not verified]").length, 2);
});

test("OO-DEF-314 an unclosed citation is closed and trailing prose is not", async () => {
  const closed = await ask("The House may sit [SO 1", [source("SO 1", "The House sits.")]);
  assert.match(String(closed.answerText), /The House may sit \[SO 1\]/);
  const prose = await ask("The House may sit [SO 12 and the Speaker decides.", [source("SO 12", "The House may sit under SO 12.")]);
  assert.equal(prose.answerState, "not_answered");
  assert.equal(String(prose.answerText).includes("Speaker decides"), false);
  const nested = await ask("The House may sit [SO 1 [extra", [source("SO 1", "The House sits.")]);
  assert.equal(nested.answerState, "not_answered");
  assert.equal(String(nested.answerText).includes("[SO 1 [extra]"), false);
  assert.equal(String(nested.answerText).includes("may sit [SO 1]"), false);
});

test("OO-DEF-314 an ambiguous tree keeps the failing range for the placeholder", async () => {
  const done = await ask("The House may proceed [SO 3(1)(a)-(c)].", [
    source("SO 3", "(1) one\n(2) two\n(3) three\n(4) four"),
  ]);
  assert.notEqual(done.answerState, "not_answered");
  assert.match(String(done.answerText), /\[citation not verified\]/);
  assert.equal(String(done.answerText).includes("(a)-(c)"), false);
});

test("L4 a longer standing order does not block the number it contains", async () => {
  const done = await ask("The House may sit under SO 124 and under SO 12.", [
    source("SO 12", "The House may sit under SO 12."),
  ]);
  const answer = String(done.answerText);
  assert.match(answer, /under SO 12\. \[SO 12\]/);
  assert.equal(answer.includes("[SO 124]"), false);
});

test("L4 a longer fraction does not block the ruling it contains", async () => {
  const done = await ask("The fraction 12/9 is not a ruling and Speakers' ruling 2/9 lets the House sit.", [
    source("SO 3", "sits"),
    source("SO 4", "sits"),
    source("SO 5", "sits"),
    source("SO 6", "sits"),
    source("2/9", "Speakers' ruling 2/9 lets the House sit.", "speakers_rulings"),
  ]);
  assert.match(String(done.answerText), /\[SR 2\/9\]/);
  assert.equal(String(done.answerText).includes("[12/9]"), false);
});

test("D2r an earlier bracket does not let a later unclosed citation through", async () => {
  const done = await ask("The House may sit [SO 1] and the committee meets [SO 2", [
    source("SO 1", "The House sits."),
    source("SO 2", "The House sits."),
  ]);
  const answer = String(done.answerText);
  assert.equal(done.answerState, "not_answered");
  assert.equal(answer.includes("committee meets"), false);
  const bare = await ask("The House may sit [SO 1", [source("SO 1", "The House sits.")]);
  assert.match(String(bare.answerText), /The House may sit \[SO 1\]/);
});

test("G-JT-2 a canonical roman is spelling, and a word after a join stays residue", () => {
  const bare = [{ citationLabel: "SO 7", sectionContent: "" }];
  for (const roman of ["iii", "viii", "xiii"]) {
    const graded = assessCitations(`Noted [SO 7(1) or (${roman})].`, bare);
    assert.equal(graded.mentions.some((mention) => mention.code === "ungrounded-residue" && String(mention.ref).includes(roman)), false, roman);
  }
  const letters = assessCitations("Noted [SO 7(1) or (abc)].", bare);
  assert.ok(letters.mentions.some((mention) => mention.code === "ungrounded-residue" && mention.ref === "(abc)"));
  const word = assessCitations("Noted [SO 7, banana].", bare);
  assert.ok(word.mentions.some((mention) => mention.code === "ungrounded-residue" && mention.ref === "banana"));
});

test("G-JT-1 a real pin after a join still serves", async () => {
  const so94 = source("SO 94", "(b) bee\n(i) one\n(ii) two\n(iii) three\n(iv) four\n(v) five\n(vi) six\n(vii) seven\n(viii) eight");
  const so11 = source("SO 11", "(2) two\n(a) alpha\n(b) beta");
  const comma = await ask("The House may sit [SO 94(b)(i), (iii)].", [so94]);
  assert.equal(comma.answerState, "supported");
  assert.match(String(comma.answerText), /\[SO 94\(b\)\(i\), \(iii\)\]/);
  const semi = await ask("The House may sit [SO 94(b)(i); (viii)].", [so94]);
  assert.equal(semi.answerState, "supported");
  assert.match(String(semi.answerText), /\[SO 94\(b\)\(i\); \(viii\)\]/);
  const pair = await ask("The House may sit [SO 11(2)(a) and (b)].", [so11]);
  assert.equal(pair.answerState, "supported");
  assert.match(String(pair.answerText), /\[SO 11\(2\)\(a\) and \(b\)\]/);
});

test("G-JT-1 a continuation that steps up a level still serves", async () => {
  const so144 = source("SO 144", "(1) one\n(a) alpha\n(i) one\n(ii) two\n(iii) three\n(7) seven\n(a) alpha\n(i) one\n(ii) two\n(iii) three");
  const so80 = source("SO 80", "(1) one\n(a) alpha\n(i) one\n(ii) two\n(2) two\n(e) echo");
  const so81 = source("SO 81", "(1) one\n(a) alpha\n(i) one\n(ii) two\n(g) gee\n(i) one\n(ii) two\n(iii) three");
  const numbered = await ask("The House may sit [SO 144(1)(a)(i) and (7)(a)(iii)].", [so144]);
  assert.equal(numbered.answerState, "supported");
  assert.match(String(numbered.answerText), /\[SO 144\(1\)\(a\)\(i\) and \(7\)\(a\)\(iii\)\]/);
  const spaced = await ask("The House may sit [SO 80(1)(a)(i) and (2) (e)].", [so80]);
  assert.equal(spaced.answerState, "supported");
  assert.match(String(spaced.answerText), /\[SO 80\(1\)\(a\)\(i\) and \(2\) \(e\)\]/);
  const letter = await ask("The House may sit [SO 81(1)(a)(ii) and (g)(iii)].", [so81]);
  assert.equal(letter.answerState, "supported");
  assert.match(String(letter.answerText), /\[SO 81\(1\)\(a\)\(ii\) and \(g\)\(iii\)\]/);
  const missing = await ask("The House may sit [SO 144(1)(a)(i) and (9)(a)(iii)].", [so144]);
  assert.notEqual(missing.answerState, "supported");
  assert.equal(String(missing.answerText).includes("(9)(a)(iii)"), false);
});

test("a roman-shaped letter keeps its position, and the nested path wins", () => {
  const alphabet = "abcdefghijklmnopqrstuvwx".split("");
  const letterTree = [
    ...alphabet.map((letter) => `(${letter}) top`),
    "(1) one",
    ...alphabet.map((letter) => `(${letter}) nest`),
  ].join("\n");
  const so9 = [{ citationLabel: "SO 9", sectionContent: letterTree }];
  for (const letter of ["c", "d", "i", "l", "m", "v", "x"]) {
    const graded = assessCitations(`Noted [SO 9(1)(${letter}) and (e)].`, so9);
    const cpks = graded.mentions.map((mention) => mention.cpk);
    assert.deepEqual(cpks.filter(Boolean), [`SO 9(1)(${letter})`, "SO 9(1)(e)"], letter);
  }
  const stepped = assessCitations("Noted [SO 9(1)(v) and (w)].", so9);
  assert.deepEqual(stepped.mentions.map((mention) => mention.cpk).filter(Boolean), ["SO 9(1)(v)", "SO 9(1)(w)"]);
  const successors: Record<string, string> = { c: "ci", d: "di", i: "ii", l: "li", m: "mi", v: "vi", x: "xi" };
  for (const [letter, next] of Object.entries(successors)) {
    const romanTree = [
      `(${next}) top`,
      "(1) one",
      `(${next}) under the number`,
      "(z) host",
      `(${letter}) roman`,
      `(${next}) next`,
    ].join("\n");
    const graded = assessCitations(`Noted [SO 9(1)(z)(${letter}) and (${next})].`, [{ citationLabel: "SO 9", sectionContent: romanTree }]);
    const cpks = graded.mentions.map((mention) => mention.cpk).filter(Boolean);
    assert.deepEqual(cpks, [`SO 9(1)(z)(${letter})`, `SO 9(1)(z)(${next})`], letter);
  }
  const appendix = [
    "(e) top",
    "(a) top",
    "(1) one",
    "(c) nest",
    "(d) nest",
    "(e) nest",
    "(a) nest",
  ].join("\n");
  const appendixCpks = assessCitations("Noted [Appendix D cl 3(1)(c) and (e)].", [{
    citationLabel: "Appendix D cl 3",
    sectionContent: appendix,
  }]).mentions.map((mention) => mention.cpk).filter(Boolean);
  assert.deepEqual(appendixCpks, ["APP D cl 3(1)(c)", "APP D cl 3(1)(e)"]);
  const numbered = assessCitations("Noted [SO 9(1)(a) and (3A)].", [{
    citationLabel: "SO 9",
    sectionContent: "(1) one\n(a) alpha\n(3A) three a",
  }]);
  assert.deepEqual(numbered.mentions.map((mention) => mention.cpk).filter(Boolean), ["SO 9(1)(a)", "SO 9(3A)"]);
});

test("G-JT-1 an appendix continuation steps up only as far as its position", async () => {
  const appendix = source("Appendix B cl 5", "(1) one\n(a) a\n(b) b\n(c) c\n(d) d\n(i) i\n(ii) ii\n(iii) iii\n(g) g\n(i) i\n(ii) ii\n(iii) iii");
  const done = await ask("The House may sit [Appendix B cl 5(1)(d)(iii) and (g)(iii)].", [appendix]);
  assert.equal(done.answerState, "supported");
  assert.match(String(done.answerText), /\[Appendix B cl 5\(1\)\(d\)\(iii\) and \(g\)\(iii\)\]/);
  const nested = source("Appendix D cl 3", "(e) top\n(a) top\n(1) one\n(b) b\n(c) c\n(d) d\n(e) e\n(a) a");
  const kept = await ask("The House may sit [Appendix D cl 3(1)(c) and (e)].", [nested]);
  assert.equal(kept.answerState, "supported");
  assert.match(String(kept.answerText), /\[Appendix D cl 3\(1\)\(c\) and \(e\)\]/);
  const graded = assessCitations("Noted [Appendix D cl 3(1)(c) and (e)].", [{
    citationLabel: "Appendix D cl 3",
    sectionContent: "(e) top\n(a) top\n(1) one\n(b) b\n(c) c\n(d) d\n(e) e\n(a) a",
  }]);
  assert.deepEqual(graded.mentions.map((mention) => mention.cpk).filter(Boolean), ["APP D cl 3(1)(c)", "APP D cl 3(1)(e)"]);
});

test("J7 a trailing pin is a citation, not part of the join", async () => {
  const present = await ask("The House may sit [SO 11(2)(a) and (b)].", [
    source("SO 11", "(2) two\n(a) alpha\n(b) beta"),
  ]);
  assert.equal(present.answerState, "supported");
  assert.match(String(present.answerText), /\[SO 11\(2\)\(a\) and \(b\)\]/);
  const missing = await ask("The House may sit [SO 11(2)(a) and (z)].", [
    source("SO 11", "(2) two\n(a) alpha\n(b) beta"),
  ]);
  assert.notEqual(missing.answerState, "supported");
  assert.equal(String(missing.answerText).includes("[SO 11(2)(a) and (z)]"), false);
  assert.equal(String(missing.answerText).includes("(z)"), false);
});

test("J7 a parenthesised aside after a pin is not a join", async () => {
  const done = await ask("The House may sit [SO 7(1) (ibid)].", [
    source("SO 7", "(1) one"),
  ]);
  assert.equal(done.answerState, "supported");
  assert.match(String(done.answerText), /\[SO 7\(1\) \(ibid\)\]/);
});

test("K2 a marker outside an admitted bracket is not served", async () => {
  const done = await ask("The House may sit [SO 1] oo-route-placeholder", [
    source("SO 1", "The House sits."),
  ]);
  assert.equal(String(done.answerText).includes("oo-route-placeholder"), false);
  // A withheld answer sends its lead notice only; the text the route built keeps the admitted cite.
  assert.equal(String(lastServerAnswerText).includes("oo-route-placeholder"), false);
  assert.match(String(lastServerAnswerText), /\[SO 1\]/);
});

test("K2 a marker beside a grounded label is not served", async () => {
  const done = await ask("The House may sit under SO 1. oo-route-placeholder", [
    source("SO 3", "sits"),
    source("SO 4", "sits"),
    source("SO 5", "sits"),
    source("SO 6", "sits"),
    source("SO 1", "The House sits."),
  ]);
  assert.equal(String(done.answerText).includes("oo-route-placeholder"), false);
});

test("K1 a marker beside a rewritten range is cut on the second pass", async () => {
  const done = await ask("The House may sit under SO 1 and SO 7(1)-(9), oo-route-placeholder remains.", [
    source("SO 1", "The House sits."),
    source("SO 7", "(1) first duty\n(2) second duty"),
  ]);
  const answer = String(done.answerText);
  assert.equal(answer.includes("oo-route-placeholder"), false);
  assert.equal(answer.includes("(9)"), false);
  assert.notEqual(done.answerState, "supported");
});

test("OO-DEF-313 a roman does not hide a later three-letter group", async () => {
  const appendix = source("Appendix B cl 5", "(1) one\n(b) bee\n(c) cee\n(d) dee\n(ii) two\n(iii) three\n(g) gee\n(ii) two\n(iii) three");
  const so144 = source("SO 144", "(7) seven\n(a) alpha\n(i) one\n(ii) two\n(iii) three");
  const bogus: Array<[string, ProceduralSearchResult[]]> = [
    ["The House may sit [Appendix B cl 5(1)(d)(ii) or (iii)(abcd)].", [appendix]],
    ["The House may sit [SO 144(7)(a)(i) or (iii) (xyz)].", [so144]],
    ["The House may sit [Appendix B, clause 5(1)(g)(ii) and (iii)(abcd)].", [appendix]],
  ];
  for (const [line, authorities] of bogus) {
    const done = await ask(line, authorities);
    const answer = String(done.answerText);
    assert.notEqual(done.answerState, "supported", line);
    assert.equal(answer.includes("(abcd)"), false, line);
    assert.equal(answer.includes("(xyz)"), false, line);
    assert.equal(answer.includes(line.slice(line.indexOf("["), line.indexOf("]") + 1)), false, line);
  }
  const direct = await ask("The House may sit [SO 7(1)(a)(iii)].", [
    source("SO 7", "(1) one\n(a) alpha\n(i) one\n(ii) two\n(iii) three"),
  ]);
  assert.equal(direct.answerState, "supported");
  assert.match(String(direct.answerText), /\[SO 7\(1\)\(a\)\(iii\)\]/);
  const double = await ask("The House may sit [SO 39(1)(aa)].", [
    source("SO 39", "(1) one\n(aa) double"),
  ]);
  assert.equal(double.answerState, "supported");
  assert.match(String(double.answerText), /\[SO 39\(1\)\(aa\)\]/);
  const roman = await ask("The House may sit [SO 7(1)(a) or (iii)].", [
    source("SO 7", "(1) one\n(i) one\n(ii) two\n(iii) three\n(a) alpha"),
  ]);
  assert.equal(roman.answerState, "supported");
  assert.match(String(roman.answerText), /\[SO 7\(1\)\(a\) or \(iii\)\]/);
  const continued = await ask("The House may sit [SO 146(4)(a) and (ab)(ii)].", [
    source("SO 146", "(4) four\n(a) alpha\n(ab) able\n(ii) two"),
  ]);
  assert.equal(continued.answerState, "supported");
  assert.match(String(continued.answerText), /\[SO 146\(4\)\(a\) and \(ab\)\(ii\)\]/);
  const broken = await ask("The House may sit [SO 146(4)(a) and (ab)(ii)].", [
    source("SO 146", "(4) four\n(a) alpha\n(ab) able"),
  ]);
  assert.notEqual(broken.answerState, "supported");
  assert.equal(String(broken.answerText).includes("[SO 146(4)(a) and (ab)(ii)]"), false);
  const ibid = await ask("The House may sit [SO 1 (ibid)].", [source("SO 1", "The House sits.")]);
  assert.equal(ibid.answerState, "supported");
  assert.match(String(ibid.answerText), /\[SO 1 \(ibid\)\]/);
});

test("OO-DEF-313 a comma, semicolon, ampersand or plus does not hide a letter group", async () => {
  const appendix = source("Appendix B cl 8", "(3) three\n(a) alpha\n(b) beta");
  const so11 = source("SO 11", "(2) two\n(a) alpha\n(b) beta");
  const so94 = source("SO 94", "(b) bee\n(i) one\n(ii) two\n(iii) three");
  const bogus: Array<[string, ProceduralSearchResult[]]> = [
    ["The House may sit [Appendix B cl 8(3)(b), (a)(abc)].", [appendix]],
    ["The House may sit [SO 11(2)(a), (b) (abc)].", [so11]],
    ["The House may sit [SO 11(2)(a); (b) (abc)].", [so11]],
    ["The House may sit [Appendix B cl 8(3)(b), (a)(abc) and (a)].", [appendix]],
    ["The House may sit [SO 94(b)(i), (iii) (abc)].", [so94]],
    ["The House may sit [SO 11(2)(a) & (b) (abc)].", [so11]],
    ["The House may sit [SO 11(2)(a) plus (b) (abc)].", [so11]],
    ["The House may sit [SO 11(2)(a) + (b) (abc)].", [so11]],
  ];
  for (const [line, authorities] of bogus) {
    const done = await ask(line, authorities);
    const answer = String(done.answerText);
    assert.notEqual(done.answerState, "supported", line);
    assert.equal(answer.includes("(abc)"), false, line);
    const bracket = line.slice(line.indexOf("["), line.indexOf("]") + 1);
    assert.equal(answer.includes(bracket), false, line);
  }
});

test("OO-DEF-315 a written range does not credit only its first member", async () => {
  const onlyStart = [source("SO 124", "The standing order applies.")];
  const toSo = await ask("SO 124 to SO 131 apply.", onlyStart);
  assert.equal(toSo.answerState, "not_answered");
  assert.equal(String(toSo.answerText).includes("SO 124 to SO 131 apply."), false);
  assert.equal(String(toSo.answerText).includes("citation not verified"), false);
  const spaced = await ask("Standing Orders 124 - 131 apply.", onlyStart);
  assert.equal(spaced.answerState, "not_answered");
  assert.equal(String(spaced.answerText).includes("Standing Orders 124 - 131 apply."), false);
  const admitted = Array.from({ length: 8 }, (_, index) => source(`SO ${124 + index}`, "The standing order applies."));
  const full = await ask("Standing Orders 124 - 131 apply.", admitted);
  assert.equal(full.answerState, "not_answered");
  assert.equal(String(full.answerText).includes("Standing Orders 124 - 131 apply."), false);
  const both = [source("SO 124", "The standing order applies."), source("SO 131", "The standing order applies.")];
  for (const line of ["SO 124 - SO 131 apply.", "SO 124 \u2013 SO 131 apply.", "SO 124 through SO 131 apply."]) {
    const missing = await ask(line, onlyStart);
    assert.equal(missing.answerState, "not_answered", line);
    assert.equal(String(missing.answerText).includes("citation not verified"), false, line);
    assert.equal(String(missing.answerText).includes(line), false, line);
    const mirror = await ask(line, [source("SO 131", "The standing order applies.")]);
    assert.equal(mirror.answerState, "not_answered", `end ${line}`);
    assert.equal(String(mirror.answerText).includes("citation not verified"), false, line);
    const kept = await ask(line, both);
    assert.equal(kept.answerState, "supported", line);
    assert.match(String(kept.answerText), /\[SO 124\]/);
    assert.match(String(kept.answerText), /\[SO 131\]/);
  }
  for (const line of [
    "SO 124-SO 131 apply.",
    "SO 124 -SO 131 apply.",
    "SO 124- SO 131 apply.",
    "Standing Order 124\u2013Standing Order 131 apply.",
    "SO 124\u2014SO 131 apply.",
  ]) {
    const missing = await ask(line, onlyStart);
    assert.equal(missing.answerState, "not_answered", line);
    assert.equal(String(missing.answerText).includes(line), false, line);
    assert.equal(String(missing.answerText).includes("citation not verified"), false, line);
    const mirror = await ask(line, [source("SO 131", "The standing order applies.")]);
    assert.equal(mirror.answerState, "not_answered", `end ${line}`);
    assert.equal(String(mirror.answerText).includes(line), false, line);
    assert.equal(String(mirror.answerText).includes("citation not verified"), false, line);
  }
  const tight = await ask("SO 124-SO 131 apply.", both);
  assert.equal(tight.answerState, "supported");
  assert.match(String(tight.answerText), /\[SO 124\]/);
  assert.match(String(tight.answerText), /\[SO 131\]/);
  const duplicate = await ask("Standing Orders 124 to 131 apply, especially SO 124.", admitted);
  assert.equal(duplicate.answerState, "supported");
  assert.match(String(duplicate.answerText), /\[Standing Orders 124 to 131\]/);
  assert.match(String(duplicate.answerText), /\[SO 124\]/);
  const duplicateHalf = await ask("Standing Orders 124 to 131 apply, especially SO 124.", onlyStart);
  assert.equal(duplicateHalf.answerState, "not_answered");
  assert.equal(String(duplicateHalf.answerText).includes("especially SO 124"), false);
  const interior = await ask("Standing Orders 124 to 131 apply, especially SO 127.", admitted);
  assert.equal(interior.answerState, "supported");
  assert.match(String(interior.answerText), /\[Standing Orders 124 to 131\]/);
  assert.match(String(interior.answerText), /\[SO 127\]/);
  const spacedAfter = await ask("SO 39- 40 apply.", [source("SO 39", "The standing order applies."), source("SO 40", "The standing order applies.")]);
  assert.equal(spacedAfter.answerState, "supported");
  assert.match(String(spacedAfter.answerText), /SO 39- 40 apply\. \[SO 39\]/);
  // B-match: the count must be in the cited text, so the constructed SO 12 now states it.
  const emCount = await ask("SO 12\u20142 members must be present.", [source("SO 12", "Twelve members sit.\n2 members must be present.")]);
  assert.equal(emCount.answerState, "supported");
  assert.match(String(emCount.answerText), /SO 12\u20142 members must be present\. \[SO 12\]/);
  const glued = await ask("SO 12 through13 members are present.", [source("SO 12", "Twelve members sit.")]);
  assert.equal(glued.answerState, "supported");
  assert.match(String(glued.answerText), /\[SO 12\]/);
  assert.equal(String(glued.answerText).includes("citation not verified"), false);
});

test("G11 a neutral title does not resolve a range end", async () => {
  const done = await ask("SO 124 to Standing Orders 2026 apply.", [
    source("SO 124", "The standing order applies."),
  ]);
  assert.equal(done.answerState, "not_answered");
  assert.equal(String(done.answerText).includes("SO 124 to Standing Orders 2026 apply."), false);
  assert.equal(String(done.answerText).includes("citation not verified"), false);
  const superseded = await ask("SO 124 to Standing Orders 2014 apply, especially SO 2014.", [
    source("SO 124", "The standing order applies."),
    source("SO 2014", "An older standing order."),
  ]);
  assert.equal(superseded.answerState, "not_answered");
  assert.equal(String(superseded.answerText).includes("especially SO 2014"), false);
  assert.equal(String(superseded.answerText).includes("SO 124 to Standing Orders 2014 apply."), false);
});
