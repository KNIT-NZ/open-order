import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const route = readFileSync(new URL("../lib/open-order/answer-route.ts", import.meta.url), "utf8");
const handler = readFileSync(new URL("../app/api/ai/answer/route.ts", import.meta.url), "utf8");

test("the outage route hunks live in the answer-route module", () => {
  const hunks = [
    "const outageLabels = new Set<string>()",
    "return has(actLabels) || has(forumLabels) || has(outageLabels)",
    "for (const authority of v40AuthoritySet) outageLabels.add(authority.citationLabel)",
    "outcomeState.adjudicationOutage = true",
    "degraded: outcomeState.adjudicationOutage === true || outcome.degraded",
    "const releaseDegraded = (gapCount = 0) =>",
    "if (outcomeState.adjudicationOutage) finalAnswer = appendOutageNotice(finalAnswer)",
    "statusLine: buildStatusLine({",
    "displayStatus: deriveDisplayStatus({",
    "adjudicationOutage: outcomeState.adjudicationOutage === true",
    "srCited,",
    "const editionFactsPromise = (deps.loadEditionFacts ?? loadEditionFacts)()",
    "editionFacts = await editionFactsPromise",
    "placeholderToken,",
    "for (const label of companionLabelsFor(authority.citationLabel))",
    "const loaded = await (deps.loadAuthoritiesByLabel ?? loadAuthoritiesByLabel)(",
    "const hierarchy = applyHierarchyGuard({ text: finalAnswer, authorities: finalAuthorities, question })",
    "hierarchyCaps,",
    "({ text: finalAnswer, inserted: b2Inserted } = insertServerNotes(finalAnswer, finalAuthorities))",
    "srSegment: srCited ? SR_SEGMENT : undefined",
    "srGoverningDowngraded: v40Review.srGoverningDowngraded",
  ];
  const retainAt = route.indexOf("const retainedProse = retainVerifiedProse(");
  const noticeAt = route.indexOf("if (outcomeState.adjudicationOutage) finalAnswer = appendOutageNotice(finalAnswer)");
  assert.ok(retainAt > 0 && noticeAt > retainAt);
  for (const hunk of hunks) {
    assert.equal(route.includes(hunk), true, hunk);
    assert.equal(handler.includes(hunk), false, hunk);
  }
});
