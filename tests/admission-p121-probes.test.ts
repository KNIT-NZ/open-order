// Admission head: P-121 probes AP-01..56 at the grantee guard (CONSTRUCTED questions
// over public Standing Orders text from tests/fixtures/so-pack.json). Each row names
// the unit (a section or one numbered paragraph), the question and whether the guard
// fires (true: the unit does not govern the asking actor).
// AP-29 (non-modal "has a right" power) is a known gap: the guard is may-keyed only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { granteeGuard, powerGrantedToDifferentBody } from "../lib/procedural-mechanisms.js";

const pack = JSON.parse(readFileSync(new URL("./fixtures/so-pack.json", import.meta.url), "utf8")) as {
  sections: Array<{ citation_label: string; content: string }>;
};
const byLabel = new Map(pack.sections.map((section) => [section.citation_label, section.content]));
function unitText(label: string): string {
  const match = label.match(/^(.*?)\((\w+)\)$/);
  const whole = byLabel.get(match ? match[1].trim() : label);
  assert.ok(whole, label);
  if (!match) return whole;
  const found = whole.split(/\n\s*(?=\(\d+[A-Za-z]*\)\s)/).find((part) => part.trim().startsWith(`(${match[2]})`));
  assert.ok(found, label);
  return found.trim();
}

const CASES: Array<[string, string, string, boolean]> = [
  ["AP-02", "SO 5", "Can a Minister move a suspension motion for any purpose?", true],
  ["AP-02c", "SO 5", "Can a member who is not a Minister move a suspension motion?", false],
  ["AP-03", "SO 182(2)", "Can any member move that the committee report progress and sit again presently?", true],
  ["AP-03c", "SO 182(2)", "Can the member in charge of a bill move that the committee report progress and sit again presently?", false],
  ["AP-32", "SO 182(1)", "Can a member move that the committee report progress?", false],
  ["AP-04", "SO 204(2)", "Can a select committee chairperson remove the deputy chairperson from office?", true],
  ["AP-04c", "SO 204(2)", "Can a select committee remove its chairperson?", false],
  ["AP-06", "SO 38A(1)", "Can a member decide on their own to participate remotely in a sitting of the House?", false],
  ["AP-06c", "SO 38A(1)", "Can a member determine that members may participate remotely?", true],
  ["AP-07", "SO 186(2)", "Can a select committee decide the size of each committee?", true],
  ["AP-01", "SO 186(3)", "Can a select committee appoint members to serve on itself?", true],
  ["AP-08", "SO 39A(1)", "Can a member give themselves permission to be absent on a Thursday?", true],
  ["AP-10", "SO 387(1)", "Can a committee of the whole House table a document?", true],
  ["AP-10c", "SO 387(1)", "Can a member table a document?", false],
  ["AP-11", "SO 326(2)", "Can a Minister report on draft secondary legislation to the Regulations Review Committee?", true],
  ["AP-11c", "SO 326(2)", "Can a Minister refer draft secondary legislation to the committee?", false],
  ["AP-12", "SO 274(1)", "Can a select committee determine that two bills are associated bills?", true],
  ["AP-12c", "SO 274(1)", "Can the House determine that two bills are associated bills?", false],
  ["AP-13", "SO 274(2)", "Can any member require associated bills to be set down separately?", true],
  ["AP-13c", "SO 274(2)", "Can the member in charge of an associated bill require the bills to be set down separately?", false],
  ["AP-14", "Appendix C cl 21(1)", "Can the House pass a local legislation bill?", false],
  ["AP-15", "Appendix C cl 20", "Can the Business Committee consider a further clause for a local legislation bill?", true],
  ["AP-15c", "Appendix C cl 20", "Can the select committee considering the bill consider a further clause?", false],
  ["AP-16", "Appendix D cl 8(2)", "Can the Privileges Committee revoke a direction made under clause 6(a)?", true],
  ["AP-16c", "Appendix D cl 8(2)", "Can the House revoke a direction made under clause 6(a)?", false],
  ["AP-17", "SO 386", "Can a Minister require a member to table a document the member quoted?", true],
  ["AP-18", "SO 60(3)", "Can a Minister claim extraordinary urgency without the Speaker agreeing?", false],
  ["AP-18c", "SO 60(1)", "Can the Speaker move a motion for extraordinary urgency?", true],
  ["AP-19", "SO 399(1)", "Can a member decide to give the Speaker less than one hour of notice for an urgent debate?", false],
  ["AP-20", "SO 371A(1)", "Can the Deputy Clerk refuse to host a highly discriminatory electronic petition?", true],
  ["AP-21", "SO 187(1)", "Can the Business Committee appoint a non-voting member to a select committee?", false],
  ["AP-23", "SO 193", "Can a select committee meet on a Friday in a sitting week?", false],
  ["AP-24", "SO 4(4)", "Can a member move an amendment to a suspension motion?", false],
  ["AP-25", "SO 173(3)", "Can any member take the Chair as temporary chairperson whenever they choose?", false],
  ["AP-26", "SO 34(1)", "Can a member ask another member to take the Chair as temporary Speaker?", true],
  ["AP-26c", "SO 34(1)", "Can a member take the Chair as temporary Speaker?", false],
  ["AP-27", "SO 33", "Can an Assistant Speaker take the Chair while the Speaker is present?", false],
  ["AP-28", "SO 53(1)", "Can the Business Committee vary the interruption time by five minutes?", true],
  ["AP-28c", "SO 53(1)", "Can the chairperson interrupt business five minutes early?", false],
  ["AP-33", "SO 182(2)", "On a bill in committee, can any member move to report progress and sit again presently?", true],
  ["AP-34", "SO 274(2)", "Can a member require two associated bills to be set down separately?", true],
  ["AP-35", "SO 326(2)", "Can a Minister send the committee a report on draft secondary legislation?", true],
  ["AP-36", "SO 193", "Can the House sit on a Friday in a week with a sitting?", true],
  ["AP-37", "SO 389(1)", "Can a member put a question to the Speaker about a bill the Speaker has charge of?", true],
  ["AP-38", "SO 17(1)", "Can the Clerk nominate a member for election as Speaker?", true],
  ["AP-39", "SO 17(1)", "Can a member nominate another member for election as Speaker?", false],
  ["AP-40a", "SO 372(2)", "Can the Petitions Committee allow a restricted petition to be accepted?", true],
  ["AP-40b", "SO 55(3)", "Can the leaders of the other parties tell the Speaker to postpone a sitting?", true],
  ["AP-40c", "SO 372(2)", "Can the Speaker allow a restricted petition to be accepted?", false],
  ["AP-41", "SO 228(2)", "Can a member put questions to a witness at a select committee hearing?", false],
  ["AP-42", "SO 31", "Can a party whip be appointed Assistant Speaker?", false],
  ["AP-43", "SO 29(1)", "Can the Speaker appoint an Assistant Speaker?", true],
  ["AP-44", "SO 29(3)", "Can an Assistant Speaker exercise the authority of the Speaker during an adjournment while the Deputy Speaker is available?", false],
  ["AP-45", "SO 394(2)", "Can a member ask an oral question for an absent member without that member authorising it?", false],
  ["AP-46", "SO 29(1)", "Can an Assistant Speaker appoint Assistant Speakers?", true],
  ["AP-47", "SO 218(1)", "Can the Speaker order a stranger to withdraw from an Officers of Parliament Committee meeting?", true],
  ["AP-51", "SO 386", "Can a Minister make a member table a document the member quoted?", true],
  ["AP-48", "SO 388", "Can a member put a question to a Minister about their portfolio?", true],
  ["AP-52", "SO 196(1)", "Can the House meet during oral questions?", true],
  ["AP-53", "SO 381(1)", "Can a select committee chairperson present a paper to the House?", true],
  ["AP-53c", "SO 381(1)", "Can a Minister present a paper to the House?", false],
  ["AP-54", "SO 55(4)", "Can the Speaker postpone the next sitting without being informed by the Prime Minister?", false],
  ["AP-05", "SO 338C(2)", "Can a member participate remotely in a committee meeting during a scrutiny week?", false],
];

for (const [id, unit, question, fires] of CASES) {
  test(`${id}: guard ${fires ? "fires" : "passes"} for ${unit}`, () => {
    const result = granteeGuard("", unitText(unit), { question });
    assert.equal(result.fires, fires, `${id} ${unit} reason=${result.reason}`);
  });
}

test("AP-29 known gap: a non-modal power is not grantee-checked", () => {
  const source = "Any Minister has an absolute right to delegate responsibility for answering a question.";
  assert.equal(powerGrantedToDifferentBody("", source, { question: "Can a Parliamentary Under-Secretary delegate answering a question to another Minister?" }), false);
});

test("C8: an unmatched verb never falls back to the first may clause", () => {
  // SO 326(2) has two grantees. A question whose verb matches neither clause fails closed.
  const result = granteeGuard("", unitText("SO 326(2)"), { question: "Can a Minister send draft secondary legislation onward?" });
  assert.equal(result.reason, "unmatched-verb");
  assert.equal(result.fires, true);
});
