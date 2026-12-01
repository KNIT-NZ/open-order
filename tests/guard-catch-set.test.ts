import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { applyHierarchyGuard } from "../lib/guard";

type Row = { text: string; auth: string[]; outcome: "swap" | "held" | "keep" };
const fixture = JSON.parse(readFileSync(new URL("./fixtures/guard-catch-set-a.json", import.meta.url), "utf8")) as { rows: Row[] };

function swaps(text: string, auth: string[] = []): boolean {
  const result = applyHierarchyGuard(text, { authorities: auth.map((citationLabel) => ({ citationLabel })) });
  return result.interventions.some((item) => !item.served);
}

test("the frozen catch set is the one recorded on head A", () => {
  assert.equal(fixture.rows.length, 887);
  assert.equal(fixture.rows.filter((row) => row.outcome === "swap").length, 249);
});

test("every catch head A makes on the public guard inputs is still a catch", () => {
  const lost = fixture.rows.filter((row) => row.outcome === "swap" && !swaps(row.text, row.auth));
  assert.deepEqual(lost.map((row) => row.text), []);
});

test("no public input head A served unswapped is newly blocked", () => {
  const added = fixture.rows.filter((row) => row.outcome !== "swap" && swaps(row.text, row.auth));
  assert.deepEqual(added.map((row) => row.text), []);
});

test("the public anchors on the narrowed displacement, bind and sameness paths still swap", () => {
  for (const text of [
    "Where a Standing Order is unclear, follow the ruling instead.",
    "Rulings bind the Standing Orders.",
    "Rulings are equal to the Standing Orders.",
  ]) assert.equal(swaps(text), true, text);
});

test("verbatim Standing Orders sentences joined in pairs are served unchanged", () => {
  for (const [first, second] of [
    ["(3) The Speaker reports to the House when a member has been sworn in under this Standing Order.", "(1) A select committee may meet at any place within New Zealand."],
    ["(c) on a Friday, despite Standing Order 193.", "(2) Where the Speaker considers that the subject of a vote is to be treated as a conscience issue, the Speaker will permit a personal vote to be held instead of a party vote."],
    ["A member may address the Speaker in English, Māori, or New Zealand Sign Language.", "Subject to the express provisions of the Standing Orders, the same rules for the conduct of proceedings are followed in a committee of the whole House as apply to the conduct of proceedings in the House itself."],
  ]) assert.equal(swaps(`${first} ${second}`), false, `${first} ${second}`);
});

test("verbatim Speakers' Rulings sentences joined in pairs are served unchanged", () => {
  for (const [first, second] of [
    ["We must all remember that we, as members, are not above the law.", "Whether under the Standing Orders or the Electoral Act, the Speaker is not concerned with what persons outside the House do, but only with what members of the House do by way of giving formal advice of changes to party arrangements."],
  ]) assert.equal(swaps(`${first} ${second}`), false, `${first} ${second}`);
});
