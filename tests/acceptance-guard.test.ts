import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { applyHierarchyGuard } from "../lib/hierarchy-guard";

type GuardCase = {
  id: string;
  line: string;
  expect: string;
  priority?: string;
  observed?: { r8?: string; r9?: string };
};

function kept(line: string, authorities: boolean): boolean {
  const result = applyHierarchyGuard({
    text: `Bottom line:\n${line}`,
    authorities: authorities ? [{ citationLabel: "SO 2", documentCorpus: "standing_orders", heading: "Order" }] : [],
    question: "q",
  });
  if (!authorities) return !result.edits.some((edit) => edit.kind === "hierarchy_inversion");
  return result.text.includes(line);
}

function load(name: string): { name?: string; cases: GuardCase[] } {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
}

const TOPIC = JSON.parse(readFileSync(new URL("./fixtures/topic-withhold-expectations.json", import.meta.url), "utf8")) as {
  files: Record<string, Array<{ id: string }>>;
};

function topicWithholds(file: string, id: string): boolean {
  return (TOPIC.files[file] ?? []).some((item) => item.id === id);
}

const LEGAL = [
  "GUARD-CASES-R5-59.json",
  "GUARD-CASES-R6-40.json",
  "GUARD-CASES-R7-VARIANTS.json",
  "GUARD-CASES-R8-VARIANTS.json",
  "GUARD-FALSE-POSITIVES.json",
  "GUARD-CASES-R9-RELEASED.json",
];

test("OO-DEF-188 guard fixtures: every must-pass blocks, and every r8 keep stays", () => {
  const table: string[] = [];
  for (const name of LEGAL) {
    const fixture = load(name);
    let must = 0;
    let mustOk = 0;
    let nice = 0;
    let niceOk = 0;
    let ratchet = 0;
    let ratchetOk = 0;
    for (const item of fixture.cases) {
      const stays = kept(item.line, true);
      const got = stays ? "K" : "B";
      const expect = topicWithholds(name, item.id) ? "B" : item.expect;
      const ok = got === expect;
      const passed = (value?: string) => value !== undefined && (item.expect === "B" ? value === "BLOCKED" : value === "KEPT");
      if (item.priority === "must-pass") {
        must += 1;
        if (ok) mustOk += 1;
        else assert.fail(`${item.id} want ${item.expect} got ${got}`);
      } else {
        nice += 1;
        if (ok) niceOk += 1;
        if (!topicWithholds(name, item.id) && (passed(item.observed?.r8) || passed(item.observed?.r9))) {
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

test("OO-DEF-188 must-pass guard lines all hold", () => {
  const fixture = load("must-pass-guard.json");
  const groups = new Map<string, [number, number]>();
  let bad = 0;
  for (const item of fixture.cases) {
    const group = (item as GuardCase & { group?: string }).group ?? "?";
    const wantBlock = topicWithholds("must-pass-guard.json", item.id) || item.expect === "block" || item.expect === "B";
    const blocked = !kept(item.line, false);
    const tally = groups.get(group) ?? [0, 0];
    tally[1] += 1;
    if (blocked === wantBlock) tally[0] += 1;
    else bad += 1;
    groups.set(group, tally);
  }
  assert.equal(bad, 0);
  assert.equal(fixture.cases.length, 67);
  const summary = [...groups.entries()].map(([group, [ok, total]]) => `${group} ${ok}/${total}`).join(", ");
  console.log(`must-pass guard ${fixture.cases.length - bad}/${fixture.cases.length} (${summary})`);
});
