import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  answerCitePlainText,
  resolveAnswerCite,
  segmentAnswerCitations,
  type AnswerCiteAuthority,
} from "../lib/open-order/answer-citations";
import { citationNavigationFromHref } from "../lib/open-order/citation-navigation";
import { renderAiAnswerNodes } from "../lib/open-order/answer-markup";
import { EMPTY_AI_DIAGNOSTICS } from "../lib/open-order/types";
import { formatAiDebugSnapshot } from "../lib/open-order/format";

const so4: AnswerCiteAuthority = {
  citationLabel: "SO 4",
  documentCorpus: "standing_orders",
  sectionKey: "so-4",
  sectionId: "sec-so-4",
};
const so5: AnswerCiteAuthority = {
  citationLabel: "SO 5",
  documentCorpus: "standing_orders",
  sectionKey: "so-5",
  sectionId: "sec-so-5",
};
const so40: AnswerCiteAuthority = {
  citationLabel: "SO 40",
  documentCorpus: "standing_orders",
  sectionKey: "so-40",
  sectionId: "sec-so-40",
};
const so4pin: AnswerCiteAuthority = {
  citationLabel: "SO 4(2)",
  documentCorpus: "standing_orders",
  sectionKey: "so-4-2",
  sectionId: "sec-so-4-2",
};
const ruling: AnswerCiteAuthority = {
  citationLabel: "12/3",
  documentCorpus: "speakers_rulings",
  sectionKey: "sr-12-3",
  sectionId: "sec-sr-12-3",
};
const authorities = [so4, so5, so40, ruling];

function pills(text: string, pack: AnswerCiteAuthority[] = authorities) {
  return segmentAnswerCitations(text, pack).filter((segment) => segment.kind === "pill");
}

test("a single cite resolves to one pill and keeps the bracket text on export", () => {
  const text = "The House may sit [SO 4].";
  const found = pills(text);
  assert.equal(found.length, 1);
  assert.equal(found[0]?.kind === "pill" && found[0].label, "SO 4");
  assert.equal(found[0]?.kind === "pill" && found[0].authority.sectionKey, "so-4");
  assert.equal(answerCitePlainText(text, authorities), text);
});

test("a grouped cite becomes one pill per authority and keeps the separators", () => {
  const text = "See [SO 4(2), SO 5]. [SO 4]";
  const found = pills(text);
  assert.deepEqual(
    found.map((segment) => segment.kind === "pill" ? segment.label : ""),
    ["SO 4(2)", "SO 5", "SO 4"],
  );
  assert.equal(found[0]?.kind === "pill" && found[0].authority.sectionId, "sec-so-4");
  assert.equal(found[1]?.kind === "pill" && found[1].authority.sectionId, "sec-so-5");
  const joined = segmentAnswerCitations(text, authorities)
    .map((segment) => segment.kind === "text" ? segment.text : segment.label)
    .join("");
  assert.equal(joined, "See [SO 4(2), SO 5]. [SO 4]");
  assert.equal(answerCitePlainText(text, authorities), text);
});

test("a pinpoint maps to the parent section unless the pinpoint is its own section", () => {
  assert.equal(resolveAnswerCite("SO 4(2)", authorities)?.sectionKey, "so-4");
  assert.equal(resolveAnswerCite("SO 4(2)", authorities)?.citationLabel, "SO 4");
  assert.equal(resolveAnswerCite("SO 4(2)", [...authorities, so4pin])?.sectionKey, "so-4-2");
  assert.equal(resolveAnswerCite("SO 40", authorities)?.sectionKey, "so-40");
  assert.equal(resolveAnswerCite("SO 4", [so40]), null);
  const pinpoint = pills("Read [SO 4(2)].")[0];
  assert.equal(pinpoint?.kind === "pill" && pinpoint.label, "SO 4(2)");
  assert.equal(answerCitePlainText("Read [SO 4(2)].", authorities), "Read [SO 4(2)].");
});

test("an unknown or unresolvable cite stays character for character", () => {
  const text = "Keep [  not a cite  ] and [SO 99(2), ZZ] and [SO 4,  not a cite].";
  assert.equal(answerCitePlainText(text, authorities), text);
  assert.equal(resolveAnswerCite("not a cite", authorities), null);
  assert.equal(resolveAnswerCite("SO 99(2)", authorities), null);
  const unresolved = "Before [SO 99] after [  ZZ  ].";
  assert.deepEqual(segmentAnswerCitations(unresolved, authorities), [{ kind: "text", text: unresolved }]);
  const mixed = segmentAnswerCitations("[SO 4,  not a cite]", authorities);
  const unknown = mixed.filter((segment) => segment.kind === "text").map((segment) => segment.kind === "text" ? segment.text : "").join("");
  assert.equal(unknown, "[,  not a cite]");
  const pill = mixed.find((segment) => segment.kind === "pill");
  assert.equal(pill?.kind === "pill" ? pill.original : "", "SO 4");
});

test("plain-text export and the debug snapshot keep today's bracket text", () => {
  const answerText = "Bottom line: The House may sit [SO 4(2), SO 5]. [SO 4] [not a cite]";
  assert.equal(answerCitePlainText(answerText, authorities), answerText);
  const snapshot = formatAiDebugSnapshot({ ...EMPTY_AI_DIAGNOSTICS, answerText, question: "May the House sit?" });
  assert.ok(snapshot.includes(answerText));
  assert.equal(answerText, "Bottom line: The House may sit [SO 4(2), SO 5]. [SO 4] [not a cite]");
});

test("citation links still describe the same drawer target", () => {
  const base = "https://openorder.test/";
  const href = "/?q=SO+4&corpus=standing_orders&focus=so-4";
  assert.deepEqual(citationNavigationFromHref(href, base), {
    citation: "SO 4",
    corpus: "standing_orders",
    focus: "so-4",
  });
  assert.equal(citationNavigationFromHref("/?q=SO+4&corpus=standing_orders&focus=so-4#clause", base), null);
  assert.equal(citationNavigationFromHref("/?q=SO+4&q=SO+5&corpus=standing_orders&focus=so-4", base), null);
  assert.equal(citationNavigationFromHref("/other?q=SO+4&corpus=standing_orders&focus=so-4", base), null);
  assert.equal(citationNavigationFromHref("https://example.test/?q=SO+4&corpus=standing_orders&focus=so-4", base), null);
});

test("ruling-number brackets stay pills and mixed brackets are not truncated", () => {
  const numeric = renderToStaticMarkup(createElement("div", null, ...renderAiAnswerNodes("Noted [1/2].")));
  assert.match(numeric, /oo-aiAuthorityPill/);
  assert.match(numeric, />1\/2</);
  const mixed = renderToStaticMarkup(createElement("div", null, ...renderAiAnswerNodes("Noted [1/2, SO 4].")));
  assert.equal(mixed.includes("oo-aiAuthorityPill"), false);
  assert.ok(mixed.includes("[1/2, SO 4]"));
});

test("a pill carries its authority's unconfirmed flag, and a pinpoint inherits its parent's", () => {
  const flagged = [{ ...so4, unconfirmed: true }, { ...so5, unconfirmed: false }];
  const found = pills("See [SO 4(2), SO 5].", flagged);
  assert.equal(found[0]?.kind === "pill" && found[0].authority.unconfirmed, true);
  assert.equal(found[1]?.kind === "pill" && found[1].authority.unconfirmed, false);
});

test("markUnresolved marks citation-shaped tokens that resolve to nothing; export is unchanged", () => {
  const text = "Before [SO 99] and [SO 4, SO 98(2)] and [49/9] after [  ZZ  ] [sic].";
  assert.deepEqual(segmentAnswerCitations(text, authorities), segmentAnswerCitations(text, authorities, {}));
  const marked = segmentAnswerCitations(text, authorities, { markUnresolved: true });
  assert.deepEqual(
    marked.filter((segment) => segment.kind === "unresolved").map((segment) => segment.kind === "unresolved" ? segment.label : ""),
    ["SO 99", "SO 98(2)", "49/9"],
  );
  assert.deepEqual(
    marked.filter((segment) => segment.kind === "pill").map((segment) => segment.kind === "pill" ? segment.label : ""),
    ["SO 4"],
  );
  assert.equal(marked.map((segment) => segment.kind === "text" ? segment.text : segment.original).join(""), text);
  const empty = segmentAnswerCitations("Only [SO 7].", [], { markUnresolved: true });
  assert.deepEqual(empty.map((segment) => segment.kind), ["text", "text", "unresolved", "text", "text"]);
  assert.equal(answerCitePlainText(text, authorities), text);
});
