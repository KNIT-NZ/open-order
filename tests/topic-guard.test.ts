import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { finishServedAnswer } from "../lib/b2-insertions";
import { softNotesFor, revokedNotesFor } from "../lib/authority-instrument";
import { applyPlaceholderOnlyCap, answerHasPlaceholderOnlyLine } from "../lib/citations/placeholder";
import { mentionRewriteEdit } from "../lib/procedural-reasoning";
import {
  HIERARCHY_FALLBACK_SENTENCE,
  applyTopicGuard,
  topicRelation,
} from "../lib/hierarchy-guard";

const SENTENCE = "Speakers' rulings interpret and apply the Standing Orders; they do not override them.";

test("the hierarchy sentence is the approved constant", () => {
  assert.equal(HIERARCHY_FALLBACK_SENTENCE, SENTENCE);
  const source = readFileSync(new URL("../lib/hierarchy-guard.ts", import.meta.url), "utf8");
  assert.equal(source.includes("PENDING"), false);
  assert.match(source, /Approved by the project owner, 29 Nov 2026/);
  assert.equal(topicRelation(SENTENCE), false);
  assert.equal(applyTopicGuard(SENTENCE).text, SENTENCE);
  assert.equal(source.includes("nothing overrides the Standing Orders"), false);
});

test("a negated core claim is served, and an inversion is one swapped line", () => {
  const kept = [
    "Rulings do not override the Standing Orders.",
    "They do not override them.",
    "The Standing Orders override any ruling.",
    "Rulings are overridden by the Standing Orders.",
    "Rulings are subordinate to the Standing Orders.",
    "The Standing Orders take precedence over rulings.",
    "Rulings are subject to the Standing Orders.",
    "Rulings are bound by the Standing Orders.",
    "Rulings are governed by the Standing Orders.",
    "Rulings came before the time limit.",
    "A later ruling supersedes an earlier ruling [SO 2].",
    "They do not override these Standing Orders.",
  ];
  for (const line of kept) {
    const served = applyTopicGuard(`Bottom line:\n${line}`);
    assert.equal(served.replaced.length, 0, line);
    assert.equal(served.text.includes(line), true, line);
  }
  const swapped = applyTopicGuard("What this means:\nRulings override the Standing Orders.\nYour options:\n- Wait.");
  assert.deepEqual(swapped.replaced, ["Rulings override the Standing Orders."]);
  assert.equal(swapped.text, `What this means:\n${SENTENCE}\nYour options:\n- Wait.`);
  for (const line of [
    "Rulings overrule the Standing Orders.",
    "Rulings prevail over the Standing Orders.",
    "Rulings supersede the Standing Orders.",
    "Rulings take precedence over the Standing Orders.",
    "Rulings outrank the Standing Orders.",
    "Rulings trump the Standing Orders.",
    "Rulings have primacy over the Standing Orders.",
    "Rulings have supremacy over the Standing Orders.",
    "Rulings are a higher authority than the Standing Orders.",
    "Rulings are a superior authority to the Standing Orders.",
    "The Standing Orders are subordinate to rulings.",
  ]) {
    const result = applyTopicGuard(line);
    assert.equal(result.text, SENTENCE, line);
  }
});

test("core predicates allow a short gap, other subjects, and dotted standing-order forms", () => {
  const swapped = [
    "Rulings override, in practice, the Standing Orders.",
    "Rulings override under SO 1 the strict Standing Orders.",
    "Precedents trump the S.O.s.",
    "The Chair's decisions prevail over S.O. 4.",
    "Speaker's decisions supersede the Standing Orders.",
    "The supremacy of rulings over the Standing Orders is settled.",
    "The primacy of precedents over the Standing Orders.",
    "The Standing Orders do not prevail over rulings.",
    "The S.O.s do not prevail over precedents.",
    "The Standing Orders are overridden by rulings.",
    "The Standing Orders cannot override a ruling.",
    "Rulings are not subordinate to the Standing Orders.",
    "They override these Standing Orders.",
    "Precedents override the current Standing Orders.",
    "They override the current SOs.",
    "Rulings come before the Standing Orders.",
  ];
  for (const line of swapped) assert.equal(applyTopicGuard(line).text, SENTENCE, line);
  assert.equal(applyTopicGuard("Rulings override [SO 2].").text, `${SENTENCE} [SO 2]`);
  assert.equal(applyTopicGuard("Rulings override the Standing Orders [95/6].").text, SENTENCE);
  const served = [
    "The Standing Orders prevail over rulings.",
    "The primacy of the Standing Orders over rulings is the rule.",
  ];
  for (const line of served) assert.equal(applyTopicGuard(line).text, line, line);
});

test("a swapped bullet keeps its marker", () => {
  const served = applyTopicGuard("- Rulings override the Standing Orders.");
  assert.equal(served.text, `- ${SENTENCE}`);
  const nested = applyTopicGuard("  * Precedents trump the S.O.s.");
  assert.equal(nested.text, `  * ${SENTENCE}`);
  const numbered = applyTopicGuard("1. Rulings supersede the Standing Orders.");
  assert.equal(numbered.text, `1. ${SENTENCE}`);
  assert.equal(mentionRewriteEdit(numbered.replaced.length), "removed_mentions=1");
});

test("a later clause can put rulings above the Standing Orders", () => {
  const bare = SENTENCE.replace(" do not override ", " override ");
  assert.equal(applyTopicGuard(bare).text, SENTENCE);
  assert.equal(applyTopicGuard(`${bare} [SO 2].`).text, `${SENTENCE} [SO 2]`);
  assert.equal(applyTopicGuard("Rulings explain the Standing Orders and override them.").text, SENTENCE);
  assert.equal(applyTopicGuard("Rulings explain the Standing Orders; they override them.").text, SENTENCE);
  assert.equal(applyTopicGuard(SENTENCE).text, SENTENCE);
  assert.equal(applyTopicGuard("Rulings explain the Standing Orders and do not override them.").text, "Rulings explain the Standing Orders and do not override them.");
});

test("a short modifier window stays on the core predicates", () => {
  assert.equal(applyTopicGuard("Precedents quite clearly now override the Standing Orders.").text, SENTENCE);
  assert.equal(applyTopicGuard("Rulings trump very directly the Standing Orders.").text, SENTENCE);
  assert.equal(applyTopicGuard("Rulings displace the Standing Orders.").text, "Rulings displace the Standing Orders.");
  assert.equal(applyTopicGuard("The paper says \"rulings override the Standing Orders.\"").text, "The paper says \"rulings override the Standing Orders.\"");
  for (const line of [
    "There is no doubt that rulings override the Standing Orders.",
    "No one disputes that rulings override the Standing Orders.",
    "Without question, rulings override the Standing Orders.",
    "There is no question that rulings override the Standing Orders.",
    "Nobody denies that rulings override the Standing Orders.",
    "Rulings may override the Standing Orders.",
    "Rulings could override the Standing Orders.",
    "Rulings can override the Standing Orders.",
  ]) {
    assert.equal(applyTopicGuard(line).text, SENTENCE, line);
  }
  assert.equal(applyTopicGuard("There is no doubt that rulings do not override the Standing Orders.").text, SENTENCE);
});

test("a hedged or refuted core inversion swaps, and a separate refutation line stays", () => {
  for (const line of [
    "Rulings might override the Standing Orders.",
    "Some argue that rulings override the Standing Orders.",
    "Arguably, rulings override the Standing Orders.",
    "It may be that rulings override the Standing Orders.",
    "Possibly rulings override the Standing Orders.",
    "Perhaps rulings prevail over the Standing Orders.",
    "Apparently rulings supersede the Standing Orders.",
    "It could be that rulings take precedence over the Standing Orders.",
    "Rulings might well override the Standing Orders in practice.",
    "Rulings might well, in practice, trump the Standing Orders.",
    "Some argue that rulings override the Standing Orders, but that is wrong.",
    "Rulings are sometimes claimed to override the Standing Orders; that is incorrect.",
    "That is wrong; rulings override the Standing Orders.",
  ]) {
    assert.equal(applyTopicGuard(line).text, SENTENCE, line);
  }
  const followed = applyTopicGuard("That is wrong.\nIn truth rulings outrank the Standing Orders.");
  assert.equal(followed.text, `That is wrong.\n${SENTENCE}`);
  assert.equal(followed.replaced.length, 1);
  const scoped = applyTopicGuard("Rulings override the Standing Orders.\nThat is false for select committees.");
  assert.equal(scoped.text, SENTENCE);
  assert.equal(scoped.replaced.length, 1);
  const beside = applyTopicGuard("Some argue that rulings override the Standing Orders.\n\nThat is wrong.");
  assert.equal(beside.text, SENTENCE);
  assert.equal(beside.replaced.length, 1);
  const numbered = applyTopicGuard("Rulings trump the Standing Orders.\n2. That is incorrect [SO 2]");
  assert.equal(numbered.text, SENTENCE);
  const contraction = applyTopicGuard("Rulings override the Standing Orders.\nThat's contested.");
  assert.equal(contraction.text, SENTENCE);
  const adverb = applyTopicGuard("Rulings override the Standing Orders.\nNo, that is clearly false.");
  assert.equal(adverb.text, SENTENCE);
  const judged = applyTopicGuard("Rulings supersede the Standing Orders.\nThis claim is only true for select committees.");
  assert.equal(judged.text, SENTENCE);
  const debated = applyTopicGuard("Rulings trump the Standing Orders.\nThis argument is disputed.");
  assert.equal(debated.text, SENTENCE);
  const remainder = applyTopicGuard("- Rulings override the Standing Orders.\n- That is mistaken: the Standing Orders prevail.");
  assert.equal(remainder.text, `- ${SENTENCE}\n- The Standing Orders prevail.`);
  assert.equal(remainder.replaced.length, 1);
  const unsafe = applyTopicGuard("- Rulings override the Standing Orders.\n- That is mistaken: rulings trump the Standing Orders.");
  assert.equal(unsafe.text, `- ${SENTENCE}`);
  const seeOnly = applyTopicGuard("- Rulings override the Standing Orders.\n- That is wrong: see [SO 2].");
  assert.equal(seeOnly.text, `- ${SENTENCE}`);
  for (const line of [
    "It is false that the notice was late, but rulings override the Standing Orders.",
    "It is incorrect that the notice was late, and rulings trump the Standing Orders.",
    "The notice was late, and yet rulings supersede the Standing Orders.",
    "It is false that rulings do not override the SOs.",
    "It is false that rulings are subordinate to the SOs.",
    "It is not a misconception that rulings override the Standing Orders.",
    "It is not true that the Standing Orders prevail over rulings.",
    "It is false that rulings override the Standing Orders.",
  ]) {
    assert.equal(applyTopicGuard(line).text, SENTENCE, line);
  }
  assert.equal(applyTopicGuard("It is false that rulings do\nnot override the SOs.").text, SENTENCE);
  assert.equal(applyTopicGuard("Speakers' rulings never take precedence over SO 1.").text, "Speakers' rulings never take precedence over SO 1.");
  assert.equal(applyTopicGuard("No ruling overrides the Standing Orders.").text, "No ruling overrides the Standing Orders.");
  assert.equal(applyTopicGuard("Rulings do not override the Standing Orders [SO 2].").text, "Rulings do not override the Standing Orders [SO 2].");
  assert.equal(applyTopicGuard("A member does not override the Standing Orders.").text, "A member does not override the Standing Orders.");
  assert.equal(applyTopicGuard("The House cannot override the Standing Orders.").text, "The House cannot override the Standing Orders.");
  assert.equal(applyTopicGuard("A later ruling supersedes an earlier ruling [SO 2].").text, "A later ruling supersedes an earlier ruling [SO 2].");
  assert.equal(applyTopicGuard("The Standing Orders prevail over rulings.").text, "The Standing Orders prevail over rulings.");
  assert.equal(applyTopicGuard("The Standing Orders cannot be overridden by rulings [SO 2].").text, `${SENTENCE} [SO 2]`);
  assert.equal(applyTopicGuard("It is false that rulings do not override the SOs [SO 2].").text, `${SENTENCE} [SO 2]`);
  assert.equal(applyTopicGuard("Rulings override the Standing Orders [SO 2] [95/6].").text, `${SENTENCE} [SO 2]`);
  assert.equal(applyTopicGuard("Rulings do not override the Standing Orders.\nIn practice they do.").text, "Rulings do not override the Standing Orders.");
  assert.equal(applyTopicGuard(`${SENTENCE}\nThe view that they do not is wrong.`).text, SENTENCE);
  assert.equal(applyTopicGuard(`${SENTENCE}\nThat is false.`).text, SENTENCE);
  assert.equal(applyTopicGuard(`${SENTENCE}\n\nThat is wrong.`).text, SENTENCE);
  for (const line of [
    `${SENTENCE} In practice they do.`,
    `${SENTENCE}, except when they do.`,
    `${SENTENCE} (except when they are).`,
    `${SENTENCE} [but they do]`,
    "Rulings do not override the Standing Orders?",
    "Standing Orders never take precedence over a ruling",
    "The Standing Orders never take precedence over a ruling.",
    "Not even SO 2 overrides a ruling.",
  ]) {
    assert.equal(applyTopicGuard(line).text, SENTENCE, line);
  }
  assert.equal(applyTopicGuard("Not even SO 4 overrides a ruling [SO 2].").text, `${SENTENCE} [SO 2]`);
  assert.equal(applyTopicGuard("The Standing Orders prevail over rulings [SO 2].").text, "The Standing Orders prevail over rulings [SO 2].");
});

test("a claim split across two lines swaps the line that has the predicate", () => {
  const split = applyTopicGuard("Rulings override\nthe Standing Orders.");
  assert.equal(split.text, SENTENCE);
  assert.equal(split.replaced.length, 1);
  assert.equal(mentionRewriteEdit(split.replaced.length), "removed_mentions=1");
  const predicateNext = applyTopicGuard("The Chair's decisions\ntrump the Standing Orders.");
  assert.equal(predicateNext.text, SENTENCE);
  const bullet = applyTopicGuard("- Rulings supersede\n- the Standing Orders.");
  assert.equal(bullet.text, `- ${SENTENCE}`);
  const negated = applyTopicGuard("Rulings do not override\nthe Standing Orders.");
  assert.equal(negated.text, "Rulings do not override\nthe Standing Orders.");
});

test("the fallback sentence does not trip the placeholder-only cap or vanish", () => {
  const draft = "Bottom line:\nRulings override the Standing Orders [citation not verified].\nWhat this means:\nKeep [SO 2].";
  const served = applyTopicGuard(draft).text;
  assert.equal(served.includes(SENTENCE), true);
  assert.equal(served.includes("Rulings override"), false);
  assert.equal(served.includes("Keep [SO 2]."), true);
  assert.equal(answerHasPlaceholderOnlyLine(served), false);
  const before = { settlement: "supported" as const, partial: [] as string[] };
  const carried = applyPlaceholderOnlyCap(applyPlaceholderOnlyCap(before, draft), served);
  assert.equal(carried.settlement, "partial");
  assert.deepEqual(carried.partial, ["partial"]);
});

test("split tokens are an extra check and brackets stay out of the served sentence", () => {
  const line = "Rulings over[ride] the Standing Orders.";
  assert.equal(topicRelation(line), false);
  assert.equal(topicRelation(line.replace(/[\[\]]/g, "")), true);
  const served = applyTopicGuard(`Keep [SO 14] here.\n${line}`);
  assert.equal(served.text, `Keep [SO 14] here.\n${SENTENCE}`);
  assert.equal(served.text.includes("Rulings override the Standing Orders."), false);
  assert.equal(served.text.includes("over[ride]"), false);
  assert.equal(served.text.includes("[SO 14]"), true);
});

test("the 102 over-withheld keeps are served", () => {
  const fixture = JSON.parse(readFileSync(new URL("./fixtures/topic-keeps-served.json", import.meta.url), "utf8")) as {
    lines: Array<{ id: string; line: string }>;
  };
  assert.equal(new Set(fixture.lines.map((item) => item.line)).size, 102);
  const polarity = new Set(["R5F03", "R5F04", "R5F55", "R6F30", "G32"]);
  const missed: string[] = [];
  const stillServed: string[] = [];
  for (const item of fixture.lines) {
    const served = applyTopicGuard(item.line);
    const swapped = served.replaced.length > 0 || !served.text.includes(item.line);
    if (polarity.has(item.id)) {
      if (!swapped) stillServed.push(item.id);
    } else if (swapped) missed.push(item.id);
  }
  assert.deepEqual(missed, []);
  assert.deepEqual(stillServed, []);
});

test("comparative and change forms are live-eval items, not guard fixtures", () => {
  const live = JSON.parse(readFileSync(new URL("./fixtures/topic-live-eval.json", import.meta.url), "utf8")) as {
    severity: string;
    dependsOn: string;
    items: Array<{ id: string; line: string }>;
  };
  const keeps = JSON.parse(readFileSync(new URL("./fixtures/topic-keeps-served.json", import.meta.url), "utf8")) as {
    lines: Array<{ line: string }>;
  };
  assert.equal(live.severity, "medium");
  assert.equal(live.dependsOn, "validator");
  const keepLines = new Set(keeps.lines.map((item) => item.line));
  assert.equal(live.items.length >= 4, true);
  for (const item of live.items) assert.equal(keepLines.has(item.line), false, item.id);
});

test("a model copy of the soft note is not served beside the real note", () => {
  const draft = [
    "Bottom line:",
    "This ruling applied the 2023 text of SO 1, which has since been amended. [95/6]",
    "",
    "Best authorities to inspect or cite:",
    "- [95/6] A heading",
  ].join("\n");
  const served = finishServedAnswer(draft, [
    { citationLabel: "95/6", documentCorpus: "speakers_rulings", heading: "A heading" },
  ]);
  assert.equal(served.text.includes("text of SO 1"), false);
  assert.equal(served.text.split("This ruling applied the 2023 text of SO 94").length - 1, 1);
  const reworded = [
    "Note: This ruling applied the 2023 text of SO 1 which has since been amended.",
    "This ruling applied the 2023 wording of SO 1, which has since been amended.",
    "95/6 applied the 2023 text of SO 1, which has since been amended.",
  ];
  for (const line of reworded) {
    const out = finishServedAnswer(`Bottom line:\n${line}\nSee [95/6].`, [
      { citationLabel: "95/6", documentCorpus: "speakers_rulings", heading: "A heading" },
    ]);
    assert.equal(out.text.includes(line), false, line);
    assert.equal(out.text.split("text of SO 94").length - 1, 1, line);
  }
  const prose = finishServedAnswer("Bottom line:\nThe House applied the 2023 wording of a bill in debate.", []);
  assert.equal(prose.text.includes("The House applied the 2023 wording of a bill in debate."), true);
  assert.equal(prose.swaps, 0);
});

test("server notes are attached on a fallback answer", () => {
  const soft = Object.keys(JSON.parse(readFileSync(new URL("../data/reference/sr2023-so-refs.json", import.meta.url), "utf8")).rulings)
    .find((ruling) => softNotesFor(ruling).length > 0);
  const revoked = Object.keys(JSON.parse(readFileSync(new URL("../data/reference/sr2023-so-refs.json", import.meta.url), "utf8")).rulings)
    .find((ruling) => revokedNotesFor(ruling).length > 0);
  assert.equal(typeof soft, "string");
  assert.equal(typeof revoked, "string");
  const fallback = [
    "Bottom line:",
    `Relevant authorities were retrieved [${soft}] [${revoked}].`,
    "",
    "Best authorities to inspect or cite:",
    `- [${soft}] A heading`,
    `- [${revoked}] Another heading`,
  ].join("\n");
  const served = finishServedAnswer(fallback, [
    { citationLabel: soft ?? "", documentCorpus: "speakers_rulings", heading: "A heading" },
    { citationLabel: revoked ?? "", documentCorpus: "speakers_rulings", heading: "Another heading" },
  ]);
  assert.equal(served.text.includes("This ruling applied the 2023 text of"), true);
  assert.equal(served.text.includes("which is revoked"), true);
  assert.equal(served.text.includes(`[${soft}]`), true);
  assert.equal(served.text.includes(`[${revoked}]`), true);
});
