import { createRequire } from "node:module";
import assert from "node:assert/strict";
import test from "node:test";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { hasDoubtMarker, isDoubtMarker, isNonIdentifierBracketLabel, stripNonIdentifierBracketLabels } from "../lib/citations/bracket-labels";
import { answerCitePlainText, type AnswerCiteAuthority } from "../lib/open-order/answer-citations";
import { answerDraft, askRoute, authority, QUOTE } from "./answer-route-harness";

// P-281 Fix B: a bracket label with no SO, SR or Appendix identifier is never a citation or a pill. Constructed inputs, mocks only.
const nodeRequire = createRequire(import.meta.url);
const nodeModule = nodeRequire("module") as { prototype: { require: (id: string) => unknown } };
const originalRequire = nodeModule.prototype.require;
nodeModule.prototype.require = function (this: unknown, id: string) {
  if (typeof id === "string" && (id.endsWith(".css") || id.includes(".module.css"))) {
    const styles = new Proxy(
      { __esModule: true } as Record<string, unknown>,
      { get: (target, key) => (key in target ? target[key as string] : String(key)) },
    );
    styles.default = styles;
    return styles;
  }
  return originalRequire.apply(this, [id]);
};

const LABELS = ["Standing Orders", "Speakers\u2019 Rulings", "general practice", "convention"];
const strip = stripNonIdentifierBracketLabels;
const so1 = { citationLabel: "SO 1", documentCorpus: "standing_orders", sectionKey: "s1", sectionId: "s1", unconfirmed: false };
const pack = [authority("SO 1", "s1"), authority("SO 2", "s2")];
const select = ["SO 1", "SO 2"];

async function render(text: string, authorities: AnswerCiteAuthority[]): Promise<string> {
  const { renderLinkedAnswer } = await import("../components/open-order/LinkedAnswer");
  return renderToStaticMarkup(createElement("div", null, ...(renderLinkedAnswer(text, authorities) as ReactNode[])));
}

function draftWith(line: string): string {
  return answerDraft([["Bottom line:", [`${QUOTE} [SO 1].`]], ["What this means:", [line]]]);
}

test("positive: each label in citation position is removed with the space before it", () => {
  for (const label of LABELS) {
    assert.equal(isNonIdentifierBracketLabel(label), true, label);
    assert.equal(strip(`The Speaker may suspend the sitting [${label}].`), "The Speaker may suspend the sitting.");
    assert.equal(strip(`By ${label} the Speaker may act [${label}], and does.`), `By ${label} the Speaker may act, and does.`);
    assert.equal(strip(`The Speaker may act [${label}]`), "The Speaker may act");
  }
});

test("real-id control: every identifier form, the placeholder and editorial marks are kept as written", () => {
  const kept = [
    "SO 40", "S.O. No. 98", "Standing Order 98", "Standing Orders 98", "SO 4(2)", "SO 39, 40", "SR 48/2", "48/2",
    "Speakers' ruling 49/5", "Appendix A", "Appendix A note", "appendix b", "citation not verified", "...", "\u2026", "t", "sic",
    "emphasis added",
  ];
  for (const inner of kept) {
    assert.equal(isNonIdentifierBracketLabel(inner), false, inner);
    const line = `The Speaker may suspend the sitting [${inner}].`;
    assert.equal(strip(line), line, inner);
  }
});

test("mixed: the label goes and the real id in the same sentence stays", () => {
  assert.equal(strip("The Speaker may suspend the sitting [Standing Orders] [SO 2]."), "The Speaker may suspend the sitting [SO 2].");
  assert.equal(strip("The Speaker may suspend the sitting [SO 2] [general practice]."), "The Speaker may suspend the sitting [SO 2].");
  assert.equal(strip("Sit [SO 1] and rise [convention]; adjourn [48/2]."), "Sit [SO 1] and rise; adjourn [48/2].");
  const shared = "The Speaker may suspend the sitting [SO 2, general practice].";
  assert.equal(strip(shared), shared);
});

test("edges: quotes, line starts, prose brackets and links are left as written", () => {
  for (const line of [
    "SO 2 provides \u2018The Speaker [convention] may suspend the sitting\u2019 [SO 2].",
    "SO 2 provides \"the Speaker may act [general practice]\" [SO 2].",
    "SO 2 provides \u2018the Speaker may act [convention], and may suspend the sitting\u2019 [SO 2].",
    "[Standing Orders]: the Speaker may suspend the sitting [SO 2].",
    "[Standing Orders] the Speaker may suspend the sitting [SO 2].",
    "The Speaker may, under [general practice] the usual rule, act [SO 2].",
    "See the [Standing Orders](/standing-orders) page.",
  ]) assert.equal(strip(line), line);
  assert.equal(strip("The Speaker\u2019s rule applies [Speakers\u2019 Rulings]."), "The Speaker\u2019s rule applies.");
  assert.equal(strip("The Speaker\u2019s rule applies [convention], as do the Clerks\u2019 notes."), "The Speaker\u2019s rule applies, as do the Clerks\u2019 notes.");
});

test("edges: nested and adjacent brackets", () => {
  assert.equal(strip("The Speaker may suspend the sitting [SO 2 [convention]]."), "The Speaker may suspend the sitting [SO 2].");
  assert.equal(strip("The Speaker may suspend the sitting [[Standing Orders]]."), "The Speaker may suspend the sitting.");
  assert.equal(strip("The Speaker may suspend the sitting [see [Standing Orders]]."), "The Speaker may suspend the sitting.");
  assert.equal(
    strip("The Speaker may suspend the sitting [Standing Orders][Speakers\u2019 Rulings] [SO 2]."),
    "The Speaker may suspend the sitting [SO 2].",
  );
});

test("second pass is stable", () => {
  for (const text of [
    "The Speaker may suspend the sitting [Standing Orders].",
    "The Speaker may suspend the sitting [see [Standing Orders]].",
    "The Speaker may suspend the sitting [SO 2 [convention]] [general practice].",
    draftWith("Sit [convention] [SO 2]."),
  ]) assert.equal(strip(strip(text)), strip(text));
});

test("route: a label beside a real id no longer withholds the line, and is not emitted", async () => {
  const { done } = await askRoute({
    draft: draftWith("The Speaker may suspend the sitting [Standing Orders] [SO 2]."), authorities: pack, adjudicatorSelects: select,
  });
  const answer = String(done.answerText);
  assert.match(answer, /What this means:\nThe Speaker may suspend the sitting \[SO 2\]\.$/);
  assert.doesNotMatch(answer, /Standing Orders/);
  assert.equal(done.answerState, "supported");
  assert.deepEqual((done.authorities as Array<{ citationLabel: string }>).map((item) => item.citationLabel), ["SO 1", "SO 2"]);
});

test("route: no label reaches the answer, and a real-id control is unchanged", async () => {
  for (const label of LABELS) {
    const { done } = await askRoute({ draft: draftWith(`The Speaker may act [${label}].`), authorities: pack, adjudicatorSelects: select });
    assert.equal(String(done.answerText).includes(`[${label}]`), false, label);
  }
  const control = await askRoute({ draft: draftWith("The Speaker may suspend the sitting [SO 2]."), authorities: pack, adjudicatorSelects: select });
  assert.match(String(control.done.answerText), /What this means:\nThe Speaker may suspend the sitting \[SO 2\]\.$/);
  assert.equal(control.done.answerState, "supported");
});

test("route: a repaired incident draft is cleaned the same way", async () => {
  const { done } = await askRoute({
    authorities: pack, adjudicatorSelects: select, incident: true,
    draft: answerDraft([["What this means:", ["The Speaker may suspend the sitting [SO 2]."]]]),
    repair: answerDraft([
      ["Bottom line:", [`${QUOTE} [convention] [SO 1].`]],
      ["What this means:", ["The Speaker may suspend the sitting [SO 2]."]],
    ]),
  });
  assert.match(String(done.answerText), /^Bottom line:\nThe House may suspend the sitting when the Speaker so decides\. \[SO 1\]\.\n/);
  assert.equal(String(done.answerText).includes("convention"), false);
});

test("route: a rebuilt Bottom line is cleaned the same way", async () => {
  const { done } = await askRoute({
    authorities: pack, adjudicatorSelects: select,
    draft: answerDraft([["What this means:", ["The Speaker may suspend the sitting [SO 2]."]]]),
    bottomLine: `${QUOTE} [SO 1] [Speakers\u2019 Rulings]`,
  });
  assert.match(String(done.answerText), /^Bottom line:\nThe House may suspend the sitting when the Speaker so decides\. \[SO 1\]\n/);
  assert.equal(String(done.answerText).includes("Rulings"), false);
});

test("render: a label is never shown, real ids stay pills, the marker stays text", async () => {
  const html = await render("Sit [Standing Orders] [SO 1]. Rise [convention]. Wait [citation not verified].", [so1]);
  assert.equal(html.includes("[Standing Orders]"), false);
  assert.equal(html.includes("convention"), false);
  assert.equal(html.split('data-citation-label="SO 1"').length - 1, 1);
  assert.match(html, /Sit \[<a [^>]*>.*?<\/a>\]\. Rise\. Wait \[citation not verified\]\./);
  const control = await render("Sit [SO 1].", [so1]);
  assert.equal(control.split('data-citation-label="SO 1"').length - 1, 1);
});

test("plain-text export is unchanged: bracket text is copied as written", () => {
  const text = "Sit [Standing Orders] [SO 1].";
  assert.equal(answerCitePlainText(text, [so1]), text);
});

// N5 and N6 (outside read on 1b8dd7f7). Constructed inputs, mocks only.
const DOUBTS = [
  "unverified", "citation needed", "not confirmed", "citation unverified", "disputed",
  "UNVERIFIED", "Citation Needed", "NOT CONFIRMED", "Disputed", " not  confirmed ", "citation\tneeded",
  "not verified", "unconfirmed", "uncertain", "citation required", "to be confirmed", "SO 2?",
];
const SIT = "The Speaker may suspend the sitting";

function doubtLines(doubt: string): string[] {
  return [
    `${SIT} [${doubt}] [SO 2].`,
    `${SIT} [SO 2] [${doubt}].`,
    `${SIT} [${doubt}][SO 2].`,
    `${SIT} [SO 2][${doubt}].`,
    `${SIT} [SO 2] [${doubt}]`,
    `${SIT} [SO 2] [${doubt}], and may resume it [SO 1].`,
    `${SIT} [Standing Orders] [SO 2] [${doubt}].`,
    `${SIT} [${doubt}] [convention] [SO 2].`,
  ];
}

test("N5 strip: a doubt note beside a real id is never removed, on either side, in any case or spacing", () => {
  for (const doubt of DOUBTS) {
    assert.equal(isDoubtMarker(doubt), true, doubt);
    assert.equal(isNonIdentifierBracketLabel(doubt), false, doubt);
    for (const line of doubtLines(doubt)) {
      assert.equal(hasDoubtMarker(line), true, line);
      assert.equal(strip(line), line, line);
    }
  }
  for (const line of [`${SIT} [SO 2 [unverified]].`, `${SIT} [SO 2, unverified].`, `${SIT} [SO 2 (disputed)].`]) {
    assert.equal(hasDoubtMarker(line), true, line);
    assert.equal(strip(line), line, line);
  }
});

test("N5 strip: the route placeholder is not a doubt note, and a label beside it still goes", () => {
  assert.equal(isDoubtMarker("citation not verified"), false);
  assert.equal(isDoubtMarker(" Citation  Not Verified "), false);
  assert.equal(hasDoubtMarker("Wait [citation not verified]."), false);
  assert.equal(strip("Wait [citation not verified] [convention]."), "Wait [citation not verified].");
  for (const plain of ["The Speaker may suspend the sitting [SO 2].", "Members who need leave ask [SO 2].", "Is it needed? Yes [SO 2]."]) {
    assert.equal(hasDoubtMarker(plain), false, plain);
  }
});

test("N5 route: each outside-read case is withheld and the answer is partial, as at 6448b7e2", async () => {
  const cases = [
    `${SIT} [unverified] [SO 2].`,
    `${SIT} [SO 2] [citation needed].`,
    `${SIT} [SO 2] [not confirmed].`,
    `${SIT} [SO 2] [citation unverified].`,
    `${SIT} [SO 2] [disputed].`,
    `${SIT} [not confirmed] [SO 2].`,
    `${SIT} [SO 2][UNVERIFIED].`,
    `${SIT} [SO 2] [ Not  Confirmed ].`,
    `${SIT} [Standing Orders] [SO 2] [disputed].`,
    `${SIT} [SO 2 [unverified]].`,
    `${SIT} [SO 2] [unverified], and may resume it [SO 1].`,
  ];
  for (const line of cases) {
    const { done } = await askRoute({ draft: draftWith(line), authorities: pack, adjudicatorSelects: select });
    const answer = String(done.answerText);
    assert.equal(done.answerState, "partial", line);
    assert.equal(done.pruneNote, "pruned_lines=1", line);
    assert.equal(answer.includes("suspend the sitting [SO 2]"), false, line);
    assert.equal(answer.includes("What this means:"), false, line);
  }
});

test("N5 route: a doubt note in a repaired draft or a drafted Bottom line is withheld, never served clean", async () => {
  const repaired = await askRoute({
    authorities: pack, adjudicatorSelects: select, incident: true,
    draft: answerDraft([["What this means:", [`${SIT} [SO 2].`]]]),
    repair: answerDraft([["Bottom line:", [`${QUOTE} [SO 1].`]], ["What this means:", [`${SIT} [SO 2] [citation needed].`]]]),
  });
  assert.equal(repaired.done.answerState, "partial");
  assert.equal(String(repaired.done.answerText).includes(`${SIT} [SO 2]`), false);
  const drafted = await askRoute({
    authorities: pack, adjudicatorSelects: select,
    draft: answerDraft([["Bottom line:", [`${QUOTE} [SO 1] [disputed].`]], ["What this means:", [`${SIT} [SO 2].`]]]),
  });
  assert.equal(drafted.done.answerState, "partial");
  assert.equal(drafted.done.pruneNote, "pruned_lines=1");
  assert.equal(String(drafted.done.answerText).includes("disputed"), false);
});

test("N5 route: a rebuilt Bottom line keeps its doubt note visible and the answer stays partial", async () => {
  const { done } = await askRoute({
    authorities: pack, adjudicatorSelects: select,
    draft: answerDraft([["What this means:", [`${SIT} [SO 2].`]]]),
    bottomLine: `${QUOTE} [SO 1] [unverified]`,
  });
  assert.equal(done.answerState, "partial");
  assert.match(String(done.answerText), /^Bottom line:\n.*\[SO 1\] \[unverified\]\n/);
});

test("N6 strip: only label words are removed, so editorial brackets survive", () => {
  for (const line of [
    "The member must withdraw [the remark].",
    "The member must withdraw [The Remark].",
    "The member must withdraw [ the  remark ].",
    "The member must withdraw [the remark] [SO 2].",
    "The member must withdraw [the remark]",
    "The Speaker may name [the member], and does.",
    "The member must withdraw [that is, the remark] [SO 2].",
  ]) {
    assert.equal(strip(line), line, line);
  }
  assert.equal(isNonIdentifierBracketLabel("the remark"), false);
  assert.equal(strip("The member must withdraw [the remark] [convention] [SO 2]."), "The member must withdraw [the remark] [SO 2].");
  assert.equal(strip("The member must withdraw [SO 2] [the remark]."), "The member must withdraw [SO 2] [the remark].");
});

test("N6 strip: label shapes in any case and spacing are still removed", () => {
  for (const label of [
    "standing orders", "STANDING ORDER", "Standing  Orders", "SR", "SO", "S.O.", "Speaker\u2019s Rulings", "speakers\u0027 ruling",
    "Rulings", "General Practice", "parliamentary practice", "practice", "Conventions", " convention ",
    "Standing Orders and convention", "see Standing Orders", "Standing Orders; Speakers\u2019 Rulings", "the Standing Orders",
  ]) {
    assert.equal(isNonIdentifierBracketLabel(label), true, label);
    assert.equal(strip(`${SIT} [${label}].`), `${SIT}.`, label);
    assert.equal(strip(`${SIT} [${label}] [SO 2].`), `${SIT} [SO 2].`, label);
    assert.equal(strip(`${SIT} [SO 2] [${label}].`), `${SIT} [SO 2].`, label);
  }
  for (const prose of ["remark", "the member", "and", "see the remark", "convention speech"]) {
    assert.equal(isNonIdentifierBracketLabel(prose), false, prose);
  }
});

test("N6 route: an editorial bracket beside a real id is left for the validator, as at 6448b7e2", async () => {
  const { done } = await askRoute({ draft: draftWith("The member must withdraw [the remark] [SO 2]."), authorities: pack, adjudicatorSelects: select });
  assert.equal(done.answerState, "partial");
  assert.equal(String(done.answerText).includes("withdraw [SO 2]"), false);
});

test("N5 and N6 render: doubt notes and editorial brackets are shown as written", async () => {
  const html = await render("Sit [SO 1] [unverified]. Withdraw [the remark]. Rise [convention].", [so1]);
  assert.equal(html.includes("[unverified]"), true);
  assert.equal(html.includes("[the remark]"), true);
  assert.equal(html.includes("convention"), true);
  const plain = await render("Withdraw [the remark]. Rise [convention].", [so1]);
  assert.equal(plain.includes("[the remark]"), true);
  assert.equal(plain.includes("convention"), false);
});

test("N5 and N6: second pass is stable", () => {
  for (const text of [`${SIT} [SO 2] [unverified].`, "The member must withdraw [the remark] [convention] [SO 2].", draftWith(`${SIT} [disputed] [SO 2].`)]) {
    assert.equal(strip(strip(text)), strip(text));
  }
});
