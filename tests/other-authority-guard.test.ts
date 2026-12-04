import assert from "node:assert/strict";
import test from "node:test";
import { assessCitations, rewriteByGrammar } from "../lib/citations/grammar";
import { answerDraft, askRoute, authority, QUOTE } from "./answer-route-harness";

// Authorities Open Order does not hold. A mention of one as authority is withheld by the existing placeholder
// rewrite, the same path a superseded title takes. All inputs are CONSTRUCTED from the coverage review findings
// (each family below was found to be named without any detector); none is row text.

const SO1 = { citationLabel: "SO 1", sectionContent: QUOTE };
const PLACEHOLDER = "a provision [citation not verified]";

type Family = { family: string; name: RegExp; positive: string; nearMiss: string; caseVariant: string };

const FAMILIES: Family[] = [
  {
    family: "McGee, Parliamentary Practice in New Zealand",
    name: /mcgee|parliamentary practice/i,
    positive: "According to McGee, the House may suspend the sitting [SO 1].",
    nearMiss: "Mr McGee asked whether the House may suspend the sitting [SO 1].",
    caseVariant: "MCGEE\u2019S PARLIAMENTARY PRACTICE IN NEW ZEALAND says the House may suspend the sitting [SO 1].",
  },
  {
    family: "the Cabinet Manual",
    name: /cabinet manual/i,
    positive: "Under the Cabinet Manual, the House may suspend the sitting [SO 1].",
    nearMiss: "A Cabinet minister may ask the House to suspend the sitting [SO 1].",
    caseVariant: "Under the CABINET MANUAL, the House may suspend the sitting [SO 1].",
  },
  {
    family: "sessional orders",
    name: /sessional/i,
    positive: "Under a sessional order, the House may suspend the sitting [SO 1].",
    nearMiss: "During the session, the House may suspend the sitting [SO 1].",
    caseVariant: "Under SESSIONAL ORDERS, the House may suspend the sitting [SO 1].",
  },
  {
    family: "Acts and legislation",
    name: /finance act/i,
    positive: "Under the Public Finance Act 1989, the House may suspend the sitting [SO 1].",
    nearMiss: "Members must act in good faith, and the House may suspend the sitting [SO 1].",
    caseVariant: "Under THE PUBLIC FINANCE ACT 1989, the House may suspend the sitting [SO 1].",
  },
  {
    family: "Business Committee determinations",
    name: /business committee/i,
    positive: "Under a Business Committee determination, the House may suspend the sitting [SO 1].",
    nearMiss: "The Business Committee may decide that the House may suspend the sitting [SO 1].",
    caseVariant: "Under a BUSINESS COMMITTEE DETERMINATION, the House may suspend the sitting [SO 1].",
  },
  {
    family: "select committee practice",
    name: /select committee/i,
    positive: "Select committee practice is that the House may suspend the sitting [SO 1].",
    nearMiss: "A select committee may ask whether the House may suspend the sitting [SO 1].",
    caseVariant: "SELECT COMMITTEE PRACTICE is that the House may suspend the sitting [SO 1].",
  },
  {
    family: "Hansard",
    name: /hansard/i,
    positive: "Hansard records that the House may suspend the sitting [SO 1].",
    nearMiss: "Members may read the record of debates, and the House may suspend the sitting [SO 1].",
    caseVariant: "HANSARD records that the House may suspend the sitting [SO 1].",
  },
];

function assertWithheld(text: string, name: RegExp, authorities = [SO1]) {
  const graded = assessCitations(text, authorities);
  assert.equal(graded.reasonCode, "rewritten", text);
  assert.ok(graded.ruleCodes.parts.includes("ungrounded-not-held"), text);
  assert.deepEqual(graded.groundedCpk, ["SO 1"], text);
  const out = rewriteByGrammar(text, graded).text;
  assert.doesNotMatch(out, name, out);
  assert.match(out.toLowerCase(), /a provision \[citation not verified\]/, out);
  assert.match(out, /\[SO 1\]\.$/, out);
}

function assertServed(text: string, authorities = [SO1]) {
  const graded = assessCitations(text, authorities);
  assert.equal(graded.reasonCode, "served", text);
  assert.ok(!graded.ruleCodes.parts.includes("ungrounded-not-held"), text);
  assert.equal(rewriteByGrammar(text, graded).text, text);
}

for (const row of FAMILIES) {
  test(`Outside authority CONSTRUCTED (${row.family}): a mention as authority is withheld with the existing placeholder`, () => {
    assertWithheld(row.positive, row.name);
  });

  test(`Outside authority CONSTRUCTED (${row.family}): a near-miss wording is served unchanged`, () => {
    assertServed(row.nearMiss);
  });

  test(`Outside authority CONSTRUCTED (${row.family}): a case variant is withheld too`, () => {
    assertWithheld(row.caseVariant, row.name);
  });

  test(`Outside authority CONSTRUCTED (${row.family}): the answer route withholds the mention and does not report full support`, async () => {
    const { done } = await askRoute({
      draft: answerDraft([["Bottom line:", [row.positive]]]),
      authorities: [authority("SO 1")],
      adjudicatorSelects: ["SO 1"],
    });
    const answerText = String(done.answerText ?? "");
    assert.doesNotMatch(answerText, row.name, answerText);
    assert.match(answerText, /\[citation not verified\]/, answerText);
    assert.notEqual(done.answerState, "supported");
  });
}

test("Outside authority CONSTRUCTED: the replacement is the existing placeholder, byte for byte", () => {
  const text = FAMILIES[0].positive;
  const out = rewriteByGrammar(text, assessCitations(text, [SO1])).text;
  assert.equal(out, `According to ${PLACEHOLDER}, the House may suspend the sitting [SO 1].`);
});

test("Outside authority CONSTRUCTED: the verb act and plain Act words stay neutral", () => {
  for (const text of [
    "The Speaker may act to suspend the sitting [SO 1].",
    "Act on the motion, and the House may suspend the sitting [SO 1].",
    "Acting on advice, the House may suspend the sitting [SO 1].",
    "The Acting Speaker may suspend the sitting [SO 1].",
    "This Act, read with the rule, means the House may suspend the sitting [SO 1].",
    "Members ACT quickly, and the House may suspend the sitting [SO 1].",
  ]) {
    assertServed(text);
  }
});

test("Outside authority CONSTRUCTED: a named Act without a year is withheld, and a lead-in word is kept", () => {
  assertWithheld("Under the Parliamentary Privilege Act, the House may suspend the sitting [SO 1].", /privilege act/i);
  const text = "Under Public Finance Act 1989 the House may suspend the sitting [SO 1].";
  const out = rewriteByGrammar(text, assessCitations(text, [SO1])).text;
  assert.equal(out, "Under a provision [citation not verified] the House may suspend the sitting [SO 1].");
});

test("Outside authority CONSTRUCTED: committee wording that Standing Orders use stays neutral", () => {
  const so = { citationLabel: "SO 1", sectionContent: "1 Business Committee\nThe Business Committee may make a determination of the Business Committee about the order of business. A select committee may report to the House." };
  for (const text of [
    "The Business Committee may decide the order of business [SO 1].",
    "A select committee may report to the House [SO 1].",
    "Under a determination of the Business Committee, the order of business may change [SO 1].",
  ]) {
    assertServed(text, [so]);
  }
  assertWithheld("Under select committee practice, the House may sit [SO 1].", /select committee/i, [so]);
});

test("Outside authority CONSTRUCTED: sessional orders cited from Standing Orders text itself stay neutral", () => {
  const so = { citationLabel: "SO 1", sectionContent: "1 Sessional orders\nThe House may adopt sessional orders that apply until the end of the term." };
  for (const text of [
    "The House may adopt sessional orders [SO 1].",
    "Under a sessional order, the House may sit later [SO 1].",
    "SESSIONAL ORDERS apply until the end of the term [SO 1].",
  ]) {
    assertServed(text, [so]);
  }
  assertWithheld("Under a sessional order, the House may sit later [SO 1].", /sessional/i);
});

test("Outside authority CONSTRUCTED: a member named McGee is a person, not the work", () => {
  for (const text of [
    "Hon McGee may move that the House suspend the sitting [SO 1].",
    "The member McGee asked whether the House may suspend the sitting [SO 1].",
    "Dr. McGee asked whether the House may suspend the sitting [SO 1].",
  ]) {
    assertServed(text);
  }
});

test("Outside authority CONSTRUCTED: a bracket naming an outside authority is withheld", () => {
  for (const text of ["The House may suspend the sitting [Hansard, 3 May 2022].", "The House may suspend the sitting [Cabinet Manual].", "The House may suspend the sitting [McGee].", "The House may suspend the sitting [Electoral Act 1993]."]) {
    const graded = assessCitations(text, [SO1]);
    assert.equal(graded.reasonCode, "withheld_invalid_citations", text);
    assert.deepEqual(graded.groundedCpk, [], text);
  }
});

test("Outside authority CONSTRUCTED: Standing Orders and Speakers Rulings mentions keep their grading", () => {
  const SR = { citationLabel: "2/3", sectionContent: "Ruling 2/3. A member must be heard." };
  assertServed("Under Standing Order 1, the House may suspend the sitting [SO 1].", [SO1, SR]);
  assertServed("A member must be heard [Speakers\u2019 Ruling 2/3].", [SO1, SR]);
});

// A range bracket naming an outside authority is not an admitted range: the claim line is dropped, as a range
// after a superseded title is.
const RANGE_BRACKETS: Array<[string, string]> = [
  ["McGee, Parliamentary Practice in New Zealand", "[McGee 100-105]"],
  ["the Cabinet Manual", "[Cabinet Manual 5.1-5.3]"],
  ["sessional orders", "[Sessional Order 2-4]"],
  ["Acts and legislation", "[Public Finance Act 1989 ss 26-30]"],
  ["Business Committee determinations", "[Business Committee determinations 2-4]"],
  ["select committee practice", "[select committee practice 3-5]"],
  ["Hansard", "[Hansard 12-14 May 2022]"],
  ["control: a superseded title", "[Standing Orders 2020 SO 1-3]"],
];

for (const [family, bracket] of RANGE_BRACKETS) {
  test(`Outside authority CONSTRUCTED (${family}): a claim line citing a range bracket is dropped`, async () => {
    const { done } = await askRoute({
      draft: answerDraft([
        ["Bottom line:", ["The House may suspend the sitting [SO 1]."]],
        ["What this means:", [`The House may sit later ${bracket}.`]],
      ]),
      authorities: [authority("SO 1")],
      adjudicatorSelects: ["SO 1"],
    });
    const answerText = String(done.answerText ?? "");
    assert.equal(answerText, "Bottom line:\nThe House may suspend the sitting [SO 1].", answerText);
    assert.equal(answerText.includes("sit later"), false, answerText);
    assert.notEqual(done.answerState, "supported");
  });
}

test("Outside authority CONSTRUCTED (Hansard): NZPD and the Parliamentary Debates are withheld", () => {
  assertWithheld("NZPD records that the House may suspend the sitting [SO 1].", /nzpd/i);
  assertWithheld("The Parliamentary Debates record that the House may suspend the sitting [SO 1].", /debates/i);
  assertWithheld("The New Zealand Parliamentary Debates record that the House may suspend the sitting [SO 1].", /debates/i);
});

test("Outside authority CONSTRUCTED (Hansard): plain parliamentary debates wording stays neutral", () => {
  for (const text of [
    "In parliamentary debates, the House may suspend the sitting [SO 1].",
    "Parliamentary debates may run late, and the House may suspend the sitting [SO 1].",
  ]) {
    assertServed(text);
  }
});

test("Outside authority CONSTRUCTED: a Speaker named McGee is a person, not the work", () => {
  for (const text of [
    "Speaker McGee ruled that the House may suspend the sitting [SO 1].",
    "Deputy Speaker McGee said the House may suspend the sitting [SO 1].",
  ]) {
    assertServed(text);
  }
});

test("Outside authority CONSTRUCTED: the Speaker citing McGee is still withheld", () => {
  assertWithheld("The Speaker, citing McGee, said the House may suspend the sitting [SO 1].", /mcgee/i);
});

test("Outside authority CONSTRUCTED: a sentence ending in Speaker does not make the next McGee a person", () => {
  for (const text of [
    "The Speaker. McGee says the House may suspend the sitting [SO 1].",
    "The Speaker.\nMcGee says the House may suspend the sitting [SO 1].",
    "Speaker\nMcGee says the House may suspend the sitting [SO 1].",
  ]) {
    assertWithheld(text, /mcgee/i);
    const graded = assessCitations(text, [SO1]);
    const mentions = graded.mentions.map((mention) => [text.slice(mention.start, mention.end), mention.code, mention.cpk]);
    assert.deepEqual(mentions, [["McGee", "ungrounded-not-held", null], ["SO 1", "grounded", "SO 1"]], text);
  }
});

const SAYS = " says the House may suspend the sitting [SO 1].";

test("Outside authority CONSTRUCTED: a full-word title before a sentence end or a line break does not make McGee a person", () => {
  for (const text of [
    "The question was put by the member. McGee" + SAYS,
    "It was put to members. McGee" + SAYS,
    "It was put to the member.\nMcGee" + SAYS,
    "It was put to the member\nMcGee" + SAYS,
    "It was put to members\rMcGee" + SAYS,
    "Thank you, Sir\nMcGee" + SAYS,
    "Thank you, Sir. McGee" + SAYS,
    "Thank you, Miss\u2028McGee" + SAYS,
    "Thank you, Dame\u2029McGee" + SAYS,
  ]) {
    assertWithheld(text, /mcgee/i);
  }
});

test("Outside authority CONSTRUCTED: Speaker followed by a line or paragraph separator does not make McGee a person", () => {
  for (const separator of ["\r", "\v", "\f", "\u2028", "\u2029", " \u2028", "\u2028 "]) {
    assertWithheld(`Speaker${separator}McGee${SAYS}`, /mcgee/i);
  }
});

test("Outside authority CONSTRUCTED: Speaker followed by punctuation does not make McGee a person", () => {
  for (const mark of [":", ";", "!", "?"]) {
    assertWithheld(`Speaker${mark} McGee${SAYS}`, /mcgee/i);
  }
});

test("Outside authority CONSTRUCTED: inside a citation bracket, Speaker before a line separator does not make McGee a person", () => {
  for (const separator of ["\u2028", "\u2029"]) {
    for (const text of [`The House may suspend the sitting [SO 1, Speaker${separator}McGee].`, `The House may suspend the sitting [SO 1 (Speaker${separator}McGee)].`]) {
      const graded = assessCitations(text, [SO1]);
      assert.equal(graded.reasonCode, "withheld_invalid_citations", text);
      assert.ok(graded.ruleCodes.parts.includes("ungrounded-not-held"), text);
      assert.deepEqual(graded.groundedCpk, ["SO 1"], text);
    }
  }
  const sameLine = "The House may suspend the sitting [SO 1, Speaker McGee].";
  assert.equal(assessCitations(sameLine, [SO1]).reasonCode, "served", sameLine);
});

test("Outside authority CONSTRUCTED: several same-line spaces, tabs or no-break spaces after a title still make McGee a person", () => {
  for (const text of [
    "Speaker  McGee" + SAYS,
    "Speaker \t McGee" + SAYS,
    "Speaker\u00a0\tMcGee" + SAYS,
    "Speaker\u00a0\u00a0\u00a0McGee" + SAYS,
    "Speaker\t McGee" + SAYS,
    "Deputy Speaker  McGee" + SAYS,
    "Thank you, Sir \u00a0McGee" + SAYS,
  ]) {
    assertServed(text);
    const graded = assessCitations(text, [SO1]);
    assert.deepEqual(graded.mentions.map((mention) => mention.code), ["grounded"], text);
    assert.match(rewriteByGrammar(text, graded).text, /McGee/, text);
  }
});

// A bracket that opens with a plain word is read by the same guard as a bracket that opens with a citation.
const IN_BRACKET = (inner: string) => `The House may suspend the sitting [${inner}].`;

function assertBracketWithheld(inner: string, names = 1, authorities = [SO1]) {
  const text = IN_BRACKET(inner);
  const graded = assessCitations(text, authorities);
  assert.equal(graded.reasonCode, "withheld_invalid_citations", text);
  assert.equal(graded.ruleCodes.parts.filter((code) => code === "ungrounded-not-held").length, names, text);
  assert.deepEqual(graded.groundedCpk, [], text);
  assert.equal(rewriteByGrammar(text, graded).text, text);
}

function assertBracketNeutral(inner: string, authorities = [SO1]) {
  const text = IN_BRACKET(inner);
  const graded = assessCitations(text, authorities);
  assert.equal(graded.reasonCode, "served_no_authority", text);
  assert.deepEqual(graded.ruleCodes.parts, ["neutral"], text);
  assert.deepEqual(graded.ruleCodes.brackets, ["neutral-bracket"], text);
}

test("Outside authority CONSTRUCTED: a bracket that opens with a plain word is withheld when it names an outside authority", () => {
  for (const inner of [
    "see McGee", "Speaker, McGee", "Speaker. McGee", "cf McGee", "cf. McGee", "per McGee", "as noted by McGee", "see also McGee",
    "quoting McGee", "emphasis: see McGee", "see McGee Parliamentary Practice", "as noted in the Cabinet Manual", "see Hansard", "see NZPD",
    "see the Legislation Act", "per a sessional order",
  ]) {
    assertBracketWithheld(inner);
  }
});

test("Outside authority CONSTRUCTED: in a plain-word bracket each title keeps its courtesy rule", () => {
  for (const title of ["Miss", "Sir", "Dame", "member", "members", "Speaker"]) {
    assertBracketWithheld(`${title}. McGee`);
    assertBracketWithheld(`${title}, McGee`);
    assertBracketWithheld(`${title}\u2028McGee`);
    assertBracketNeutral(`${title} McGee`);
  }
  for (const title of ["Mr", "Mrs", "Ms", "Dr", "Hon"]) {
    assertBracketWithheld(`${title}, McGee`);
    assertBracketNeutral(`${title}. McGee`);
    assertBracketNeutral(`${title} McGee`);
  }
});

test("Outside authority CONSTRUCTED: plain-word bracket variants are withheld", () => {
  for (const inner of ["SEE MCGEE", "See mcgee", "see\u00a0McGee", "see\tMcGee", "see (McGee)", "see [McGee]"]) {
    const text = IN_BRACKET(inner);
    const graded = assessCitations(text, [SO1]);
    assert.equal(graded.reasonCode, "withheld_invalid_citations", text);
    assert.ok(graded.ruleCodes.parts.includes("ungrounded-not-held"), text);
  }
  assertBracketWithheld("see McGee and the Cabinet Manual", 2);
});

test("Outside authority CONSTRUCTED: neutral brackets with no outside name, held names and same-line titles stay neutral", () => {
  for (const inner of [
    "emphasis added", "sic", "...", "translation", "original emphasis", "the Speaker", "parliamentary debates", "select committee", "see the Act",
    "Speaker McGee", "Deputy Speaker McGee", "Dr. McGee", "SPEAKER McGee", "Speaker\tMcGee", "Speaker\u00a0McGee", "Madam Speaker McGee",
    "Sir McGee", "the member McGee", "Hon McGee",
  ]) {
    assertBracketNeutral(inner);
  }
  const held = { citationLabel: "SO 1", sectionContent: "1 Sittings\nThe House may suspend the sitting under the Cabinet Manual and a sessional order." };
  for (const inner of ["see the Cabinet Manual", "Cabinet Manual", "per a sessional order"]) assertBracketNeutral(inner, [held]);
});

test("Outside authority CONSTRUCTED: a title on the same line still makes McGee a person", () => {
  for (const text of [
    "Speaker McGee ruled that the House may suspend the sitting [SO 1].",
    "Deputy Speaker McGee said the House may suspend the sitting [SO 1].",
    "Dr. McGee asked whether the House may suspend the sitting [SO 1].",
    "SPEAKER McGee" + SAYS,
    "Speaker\tMcGee" + SAYS,
    "Speaker\u00a0McGee" + SAYS,
    "Madam Speaker McGee" + SAYS,
    "Sir McGee" + SAYS,
    "The member McGee asked whether the House may suspend the sitting [SO 1].",
    "Mr.\nMcGee" + SAYS,
  ]) {
    assertServed(text);
  }
});

test("Outside authority CONSTRUCTED: the singular Speaker ruling form keeps its Speakers Rulings grading", () => {
  const SR = { citationLabel: "2/3", sectionContent: "Ruling 2/3. A member must be heard." };
  for (const [text, mention] of [
    ["A member must be heard [Speaker ruling 2/3].", "Speaker ruling 2/3"],
    ["A Speaker ruling says a member must be heard [SR 2/3].", "SR 2/3"],
  ]) {
    assertServed(text, [SO1, SR]);
    const graded = assessCitations(text, [SO1, SR]);
    assert.deepEqual(graded.groundedCpk, ["R 2/3"], text);
    const mentions = graded.mentions.map((item) => [text.slice(item.start, item.end), item.code, item.cpk]);
    assert.deepEqual(mentions, [[mention, "grounded", "R 2/3"]], text);
  }
});

test("Outside authority CONSTRUCTED: a held name inside a bracket stays neutral", () => {
  const so = { citationLabel: "SO 1", sectionContent: "1 Sessional orders\nThe House may adopt a sessional order that applies until the end of the term." };
  for (const text of ["The House may adopt one [SO 1, sessional order].", "The House may adopt one [SO 1 (sessional order)]."]) {
    const graded = assessCitations(text, [so]);
    assert.equal(graded.reasonCode, "served", text);
    assert.ok(!graded.ruleCodes.parts.includes("ungrounded-not-held"), text);
  }
});

test("Outside authority CONSTRUCTED: a name inside a bracket that no selected source holds is withheld", () => {
  for (const text of ["The House may adopt one [SO 1, sessional order].", "The House may adopt one [SO 1 (sessional order)]."]) {
    const graded = assessCitations(text, [SO1]);
    assert.equal(graded.reasonCode, "withheld_invalid_citations", text);
    assert.ok(graded.ruleCodes.parts.includes("ungrounded-not-held"), text);
  }
});

test("Outside authority CONSTRUCTED: a plural name matches a singular held name", () => {
  const so = { citationLabel: "SO 1", sectionContent: "The House may adopt a sessional order that applies until the end of the term." };
  assertServed("The House may adopt sessional orders [SO 1].", [so]);
  assertServed("Under sessional orders, the House may sit later [SO 1].", [so]);
});

test("Outside authority CONSTRUCTED: a plural name that no selected source holds is withheld", () => {
  assertWithheld("The House may adopt sessional orders [SO 1].", /sessional/i);
});

test("Outside authority CONSTRUCTED: McGee Parliamentary Practice is withheld as one name", () => {
  assertWithheld("McGee Parliamentary Practice says the House may suspend the sitting [SO 1].", /mcgee|parliamentary practice/i);
});

test("Outside authority CONSTRUCTED: a bracket mention never runs past the end of its bracket", () => {
  for (const text of ["Noted [Cabinet\nManual].", "The House may sit [SO 1 select committee\npractice notes."]) {
    const graded = assessCitations(text, [SO1]);
    const lineEnd = text.indexOf("\n");
    for (const mention of graded.mentions.filter((item) => item.where === "bracket")) {
      assert.ok(mention.end <= lineEnd, `${text} ${mention.ref}`);
    }
  }
});

// Known misses, pinned as todo so the suite records them; each is the withheld outcome wanted later.
const KNOWN_MISSES: Array<[string, string, RegExp]> = [
  ["an Act named by its abbreviation is not yet detected", "Under the OIA, the House may suspend the sitting [SO 1].", /\bOIA\b/],
  ["a Cabinet Office circular is not yet detected", "A Cabinet Office circular says the House may suspend the sitting [SO 1].", /circular/i],
  ["a Business Committee verb form is not yet detected", "The Business Committee determined that the House may suspend the sitting [SO 1].", /business committee/i],
  ["a Standing Orders Committee report is not yet detected", "The Standing Orders Committee report says the House may suspend the sitting [SO 1].", /committee report/i],
];

for (const [reason, text, name] of KNOWN_MISSES) {
  test(`Outside authority CONSTRUCTED (known miss): ${reason}`, { todo: reason }, () => {
    assertWithheld(text, name);
  });
}
