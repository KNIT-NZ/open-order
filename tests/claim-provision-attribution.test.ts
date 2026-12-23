import assert from "node:assert/strict";
import test from "node:test";
import {
  checkClaimSentenceAttribution,
  extractProhibitionPredicates,
  pruneUnattributedClaimSentences,
  verbLemma,
} from "../lib/ai/claim-provision-attribution";
import { FALLBACK_NOTICE } from "../lib/open-order/status-line";
import { answerDraft, askRoute, assertWithheldPayload, EDITED_STATUS, QUOTE } from "./answer-route-harness";
import { type ScanSteps } from "../lib/citations/grammar";
import { outageInlineHeadingParts, splitSentences } from "../lib/procedural-reasoning";

const SR_195_1 = {
  citationLabel: "195/1",
  heading: "Asking supplementary questions",
  sectionContent:
    "A member cannot seek leave that another member ask a supplementary question. " +
    "Members must act for themselves in such a situation. " +
    "The action of a member in seeking leave on behalf of someone else could put that member in a position in which he or she should not be put.",
};

const SO_397 = {
  citationLabel: "SO 397",
  heading: "Supplementary questions",
  sectionContent:
    "(1) At the discretion of the Speaker, a supplementary question may be asked by any member to elucidate or clarify a matter raised in an oral question or in an answer given to a question.\n\n" +
    "(2) Supplementary questions cannot be asked on behalf of another member.",
};

test("verbLemma normalises regular and irregular English verb forms", () => {
  assert.equal(verbLemma("asked"), "ask");
  assert.equal(verbLemma("asking"), "ask");
  assert.equal(verbLemma("sought"), "seek");
  assert.equal(verbLemma("applies"), "apply");
  assert.equal(verbLemma("applied"), "apply");
  assert.equal(verbLemma("nominated"), "nominate");
  assert.equal(verbLemma("put"), "put");
});

test("verbLemma returns a string for constructor", () => {
  const lemma = verbLemma("constructor");
  assert.equal(typeof lemma, "string");
  assert.equal(lemma, "constructor");
});

test("extractProhibitionPredicates respects clause boundaries and active/passive voice", () => {
  const srPreds = extractProhibitionPredicates(SR_195_1.sectionContent).map((p) => p.verb);
  assert.ok(srPreds.includes("seek"), "cannot seek leave -> seek");
  assert.ok(srPreds.includes("put"), "should not be put -> put");
  assert.ok(!srPreds.includes("ask"), "embedded subordinate 'that another member ask' is not governed by cannot");

  const soPreds = extractProhibitionPredicates(SO_397.sectionContent).map((p) => p.verb);
  assert.ok(soPreds.includes("ask"), "passive 'cannot be asked' -> ask");
});

test("P840B-02 confirmed case: strips mis-attributed Sentence 2 and preserves supported Sentence 1", () => {
  const served =
    "A member cannot seek leave that another member ask a supplementary question, because members must act for themselves in such a situation, and the action of a member in seeking leave on behalf of someone else could put that member in a position in which he or she should not be put, as provided by [SR 195/1]. " +
    "A member cannot ask a supplementary question on behalf of another member [SR 195/1].";

  const result = pruneUnattributedClaimSentences({
    answerText: served,
    authorities: [SR_195_1],
    part3: true,
  });

  assert.equal(result.checkedSentenceCount, 2);
  assert.equal(result.keptSentenceCount, 1);
  assert.equal(result.removedSentences.length, 1);
  assert.equal(result.removedSentences[0]?.code, "unattributed_prohibition");
  assert.deepEqual(result.removedSentences[0]?.unattributedVerbs, ["ask"]);
  assert.ok(result.prunedText.includes("cannot seek leave"), "Sentence 1 is preserved");
  assert.ok(!result.prunedText.includes("cannot ask a supplementary question on behalf"), "Sentence 2 is removed");
});

test("positive control: active claim citing passive SO 397(2) passes attribution", () => {
  const failure = checkClaimSentenceAttribution({
    sentence: "A member cannot ask a supplementary question on behalf of another member [SO 397(2)].",
    authorities: [SO_397],
  });
  assert.equal(failure, null);
});

test("provision isolation: claim citing SR 195/1 fails even when SO 397 is also in the pack", () => {
  const failure = checkClaimSentenceAttribution({
    sentence: "A member cannot ask a supplementary question on behalf of another member [SR 195/1].",
    authorities: [SR_195_1, SO_397],
  });
  assert.notEqual(failure, null);
  assert.deepEqual(failure?.unattributedVerbs, ["ask"]);
});

test("coordinated verbs and negative-subject deontic clauses are supported", () => {
  const auth = {
    citationLabel: "SO 999",
    sectionContent: "No member may table or distribute an unapproved document.",
  };
  assert.equal(
    checkClaimSentenceAttribution({
      sentence: "A member cannot table an unapproved document [SO 999].",
      authorities: [auth],
    }),
    null,
  );
  assert.equal(
    checkClaimSentenceAttribution({
      sentence: "A member cannot distribute an unapproved document [SO 999].",
      authorities: [auth],
    }),
    null,
  );
});

test("when every sentence fails attribution, prunedText is empty so caller withholds", () => {
  const result = pruneUnattributedClaimSentences({
    answerText: "A member cannot ask a supplementary question on behalf of another member [SR 195/1].",
    authorities: [SR_195_1],
    part3: true,
  });
  assert.equal(result.removedSentences.length, 1);
  assert.equal(result.prunedText, "");
});

test("a clause boundary before the verb is not the prohibited verb", () => {
  const verbs = extractProhibitionPredicates(
    "A member cannot if the Speaker consents ask a supplementary question.",
  ).map((item) => item.verb);
  assert.deepEqual(verbs, []);
});

test("an uncited prohibition sentence is kept", () => {
  const sentence = "A member cannot ask a supplementary question on behalf of another member.";
  const result = pruneUnattributedClaimSentences({
    answerText: `Bottom line:\n${sentence}`,
    authorities: [SR_195_1],
  });
  assert.equal(result.removedSentences.length, 0);
  assert.equal(result.checkedSentenceCount, 0);
  assert.ok(result.prunedText.includes(sentence));
});

test("a negative subject does not cross a subordinate clause into a later modal", () => {
  const verbs = extractProhibitionPredicates(
    "The House has no rule on whether a member may postpone a notice of motion.",
  ).map((item) => item.verb);
  assert.deepEqual(verbs, []);
});

const UNATTRIBUTED = "A member cannot ask a supplementary question on behalf of another member [SO 1].";

test("a prohibition the post-generation guard introduces is removed and a supported sentence stays", async () => {
  const result = await askRoute({
    draft: answerDraft([["Bottom line:", [`${QUOTE} [SO 1].`]]]),
    applyAnswerCheck: async () => ({
      status: EDITED_STATUS,
      text: `Bottom line:\n${QUOTE} [SO 1]. ${UNATTRIBUTED}`,
    }),
  });
  assert.equal(result.done.abstained, false);
  const served = String(result.done.answerText);
  assert.ok(served.includes(QUOTE));
  assert.equal(served.includes("cannot ask a supplementary question on behalf"), false);
});

test("a bare verdict left after an unattributed prohibition is withheld", async () => {
  for (const verdict of ["No.", "Yes."]) {
    const result = await askRoute({
      draft: answerDraft([["Bottom line:", [`${QUOTE} [SO 1].`]]]),
      applyAnswerCheck: async () => ({
        status: EDITED_STATUS,
        text: `Bottom line:\n${verdict} ${UNATTRIBUTED}`,
      }),
    });
    assertWithheldPayload(result, [FALLBACK_NOTICE]);
    assert.equal(result.done.fallbackCode, "prune_emptied_draft");
    assert.equal(String(result.serverAnswerText).includes("cannot ask a supplementary question on behalf"), false);
    assert.equal(String(result.serverAnswerText).includes(`Bottom line:\n${verdict}`), false);
  }
});

test("a bare yes left in the draft after an unattributed prohibition is withheld", async () => {
  const result = await askRoute({
    draft: answerDraft([["Bottom line:", [`Yes. ${UNATTRIBUTED}`]]]),
  });
  assertWithheldPayload(result, [FALLBACK_NOTICE]);
  assert.equal(result.done.fallbackCode, "prune_emptied_draft");
  const trace = result.done.trace as { claimRemovalCounts?: Record<string, number> };
  assert.equal(trace.claimRemovalCounts?.unattributed_prohibition, 1);
  assert.equal(String(result.serverAnswerText).includes("cannot ask a supplementary question on behalf"), false);
  assert.equal(String(result.serverAnswerText).includes("Bottom line:\nYes."), false);
});

test("a bare verdict is served unchanged when nothing was removed", async () => {
  for (const verdict of ["No.", "Yes."]) {
    const result = await askRoute({
      draft: answerDraft([["Bottom line:", [`${QUOTE} [SO 1].`]]]),
      applyAnswerCheck: async () => ({
        status: EDITED_STATUS,
        text: `Bottom line:\n${verdict}`,
      }),
    });
    assert.equal(result.done.abstained, false, verdict);
    assert.equal(result.done.answerText, `Bottom line:\n${verdict}`, verdict);
  }
});

test("a bare bottom line is withheld after a removal when another section still cites", async () => {
  const result = await askRoute({
    draft: answerDraft([["Bottom line:", [`${QUOTE} [SO 1].`]]]),
    applyAnswerCheck: async () => ({
      status: EDITED_STATUS,
      text: `Bottom line:\nNo. ${UNATTRIBUTED}\n\nWhat this means:\n${QUOTE} [SO 1].`,
    }),
  });
  assertWithheldPayload(result, [FALLBACK_NOTICE]);
  assert.equal(result.done.fallbackCode, "prune_emptied_draft");
  assert.equal(String(result.serverAnswerText).includes("cannot ask a supplementary question on behalf"), false);
  assert.equal(String(result.serverAnswerText).includes("Bottom line:\nNo."), false);
});

test("a prohibition under a bold or hash heading is removed and that heading is kept", async () => {
  for (const heading of ["**Bottom line:**", "## Bottom line"]) {
    const result = await askRoute({
      draft: answerDraft([["Bottom line:", [`${QUOTE} [SO 1].`]]]),
      applyAnswerCheck: async () => ({
        status: EDITED_STATUS,
        text: `${heading}\n${QUOTE} [SO 1]. ${UNATTRIBUTED}`,
      }),
    });
    assert.equal(result.done.abstained, false, heading);
    const served = String(result.done.answerText);
    assert.equal(served.includes("cannot ask a supplementary question on behalf"), false, heading);
    assert.equal(served.includes(QUOTE), true, heading);
    assert.equal(served.split("\n").some((line) => line.trim() === heading), true, heading);
    assert.equal(served.split("\n").some((line) => line.trim() === "Bottom line:"), false, heading);
  }
});

test("a bare bottom line in the draft is withheld after a removal when another section still cites", async () => {
  const result = await askRoute({
    draft: answerDraft([
      ["Bottom line:", [`No. ${UNATTRIBUTED}`]],
      ["What this means:", [`${QUOTE} [SO 1].`]],
    ]),
  });
  assertWithheldPayload(result, [FALLBACK_NOTICE]);
  assert.equal(result.done.fallbackCode, "prune_emptied_draft");
  assert.equal(String(result.serverAnswerText).includes("cannot ask a supplementary question on behalf"), false);
  assert.equal(String(result.serverAnswerText).includes("Bottom line:\nNo."), false);
});

test("a marked bottom line is withheld when another section loses a sentence", async () => {
  for (const heading of ["**Bottom line:**", "## Bottom line"]) {
    const result = await askRoute({
      draft: answerDraft([["Bottom line:", [`${QUOTE} [SO 1].`]]]),
      applyAnswerCheck: async () => ({
        status: EDITED_STATUS,
        text: `${heading}\n${QUOTE} [SO 1].\n\nWhat this means:\n${UNATTRIBUTED}`,
      }),
    });
    assertWithheldPayload(result, [FALLBACK_NOTICE]);
    assert.equal(result.done.fallbackCode, "prune_emptied_draft", heading);
    assert.equal(String(result.serverAnswerText).includes(QUOTE), false, heading);
    assert.equal(String(result.serverAnswerText).includes("cannot ask a supplementary question on behalf"), false, heading);
  }
});

test("an underscore or hash-bold heading is kept when a prohibition under it is removed", async () => {
  for (const heading of ["__Bottom line:__", "# **Bottom line**"]) {
    const result = await askRoute({
      draft: answerDraft([["Bottom line:", [`${QUOTE} [SO 1].`]]]),
      applyAnswerCheck: async () => ({
        status: EDITED_STATUS,
        text: `${heading}\n${QUOTE} [SO 1]. ${UNATTRIBUTED}`,
      }),
    });
    assert.equal(result.done.abstained, false, heading);
    const served = String(result.done.answerText);
    assert.equal(served.includes("cannot ask a supplementary question on behalf"), false, heading);
    assert.equal(served.includes(QUOTE), true, heading);
    assert.equal(served.split("\n").some((line) => line === heading), true, heading);
  }
});

test("a repeated heading keeps the marks it was written with when a sentence is removed", async () => {
  const quote = `${QUOTE} [SO 1].`;
  const result = await askRoute({
    draft: answerDraft([["Bottom line:", [`${QUOTE} [SO 1].`]]]),
    applyAnswerCheck: async () => ({
      status: EDITED_STATUS,
      text: `Bottom line:\n${quote}\n\n**Bottom line:**\n${quote} ${UNATTRIBUTED}`,
    }),
  });
  assert.equal(result.done.abstained, false);
  assert.equal(
    result.done.answerText,
    `Bottom line:\n${quote}\n\n**Bottom line:**\n${quote}`,
  );
});

test("a star bullet is unchanged when a sentence under a marked heading is removed", async () => {
  const quoteLine = `* ${QUOTE} [SO 1].`;
  const result = await askRoute({
    draft: answerDraft([["Bottom line:", [`${QUOTE} [SO 1].`]]]),
    applyAnswerCheck: async () => ({
      status: EDITED_STATUS,
      text: `**Bottom line:**\n${quoteLine}\n* ${UNATTRIBUTED}`,
    }),
  });
  assert.equal(result.done.abstained, false);
  assert.equal(result.done.answerText, `**Bottom line:**\n${quoteLine}`);
});

test("a remainder cited only in parentheses is withheld after a removal", async () => {
  const result = await askRoute({
    draft: answerDraft([["Bottom line:", [`${QUOTE} [SO 1].`]]]),
    applyAnswerCheck: async () => ({
      status: EDITED_STATUS,
      text: "Bottom line:\nNo. The Speaker ruled that members must ask for themselves (Speaker ruling 195/1). " + UNATTRIBUTED,
    }),
  });
  assertWithheldPayload(result, [FALLBACK_NOTICE]);
  assert.equal(result.done.fallbackCode, "prune_emptied_draft");
  assert.equal(String(result.serverAnswerText).includes("Speaker ruling 195/1"), false);
  assert.equal(String(result.serverAnswerText).includes("cannot ask a supplementary question on behalf"), false);
});

test("a prohibition under a bold or hash heading is withheld when nothing cited remains", async () => {
  for (const heading of ["**Bottom line:**", "## Bottom line"]) {
    const result = await askRoute({
      draft: answerDraft([["Bottom line:", [`${QUOTE} [SO 1].`]]]),
      applyAnswerCheck: async () => ({
        status: EDITED_STATUS,
        text: `${heading}\nNo. ${UNATTRIBUTED}`,
      }),
    });
    assertWithheldPayload(result, [FALLBACK_NOTICE]);
    assert.equal(result.done.fallbackCode, "prune_emptied_draft", heading);
    assert.equal(String(result.serverAnswerText).includes("cannot ask a supplementary question on behalf"), false, heading);
  }
});

test("an emptied bottom line is withheld when a later section still cites", async () => {
  const marked = `**Bottom line:**\n${UNATTRIBUTED}\n\n**What this means:**\n${QUOTE} [SO 1].`;
  const plain = `Bottom line:\n${UNATTRIBUTED}\n\nWhat this means:\n${QUOTE} [SO 1].`;
  const cases = [
    { where: "draft", run: () => askRoute({ draft: answerDraft([
      ["Bottom line:", [UNATTRIBUTED]],
      ["What this means:", [`${QUOTE} [SO 1].`]],
    ]) }) },
    { where: "plain", run: () => askRoute({
      draft: answerDraft([["Bottom line:", [`${QUOTE} [SO 1].`]]]),
      applyAnswerCheck: async () => ({ status: EDITED_STATUS, text: plain }),
    }) },
    { where: "marked", run: () => askRoute({
      draft: answerDraft([["Bottom line:", [`${QUOTE} [SO 1].`]]]),
      applyAnswerCheck: async () => ({ status: EDITED_STATUS, text: marked }),
    }) },
  ];
  for (const item of cases) {
    const result = await item.run();
    assertWithheldPayload(result, [FALLBACK_NOTICE]);
    assert.equal(result.done.fallbackCode, "prune_emptied_draft", item.where);
    assert.equal(String(result.serverAnswerText).includes(QUOTE), false, item.where);
    assert.equal(String(result.serverAnswerText).includes("cannot ask a supplementary question on behalf"), false, item.where);
    assert.equal(String(result.serverAnswerText).includes("What this means:\n" + QUOTE), false, item.where);
  }
});

test("an emptied heading is dropped when its sentences are removed", async () => {
  const quote = `${QUOTE} [SO 1].`;
  const cases = [
    { where: "draft", run: () => askRoute({ draft: answerDraft([
      ["Bottom line:", [quote]],
      ["What this means:", [UNATTRIBUTED]],
    ]) }) },
    { where: "plain", run: () => askRoute({
      draft: answerDraft([["Bottom line:", [quote]]]),
      applyAnswerCheck: async () => ({
        status: EDITED_STATUS,
        text: `Bottom line:\n${quote}\n\nWhat this means:\n${UNATTRIBUTED}`,
      }),
    }) },
    { where: "marked", run: () => askRoute({
      draft: answerDraft([["Bottom line:", [quote]]]),
      applyAnswerCheck: async () => ({
        status: EDITED_STATUS,
        text: `**Bottom line:**\n${quote}\n\n**What this means:**\n${UNATTRIBUTED}`,
      }),
    }) },
  ];
  for (const item of cases) {
    const result = await item.run();
    assert.equal(result.done.abstained, false, item.where);
    const served = String(result.done.answerText);
    assert.equal(served.includes("cannot ask a supplementary question on behalf"), false, item.where);
    assert.equal(served.includes("What this means"), false, item.where);
    assert.equal(served.includes(quote), true, item.where);
    if (item.where === "marked") assert.equal(served, `**Bottom line:**\n${quote}`);
    else assert.equal(served, `Bottom line:\n${quote}`);
  }
});

test("a repeated marked heading keeps the marks it was written with when a sentence is removed", async () => {
  const quote = `${QUOTE} [SO 1].`;
  const result = await askRoute({
    draft: answerDraft([["Bottom line:", [quote]]]),
    applyAnswerCheck: async () => ({
      status: EDITED_STATUS,
      text: `**Bottom line:**\n${quote}\n\n## Bottom line\n${quote} ${UNATTRIBUTED}`,
    }),
  });
  assert.equal(result.done.abstained, false);
  assert.equal(
    result.done.answerText,
    `**Bottom line:**\n${quote}\n\n## Bottom line\n${quote}`,
  );
});

test("a bullet marker stays when the first sentence on its line is removed", async () => {
  const kept = `${QUOTE} [SO 1].`;
  for (const prefix of ["* ", "- ", "+ ", "1. ", "  * "]) {
    const result = await askRoute({
      draft: answerDraft([["Bottom line:", [kept]]]),
      applyAnswerCheck: async () => ({
        status: EDITED_STATUS,
        text: `**Bottom line:**\n${prefix}${UNATTRIBUTED} ${kept}`,
      }),
    });
    assert.equal(result.done.abstained, false, JSON.stringify(prefix));
    assert.equal(result.done.answerText, `**Bottom line:**\n${prefix}${kept}`, JSON.stringify(prefix));
  }
});

test("a bullet marker stays when a middle sentence on its line is removed", async () => {
  const kept = `${QUOTE} [SO 1].`;
  for (const prefix of ["* ", "- ", "+ ", "1. ", "  * "]) {
    const result = await askRoute({
      draft: answerDraft([["Bottom line:", [kept]]]),
      applyAnswerCheck: async () => ({
        status: EDITED_STATUS,
        text: `**Bottom line:**\n${prefix}${kept} ${UNATTRIBUTED} ${kept}`,
      }),
    });
    assert.equal(result.done.abstained, false, JSON.stringify(prefix));
    assert.equal(result.done.answerText, `**Bottom line:**\n${prefix}${kept} ${kept}`, JSON.stringify(prefix));
  }
});

test("a remainder cited only in parentheses in the draft is withheld after a removal", async () => {
  const result = await askRoute({
    draft: answerDraft([["Bottom line:", [
      "No. The Speaker ruled that members must ask for themselves (Speaker ruling 195/1). " + UNATTRIBUTED,
    ]]]),
  });
  assertWithheldPayload(result, [FALLBACK_NOTICE]);
  assert.equal(result.done.fallbackCode, "prune_emptied_draft");
  assert.equal(String(result.serverAnswerText).includes("Speaker ruling 195/1"), false);
  assert.equal(String(result.serverAnswerText).includes("cannot ask a supplementary question on behalf"), false);
});

test("a marked bottom line with no cited claim is withheld when another marked section loses a sentence", async () => {
  const result = await askRoute({
    draft: answerDraft([["Bottom line:", [`${QUOTE} [SO 1].`]]]),
    applyAnswerCheck: async () => ({
      status: EDITED_STATUS,
      text: `**Bottom line:**\nNo.\n\n**What this means:**\n${QUOTE} [SO 1]. ${UNATTRIBUTED}`,
    }),
  });
  assertWithheldPayload(result, [FALLBACK_NOTICE]);
  assert.equal(result.done.fallbackCode, "prune_emptied_draft");
  assert.equal(String(result.serverAnswerText).includes("cannot ask a supplementary question on behalf"), false);
  assert.equal(String(result.serverAnswerText).includes(QUOTE), false);
});

test("a no under a marked bottom line stays when the removed sentence was under a plain heading", async () => {
  const quote = `${QUOTE} [SO 1].`;
  const result = await askRoute({
    draft: answerDraft([["Bottom line:", [quote]]]),
    applyAnswerCheck: async () => ({
      status: EDITED_STATUS,
      text: `**Bottom line:**\nNo.\n\nWhat this means:\n${quote} ${UNATTRIBUTED}`,
    }),
  });
  assert.equal(result.done.abstained, false);
  assert.equal(result.done.answerText, `**Bottom line:**\nNo.\n\nWhat this means:\n${quote}`);
});

test("source meta-discourse is not misclassified as an unattributed prohibition", () => {
  const auth = {
    citationLabel: "SO 295",
    sectionContent: "(3) This Standing Order does not apply in respect of a bill if urgency has been accorded.",
  };
  const failure = checkClaimSentenceAttribution({
    sentence: "The supplied sources do not define a general difference between readings [SO 295].",
    authorities: [auth],
  });
  assert.equal(failure, null);
});

test("a marked bottom line left empty by a removal is withheld", async () => {
  const cited = `${QUOTE} [SO 1].`;
  const text = `## Bottom line:\n${UNATTRIBUTED}\n\nBottom line\n${cited}`;
  const result = await askRoute({
    draft: answerDraft([["Bottom line:", [cited]]]),
    applyAnswerCheck: async () => ({ status: "clean", text }),
  });
  assertWithheldPayload(result, [FALLBACK_NOTICE]);
  assert.equal(result.done.fallbackCode, "prune_emptied_draft");
  assert.equal(String(result.serverAnswerText).includes(cited), false);
  assert.equal(String(result.serverAnswerText).includes("cannot ask a supplementary question on behalf"), false);
});

test("an emptied marked heading is left out of the served answer", async () => {
  const cited = `${QUOTE} [SO 1].`;
  const text = `Bottom line:\n${cited}\n\n**What this means:**\n${UNATTRIBUTED}`;
  const result = await askRoute({
    draft: answerDraft([["Bottom line:", [cited]]]),
    applyAnswerCheck: async () => ({ status: "clean", text }),
  });
  assert.equal(result.done.abstained, false);
  assert.equal(result.done.answerText, `Bottom line:\n${cited}`);
  assert.equal(String(result.done.answerText).includes("What this means"), false);
  assert.equal(String(result.done.answerText).includes("cannot ask a supplementary question on behalf"), false);
});

test("a later emptied bottom line is left out and the answer is served", async () => {
  const cited = `${QUOTE} [SO 1].`;
  const text = [
    "## Bottom line:",
    `${cited} ${cited}`,
    "",
    "# **Bottom line**",
    `** ${UNATTRIBUTED}`,
    "",
    "Best authorities to inspect or cite:",
    `- ${cited}`,
  ].join("\n");
  const result = await askRoute({
    draft: answerDraft([["Bottom line:", [cited]]]),
    applyAnswerCheck: async () => ({ status: "clean", text }),
  });
  assert.equal(result.done.abstained, false);
  assert.equal(result.done.answerText, [
    "## Bottom line:",
    `${cited} ${cited}`,
    "",
    "Best authorities to inspect or cite:",
    `- ${cited}`,
  ].join("\n"));
  assert.equal(String(result.done.answerText).includes("# **Bottom line**"), false);
  assert.equal(String(result.done.answerText).includes("cannot ask a supplementary question on behalf"), false);
});

test("dropping a heading does not leave a blank line before the answer", async () => {
  const cited = `${QUOTE} [SO 1].`;
  const text = `\n\n**What this means:**\n${UNATTRIBUTED}\n\n**Bottom line:**\n${cited}`;
  const result = await askRoute({
    draft: answerDraft([["Bottom line:", [cited]]]),
    applyAnswerCheck: async () => ({ status: "clean", text }),
  });
  assert.equal(result.done.abstained, false);
  const served = String(result.done.answerText);
  assert.equal(served.startsWith("\n"), false);
  assert.equal(served, `**Bottom line:**\n${cited}`);
  assert.equal(served.includes("What this means"), false);
});

test("a long whitespace run on a line is handled quickly", async () => {
  const cited = `${QUOTE} [SO 1].`;
  const serve = async (count: number) => {
    const trailing = " ".repeat(count);
    const gaps = "\u00a0".repeat(count);
    const text = `**Bottom line:**\n* ${UNATTRIBUTED}${trailing}\n* ${cited}\n## Note${gaps}x`;
    const started = performance.now();
    const result = await askRoute({
      draft: answerDraft([["Bottom line:", [cited]]]),
      applyAnswerCheck: async () => ({ status: "clean", text }),
    });
    return { elapsed: performance.now() - started, result, gaps };
  };
  const smaller = await serve(20_000);
  const larger = await serve(80_000);
  assert.equal(larger.result.done.abstained, false);
  assert.equal(larger.result.done.answerText, `**Bottom line:**\n* ${cited}\n## Note${larger.gaps}x`);
  assert.ok(
    larger.elapsed < smaller.elapsed * 8 + 2_000 && larger.elapsed < 20_000,
    `20k ${smaller.elapsed.toFixed(0)} ms, 80k ${larger.elapsed.toFixed(0)} ms`,
  );
  const visits = (count: number) => {
    const steps: ScanSteps = { count: 0 };
    outageInlineHeadingParts(`## Note${"\u00a0".repeat(count)}x`, steps);
    splitSentences(`Note${" ".repeat(count)}x`, steps);
    return steps.count;
  };
  const few = visits(1_000);
  const many = visits(4_000);
  assert.ok(few <= 4 * 1_000 + 64, `${few} steps`);
  assert.ok(many <= few * 4.5 + 64, `1k ${few} steps, 4k ${many} steps`);
});
