// Closed verb table, exact object, negation. Mocked, CONSTRUCTED text only.
import test from "node:test";
import assert from "node:assert/strict";
import { LISTED_VERB_FORMS, plannerVerbForms, quoteAttestsPlannerAct } from "../lib/ai/act-attestation";

const forms = (verb: string) => [...plannerVerbForms(verb)].sort();

test("exact generated forms for six verbs", () => {
  assert.deepEqual(forms("move"), ["move", "moved", "moves", "moving"]);
  assert.equal(plannerVerbForms("move").has("remove"), false);
  assert.deepEqual(forms("stop"), ["stop", "stopped", "stopping", "stops"]);
  assert.deepEqual(forms("suspend"), ["suspend", "suspended", "suspending", "suspends"]);
  assert.deepEqual(forms("name"), ["name", "named", "names", "naming"]);
  assert.deepEqual(forms("withdraw"), ["withdraw", "withdrawing", "withdrawn", "withdraws", "withdrew"]);
  assert.deepEqual(forms("regulate"), ["regulate", "regulated", "regulates", "regulating"]);
  assert.deepEqual(forms("confirm"), ["confirm", "confirmed", "confirming", "confirms"]);
  assert.deepEqual(forms("Move a motion"), []);
});

test("the closed table has 42 entries and no entry repeats its base", () => {
  assert.equal(Object.keys(LISTED_VERB_FORMS).length, 42);
  for (const [base, list] of Object.entries(LISTED_VERB_FORMS)) {
    assert.ok(list.length > 0, base);
    assert.ok(!list.includes(base), base);
  }
});

const Q = (quote: string, action: string) => quoteAttestsPlannerAct(quote, action);

test("positive controls: inflections of the planner verb with an exact object attest", () => {
  assert.equal(Q("A motion to suspend one or more Standing Orders may be moved without notice.", "move a motion to suspend Standing Orders without notice"), true);
  assert.equal(Q("A motion may be moved without notice.", "move a motion without notice"), true);
  assert.equal(Q("A motion may be moved with notice.", "move a motion with notice"), true);
  assert.equal(Q("The member stopped the clock.", "stop the clock"), true);
  assert.equal(Q("The order is confirmed by the House.", "confirm the order"), true);
  assert.equal(Q("Compliant returns may be lodged.", "lodge compliant returns"), true);
  assert.equal(Q("The House may suspend the sitting.", "suspend the sitting"), true);
  assert.equal(Q("The House may regulate the market.", "regulate the market"), true);
});

test("pair: without notice cannot attest with notice, and the reverse", () => {
  assert.equal(Q("A motion may be moved without notice.", "move a motion with notice"), false);
  assert.equal(Q("A motion may be moved with notice.", "move a motion without notice"), false);
  assert.equal(Q("A motion may be moved without prior notice.", "move a motion with prior notice"), false);
});

test("pair: not- negator (not compliant and not-compliant are not compliant)", () => {
  assert.equal(Q("Returns that are not compliant may be lodged.", "lodge compliant returns"), false);
  assert.equal(Q("Not-compliant returns may be lodged.", "lodge compliant returns"), false);
});

test("pair: non- negator (non-compliant is not compliant)", () => {
  assert.equal(Q("Non-compliant returns may be lodged.", "lodge compliant returns"), false);
  assert.equal(Q("Non compliant returns may be lodged.", "lodge compliant returns"), false);
});

test("pair: un- negator (unconfirmed is not confirmed)", () => {
  assert.equal(Q("The order is unconfirmed.", "confirm the order"), false);
  assert.equal(Q("An unconfirmed motion may be moved.", "move a confirmed motion"), false);
});

test("pair: re- prefix (remove is not move; resuspend is not suspend)", () => {
  assert.equal(Q("The member may remove the motion.", "move the motion"), false);
  assert.equal(Q("The House may resuspend the sitting.", "suspend the sitting"), false);
});

test("pair: de- prefix (deregulate is not regulate)", () => {
  assert.equal(Q("The House may deregulate the market.", "regulate the market"), false);
});

test("pair: the object is exact (noticed is not notice; no derivation)", () => {
  assert.equal(Q("The member was given the noticed time.", "give notice"), false);
  assert.equal(Q("A suspension of the sitting is permitted.", "suspend the sitting"), false);
});

test("no derivation on the verb: withdrawal is not withdraw and movement is not move", () => {
  assert.equal(Q("A withdrawal of the member is ordered.", "withdraw the member"), false);
  assert.equal(Q("The movement of the motion is noted.", "move the motion"), false);
  assert.equal(Q("The removal of the motion is noted.", "remove the motion"), false);
});

test("quote words are not stripped: a misspelt form does not attest the verb", () => {
  assert.equal(Q("The member stoped the clock.", "stop the clock"), false);
  assert.equal(Q("The member stopping the clock.", "stop the clock"), true);
});

test("pair: joined non negator (noncompliant is not compliant)", () => {
  assert.equal(Q("Noncompliant returns may be lodged.", "lodge compliant returns"), false);
});

test("the negation window is two words: without the notice is not with notice", () => {
  assert.equal(Q("A motion may be moved without the notice.", "move a motion with notice"), false);
  assert.equal(Q("A motion may be moved with the notice.", "move a motion with notice"), true);
});

test("pair: never negator (never compliant is not compliant)", () => {
  assert.equal(Q("Returns that are never compliant may be lodged.", "lodge compliant returns"), false);
});
