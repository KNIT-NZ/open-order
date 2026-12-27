// Offline withheld card. Synthetic questions only. The selector is off unless a test sets it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { COVERAGE_STATEMENT_LINES } from "../lib/open-order/corrections-wording";
import { ANSWER_ERROR_MESSAGE, OUTAGE_OPTIONS_LINE, TRACE_PANEL_SUMMARY, WITHHELD_CARD_NOTICE, WITHHELD_NOT_VERIFIED_EXPLANATION } from "../lib/open-order/status-line";
import {
  ANSWER_DEADLINE_MESSAGE,
  HELD_NOT_SERVED_CASE_LINE,
  HELD_NOT_SERVED_NEXT_STEP,
  LABEL_ASK_AGAIN,
  LABEL_ASK_STANDING_ORDERS_INSTEAD,
  LABEL_OFFICIAL_SPEAKERS_RULINGS,
  LABEL_OFFICIAL_STANDING_ORDERS,
  LABEL_SEARCH_OPEN_ORDER,
  LABEL_WHAT_OPEN_ORDER_HOLDS,
  NOT_HELD_NEXT_STEP,
  OFFICIAL_SPEAKERS_RULINGS_HREF,
  OFFICIAL_STANDING_ORDERS_HREF,
  UNFINISHED_NEXT_STEP,
  WITHHELD_CARD_ENV,
  heldOfficialHrefs,
  notHeldCaseLine,
  notHeldCoverageNames,
  notHeldOfficialHref,
  openOrderSearchRequest,
  returnToQuestionBox,
  withheldCardDecision,
  withheldCardEnabled,
} from "../lib/open-order/withheld-card";
import type { AiTerminalValidation } from "../lib/open-order/types";
import {
  DIAGNOSTICS_WITH_TRACE,
  NOT_VERIFIED,
  SO_990,
  SUPPORTED,
  WITHHELD_TEXT,
  panel,
} from "./withheld-render-fixtures";

const ONE_ITEM = "Bottom line:\n(1) Any member may raise a point of order. [SO 990]";
const NOT_HELD_QUESTION = "What does the Cabinet Manual say about a point of order?";
const HELD_QUESTION = "May the House suspend the sitting?";
const UNSURE_QUESTION = "Is the Cabinet Manual relevant?";
const MIXED_QUESTION = "What does Standing Order 84 say about the Cabinet Manual?";
const PLAIN_MIXED_QUESTION = "What does the Cabinet Manual say about Standing Order 84?";

function validation(fallbackReason: string): AiTerminalValidation {
  return {
    degraded: true,
    fallbackReason,
    rewriteNote: null,
    pruneNote: null,
    claimValidationNote: null,
    invalidCitations: [],
  };
}

const decode = (html: string) => html.replace(/&#x27;/g, "'").replace(/&amp;/g, "&");

function withheld(question: string, extra: { cardLayout?: boolean; fallback?: string } = {}) {
  return panel({
    withheldCard: true,
    cardLayout: extra.cardLayout ?? false,
    answerGate: "withheld",
    answerText: WITHHELD_TEXT,
    statusLine: NOT_VERIFIED,
    question,
    authorities: [SO_990],
    diagnostics: {
      ...DIAGNOSTICS_WITH_TRACE,
      question,
      terminalValidation: validation(extra.fallback ?? "validation_rejected"),
      retrievals: DIAGNOSTICS_WITH_TRACE.retrievals,
    },
    plan: { intent: "admissibility", preferredCorpus: null, searchQueries: ["synthetic suspension"], notes: "synthetic" },
    hasDebugSnapshot: true,
    debugSnapshot: "synthetic snapshot [SO 990] [SO 998]",
  });
}

test("the withheld-card selector is active only when the value is exactly 1", () => {
  assert.equal(WITHHELD_CARD_ENV, "OPEN_ORDER_WITHHELD_CARD");
  const env = (value?: string): NodeJS.ProcessEnv => ({ NODE_ENV: "test", ...(value === undefined ? {} : { [WITHHELD_CARD_ENV]: value }) });
  assert.equal(withheldCardEnabled(env()), false);
  for (const value of ["", "0", "true", "TRUE", " 1", "1 ", "yes"]) {
    assert.equal(withheldCardEnabled(env(value)), false, value);
  }
  assert.equal(withheldCardEnabled(env("1")), true);
});

test("the route decision defaults to held_not_served and names a not-held source only when the question asks about it", () => {
  const names = notHeldCoverageNames();
  assert.deepEqual(names, [
    "sessional orders",
    "later amendments",
    "leave or Business Committee decisions",
    "select committee practice material",
    "McGee's Parliamentary Practice in New Zealand",
    "the Cabinet Manual",
    "Hansard",
    "legislation",
    "any Speaker's ruling made after 2023",
  ]);
  for (const name of names) assert.equal(COVERAGE_STATEMENT_LINES[1].includes(name), true, name);
  assert.deepEqual(withheldCardDecision(""), { route: "held_not_served", namedSource: null });
  assert.deepEqual(withheldCardDecision(HELD_QUESTION), { route: "held_not_served", namedSource: null });
  assert.deepEqual(withheldCardDecision(UNSURE_QUESTION), { route: "held_not_served", namedSource: null });
  assert.deepEqual(withheldCardDecision("What about Hansard?"), { route: "held_not_served", namedSource: null });
  assert.deepEqual(withheldCardDecision(MIXED_QUESTION), { route: "held_not_served", namedSource: null });
  assert.deepEqual(withheldCardDecision("May the House grant leave to suspend a standing order?"), { route: "held_not_served", namedSource: null });
  assert.deepEqual(withheldCardDecision("What does Mr McGee say about the closure?"), { route: "held_not_served", namedSource: null });
  assert.deepEqual(withheldCardDecision("What does Speakers' Rulings 2023 say about naming?"), { route: "held_not_served", namedSource: null });
  assert.deepEqual(withheldCardDecision("The Cabinet Manual mentions ministers. May a member speak twice under the Standing Orders?"), { route: "held_not_served", namedSource: null });
  assert.deepEqual(withheldCardDecision(NOT_HELD_QUESTION), { route: "not_held", namedSource: "the Cabinet Manual" });
  assert.deepEqual(withheldCardDecision(PLAIN_MIXED_QUESTION), { route: "not_held", namedSource: "the Cabinet Manual" });
  assert.deepEqual(withheldCardDecision("What do the sessional orders say about Friday sittings?"), { route: "not_held", namedSource: "sessional orders" });
  assert.deepEqual(withheldCardDecision("What does Hansard record about that ruling?"), { route: "not_held", namedSource: "Hansard" });
  assert.deepEqual(withheldCardDecision("What does McGee's Parliamentary Practice in New Zealand say about the closure?"), { route: "not_held", namedSource: "McGee's Parliamentary Practice in New Zealand" });
  assert.deepEqual(withheldCardDecision("Does the Public Finance Act 1989 require an appropriation?"), { route: "not_held", namedSource: "legislation" });
  assert.deepEqual(withheldCardDecision("What did the Business Committee decide about the order of business?"), { route: "not_held", namedSource: "leave or Business Committee decisions" });
  assert.deepEqual(withheldCardDecision("What are the later amendments to the sitting rules?"), { route: "not_held", namedSource: "later amendments" });
  assert.deepEqual(withheldCardDecision("What does select committee practice say about hearing evidence?"), { route: "not_held", namedSource: "select committee practice material" });
  assert.deepEqual(withheldCardDecision("What did the Speaker rule in 2024 about naming a member?"), { route: "not_held", namedSource: "any Speaker's ruling made after 2023" });
  assert.deepEqual(withheldCardDecision("Under a sessional order, may the House sit on Friday?"), { route: "held_not_served", namedSource: null });
  assert.deepEqual(withheldCardDecision("Under the Standing Orders and a sessional order, may the House sit?"), { route: "held_not_served", namedSource: null });
  assert.deepEqual(withheldCardDecision("What does Standing Order 84 say, including later amendments?"), { route: "held_not_served", namedSource: null });
  assert.deepEqual(withheldCardDecision("What does the Cabinet Manual say, and what do the Standing Orders say?"), { route: "not_held", namedSource: "the Cabinet Manual" });
  assert.equal(NOT_HELD_NEXT_STEP, COVERAGE_STATEMENT_LINES[4]);
  assert.equal(notHeldCaseLine("the Cabinet Manual"), "Open Order does not hold the Cabinet Manual.");
  assert.equal(/no held provision|does not govern|no provision governs/i.test(HELD_NOT_SERVED_CASE_LINE), false);
  assert.equal(/no held provision|does not govern|no provision governs/i.test(HELD_NOT_SERVED_NEXT_STEP), false);
});

test("a not-held source is not_held only when the question asks for its content and that source is the subject", () => {
  const held = { route: "held_not_served" as const, namedSource: null };
  const content = (namedSource: string) => ({ route: "not_held" as const, namedSource });
  assert.deepEqual(withheldCardDecision("What does SO 30 say under legislation?"), held);
  assert.deepEqual(withheldCardDecision("What does SO 137 say under Hansard?"), held);
  assert.deepEqual(withheldCardDecision("What does SO 84A(2) say under Hansard?"), held);
  assert.deepEqual(withheldCardDecision("What does SO 8(a) say under legislation?"), held);
  assert.deepEqual(withheldCardDecision("What does SR 66/5 say under Hansard?"), held);
  assert.deepEqual(withheldCardDecision("Under Hansard and SR 66/5, can closure be moved?"), held);
  assert.deepEqual(withheldCardDecision("Can a member quote Hansard in the House?"), held);
  assert.deepEqual(withheldCardDecision("May a member quote from Hansard?"), held);
  assert.deepEqual(withheldCardDecision("Is quoting Hansard allowed?"), held);
  assert.deepEqual(withheldCardDecision("Can members quote the Cabinet Manual?"), held);
  assert.deepEqual(withheldCardDecision("I am not asking what Hansard says. Can closure be moved?"), held);
  assert.deepEqual(withheldCardDecision("Not according to Hansard, but can closure be moved?"), held);
  assert.deepEqual(withheldCardDecision("Under Hansard, what does SO 84 allow?"), held);
  assert.deepEqual(withheldCardDecision("What is Hansard's role when a member disputes the record?"), held);
  assert.deepEqual(withheldCardDecision("What does McGee say about closure?"), held);
  assert.deepEqual(withheldCardDecision("What does Hansard record about the vote?"), content("Hansard"));
  assert.deepEqual(withheldCardDecision("What does the Cabinet Manual say about collective responsibility?"), content("the Cabinet Manual"));
});

test("a content ask is the subject head, an unnegated attribution, or a request for that source", () => {
  const held = { route: "held_not_served" as const, namedSource: null };
  const hansard = { route: "not_held" as const, namedSource: "Hansard" };
  const manual = { route: "not_held" as const, namedSource: "the Cabinet Manual" };
  for (const question of [
    "What is the rule under Hansard?",
    "What is closure in Hansard?",
    "What is the position per the Cabinet Manual?",
    "What does a member under Hansard say?",
    "Does the Speaker under Hansard allow closure?",
    "What is the standing order under Hansard?",
    "What are the SOs under Hansard?",
    "What does quoting Hansard mean for a member?",
    "What is the rule on quoting Hansard?",
    "What does citing Hansard require of a member?",
    "Do not tell me what Hansard says. Can closure be moved?",
    "Don't tell me what Hansard says. Can closure be moved?",
    "What is the purpose of Hansard?",
    "What is Hansard's function?",
    "What is Hansard used for?",
    "What is the status of Hansard?",
    "What are Speakers' rulings after 2023 used for?",
    "What do Speakers' rulings after 2023 and SO 84 say about closure?",
    "What does McGee's book say about closure?",
    "What does McGee say about closure? Parliamentary Practice in New Zealand is long.",
    "Explain Hansard.",
    "Show me the Cabinet Manual.",
    "Describe sessional orders.",
    "Tell me about Hansard.",
    "Explain what Hansard says about closure.",
  ]) assert.deepEqual(withheldCardDecision(question), held, question);
  assert.deepEqual(withheldCardDecision("According to Hansard, can closure be moved?"), hansard);
  assert.deepEqual(withheldCardDecision("According to the Cabinet Manual, what is collective responsibility?"), manual);
  assert.deepEqual(withheldCardDecision("Can closure be moved according to Hansard?"), hansard);
  assert.deepEqual(withheldCardDecision("Tell me what Hansard says about closure."), hansard);
  assert.deepEqual(withheldCardDecision("Can you quote what Hansard says about closure?"), hansard);
  assert.deepEqual(withheldCardDecision("Quote Hansard on the closure motion."), hansard);
  assert.deepEqual(withheldCardDecision("What is the text of Hansard?"), hansard);
});

test("each frame accepts a mention only when the ask itself is for that source", () => {
  const held = { route: "held_not_served" as const, namedSource: null };
  const hansard = { route: "not_held" as const, namedSource: "Hansard" };
  const manual = { route: "not_held" as const, namedSource: "the Cabinet Manual" };
  const book = { route: "not_held" as const, namedSource: "McGee's Parliamentary Practice in New Zealand" };
  for (const question of [
    "What does the member that quoted Hansard say?",
    "What does the debate that Hansard records say?",
    "What does the speech which Hansard records say?",
    "Does the member that cites Hansard allow closure?",
    "What does a member quoting Hansard mean?",
    "What does a member citing Hansard require?",
    "Can a member quote what the Speaker ruled in 2025?",
    "Does a member mention Hansard?",
    "What does a member mention Hansard for?",
    "What does a member when Hansard records closure say?",
    "What does a member if Hansard says closure allow?",
    "What does a member because Hansard says allow?",
    "What happens if a member quotes Hansard?",
    "What do the Standing Orders and Hansard say about closure?",
    "What do the Speakers' Rulings and the Cabinet Manual say about closure?",
    "What do the Standing Orders or Hansard say about closure?",
    "What do the Standing Orders and Speakers' rulings after 2023 say about closure?",
    "According to Hansard and SO 84, can closure be moved?",
    "According to Hansard and SR 66/5, can closure be moved?",
    "According to Hansard and the Standing Orders, can closure be moved?",
    "According to Speakers' rulings after 2023 and SO 84, can closure be moved?",
    "Quote Hansard and SO 84 on closure.",
    "What is the text of Hansard and SO 84?",
    "What is the content of Hansard and SR 66/5?",
    "What is the text of Speakers' rulings after 2023 and SO 84?",
    "According to Hansard role, can closure be moved?",
    "According to Hansard used for closure, can it be moved?",
    "Quote Hansard used for closure.",
    "Quote the Hansard purpose.",
    "What is the text of Hansard used for?",
    "What is the text of the Hansard status?",
    "What is Hansard and its purpose?",
    "Can closure be moved? Do not tell me what Hansard says.",
    "I don't want to know what Hansard says. Can closure be moved?",
    "This isn't about what Hansard says. Can closure be moved?",
    "I am never asking what Hansard says. Can closure be moved?",
    "It isn't according to Hansard, but can closure be moved?",
    "Never according to Hansard, can closure be moved?",
    "I don't want to know what the Speaker ruled in 2025. Can closure be moved?",
    "Apart from what Hansard says, can closure be moved?",
    "Regardless of what Hansard says, can closure be moved?",
    "Ignoring what Hansard says, can closure be moved?",
    "What does the House Act on when urgency is moved?",
    "What Does The House Do About The Act?",
    "What does the House Act upon?",
    "I read McGee's Parliamentary Practice. What does McGee say about closure?",
    "McGee's Parliamentary Practice is long. According to McGee, can closure be moved?",
  ]) assert.deepEqual(withheldCardDecision(question), held, question);
  assert.deepEqual(withheldCardDecision("If closure is not moved, what does Hansard say?"), hansard);
  assert.deepEqual(withheldCardDecision("When a member is not present, what does the Cabinet Manual say?"), manual);
  assert.deepEqual(withheldCardDecision("Without doubt, if urgency is not taken, according to Hansard can closure be moved?"), hansard);
  assert.deepEqual(withheldCardDecision("What does Parliamentary Practice in New Zealand say about closure?"), book);
  assert.deepEqual(withheldCardDecision("According to Parliamentary Practice in New Zealand, can closure be moved?"), book);
  assert.deepEqual(withheldCardDecision("Quote Parliamentary Practice in New Zealand on closure."), book);
  assert.deepEqual(withheldCardDecision("What is the text of Parliamentary Practice in New Zealand?"), book);
  assert.deepEqual(withheldCardDecision("What is the Cabinet Manual's position on collective responsibility?"), manual);
  assert.deepEqual(withheldCardDecision("What is Hansard's account of the closure vote?"), hansard);
});

test("a reporting act, an abbreviation, an exclusion, or a complement is accepted only on its own terms", () => {
  const held = { route: "held_not_served" as const, namedSource: null };
  const hansard = { route: "not_held" as const, namedSource: "Hansard" };
  const manual = { route: "not_held" as const, namedSource: "the Cabinet Manual" };
  const amendments = { route: "not_held" as const, namedSource: "later amendments" };
  const book = { route: "not_held" as const, namedSource: "McGee's Parliamentary Practice in New Zealand" };
  for (const question of [
    "Quote the member quoting Hansard.",
    "Quote a member citing Hansard.",
    "Cite the member mentioning Hansard.",
    "Quote the member quoting Speakers' rulings after 2023.",
    "Cite a member citing Speakers' rulings after 2023.",
    "Quote the quoted Hansard.",
    "What do Hansard and the SO say about closure?",
    "What do the SO and Hansard say about closure?",
    "What do Hansard and the SOs say about closure?",
    "What do the SOs and Hansard say about closure?",
    "What do the SR and Hansard say about closure?",
    "What do Hansard and the SR say about closure?",
    "What do Hansard and the SRs say about closure?",
    "According to Hansard and the SOs, can closure be moved?",
    "According to Hansard and the SR, can closure be moved?",
    "Quote Hansard and the SOs.",
    "Quote Hansard and the SR.",
    "What is the text of Hansard and the SOs?",
    "What is the text of Hansard and the SR?",
    "What do Speakers' rulings after 2023 and the SOs say about closure?",
    "Apart from the question of what Hansard says, can closure be moved?",
    "Regardless of, according to Hansard, can closure be moved?",
    "Ignoring, what does Hansard say?",
    "Ignoring entirely what Hansard says, can closure be moved?",
    "What does Parliament House Act upon?",
    "What does Today House Act on when urgency is moved?",
    "What do Parliament House Act upon?",
    "According to Parliament House Act, can closure be moved?",
    "What is the text of Parliament House Act?",
    "Can closure be moved? Do not tell me what Hansard says.",
    "I cannot ask what Hansard says. Can closure be moved?",
    "What do the Standing Orders and Hansard say about closure?",
    "What does the member that quoted Hansard say?",
  ]) assert.deepEqual(withheldCardDecision(question), held, question);
  for (const question of [
    "Quote Hansard on the closure motion.",
    "Do not rush. What does Hansard say about closure?",
    "Do not interrupt. Quote Hansard on the closure motion.",
    "Do not delay. What is the text of Hansard?",
    "If closure is not moved what does Hansard say?",
    "If urgency is not taken according to Hansard can closure be moved?",
    "Unless closure is not moved what does Hansard say?",
    "What does Hansard about the Standing Orders say?",
    "What does that Hansard say about closure?",
  ]) assert.deepEqual(withheldCardDecision(question), hansard, question);
  assert.deepEqual(withheldCardDecision("Don't worry. According to Hansard, can closure be moved?"), hansard);
  assert.deepEqual(withheldCardDecision("Do not rush. What did the Speaker rule in 2025 about closure?"), {
    route: "not_held",
    namedSource: "any Speaker's ruling made after 2023",
  });
  assert.deepEqual(withheldCardDecision("When a member is not present what does the Cabinet Manual say?"), manual);
  assert.deepEqual(withheldCardDecision("What do later amendments to the Standing Orders say?"), amendments);
  assert.deepEqual(withheldCardDecision("According to later amendments to the Standing Orders, can closure be moved?"), amendments);
  assert.deepEqual(withheldCardDecision("Quote later amendments to the Standing Orders."), amendments);
  assert.deepEqual(withheldCardDecision("What is the text of later amendments to the Standing Orders?"), amendments);
  assert.deepEqual(withheldCardDecision("What does McGee's Parliamentary Practice say about closure? What does McGee say about urgency?"), book);
  assert.deepEqual(withheldCardDecision("Does the Public Finance Act 1989 require an appropriation?"), { route: "not_held", namedSource: "legislation" });
  assert.deepEqual(withheldCardDecision("Apart from Hansard. What does the Cabinet Manual say?"), manual);
});

test("a capital abbreviation, a fronted clause, and a demonstrative keep the role they have in the clause", () => {
  const held = { route: "held_not_served" as const, namedSource: null };
  const hansard = { route: "not_held" as const, namedSource: "Hansard" };
  const manual = { route: "not_held" as const, namedSource: "the Cabinet Manual" };
  const amendments = { route: "not_held" as const, namedSource: "later amendments" };
  const laterRuling = { route: "not_held" as const, namedSource: "any Speaker's ruling made after 2023" };
  for (const question of [
    "According to Hansard and the SO, can closure be moved?",
    "Quote Hansard and the SO.",
    "What is the text of Hansard and the SO?",
    "According to Speakers' rulings after 2023 and the SO, can closure be moved?",
    "According to Hansard or the SO, can closure be moved?",
    "Quote Hansard and SO.",
    "If closure is moved do not say what Hansard says.",
    "If closure is moved I do not want what Hansard says.",
    "Unless urgency is taken do not tell me what Hansard says.",
    "When members are present never tell me what Hansard says.",
    "If closure is moved I don't want what Hansard says.",
    "If closure is moved I cannot ask what the Cabinet Manual says.",
    "If closure is moved not according to Hansard can closure be moved?",
    "What does Hansard along with the Standing Orders say?",
    "What does Hansard as well as the Standing Orders say?",
    "Quote the member quoting Hansard.",
    "What does the member that quoted Hansard say?",
  ]) assert.deepEqual(withheldCardDecision(question), held, question);
  for (const question of [
    "So what does Hansard say about closure?",
    "What does Hansard say so that members know?",
    "If closure is not moved what does Hansard say?",
    "Although closure is not moved what does Hansard say?",
    "Because closure is not moved what does Hansard say?",
    "While a member is not present what does Hansard say?",
    "Though closure is not moved what does Hansard say?",
    "Since closure is not moved what does Hansard say?",
    "Where closure is not moved what does Hansard say?",
    "If closure not moved what does Hansard say?",
    "Unless members not present what does Hansard say?",
    "When members not attending what does Hansard say?",
    "If members cannot agree what does Hansard say?",
    "Unless the member cannot speak what does Hansard say?",
    "If closure cannot move what does Hansard say?",
    "What does Hansard about the Standing Orders say?",
    "Quote Hansard and a member quoting the Cabinet Manual.",
    "Quote Hansard and members citing closure.",
    "Quote Hansard or a member quoting urgency.",
    "What does all that Hansard say about closure?",
    "What does only that Hansard say about closure?",
    "What does the other that Hansard say about closure?",
    "Quote all that Hansard.",
    "What is the text of all that Hansard?",
  ]) assert.deepEqual(withheldCardDecision(question), hansard, question);
  assert.deepEqual(withheldCardDecision("Cite the Cabinet Manual and a member mentioning closure."), manual);
  assert.deepEqual(withheldCardDecision("What do later amendments to the Standing Orders say?"), amendments);
  assert.deepEqual(withheldCardDecision("Quote Speakers' rulings after 2023 and a member quoting closure."), laterRuling);
  assert.deepEqual(withheldCardDecision("According to all that Hansard, can closure be moved?"), hansard);
  assert.deepEqual(withheldCardDecision("Quote the Cabinet Manual and a member quoting Hansard."), manual);
  assert.deepEqual(
    withheldCardDecision("What does McGee's Parliamentary Practice say about closure? What does McGee say about urgency?"),
    { route: "not_held", namedSource: "McGee's Parliamentary Practice in New Zealand" },
  );
});

test("a fronted predicate, a nominal that, and a coordinating expression keep their role in the clause", () => {
  const held = { route: "held_not_served" as const, namedSource: null };
  const hansard = { route: "not_held" as const, namedSource: "Hansard" };
  const amendments = { route: "not_held" as const, namedSource: "later amendments" };
  for (const question of [
    "If members agree never tell me what Hansard says.",
    "Unless members agree never tell me what Hansard says.",
    "Although members agree never tell me what Hansard says.",
    "If members agree cannot we ask what Hansard says?",
    "If members might agree never tell me what Hansard says.",
    "If members will agree never tell me what Hansard says.",
    "If select committee meets never tell me what Hansard says.",
    "If members agree not according to Hansard can closure be moved?",
    "If closure is moved not according to Hansard can closure be moved?",
    "If closure is to be moved do not say what Hansard says.",
    "If the House is sitting late do not say what Hansard says.",
    "What does the one that Hansard say?",
    "Quote the one that Hansard.",
    "According to the one that Hansard, can closure be moved?",
    "What does it that Hansard says?",
    "What is it that Hansard says?",
    "What does the member that quoted Hansard say?",
    "What does Hansard in addition to the Standing Orders say?",
    "Quote Hansard in addition to the Standing Orders.",
    "What does Hansard besides the Standing Orders say?",
    "What is the text of Hansard besides the Standing Orders?",
  ]) assert.deepEqual(withheldCardDecision(question), held, question);
  for (const question of [
    "If closure is to be not moved what does Hansard say?",
    "If members are sitting not late what does Hansard say?",
    "If the House has been not sitting what does Hansard say?",
    "If closure is likely to be not moved what does Hansard say?",
    "If closure is to be not moved according to Hansard can closure be moved?",
    "If members are sitting not late what is the text of Hansard?",
    "If closure not moved what does Hansard say?",
    "If members cannot agree what does Hansard say?",
    "What does the same that Hansard say about closure?",
    "What does whole that Hansard say about closure?",
    "What does just that Hansard say about closure?",
    "What does the very that Hansard say about closure?",
    "Quote just that Hansard.",
    "Quote the whole that Hansard.",
    "According to exactly that Hansard, can closure be moved?",
    "What is the text of the same that Hansard?",
    "What does read that Hansard say about closure?",
    "Quote read that Hansard.",
    "What is the text of given that Hansard?",
    "What does all that Hansard say about closure?",
    "What does Hansard about the Standing Orders say?",
  ]) assert.deepEqual(withheldCardDecision(question), hansard, question);
  assert.deepEqual(withheldCardDecision("What do later amendments to the Standing Orders say?"), amendments);
});

test("a fronted complement, a topic attachment, and a bare word before that keep their role", () => {
  const held = { route: "held_not_served" as const, namedSource: null };
  const hansard = { route: "not_held" as const, namedSource: "Hansard" };
  const amendments = { route: "not_held" as const, namedSource: "later amendments" };
  for (const question of [
    "If members agree never tell me what Hansard says.",
    "If members agree cannot we ask what Hansard says?",
    "If members agree not tell me what Hansard says.",
    "If members agree tell never what Hansard says.",
    "If members agree tell not what Hansard says.",
    "If members agree won't we ask what Hansard says?",
    "If members agree can't we ask what Hansard says?",
    "If members agree don't we ask what Hansard says?",
    "If members agree shouldn't we ask what Hansard says?",
    "If members agree isn't it what Hansard says?",
    "If members agree cannot it ask what Hansard says?",
    "If members agree cannot members ask what Hansard says?",
    "If members agree it cannot ask what Hansard says?",
    "If members agree it does not ask what Hansard says?",
    "If members agree it never asks what Hansard says?",
    "If members agree the Speaker and the Clerk never tell what Hansard says.",
    "If closure is to be moved do not say what Hansard says.",
    "If the House is sitting late do not say what Hansard says.",
    "What does Hansard in concert with the Standing Orders say?",
    "Quote Hansard in tandem with the Standing Orders.",
    "What is the text of Hansard in conjunction with the Standing Orders?",
    "According to Hansard in concert with the Standing Orders, can closure be moved?",
    "What does Hansard with the Standing Orders say?",
    "Quote Hansard with the Standing Orders.",
    "What does Hansard in line with the Standing Orders say?",
    "What does Hansard beyond the Standing Orders say?",
    "Quote Hansard outside the Standing Orders.",
    "What is the text of Hansard above the Standing Orders?",
    "What does Hansard like the Standing Orders say?",
    "What does Hansard about the closure of the Standing Orders say?",
    "What do Hansard and the So say about closure?",
    "Quote Hansard and the SO's text.",
    "What does the member that quoted Hansard say?",
    "What is it that Hansard says?",
    "What does the complete that Hansard say?",
  ]) assert.deepEqual(withheldCardDecision(question), held, question);
  for (const question of [
    "If members move the closure not today what does Hansard say?",
    "If members agree on closure not today what does Hansard say?",
    "If the House sits in committee not late what does Hansard say?",
    "If members move it not today what does Hansard say?",
    "If members might move the closure not today what does Hansard say?",
    "Unless members move the closure not today what does Hansard say?",
    "If members are moving the closure not today what does Hansard say?",
    "If closure is moved by the House not today what does Hansard say?",
    "If members move the closure not today according to Hansard can closure be moved?",
    "If members agree on closure not today according to Hansard can closure be moved?",
    "If members move the closure not today what is the text of Hansard?",
    "If closure is to be not moved what does Hansard say?",
    "If members are sitting not late what does Hansard say?",
    "What does Hansard about the Standing Orders say?",
    "What does consult that Hansard say about closure?",
    "Quote consult that Hansard.",
    "Quote use that Hansard.",
    "So what does Hansard say about closure?",
  ]) assert.deepEqual(withheldCardDecision(question), hansard, question);
  assert.deepEqual(withheldCardDecision("What do later amendments to the Standing Orders say?"), amendments);
});

test("a source-position abbreviation, an introduced nominal, and a determiner complement keep their role", () => {
  const held = { route: "held_not_served" as const, namedSource: null };
  const hansard = { route: "not_held" as const, namedSource: "Hansard" };
  for (const question of [
    "What does Hansard with so say about closure?",
    "What does Hansard beside so say about closure?",
    "What does Hansard beyond sr say about closure?",
    "Quote Hansard with so.",
    "According to Hansard with sr, can closure be moved?",
    "What is the text of Hansard with so?",
    "What does Hansard besides sos say about closure?",
    "What does Hansard except srs say about closure?",
    "What do Hansard and these sos say about closure?",
    "What do Hansard and those srs say about closure?",
    "What do Hansard and our sos say about closure?",
    "What do Hansard and all sos say about closure?",
    "What do Hansard and both sos say about closure?",
    "Quote sr and Hansard.",
    "What do sr and Hansard say about closure?",
    "Quote sos and Hansard.",
    "According to srs and Hansard, can closure be moved?",
    "What does Hansard in so say about closure?",
    "What does Hansard under sr say about closure?",
    "What do Hansard and other sos say about closure?",
    "What do Hansard and its sos say about closure?",
    "What do Hansard as well as sr say about closure?",
    "Quote Hansard with so's text.",
    "What does Hansard with So say about closure?",
    "What do members that Hansard say?",
    "What do members that Hansard say about closure?",
    "What does member that Hansard say?",
    "What does Speaker that Hansard say?",
    "According to members that Hansard, can closure be moved?",
    "Quote members that Hansard.",
    "What is the text of members that Hansard?",
    "What does this member that Hansard say?",
    "What do some members that Hansard say?",
    "What does its member that Hansard say?",
    "What do all members that Hansard say?",
    "What do the Clerk and members that Hansard say?",
    "Do members that Hansard say so?",
    "What members that Hansard say?",
    "What do members that the Cabinet Manual say?",
    "If members agree never tell me what Hansard says.",
    "If members agree cannot we ask what Hansard says?",
    "If members agree not tell me what Hansard says.",
  ]) assert.deepEqual(withheldCardDecision(question), held, question);
  for (const question of [
    "So what does Hansard say about closure?",
    "What does Hansard say so that members know?",
    "What does Hansard with so much detail say?",
    "What does Hansard about so say about closure?",
    "What does consult that Hansard say about closure?",
    "Quote consult that Hansard.",
    "Quote use that Hansard.",
    "What does see that Hansard say about closure?",
    "Quote find that Hansard.",
    "According to solely that Hansard, can closure be moved?",
    "What is the text of purely that Hansard?",
    "What does strictly that Hansard say about closure?",
    "If members move this closure not today what does Hansard say?",
    "If members move these motions not today what does Hansard say?",
    "If members move that closure not today what does Hansard say?",
    "If members move some motions not today what does Hansard say?",
    "If members move every motion not today what does Hansard say?",
    "If members move all motions not today what does Hansard say?",
    "If members move other motions not today what does Hansard say?",
    "If members agree on this closure not today what does Hansard say?",
    "If members agree on those motions not today what does Hansard say?",
    "If members move this not today what does Hansard say?",
    "If members move these not today what does Hansard say?",
    "If members move some not today what does Hansard say?",
    "If members move this closure not today according to Hansard can closure be moved?",
    "If members move this closure not today what is the text of Hansard?",
  ]) assert.deepEqual(withheldCardDecision(question), hansard, question);
});

test("a determined demonstrative-object verb, a derived determiner, and an irregular verb form keep their role", () => {
  const held = { route: "held_not_served" as const, namedSource: null };
  const hansard = { route: "not_held" as const, namedSource: "Hansard" };
  for (const question of [
    "What does the follow that Hansard say about closure?",
    "What does the apply that Hansard say about closure?",
    "What does the invoke that Hansard say about closure?",
    "What does the use that Hansard say about closure?",
    "What does the consult that Hansard say about closure?",
    "What does the see that Hansard say about closure?",
    "What does the find that Hansard say about closure?",
    "What do the uses that Hansard say?",
    "What does our follow that Hansard say about closure?",
    "What does this invoke that Hansard say about closure?",
    "What does this find that Hansard say about closure?",
    "According to the use that Hansard, can closure be moved?",
    "What is the text of the follow that Hansard?",
    "Quote the invoke that Hansard.",
    "What does the use that the Cabinet Manual say?",
    "What does the seen that Hansard say about closure?",
    "What does the saw that Hansard say about closure?",
    "What does the found that Hansard say about closure?",
    "What does the applied that Hansard say about closure?",
    "What do Hansard and whose sos say about closure?",
    "Quote Hansard and whose so.",
    "According to Hansard and whose sos, can closure be moved?",
    "What do Hansard and enough sos say about closure?",
    "What is the text of Hansard and enough sos?",
    "What do Hansard and less sos say about closure?",
    "Quote Hansard and less sos.",
    "What do Hansard and least sos say about closure?",
    "What do Hansard and half sos say about closure?",
    "What do Hansard and whatever sos say about closure?",
    "What do Hansard and its own sos say about closure?",
    "What does Hansard with its own so say about closure?",
    "What do Hansard and fewer sos say about closure?",
    "What do Hansard and whichever sos say about closure?",
    "What do Hansard and what sos say about closure?",
    "What do Hansard and which sos say about closure?",
    "If members agree never tell me what Hansard says.",
    "If members agree cannot we ask what Hansard says?",
    "If members agree not tell me what Hansard says.",
    "If members move whose closure never tell me what Hansard says.",
    "If members move enough motions cannot we ask what Hansard says?",
    "If members move less closure not tell me what Hansard says.",
    "If members move least closure never tell me what Hansard says.",
    "If members move half closure cannot we ask what Hansard says?",
    "If members move whatever closure not tell me what Hansard says.",
  ]) assert.deepEqual(withheldCardDecision(question), held, question);
  for (const question of [
    "What does consult that Hansard say about closure?",
    "Quote use that Hansard.",
    "What does see that Hansard say about closure?",
    "Quote find that Hansard.",
    "What does follow that Hansard say about closure?",
    "What does seen that Hansard say about closure?",
    "What does saw that Hansard say about closure?",
    "According to seen that Hansard, can closure be moved?",
    "Quote found that Hansard.",
    "What is the text of found that Hansard?",
    "Quote applied that Hansard.",
    "What does applies that Hansard say about closure?",
    "If members move whose closure not today what does Hansard say?",
    "If members move enough motions not today what does Hansard say?",
    "If members move less closure not today what does Hansard say?",
    "If members move least closure not today what does Hansard say?",
    "If members move half closure not today what does Hansard say?",
    "If members move whatever closure not today what does Hansard say?",
    "What does Hansard with its own so much detail say?",
    "What do the members follow that Hansard say about closure?",
    "What consult that Hansard say?",
    "What use that Hansard say about closure?",
    "What seen that Hansard say about closure?",
  ]) assert.deepEqual(withheldCardDecision(question), hansard, question);
});

test("no official publisher URL is settled for a not-held source, and the held links are the sources-page links", () => {
  for (const name of notHeldCoverageNames()) assert.equal(notHeldOfficialHref(name), null, name);
  const sources = readFileSync(new URL("../components/open-order/LaunchNotice.tsx", import.meta.url), "utf8");
  const hrefs = [...sources.matchAll(/href="(https:\/\/www3\.parliament\.nz[^"]*)"/g)].map((match) => match[1]);
  assert.equal(hrefs.includes(OFFICIAL_STANDING_ORDERS_HREF), true);
  assert.equal(hrefs.includes(OFFICIAL_SPEAKERS_RULINGS_HREF), true);
  assert.deepEqual(heldOfficialHrefs(hrefs), {
    standingOrders: OFFICIAL_STANDING_ORDERS_HREF,
    speakersRulings: OFFICIAL_SPEAKERS_RULINGS_HREF,
  });
  assert.deepEqual(heldOfficialHrefs([OFFICIAL_STANDING_ORDERS_HREF]), {
    standingOrders: OFFICIAL_STANDING_ORDERS_HREF,
    speakersRulings: null,
  });
});

test("search opens on the reader's question without a provision, and returning to the question does not replace it", () => {
  assert.deepEqual(openOrderSearchRequest("  May the House sit later?  "), {
    query: "May the House sit later?",
    corpus: "",
    focus: null,
  });
  let focused = false;
  returnToQuestionBox({ focus: () => { focused = true; } });
  assert.equal(focused, true);
  returnToQuestionBox(null);
});

test("a not-held card keeps the approved lines, names the source, and shows no retrieved unit", async () => {
  const html = decode(await withheld(NOT_HELD_QUESTION, { fallback: "validation_rejected", cardLayout: true }));
  assert.equal(html.includes(WITHHELD_CARD_NOTICE), true);
  assert.equal(html.includes("Open Order does not hold the Cabinet Manual."), true);
  assert.equal(html.includes(NOT_HELD_NEXT_STEP), true);
  assert.equal(html.includes(WITHHELD_NOT_VERIFIED_EXPLANATION), true);
  assert.equal(html.includes(">Status: not verified</strong>"), true);
  assert.equal(html.includes("Standing Orders 2026, in force 2 Oct 2026 · as at 29 Nov 2026 · does not cover later amendments or sessional orders"), true);
  assert.equal(html.includes("Checks did not pass."), false);
  assert.equal(html.includes("The asked-for source is outside what Open Order holds."), false);
  assert.equal(html.includes("Open the official"), false);
  assert.equal(html.includes(OFFICIAL_STANDING_ORDERS_HREF), false);
  assert.equal(html.includes('href="/sources"'), true);
  assert.equal(html.includes(LABEL_WHAT_OPEN_ORDER_HOLDS), true);
  assert.equal(html.includes(LABEL_ASK_STANDING_ORDERS_INSTEAD), true);
  assert.equal(html.includes(HELD_NOT_SERVED_CASE_LINE), false);
  assert.equal(html.includes("SO 990"), false);
  assert.equal(html.includes("SO 998"), false);
  assert.equal(html.includes("SO 999"), false);
  assert.equal(html.includes("Synthetic candidate"), false);
  assert.equal(html.includes("Best authorities"), false);
  assert.equal(html.includes("Copy debug snapshot"), false);
  assert.equal(html.includes('open=""') || html.includes("<details open"), false);
  assert.equal(html.includes('data-withheld-route="not_held"'), true);
  const noticeAt = html.indexOf(WITHHELD_CARD_NOTICE);
  const caseAt = html.indexOf("Open Order does not hold the Cabinet Manual.");
  const nextAt = html.indexOf(NOT_HELD_NEXT_STEP);
  const statusAt = html.indexOf("Status: not verified");
  const editionAt = html.indexOf("does not cover later amendments or sessional orders");
  const detailsAt = html.indexOf("<details");
  assert.ok(noticeAt >= 0 && noticeAt < caseAt && caseAt < nextAt && nextAt < statusAt && statusAt < editionAt && editionAt < detailsAt);
  assert.equal(html.includes(`value="${NOT_HELD_QUESTION}"`) || html.includes(`>${NOT_HELD_QUESTION}</textarea>`), true);
});

test("the case follows the submitted question when the question box is edited later", async () => {
  const html = decode(await panel({
    withheldCard: true,
    answerGate: "withheld",
    answerText: WITHHELD_TEXT,
    statusLine: NOT_VERIFIED,
    question: "May the House suspend the sitting?",
    diagnostics: {
      ...DIAGNOSTICS_WITH_TRACE,
      question: NOT_HELD_QUESTION,
      terminalValidation: validation("validation_rejected"),
      retrievals: [],
    },
  }));
  assert.equal(html.includes("Open Order does not hold the Cabinet Manual."), true);
  assert.equal(html.includes('data-withheld-route="not_held"'), true);
  assert.equal(html.includes('value="May the House suspend the sitting?"') || html.includes(">May the House suspend the sitting?</textarea>"), true);
  assert.equal(html.includes(HELD_NOT_SERVED_CASE_LINE), false);
});

test("the default card is held_not_served, and an unsure question stays on that default", async () => {
  for (const question of [HELD_QUESTION, UNSURE_QUESTION, MIXED_QUESTION]) {
    const html = decode(await withheld(question));
    assert.equal(html.includes('data-withheld-route="held_not_served"'), true, question);
    assert.equal(html.includes(HELD_NOT_SERVED_CASE_LINE), true, question);
    assert.equal(html.includes(HELD_NOT_SERVED_NEXT_STEP), true, question);
    assert.equal(html.includes(WITHHELD_CARD_NOTICE), true, question);
    assert.equal(html.includes(WITHHELD_NOT_VERIFIED_EXPLANATION), true, question);
    assert.equal(html.includes("Open Order does not hold"), false, question);
    assert.equal(/no held provision|does not govern|no provision governs/i.test(html), false, question);
    assert.equal(html.includes(LABEL_SEARCH_OPEN_ORDER), true, question);
    assert.equal(html.includes(LABEL_ASK_AGAIN), true, question);
    assert.equal(html.includes(`href="${OFFICIAL_STANDING_ORDERS_HREF}"`), true, question);
    assert.equal(html.includes(`href="${OFFICIAL_SPEAKERS_RULINGS_HREF}"`), true, question);
    assert.equal(html.includes(LABEL_OFFICIAL_STANDING_ORDERS), true, question);
    assert.equal(html.includes(LABEL_OFFICIAL_SPEAKERS_RULINGS), true, question);
    assert.equal(html.includes("SO 998"), false, question);
    assert.equal(html.includes("SO 990"), false, question);
    assert.equal(html.includes('open=""') || html.includes("<details open"), false, question);
  }
});

test("a served answer is unchanged when the withheld-card selector is on", async () => {
  const html = await panel({
    withheldCard: true,
    answerGate: "served",
    answerText: ONE_ITEM,
    authorities: [SO_990],
    statusLine: SUPPORTED,
    question: NOT_HELD_QUESTION,
    hasDebugSnapshot: true,
    debugSnapshot: "synthetic snapshot",
  });
  assert.equal(html.includes("Any member may raise a point of order."), true);
  assert.equal(html.includes("SO 990"), true);
  assert.equal(html.includes("Copy debug snapshot"), true);
  assert.equal(html.includes(HELD_NOT_SERVED_CASE_LINE), false);
  assert.equal(html.includes("Open Order does not hold"), false);
  assert.equal(html.includes('data-withheld-route'), false);
});

test("an unfinished card keeps its deadline sentence and is not either withheld case", async () => {
  const html = decode(await panel({
    withheldCard: true,
    answerGate: "pending",
    error: ANSWER_DEADLINE_MESSAGE,
    question: HELD_QUESTION,
    statusLine: null,
  }));
  assert.equal(html.includes(ANSWER_DEADLINE_MESSAGE), true);
  assert.equal(html.indexOf(ANSWER_DEADLINE_MESSAGE) < html.indexOf(UNFINISHED_NEXT_STEP), true);
  assert.equal(html.includes(LABEL_SEARCH_OPEN_ORDER), true);
  assert.equal(html.includes(LABEL_ASK_AGAIN), true);
  assert.equal(html.includes(HELD_NOT_SERVED_CASE_LINE), false);
  assert.equal(html.includes("Open Order does not hold"), false);
  assert.equal(html.includes('data-withheld-route'), false);
  assert.equal(html.includes(WITHHELD_CARD_NOTICE), false);
  assert.equal(html.includes(OFFICIAL_STANDING_ORDERS_HREF), false);
  const other = await panel({
    withheldCard: true,
    answerGate: "pending",
    error: ANSWER_ERROR_MESSAGE,
    question: HELD_QUESTION,
  });
  const off = await panel({
    withheldCard: false,
    answerGate: "pending",
    error: ANSWER_ERROR_MESSAGE,
    question: HELD_QUESTION,
  });
  assert.equal(other, off);
  assert.equal(other.includes(UNFINISHED_NEXT_STEP), false);
});

test("with the selector off the withheld card stays on the existing lines", async () => {
  const html = await panel({
    withheldCard: false,
    answerGate: "withheld",
    answerText: WITHHELD_TEXT,
    statusLine: NOT_VERIFIED,
    question: NOT_HELD_QUESTION,
    authorities: [SO_990],
    diagnostics: DIAGNOSTICS_WITH_TRACE,
    hasDebugSnapshot: true,
    debugSnapshot: "synthetic snapshot",
  });
  assert.equal(html.includes(WITHHELD_CARD_NOTICE), true);
  assert.equal(html.includes(WITHHELD_NOT_VERIFIED_EXPLANATION), true);
  assert.equal(html.includes(HELD_NOT_SERVED_CASE_LINE), false);
  assert.equal(html.includes(HELD_NOT_SERVED_NEXT_STEP), false);
  assert.equal(html.includes("Open Order does not hold"), false);
  assert.equal(html.includes(LABEL_SEARCH_OPEN_ORDER), false);
  assert.equal(html.includes(LABEL_WHAT_OPEN_ORDER_HOLDS), false);
  assert.equal(html.includes('data-withheld-route'), false);
  assert.equal(html.includes(TRACE_PANEL_SUMMARY), true);
  assert.equal(html.includes(OUTAGE_OPTIONS_LINE.slice(OUTAGE_OPTIONS_LINE.indexOf("Check the official Standing Orders"))), false);
});

test("the root page passes the withheld-card decision and awaits connection only when a selector is exactly 1", async () => {
  const previousCard = process.env.OPEN_ORDER_CARD_LAYOUT;
  const previous = process.env[WITHHELD_CARD_ENV];
  const { default: Page } = await import("../app/page");
  try {
    delete process.env.OPEN_ORDER_CARD_LAYOUT;
    for (const value of [undefined, "", "true", "0"] as const) {
      if (value === undefined) delete process.env[WITHHELD_CARD_ENV];
      else process.env[WITHHELD_CARD_ENV] = value;
      const element = await Page();
      assert.equal(element.props.withheldCard, false, String(value));
      assert.equal(element.props.cardLayout, false, String(value));
    }
    process.env[WITHHELD_CARD_ENV] = "1";
    await assert.rejects(() => Page());
  } finally {
    if (previousCard === undefined) delete process.env.OPEN_ORDER_CARD_LAYOUT;
    else process.env.OPEN_ORDER_CARD_LAYOUT = previousCard;
    if (previous === undefined) delete process.env[WITHHELD_CARD_ENV];
    else process.env[WITHHELD_CARD_ENV] = previous;
  }
});

test("the browser page does not read the withheld-card selector, and the answer route does not use it", () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  assert.equal(read("components/open-order/OpenOrderPage.tsx").includes(WITHHELD_CARD_ENV), false);
  assert.equal(read("components/open-order/AssistantPanel.tsx").includes(WITHHELD_CARD_ENV), false);
  assert.equal(read("components/open-order/AssistantPanel.tsx").includes("withheldCardEnabled"), false);
  assert.equal(read("lib/open-order/answer-route.ts").includes(WITHHELD_CARD_ENV), false);
  assert.equal(read("lib/open-order/answer-route.ts").includes("withheldCardDecision"), false);
  const stream = read("lib/open-order/answer-stream.js");
  assert.equal(stream.includes(ANSWER_DEADLINE_MESSAGE), true);
});
