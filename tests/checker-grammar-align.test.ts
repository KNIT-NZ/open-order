import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { corroborateClaimAppeal } from "../lib/ai/claim-appeal";
import { ANSWER_BOTTOM_LINE_RECOVERY_SYSTEM_PROMPT, ANSWER_STREAM_SYSTEM_PROMPT } from "../lib/ai/prompts";
import { findOmittedSourceQualifications } from "../lib/ai/qualification-guard";
import { assessCitations } from "../lib/citations/grammar";
import { claimRemovalCode, normalizeAnswerCitationLabels, pruneValidatedAnswerContent, validateAnswerCitations } from "../lib/procedural-reasoning";

const pack = JSON.parse(readFileSync(new URL("./fixtures/so-pack.json", import.meta.url), "utf8")) as {
  sections: Array<{ citation_label: string; content: string }>;
};
const RULING = "The Speaker rules on every point of order raised during debate and states the decision to the House.";

function content(label: string): string {
  if (label === "48/2") return RULING;
  return pack.sections.find((section) => section.citation_label === label)?.content ?? "";
}

function authorities(labels: string[]) {
  return labels.map((citationLabel) => ({ citationLabel, sectionContent: content(citationLabel) }));
}

const ADMITTED = ["SO 338AB", "SO 39", "SO 212A", "SO 405AA", "Appendix D cl 1", "48/2", "SO 87"];

function claim(bracket: string, text = `The Speaker must decide this [${bracket}].`) {
  return { id: "claim-1", text, citations: [bracket], lineIndex: 1 };
}

function guard(bracket: string, labels = ADMITTED, text?: string) {
  return findOmittedSourceQualifications({
    claims: [claim(bracket, text)],
    authorities: authorities(labels),
  });
}

function grounded(bracket: string, labels = ADMITTED) {
  const assessed = assessCitations(`Bottom line:\nThe Speaker must decide this [${bracket}].`, authorities(labels));
  return assessed.brackets[0]?.class;
}

test("change 1 keeps grammar-grounded citations out of the qualification veto", () => {
  const rows = [
    "SR 48/2",
    "Speakers' ruling 48/2",
    "Speakers’ ruling 48/2",
    "SR 48/2 (2023)",
    "SO 338AB, Speakers' ruling 48/2",
    "SO 338AB(2) (2026)",
    "SO 405AA(2)(g) (2026)",
    "SO 212\u200bA(4)",
    "Appendix D clause 1(2)(e)",
    "Appendix D cl. 1(3)(b)",
    "SO 338AB(2)(c), SO 39(1)",
    "SO 338AB(2)(c); Appendix D cl 1(1)",
  ];
  for (const bracket of rows) {
    assert.equal(grounded(bracket), "grounded", bracket);
    assert.deepEqual(guard(bracket), [], bracket);
  }
});

test("change 1 still accepts the forms that already passed", () => {
  for (const bracket of ["SO 338AB", "SO 338AB(2)(c)", "Standing Order 338AB(2)(c)", "S.O. 39(1)(b)", "Appendix D cl 1(2)", "SO 39(1)", "48/2", "SO 87(2)"]) {
    assert.equal(guard(bracket).length, 0, bracket);
  }
});

test("change 1 keeps a non-resolving citation as unmapped_citation", () => {
  const neighbour = guard("SO 338A", ["SO 338AB"]);
  assert.equal(neighbour.length, 1);
  assert.equal(neighbour[0]?.code, "unmapped_citation");
  const row = guard("Appendix A table 2 row 11", ["Appendix A table 2 row 10"]);
  assert.equal(row[0]?.code, "unmapped_citation");
  assert.equal(row[0]?.citationLabel.includes("row 10"), false);
});

test("change 1 separates an empty source from an omitted exception", () => {
  const unmapped = guard("SO 39", ["SO 39"], "The Speaker must decide this [SO 39].");
  // SO 39 is admitted with real text by default. Rebuild with empty content.
  const empty = findOmittedSourceQualifications({
    claims: [claim("SO 39")],
    authorities: [{ citationLabel: "SO 39", sectionContent: "" }],
  });
  assert.equal(grounded("SO 39", ["SO 39"]), "grounded");
  assert.equal(empty.length, 1);
  assert.equal(empty[0]?.code, "unmapped_citation");
  assert.equal(unmapped.length, 0);
  const omitted = findOmittedSourceQualifications({
    claims: [{ id: "claim-1", text: "Members must be seated when they are in the Chamber [SO 87(1)].", citations: ["SO 87(1)"] }],
    authorities: authorities(["SO 87"]),
  });
  assert.equal(omitted.length, 1);
  assert.equal(omitted[0]?.code, "omitted_source_qualification");
  const stated = findOmittedSourceQualifications({
    claims: [{
      id: "claim-1",
      text: "Members must be seated when they are in the Chamber except when speaking in debate or voting [SO 87(1)].",
      citations: ["SO 87(1)"],
    }],
    authorities: authorities(["SO 87"]),
  });
  assert.deepEqual(stated, []);
});

test("P18, P24, X05 and X10 are grounded once the appendix form is read", () => {
  for (const [id, bracket] of [
    ["P18", "clause 1(2) of Appendix D"],
    ["P24", "Appendix A table 2 row 10 (2026)"],
    ["X05", "Appendix E part 2 row 4 (2026)"],
    ["X10", "Appendix A note (2026)"],
  ] as const) {
    const assessed = assessCitations(`Bottom line:\nThe Speaker must decide this [${bracket}].`, authorities(["Appendix D cl 1", "Appendix A table 2 row 10", "Appendix E part 2 row 4", "Appendix A note"]));
    assert.equal(assessed.reasonCode, "served", id);
    assert.equal(guard(bracket, ["Appendix D cl 1", "Appendix A table 2 row 10", "Appendix E part 2 row 4", "Appendix A note"]).length, 0, id);
  }
  const stale = assessCitations("Bottom line:\nThe Speaker must decide this [Appendix A note (2023)].", authorities(["Appendix A note"]));
  assert.equal(stale.verdict, "no");
  assert.equal(stale.reasonCode, "withheld_invalid_citations");
});

test("the official in-force date is a current qualifier and any other as-at date fails closed", () => {
  for (const form of ["as at 2 October 2026", "2 October 2026", "as at 2 Oct 2026", "2 Oct. 2026", "effective 02 October 2026"]) {
    const official = assessCitations(`Noted [SO 39 (${form})].`, authorities(["SO 39"]));
    assert.equal(official.brackets[0]?.class, "grounded", form);
  }
  const other = assessCitations("Noted [SO 39 (as at 1 January 2020)].", authorities(["SO 39"]));
  assert.equal(other.verdict, "partial");
  assert.notEqual(other.reasonCode, "served");
  const numeric = assessCitations("Noted [SO 39 (2/10/2026)].", authorities(["SO 39", "2/10"]));
  assert.equal(numeric.groundedCpk.includes("R 2/10"), false);
  assert.equal(numeric.verdict, "partial");
  const ruling = assessCitations("Noted [48/2 (2 October 2026)].", authorities(["48/2"]));
  assert.equal(ruling.verdict, "no");
  assert.equal(ruling.groundedCpk.includes("R 48/2"), false);
});

test("change 1 appeal allowed set matches a ruling by its canonical number", () => {
  const verdict = {
    id: "claim-1",
    supported: true,
    reason: "The quoted ruling states the Speaker's decision.",
    witnesses: [{ citationLabel: "48/2", exactQuote: "The Speaker rules on every point of order raised during debate" }],
  };
  const accepted = corroborateClaimAppeal({
    claim: claim("Speakers' ruling 48/2"),
    verdict,
    authorities: authorities(["48/2"]),
  });
  assert.equal(accepted.accepted, true, accepted.reason);
  const both = corroborateClaimAppeal({
    claim: claim("SO 338AB and SO 39"),
    verdict: {
      id: "claim-1",
      supported: true,
      reason: "Both cited authorities are quoted in the witnesses.",
      witnesses: [
        { citationLabel: "SO 338AB", exactQuote: "The Finance and Expenditure Committee has all the functions of a subject select committee" },
        { citationLabel: "SO 39", exactQuote: "A leader or whip of a party consisting of more than one member may grant any member of that party permission" },
      ],
    },
    authorities: authorities(["SO 338AB", "SO 39"]),
  });
  assert.equal(both.accepted, true, both.reason);
  const one = corroborateClaimAppeal({
    claim: claim("SO 338AB and SO 39"),
    verdict: {
      id: "claim-1",
      supported: true,
      reason: "Only one of the two cited authorities is quoted.",
      witnesses: [
        { citationLabel: "SO 338AB", exactQuote: "The Finance and Expenditure Committee has all the functions of a subject select committee" },
      ],
    },
    authorities: authorities(["SO 338AB", "SO 39"]),
  });
  assert.equal(one.accepted, false);
  assert.match(one.reason, /Every cited authority/);
});

test("change 2 leaves pin continuations, editions and appendix clauses intact", () => {
  const auths = authorities(["SO 338AB", "SO 39", "Appendix D cl 1", "Appendix F cl 2", "48/2"]);
  const cases: Array<[string, string, string[]]> = [
    ["SO 338AB(2)(a), (b)", "grounded", ["grounded-pinpoint", "grounded-pinpoint"]],
    ["SO 338AB(2), 2026 edition", "grounded", ["grounded-pinpoint", "grounded-qualifier"]],
    ["Appendix D, clause 1(2)(e)", "grounded", ["grounded-pinpoint"]],
    ["Appendix F, clause 2(a)", "ungrounded", ["ambiguous-tree"]],
    ["Standing Orders 2026, SO 39(2)", "grounded", ["neutral", "grounded-pinpoint"]],
    ["Speakers' Rulings 2023, 48/2", "grounded", ["neutral", "grounded"]],
    ["SO 338AB(2)(c) para 2", "partial", ["grounded-pinpoint", "ungrounded-residue"]],
    ["SO 338AB (2023)", "ungrounded", ["ungrounded-edition"]],
  ];
  for (const [bracket, klass, codes] of cases) {
    const norm = normalizeAnswerCitationLabels({ answerText: `Noted [${bracket}].`, authorities: auths });
    assert.equal(norm.includes("[(b)]"), false, bracket);
    assert.equal(norm.includes("[2026 edition]"), false, bracket);
    const assessed = assessCitations(norm, auths);
    assert.equal(assessed.brackets[0]?.class, klass, bracket);
    assert.deepEqual(assessed.mentions.filter((item) => item.where === "bracket").map((item) => item.code), codes, bracket);
    const again = normalizeAnswerCitationLabels({ answerText: norm, authorities: auths });
    const recovered = assessCitations(again, auths);
    assert.equal(recovered.brackets[0]?.class, assessed.brackets[0]?.class, bracket);
  }
});

test("change 3 appeal regions are pin unions and ignore year qualifiers", () => {
  const reason = "The quotation is inside the cited part of the authority.";
  const quote2 = "A leader or whip of a party consisting of more than one member may grant any member of that party permission";
  const quoteB = "to enable the member to attend to public business";
  const quote338 = "The Finance and Expenditure Committee has all the functions of a subject select committee";
  const quoteC = "examines economic and fiscal reports";
  const check = (citation: string, quote: string, labels: string[]) => corroborateClaimAppeal({
    claim: claim(citation),
    verdict: { id: "claim-1", supported: true, reason, witnesses: [{ citationLabel: labels[0], exactQuote: quote }] },
    authorities: authorities(labels),
  });
  assert.equal(check("SO 39(1) and (2)", quote2, ["SO 39"]).accepted, true);
  assert.equal(check("SO 39(1)(a)-(c)", quoteB, ["SO 39"]).accepted, true);
  assert.equal(check("SO 39(1)(a)-(c)", quote2, ["SO 39"]).accepted, false);
  assert.equal(check("SO 39(1)(a)–(c)", quoteB, ["SO 39"]).accepted, true);
  assert.equal(check("SO 39(1)(a) to (c)", quoteB, ["SO 39"]).accepted, true);
  assert.equal(check("SO 338AB (2026)", quote338, ["SO 338AB"]).accepted, true);
  assert.equal(check("48/2 (2023)", "The Speaker rules on every point of order raised during debate", ["48/2"]).accepted, true);
  assert.equal(check("SO 338AB(2)(c)", quoteC, ["SO 338AB"]).accepted, true);
  assert.equal(check("SO 338AB(2)(c)", quote338, ["SO 338AB"]).accepted, false);
  assert.equal(check("SO 39(1)(c)-(a)", quoteB, ["SO 39"]).accepted, false);
  assert.equal(check("SO 39(1)(a)-(d)", quoteB, ["SO 39"]).accepted, false);
});

test("drafting and recovery prompts name one ruling form", () => {
  for (const prompt of [ANSWER_STREAM_SYSTEM_PROMPT, ANSWER_BOTTOM_LINE_RECOVERY_SYSTEM_PROMPT]) {
    // WP2 B (E-1..E-3, OQ-1): the one ruling form is now [SR n/m].
    assert.match(prompt, /\[SR n\/m\]/);
    assert.match(prompt, /\[SR 48\/2\]/);
    assert.equal(/\[n\/m\]|\[48\/2\]/.test(prompt), false);
    assert.equal(/Speakers' ruling NN\/N/.test(prompt), false);
    assert.equal(/\bSR NN\/N\b/.test(prompt), false);
    assert.equal(/\[NN\/N\]/.test(prompt), false);
  }
});

test("1-E a long-form ruling survives the early prune and the citation check", () => {
  const auths = authorities(["48/2", "SO 39"]);
  const kept = ["Speakers' ruling 48/2", "SR 48/2", "SR 48/2 (2023)"];
  for (const bracket of kept) {
    const draft = `Bottom line:\nThe Speaker must rule on every point of order raised during the debate [${bracket}].\n\nWhat this means:\nThe Speaker may grant a member permission to be absent from the House [SO 39(1)].`;
    const pruned = pruneValidatedAnswerContent({ answerText: draft, authorities: auths });
    assert.match(pruned.prunedText, /Bottom line:/, bracket);
    assert.match(pruned.prunedText, new RegExp(bracket.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), bracket);
    assert.equal(validateAnswerCitations({ answerText: pruned.prunedText, authorities: auths }).ok, true, bracket);
  }
  const superseded = `Bottom line:\nThe House sits [SO 39 (2023)].`;
  const dropped = pruneValidatedAnswerContent({ answerText: superseded, authorities: auths });
  assert.equal(dropped.prunedText.includes("SO 39"), false);
  assert.equal(dropped.prunedText.includes("The House sits"), false);
  assert.equal(validateAnswerCitations({ answerText: superseded, authorities: auths }).ok, false);
  const glued = assessCitations("Bottom line:\nThe Speaker rules [48/2A].", auths);
  assert.deepEqual(glued.ruleCodes.parts, ["ungrounded-residue"]);
  assert.deepEqual([...glued.groundedCpk], []);
  assert.equal(glued.mentions.some((mention) => mention.cpk === "R 48/2"), false);
});

test("OO-DEF-205 a ruling label with a letter suffix is residue, not the bare ruling", () => {
  const auths = authorities(["48/2"]);
  const glued = assessCitations("The Speaker rules [48/2A].", auths);
  assert.deepEqual(glued.ruleCodes.parts, ["ungrounded-residue"]);
  assert.deepEqual([...glued.groundedCpk], []);
  assert.equal(glued.mentions.some((mention) => mention.cpk === "R 48/2"), false);
  assert.equal(validateAnswerCitations({ answerText: "The Speaker rules [48/2A].", authorities: auths }).ok, false);
});

test("2-C the draft and recovery citation checks agree on long-form rulings", () => {
  const auths = authorities(["48/2", "SO 39"]);
  for (const bracket of ["Speakers' ruling 48/2", "SR 48/2", "SR 48/2 (2023)", "SO 39 (2023)", "48/2A", "Standing Orders 2026, SO 39(2)"]) {
    const line = `The Speaker must decide this [${bracket}].`;
    const draft = validateAnswerCitations({ answerText: `Bottom line:\n${line}`, authorities: auths });
    const normalized = normalizeAnswerCitationLabels({ answerText: line, authorities: auths });
    const recovery = validateAnswerCitations({ answerText: `Bottom line:\n${normalized}`, authorities: auths });
    assert.equal(recovery.ok, draft.ok, bracket);
  }
});

test("a comma list with one missing label is citation_not_admitted", () => {
  const code = claimRemovalCode("The House sits [SO 39, SO 99].", new Set(["SO 39"]));
  assert.equal(code, "citation_not_admitted");
  const editorial = pruneValidatedAnswerContent({
    answerText: "Bottom line:\nThe Speaker may grant leave [Standing Orders 2026, SO 39(2)].",
    authorities: authorities(["SO 39"]),
  });
  assert.match(editorial.prunedText, /Standing Orders 2026, SO 39\(2\)/);
  assert.equal(guard("Standing Orders 2026, SO 39(2)", ["SO 39"]).length, 0);
  assert.equal(guard("Speakers' Rulings 2023, 48/2", ["48/2"]).length, 0);
});

test("a bare ruling beside a standing order is graded on its own", () => {
  const auths = authorities(["SO 39", "48/2"]);
  for (const bracket of ["SO 39(2), 48/2", "48/2, SO 39(2)"]) {
    const norm = normalizeAnswerCitationLabels({ answerText: `Noted [${bracket}].`, authorities: auths });
    assert.equal(norm.includes("[SO 39(2)]"), true, bracket);
    assert.equal(norm.includes("[48/2]"), true, bracket);
    assert.equal(norm.includes(`[${bracket}]`), false, bracket);
    const assessed = assessCitations(norm, auths);
    assert.equal(assessed.brackets.every((item) => item.class === "grounded"), true, bracket);
    assert.equal(assessed.mentions.some((item) => item.kind === "standing_order" && item.cpk === "SO 39(2)" && item.status === "grounded"), true, bracket);
    assert.equal(assessed.mentions.some((item) => item.kind === "speakers_ruling" && item.cpk === "R 48/2" && item.status === "grounded"), true, bracket);
  }
  const semi = normalizeAnswerCitationLabels({ answerText: "Noted [SO 39(2); 48/2].", authorities: auths });
  assert.equal(semi.includes("[SO 39(2); 48/2]"), true);
  const semiGraded = assessCitations(semi, auths);
  assert.equal(semiGraded.mentions.some((item) => item.cpk === "SO 39(2)" && item.status === "grounded"), true);
  assert.equal(semiGraded.mentions.some((item) => item.cpk === "R 48/2" && item.status === "grounded"), true);
  const same = assessCitations("Noted [SO 39(1), SO 39(2)].", auths);
  assert.equal(same.brackets[0]?.class, "grounded");
  const glued = assessCitations("Noted [SO 39(2), 48/2A].", auths);
  assert.equal(glued.mentions.some((item) => item.cpk === "R 48/2" && item.status === "grounded"), false);
});

test("editorial words beside a label are split, and a placeholder mix is rejected", () => {
  const auths = authorities(["SO 39"]);
  const editorial = normalizeAnswerCitationLabels({ answerText: "Noted [see, e.g., SO 39].", authorities: auths });
  assert.equal(editorial.includes("[SO 39]"), true);
  const graded = assessCitations(editorial, auths);
  assert.equal(graded.brackets.some((item) => item.class === "grounded"), true);
  assert.equal(graded.brackets.some((item) => item.class === "ungrounded" || item.class === "partial"), false);
  const mixed = "SO 39(1), citation not verified";
  const kept = normalizeAnswerCitationLabels({ answerText: `Noted [${mixed}].`, authorities: auths });
  assert.equal(kept.includes(`[${mixed}]`), true);
  assert.equal(validateAnswerCitations({ answerText: `Bottom line:\nThe House sits [${mixed}].`, authorities: auths }).ok, false);
  const pruned = pruneValidatedAnswerContent({
    answerText: `Bottom line:\nThe House sits [${mixed}].`,
    authorities: auths,
  });
  assert.equal(pruned.prunedText.includes("The House sits"), false);
  const appeal = corroborateClaimAppeal({
    claim: claim(mixed),
    verdict: {
      id: "claim-1",
      supported: true,
      reason: "The quotation is inside the cited part of the authority.",
      witnesses: [{ citationLabel: "SO 39", exactQuote: "A leader or whip of a party consisting of more than one member may grant any member of that party permission" }],
    },
    authorities: auths,
  });
  assert.equal(appeal.accepted, false);
});

test("a quote in one of two cited pins is inside the appeal region", () => {
  const quote2 = "A leader or whip of a party consisting of more than one member may grant any member of that party permission";
  const accepted = corroborateClaimAppeal({
    claim: { id: "claim-1", text: "The House may sit [SO 39(1)] [SO 39(2)].", citations: ["SO 39(1)", "SO 39(2)"], lineIndex: 1 },
    verdict: {
      id: "claim-1",
      supported: true,
      reason: "The quotation is inside the cited part of the authority.",
      witnesses: [{ citationLabel: "SO 39", exactQuote: quote2 }],
    },
    authorities: authorities(["SO 39"]),
  });
  assert.equal(accepted.accepted, true, accepted.reason);
  const outside = corroborateClaimAppeal({
    claim: { id: "claim-1", text: "The House may sit [SO 39(1)].", citations: ["SO 39(1)"], lineIndex: 1 },
    verdict: {
      id: "claim-1",
      supported: true,
      reason: "The quotation is inside the cited part of the authority.",
      witnesses: [{ citationLabel: "SO 39", exactQuote: quote2 }],
    },
    authorities: authorities(["SO 39"]),
  });
  assert.equal(outside.accepted, false);
});

test("an appeal rejects a citation part it cannot resolve", () => {
  const reason = "The quotation is inside the cited part of the authority.";
  const quote = "A leader or whip of a party consisting of more than one member may grant any member of that party permission";
  const mixed = corroborateClaimAppeal({
    claim: claim("SO 39(1), SO 99"),
    verdict: {
      id: "claim-1",
      supported: true,
      reason,
      witnesses: [{ citationLabel: "SO 39", exactQuote: quote }],
    },
    authorities: authorities(["SO 39"]),
  });
  assert.equal(mixed.accepted, false);
  assert.match(mixed.reason, /could not be resolved/);
});
