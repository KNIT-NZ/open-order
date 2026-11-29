import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { unverifiedQuotedClaimIds } from "../lib/procedural-reasoning";

const QUOTE = "The House may suspend the sitting when the Speaker so decides.";

type QuoteCase = {
  id: string;
  line: string;
  expect: "flag" | "keep";
  priority: string;
  observed?: { r8?: string };
};

test("OO-DEF-229 quote fixtures: every must-pass is flagged, and every r8 keep stays", () => {
  const fixture = JSON.parse(readFileSync(new URL("./fixtures/QUOTE-FALSE-POSITIVES.json", import.meta.url), "utf8")) as { cases: QuoteCase[] };
  let must = 0;
  let mustOk = 0;
  let nice = 0;
  let niceOk = 0;
  let ratchet = 0;
  let ratchetOk = 0;
  for (const item of fixture.cases) {
    const flagged = unverifiedQuotedClaimIds({
      claims: [{ id: "c", text: item.line }],
      authorities: [{ citationLabel: "SO 1", sectionContent: QUOTE }],
    }).length > 0;
    const got = flagged ? "flag" : "keep";
    const ok = got === item.expect;
    const passedAtR8 = item.observed?.r8 === item.expect;
    if (item.priority === "must-pass") {
      must += 1;
      if (ok) mustOk += 1;
      else assert.fail(`${item.id} want ${item.expect} got ${got}`);
    } else {
      nice += 1;
      if (ok) niceOk += 1;
      if (passedAtR8) {
        ratchet += 1;
        if (ok) ratchetOk += 1;
        else assert.fail(`${item.id} passed at r8 but now got ${got}`);
      }
    }
  }
  assert.equal(mustOk, must);
  assert.equal(ratchetOk, ratchet);
  console.log(`QUOTE-FALSE-POSITIVES must ${mustOk}/${must} nice ${niceOk}/${nice} r8-ratchet ${ratchetOk}/${ratchet}`);
});
