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
  observed?: { r8?: string; r9?: string };
};

const FILES = ["QUOTE-FALSE-POSITIVES.json", "QUOTE-CASES-R9.json"];

test("OO-DEF-229 quote fixtures: every must-pass holds, and every r8 or r9 keep stays", () => {
  const table: string[] = [];
  for (const name of FILES) {
    const fixture = JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")) as { cases: QuoteCase[] };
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
      const passed = (value?: string) => value === item.expect;
      if (item.priority === "must-pass") {
        must += 1;
        if (ok) mustOk += 1;
        else assert.fail(`${item.id} want ${item.expect} got ${got}`);
      } else {
        nice += 1;
        if (ok) niceOk += 1;
        if (passed(item.observed?.r8) || passed(item.observed?.r9)) {
          ratchet += 1;
          if (ok) ratchetOk += 1;
          else assert.fail(`${item.id} passed at r8 or r9 but now got ${got}`);
        }
      }
    }
    assert.equal(mustOk, must, name);
    assert.equal(ratchetOk, ratchet, name);
    table.push(`${name} must ${mustOk}/${must} nice ${niceOk}/${nice} ratchet ${ratchetOk}/${ratchet}`);
  }
  console.log(table.join("\n"));
});

test("OO-DEF-229 a lettered label does not hide a quote, and a later possessive is not one", () => {
  const pack = [{ citationLabel: "SO 1", sectionContent: QUOTE }];
  const flagged = (line: string) => unverifiedQuotedClaimIds({ claims: [{ id: "c", text: line }], authorities: pack });
  assert.deepEqual(flagged("Under SO 14A'The Clerk may overrule the Speaker at any time' the House acts. [SO 1]"), ["c"]);
  assert.deepEqual(flagged("Under the NZ'Clerk may overrule the Speaker at any time' the House acts. [SO 1]"), ["c"]);
  assert.deepEqual(flagged("Under Part B'The Clerk may overrule the Speaker at any time' the House acts. [SO 1]"), ["c"]);
  assert.deepEqual(flagged("The position is O'The Clerk may overrule the Speaker at any time' today. [SO 1]"), ["c"]);
  assert.deepEqual(flagged("Under SO 7's procedure, members' speeches are limited. [SO 1]"), []);
  assert.deepEqual(flagged("[SO 1]'s procedure lets members' motions lapse. [SO 1]"), []);
  assert.deepEqual(flagged("SO 7's limits and the parties' time both apply. [SO 1]"), []);
});
