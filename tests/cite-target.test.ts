// Cite target for actor-power questions: a selection change only.
// Every label here is synthetic and outside the corpus range (SO 990 to SO 997, some with a letter suffix, and SR 990/1 to SR 993/1).
// Bodies and questions are invented. No provider, database or network call is made.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  applyCiteTargetRule,
  citeTargetGuardStop,
  citeTargetLatePass,
  citeTargetStop,
  classifyCiteTarget,
  parseActorPowerQuestion,
  type ActorPowerAct,
  type CiteTargetUnit,
} from "../lib/ai/cite-target";
import { answerDraft, askRoute, authority } from "./answer-route-harness";

function unit(label: string, heading: string, content: string): CiteTargetUnit & ReturnType<typeof authority> {
  return { ...authority(label, `syn-${label}`), heading, sectionContent: content };
}

const SO990_1 = unit("SO 990(1)", "Pause motion", "Any member may move that the review panel pause its review. If agreed, the review resumes at the next meeting.");
const SO990_2 = unit("SO 990(2)", "Pause motion", "The sponsor of a measure may move that the review panel pause its review and resume it later at the same meeting.");
const SR990_1 = unit("SR 990/1", "Repeated pause motions", "Where the panel has rejected a motion to pause, no further pause motion is in order until the panel reaches a new clause.");
const SR990_2 = unit("SR 990/2", "Pause motions", "The sponsor of a measure may ask that the panel pause and resume later at the same meeting.");
const SO991_1 = unit("SO 991(1)", "Linked measures", "The Assembly or the Scheduling Board may decide that two or more measures are linked measures, before or after they are lodged, for any stage.");
const SO991_2 = unit("SO 991(2)", "Linked measures", "Linked measures at the same stage are debated together, but the sponsor of a linked measure may require it to be debated on its own.");
const SO992 = unit("SO 992", "Review panel scrutiny of measures", "In scrutinising a measure the review panel may decide whether to endorse it and may propose changes.");
const SO993_1 = unit("SO 993(1)", "Papers lodged with consent", "A member may lodge a paper with the consent of the Assembly or of the whole-chamber panel.");
const SO993_2 = unit("SO 993(2)", "Papers lodged with consent", "Once consent is given, the paper must be lodged within 3 sitting days.");
const SR993_1 = unit("SR 993/1", "Consent to lodge papers", "Consent to lodge is meant to bring material into debate that members could not otherwise see. Members should not seek consent to lodge papers the Assembly has already issued.");
const SO994 = unit("SO 994", "[Revoked] Closing a review", "");
const SO995 = unit("SO 995", "Closing a review", "The panel chair announces the close of each review.");
// Probe unit for STOP2: the asked verb with a different object.
const SO996 = unit("SO 996", "Adjourning a meeting", "Any member may move that the sitting be adjourned.");

const Q_RESUME = "Which member can move that the review panel pause and resume later at the same meeting?";
const Q_RESUME_SHORT = "Which member can move that the panel pause and resume later at the same meeting?";

const labels = (list: readonly CiteTargetUnit[]) => list.map((item) => item.citationLabel);

function run(question: string, pack: CiteTargetUnit[], options: { candidates?: CiteTargetUnit[]; allowSwapIn?: boolean } = {}) {
  return applyCiteTargetRule({ question, served: pack, candidates: options.candidates ?? pack, allowSwapIn: options.allowSwapIn });
}

function act(question: string): ActorPowerAct {
  const parsed = parseActorPowerQuestion(question);
  assert.ok(parsed, "an actor-power question");
  return parsed;
}

// Actor-power fixtures FX01 to FX12.

test("FX01 the resume-same-meeting form serves the sponsor paragraph and carries the plain form", () => {
  const result = run(Q_RESUME, [SO990_1, SO990_2, SR990_1]);
  assert.equal(result.applies, true);
  assert.equal(result.primaryId, SO990_2.sectionId);
  assert.deepEqual(labels(result.authorities), ["SO 990(1)", "SO 990(2)"]);
  assert.equal(labels(result.authorities).includes("SR 990/1"), false);
  assert.equal(result.label, "qualified");
  assert.deepEqual(result.monitor?.flags, { sibling_form: 1 });
});

test("FX02 the plain pause serves the any-member paragraph and carries the sponsor form", () => {
  const result = run("Can any member move a plain pause of the review?", [SO990_1, SO990_2, SR990_1]);
  assert.equal(result.primaryId, SO990_1.sectionId);
  assert.deepEqual(labels(result.authorities), ["SO 990(1)", "SO 990(2)"]);
  assert.equal(result.label, "qualified");
  assert.deepEqual(result.monitor?.flags, { sibling_form: 1 });
});

test("FX03 who decides on linking serves the allocating paragraph, not the different may-decide grant", () => {
  const result = run("Who decides that two measures are linked?", [SO991_1, SO991_2, SO992]);
  assert.deepEqual(labels(result.authorities), ["SO 991(1)"]);
  assert.equal(result.label, "qualified");
  assert.deepEqual(result.monitor?.flags, { condition_in_unit: 1 });
  assert.equal(classifyCiteTarget(SO992, act("Who decides that two measures are linked?")).class, "different_aspect");
});

test("FX04 a named body that is not a grantee is served the allocating paragraph and labelled partial", () => {
  const result = run("Can the review panel decide that measures are linked?", [SO991_1, SO992]);
  assert.deepEqual(labels(result.authorities), ["SO 991(1)"]);
  assert.equal(result.label, "partial");
  assert.deepEqual(result.monitor?.flags, { non_grantee: 1, condition_in_unit: 1 });
});

test("FX05 lodging with consent serves the member grant; the unserved time limit labels it partial", () => {
  const result = run("Who may lodge a paper with consent while the whole-chamber panel is sitting?", [SO993_1, SO993_2, SR993_1]);
  assert.deepEqual(labels(result.authorities), ["SO 993(1)"]);
  assert.equal(result.label, "partial");
  assert.deepEqual(result.monitor?.flags, { consent_split: 1, sibling_condition: 1 });
});

test("FX06 the consenting panel does not lodge: member grant served, non-grantee partial", () => {
  const result = run("Does the whole-chamber panel lodge the paper itself?", [SO993_1, SR993_1]);
  assert.deepEqual(labels(result.authorities), ["SO 993(1)"]);
  assert.equal(result.label, "partial");
  assert.deepEqual(result.monitor?.flags, { non_grantee: 1, consent_split: 1 });
});

test("FX07 a paragraph-level grant is served in full without its sibling", () => {
  const result = run("Who may require a linked measure to be debated on its own?", [SO991_1, SO991_2]);
  assert.deepEqual(labels(result.authorities), ["SO 991(2)"]);
  assert.equal(result.label, "full");
  assert.deepEqual(result.monitor?.flags, {});
});

test("FX08 without the plain form the sponsor paragraph is served in full and the repeat bar is demoted", () => {
  const result = run(Q_RESUME_SHORT, [SO990_2, SR990_2, SR990_1]);
  assert.deepEqual(labels(result.authorities), ["SO 990(2)"]);
  assert.equal(result.label, "full");
  assert.deepEqual(result.monitor?.demoted, { "SR 990/1": 1 });
});

test("FX09 moves, moving and moved give the same serve as move", () => {
  const forms = [
    Q_RESUME,
    "Which member moves that the review panel pause and resume later at the same meeting?",
    "Which member is moving that the review panel pause and resume later at the same meeting?",
    "Which member moved that the review panel pause and resume later at the same meeting?",
  ];
  const results = forms.map((question) => run(question, [SO990_1, SO990_2, SR990_1]));
  for (const result of results) {
    assert.deepEqual(labels(result.authorities), ["SO 990(1)", "SO 990(2)"]);
    assert.equal(result.primaryId, SO990_2.sectionId);
    assert.equal(result.label, "qualified");
  }
});

test("FX10 only the repeat bar retrieved: withheld, no fallback", () => {
  const result = run(Q_RESUME, [SR990_1]);
  assert.deepEqual(result.authorities, []);
  assert.equal(result.label, "withheld");
  assert.equal(result.monitor?.withheldNoConferring, 1);
});

test("FX11 a revoked unit and a different act: withheld", () => {
  const result = run("Who may close a review?", [SO994, SO990_1]);
  assert.deepEqual(result.authorities, []);
  assert.equal(result.label, "withheld");
});

test("FX12 boundary probe: an announcing duty is not a may-grant, so the item is withheld", () => {
  const result = run("Who may close a review?", [SO994, SO995]);
  assert.deepEqual(result.authorities, []);
  assert.equal(result.label, "withheld");
  assert.equal(classifyCiteTarget(SO995, act("Who may close a review?")).class, "other");
});

// Negative fixtures FX13 to FX16: not actor-power questions, so the rule leaves them untouched.

for (const [id, question, pack] of [
  ["FX13", "After the panel rejects a pause motion, can another be moved straight away on the same clause?", [SO990_1, SR990_1]],
  ["FX14", "What may the review panel propose when it scrutinises a measure?", [SO991_1, SO992]],
  ["FX15", "Which papers should members not seek consent to lodge?", [SO993_1, SR993_1]],
  ["FX16", "What happens to linked measures at the same stage?", [SO991_1, SO991_2]],
] as const) {
  test(`${id} not an actor-power question: the serve is unchanged and no monitor is recorded`, () => {
    assert.equal(parseActorPowerQuestion(question), null);
    const result = run(question, [...pack]);
    assert.equal(result.applies, false);
    assert.deepEqual(labels(result.authorities), labels(pack));
    assert.equal(result.monitor, null);
  });
}

test("repetition and timing questions are not actor-power questions even in a who or whether form", () => {
  assert.equal(parseActorPowerQuestion("Can a member move a second pause motion straight away?"), null);
  assert.equal(parseActorPowerQuestion("Who may move a pause motion again on the same clause?"), null);
  assert.equal(parseActorPowerQuestion("Who may move a pause motion?")?.verbStem, "mov");
});

test("paragraph-level classification inside one numbered unit picks the paragraph that matches the asked form", () => {
  const whole = unit("SO 990", "Pause motion", `(1) ${SO990_1.sectionContent}\n\n(2) ${SO990_2.sectionContent}`);
  assert.equal(classifyCiteTarget(whole, act(Q_RESUME)).paragraph, "SO 990(2)");
  assert.equal(classifyCiteTarget(whole, act("Can any member move a plain pause of the review?")).paragraph, "SO 990(1)");
  const result = run(Q_RESUME, [whole, SR990_1]);
  assert.deepEqual(labels(result.authorities), ["SO 990"]);
  assert.equal(result.label, "qualified");
  assert.deepEqual(result.monitor?.changed, { before: ["SO 990", "SR 990/1"], after: ["SO 990"], paragraph: "SO 990(2)" });
});

test("literal 2.3(4): a served item with no demoted or revoked unit keeps its conferring units and drops the others", () => {
  const result = run(Q_RESUME, [SO990_1, SO990_2, SO995]);
  assert.equal(result.applies, true);
  assert.deepEqual(labels(result.authorities), ["SO 990(1)", "SO 990(2)"]);
  assert.equal(result.monitor?.acted, 1);
  assert.equal(result.monitor?.servedConferring, 1);
  assert.deepEqual(result.monitor?.mon5, { trimmed_to_conferring: { "SO 995": 1 } });
  const none = run(Q_RESUME, [SO995]);
  assert.deepEqual(none.authorities, []);
  assert.equal(none.label, "withheld");
  assert.deepEqual(none.monitor?.mon5, { no_conferring: { "SO 995": 1 } });
});

// STOP guards. Each one is driven to fire; every hit withholds.

test("STOP1 a different-aspect unit about to be served, as primary or as co-authority, fires", () => {
  const a = act(Q_RESUME);
  const pack = [SO990_1, SO990_2, SR990_1];
  assert.equal(citeTargetStop({ act: a, before: pack, candidates: pack, after: [SR990_1] }), "stop1_different_aspect");
  assert.equal(citeTargetStop({ act: a, before: pack, candidates: pack, after: [SO990_2, SR990_1] }), "stop1_different_aspect");
  assert.equal(citeTargetStop({ act: a, before: pack, candidates: pack, after: [SO990_2, SO990_1] }), null);
});

test("STOP2 a selected clause with the asked verb but not its object fires", () => {
  const a = act(Q_RESUME);
  assert.equal(classifyCiteTarget(SO996, a).reason, "verb_without_object");
  assert.equal(citeTargetStop({ act: a, before: [SO996], candidates: [SO996], after: [SO996] }), "stop2_verb_without_object");
  const result = run(Q_RESUME, [SO996, SR990_1]);
  assert.deepEqual(result.authorities, []);
});

test("STOP3 a unit outside the retrieved candidate set fires", () => {
  const a = act(Q_RESUME);
  assert.equal(citeTargetStop({ act: a, before: [SR990_1], candidates: [SR990_1], after: [SO990_2] }), "stop3_outside_candidates");
});

test("STOP4 a withhold by the existing withhold-only guard is never turned into a serve", () => {
  const keep = (item: CiteTargetUnit) => item.sectionId === SO990_1.sectionId;
  assert.equal(citeTargetGuardStop({ before: [SR990_1], guardedAfter: [SO990_2], keep: () => true }), null);
  assert.equal(citeTargetGuardStop({ before: [SR990_1, SO990_2], guardedAfter: [SO990_2], keep }), "stop4_guard_withhold");
  assert.equal(citeTargetGuardStop({ before: [SO990_1, SR990_1], guardedAfter: [SO990_1], keep }), null);
  assert.equal(citeTargetGuardStop({ before: [SR990_1], guardedAfter: [], keep }), null);
});

test("STOP6 a revoked unit selected as primary or co-authority fires", () => {
  const a = act("Who may close a review?");
  assert.equal(citeTargetStop({ act: a, before: [SO994], candidates: [SO994], after: [SO994] }), "stop6_revoked");
  const b = act(Q_RESUME);
  assert.equal(citeTargetStop({ act: b, before: [SO990_2, SO994], candidates: [SO990_2, SO994], after: [SO990_2, SO994] }), "stop6_revoked");
});

test("STOP7 a pre-change non-serve never becomes a serve", () => {
  const a = act(Q_RESUME);
  assert.equal(citeTargetStop({ act: a, before: [], candidates: [SO990_2], after: [SO990_2] }), "stop7_non_serve");
  const result = applyCiteTargetRule({ question: Q_RESUME, served: [], candidates: [SO990_2, SR990_1] });
  assert.deepEqual(result.authorities, []);
  assert.equal(result.applies, false);
  assert.equal(result.monitor?.notServedBefore, 1);
});

// Co-serve: only from the same candidate set, only a conferring unit, only beside a conferring primary.

test("co-serve from a different candidate set fires and the rule never co-serves outside the set", () => {
  const a = act(Q_RESUME);
  const candidates = [SO990_2, SR990_1];
  assert.equal(citeTargetStop({ act: a, before: candidates, candidates, after: [SO990_2, SO990_1] }), "coserve_outside_candidates");
  const result = applyCiteTargetRule({ question: Q_RESUME, served: [SO990_2, SO990_1, SR990_1], candidates });
  assert.deepEqual(labels(result.authorities), ["SO 990(2)"]);
});

test("co-serve of a non-conferring unit fires", () => {
  const a = act(Q_RESUME_SHORT);
  const pack = [SO990_2, SR990_2, SO995];
  assert.equal(classifyCiteTarget(SR990_2, a).class, "other");
  assert.equal(citeTargetStop({ act: a, before: pack, candidates: pack, after: [SO990_2, SR990_2] }), "coserve_not_conferring");
  assert.equal(citeTargetStop({ act: a, before: pack, candidates: pack, after: [SO990_2, SO995] }), "coserve_not_conferring");
});

test("a non-conferring primary fires even beside a conferring co-serve", () => {
  const a = act(Q_RESUME_SHORT);
  const pack = [SR990_2, SO990_2];
  assert.equal(citeTargetStop({ act: a, before: pack, candidates: pack, after: [SR990_2, SO990_2], primaryId: SR990_2.sectionId }), "primary_not_conferring");
  assert.equal(citeTargetStop({ act: a, before: pack, candidates: pack, after: [SO990_2] }), null);
});

test("swap-in comes only from the code-admitted candidate set, and never on an outage serve", () => {
  const candidates = [SR990_1, SO990_2];
  const swapped = applyCiteTargetRule({ question: Q_RESUME, served: [SR990_1], candidates });
  assert.deepEqual(labels(swapped.authorities), ["SO 990(2)"]);
  assert.deepEqual(swapped.monitor?.added, ["SO 990(2)"]);
  const kept = applyCiteTargetRule({ question: Q_RESUME, served: [SR990_1], candidates, allowSwapIn: false });
  assert.deepEqual(kept.authorities, []);
});

// Monitors: counts, codes and unit labels only.

test("MON1 to MON4 record counts, codes and labels only", () => {
  const served = run(Q_RESUME, [SO990_1, SO990_2, SR990_1]);
  assert.deepEqual(served.monitor, {
    actorPower: 1, acted: 1, servedConferring: 1, withheldNoConferring: 0, notServedBefore: 0,
    demoted: { "SR 990/1": 1 },
    changed: { before: ["SO 990(1)", "SO 990(2)", "SR 990/1"], after: ["SO 990(1)", "SO 990(2)"], paragraph: "SO 990(2)" },
    coServed: 1, added: [], flags: { sibling_form: 1 }, stop: null,
    mon5: { trimmed_to_conferring: { "SR 990/1": 1 } },
  });
  const withheld = run(Q_RESUME, [SR990_1]);
  assert.equal(withheld.monitor?.servedConferring, 0);
  assert.equal(withheld.monitor?.withheldNoConferring, 1);
  assert.deepEqual(withheld.monitor?.changed, { before: ["SR 990/1"], after: [], paragraph: null });
  assert.deepEqual(withheld.monitor?.mon5, { no_conferring: { "SR 990/1": 1 } });
  for (const monitor of [served.monitor, withheld.monitor]) {
    const text = JSON.stringify(monitor);
    for (const word of ["which", "resume", "meeting", "sponsor", "panel"]) assert.equal(text.toLowerCase().includes(word), false, word);
  }
});

// Route: the rule runs before the withhold-only guard and its monitors reach the trace.

const DRAFT = answerDraft([["Bottom line", ["The sponsor of a measure may move that the review panel pause its review and resume it later at the same meeting [SO 990(2)]."]]]);

test("route: a demoted unit is not served, the conferring units are, and the monitor is in the trace", async () => {
  const result = await askRoute({ question: Q_RESUME, draft: DRAFT, authorities: [SO990_1, SO990_2, SR990_1] });
  const { done } = result;
  assert.equal(done.fallbackCode ?? "none", "none");
  const listed = ((done.authorities ?? []) as Array<{ citationLabel: string }>).map((item) => item.citationLabel);
  assert.deepEqual(listed, ["SO 990(2)"]);
  assert.equal(done.answerState, "supported");
  // The full monitor stays in server memory; the browser trace keeps the demoted entry with its label null.
  const trace = { citeTarget: result.serverCiteTarget ?? undefined } as { citeTarget?: Record<string, unknown> };
  const browser = (done.trace as { citeTarget?: Record<string, unknown> }).citeTarget;
  assert.deepEqual(browser?.demoted, [[null, 1]]);
  assert.equal(JSON.stringify(browser).includes("SR 990/1"), false);
  assert.equal(trace.citeTarget?.acted, 1);
  assert.equal(trace.citeTarget?.servedConferring, 1);
  assert.deepEqual(trace.citeTarget?.demoted, { "SR 990/1": 1 });
});

test("route: with no conferring unit retrieved the item is withheld, never served from the repeat bar", async () => {
  const { done } = await askRoute({ question: Q_RESUME, draft: DRAFT, authorities: [SR990_1] });
  assert.equal(done.fallbackCode, "no_authority_selected");
  assert.deepEqual(done.authorities ?? [], []);
  const trace = done.trace as { citeTarget?: Record<string, unknown> };
  assert.equal(trace.citeTarget?.withheldNoConferring, 1);
});

test("route: a non-grantee serve is labelled partial through the existing flag", async () => {
  const draft = answerDraft([["Bottom line", ["The Assembly or the Scheduling Board may decide that two or more measures are linked measures [SO 991(1)]."]]]);
  const { done } = await askRoute({ question: "Can the review panel decide that measures are linked?", draft, authorities: [SO991_1, SO992] });
  assert.equal(done.fallbackCode ?? "none", "none");
  assert.equal(done.answerState, "partial");
});

test("route: a question that is not actor-power keeps its serve and records no monitor", async () => {
  const { done } = await askRoute({
    question: "After the panel rejects a pause motion, can another be moved straight away on the same clause?",
    draft: DRAFT, authorities: [SO990_1, SR990_1],
  });
  const trace = done.trace as { citeTarget?: unknown };
  assert.equal("citeTarget" in trace, false);
});

test("STOP5 no visible string or state marker changes: rule output matches the pre-change route byte for byte", async () => {
  const visible = (done: Record<string, unknown>) => JSON.stringify({
    answerText: done.answerText, statusLine: done.statusLine, answerState: done.answerState,
    fallbackCode: done.fallbackCode, authorities: done.authorities, partial: done.partial,
  });
  const ruled = await askRoute({ question: Q_RESUME, draft: DRAFT, authorities: [SO990_1, SO990_2, SR990_1] });
  const plain = await askRoute({ question: Q_RESUME, draft: DRAFT, authorities: [SO990_1, SO990_2, SR990_1], selected: [SO990_1, SO990_2] });
  assert.equal(visible(ruled.done), visible(plain.done));
  const withheld = await askRoute({ question: Q_RESUME, draft: DRAFT, authorities: [SR990_1] });
  const empty = await askRoute({ question: Q_RESUME, draft: DRAFT, authorities: [SR990_1], selected: [] });
  assert.equal(visible(withheld.done), visible(empty.done));
  // The rule module holds no prose: every string literal is a code, a pattern piece or a label template.
  const raw = readFileSync(new URL("../lib/ai/cite-target.ts", import.meta.url), "utf8");
  // Its one import is the closed object-equivalents fixture file.
  assert.deepEqual([...raw.matchAll(/^import .* from "([^"]+)";$/gm)].map((match) => match[1]), ["./fixtures/cite-target-object-equivalents.json"]);
  const source = raw.replace(/^import .*$/gm, "")
    .replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const literals = [...source.matchAll(/"([^"\\]*(?:\\.[^"\\]*)*)"/g)].map((match) => match[1]);
  for (const literal of literals) assert.match(literal, /^[a-z0-9_]*$|^[\\(?:|)\[\]^$.,;\s{}a-z0-9+*-]*$/, literal);
});

test("no real unit label or matter literal in the rule module", () => {
  const source = readFileSync(new URL("../lib/ai/cite-target.ts", import.meta.url), "utf8");
  assert.equal(/\b(?:SO|SR)\s*\d/.test(source), false);
  const deny = JSON.parse(readFileSync(new URL("./cite-target-matter-literals.fixture.json", import.meta.url), "utf8")) as { phrases: string[] };
  assert.ok(deny.phrases.length > 0);
  for (const phrase of deny.phrases) {
    assert.equal(source.toLowerCase().includes(phrase), false, phrase);
  }
});

// C7 (M2(a)): object equivalents come only from the closed fixture list, each entry pinned here.
const SO997_LEAVE = unit("SO 997", "Absence from the assembly", "A convener may grant a delegate permission to be away from the Assembly.");
const PINNED_EQUIVALENTS: Record<string, { unit: CiteTargetUnit; question: string }> = {
  leave: { unit: SO997_LEAVE, question: "May a convener grant leave?" },
};

test("C7 every object equivalent in the closed fixture list is pinned by a synthetic fixture", () => {
  const fixture = JSON.parse(readFileSync(new URL("../lib/ai/fixtures/cite-target-object-equivalents.json", import.meta.url), "utf8")) as {
    entries: Array<{ object: string; equivalents: string[] }>;
  };
  assert.deepEqual(fixture.entries.map((entry) => entry.object).sort(), Object.keys(PINNED_EQUIVALENTS).sort());
  for (const entry of fixture.entries) {
    const pin = PINNED_EQUIVALENTS[entry.object];
    const reading = classifyCiteTarget(pin.unit, act(pin.question));
    assert.equal(reading.class, "conferring", entry.object);
    assert.equal(reading.reason, "grant", entry.object);
  }
});

test("C7 a pinned equivalent covers only its own object: no open-ended synonym or stem expansion", () => {
  assert.equal(classifyCiteTarget(SO997_LEAVE, act("May a convener grant consent?")).class, "other");
  assert.equal(classifyCiteTarget(SO997_LEAVE, act("May a convener grant an exemption?")).class, "other");
  // A word that only shares a prefix with the asked object is not an equivalent.
  const lease = unit("SO 996A", "Hall hire", "A convener may grant a delegate a lease of the meeting hall.");
  assert.equal(classifyCiteTarget(lease, act("May a convener grant leave?")).class, "other");
  const result = run("May a convener grant leave?", [SO997_LEAVE, SO995]);
  assert.deepEqual(labels(result.authorities), ["SO 997"]);
});

// C7 (M2(b)): a passive that names its actor confers on that actor; one without an actor does not.
const SO991A_PASSIVE = unit("SO 991A", "Pause motion", "A pause motion may be moved by the sponsor of a measure at any meeting.");
const SO992A_PASSIVE_NO_ACTOR = unit("SO 992A", "Absence from the assembly", "A delegate may be granted leave.");

test("C7 a passive grant with a named actor is CONFERRING on that actor", () => {
  const reading = classifyCiteTarget(SO991A_PASSIVE, act("Who may move a pause motion?"));
  assert.equal(reading.class, "conferring");
  assert.equal(reading.granteeMatch, true);
  assert.equal(classifyCiteTarget(SO991A_PASSIVE, act("Can the sponsor move a pause motion?")).granteeMatch, true);
  const other = run("Can any member move a pause motion?", [SO991A_PASSIVE]);
  assert.deepEqual(labels(other.authorities), ["SO 991A"]);
  assert.equal(other.monitor?.flags.non_grantee, 1);
});

test("C7 a passive with no named actor confers nothing, and dropping it labels the answer partial", () => {
  const reading = classifyCiteTarget(SO992A_PASSIVE_NO_ACTOR, act("May a convener grant leave?"));
  assert.equal(reading.class, "other");
  assert.equal(reading.reason, "passive_no_actor");
  const result = run("May a convener grant leave?", [SO997_LEAVE, SO992A_PASSIVE_NO_ACTOR]);
  assert.deepEqual(labels(result.authorities), ["SO 997"]);
  assert.equal(result.label, "partial");
  assert.equal(result.monitor?.flags.dropped_qualification, 1);
  assert.deepEqual(result.monitor?.mon5, { trimmed_to_conferring: { "SO 992A": 1 } });
});

test("C7 a duty clause is still not a grant: FX12 stays withheld", () => {
  const result = run("Who may close a review?", [SO994, SO995]);
  assert.deepEqual(result.authorities, []);
  assert.equal(result.label, "withheld");
});

// C10-R: paragraph markers count only at the start of a line (S2), upper-case suffixes are markers (S1),
// and a pinpoint into a unit that does not split cleanly is never CONFERRING.
const PAUSE_PLAIN = "Any member may move that the panel pause its review.";
const PAUSE_SAME = "The sponsor of a measure may move that the panel pause and resume later at the same meeting.";

test("C10-R (i) an inline paragraph reference does not split the unit", () => {
  const whole = unit("SO 994A", "Pause motion", `(1) Subject to paragraph (2) and SO 995A, ${PAUSE_PLAIN.charAt(0).toLowerCase()}${PAUSE_PLAIN.slice(1)}\n(2) ${PAUSE_SAME}`);
  assert.equal(classifyCiteTarget(whole, act(Q_RESUME_SHORT)).paragraph, "SO 994A(2)");
  assert.equal(classifyCiteTarget(whole, act("Can any member move that the panel pause its review?")).paragraph, "SO 994A(1)");
  const result = run(Q_RESUME_SHORT, [whole]);
  assert.deepEqual(result.monitor?.flags, { sibling_form: 1 });
});

test("C10-R (ii) a grant in paragraph (2) does not make a pinpoint to paragraph (1) CONFERRING", () => {
  const content = `(1) The panel chair keeps the list of pause motions.\n(2) ${PAUSE_SAME}`;
  assert.equal(classifyCiteTarget(unit("SO 994B(1)", "Pause motion", content), act(Q_RESUME_SHORT)).class, "other");
  assert.equal(classifyCiteTarget(unit("SO 994B(2)", "Pause motion", content), act(Q_RESUME_SHORT)).class, "conferring");
  assert.deepEqual(run(Q_RESUME_SHORT, [unit("SO 994B(1)", "Pause motion", content)]).authorities, []);
});

test("C10-R (iii) a pinpoint into a unit that cannot be split cleanly is not CONFERRING (old heading-first shape)", () => {
  const headingFirst = `998 Pause motion\n(1) ${PAUSE_PLAIN}\n(2) ${PAUSE_SAME}`;
  const pinpoint = classifyCiteTarget(unit("SO 994C(2)", "Pause motion", headingFirst), act(Q_RESUME_SHORT));
  assert.equal(pinpoint.class, "other");
  assert.equal(pinpoint.reason, "unclean_split");
  const repeated = `(1) ${PAUSE_PLAIN}\n(1) ${PAUSE_SAME}`;
  assert.equal(classifyCiteTarget(unit("SO 994D(1)", "Pause motion", repeated), act(Q_RESUME_SHORT)).reason, "unclean_split");
  // The old shape with a bare label is read as one unit and still fails closed on a pinpoint.
  assert.equal(classifyCiteTarget(unit("SO 994C", "Pause motion", headingFirst), act(Q_RESUME_SHORT)).paragraph, "SO 994C");
});

test("C10-R S1 an upper-case suffix marker such as (1AA) opens its own paragraph", () => {
  const whole = unit("SO 994E", "Pause motion", `(1) ${PAUSE_PLAIN}\n(1AA) ${PAUSE_SAME}`);
  assert.equal(classifyCiteTarget(whole, act(Q_RESUME_SHORT)).paragraph, "SO 994E(1AA)");
  assert.equal(classifyCiteTarget(unit("SO 994E(1AA)", "Pause motion", whole.sectionContent ?? ""), act(Q_RESUME_SHORT)).class, "conferring");
});

// MON5 and 2.3(9).

test("MON5 counts withheld units by reason and unit label", () => {
  assert.deepEqual(run(Q_RESUME, [SO996]).monitor?.mon5, { verb_without_object: { "SO 996": 1 } });
  assert.deepEqual(run(Q_RESUME, [SR990_1, SO995]).monitor?.mon5, { no_conferring: { "SR 990/1": 1, "SO 995": 1 } });
  const text = JSON.stringify(run(Q_RESUME, [SO990_2, SO995]).monitor?.mon5);
  for (const word of ["which", "resume", "meeting", "sponsor", "panel"]) assert.equal(text.toLowerCase().includes(word), false, word);
});

test("2.3(9) a late non-CONFERRING unit is dropped and the item kept", () => {
  const a = act(Q_RESUME);
  const late = citeTargetLatePass({ act: a, before: [SO990_2, SR990_1], ruled: [SO990_2], candidates: [SO990_2, SR990_1, SO995], after: [SO990_2, SO995], primaryId: SO990_2.sectionId });
  assert.deepEqual(labels(late.authorities), ["SO 990(2)"]);
  assert.deepEqual(labels(late.dropped), ["SO 995"]);
  assert.equal(late.stop, null);
  assert.equal(late.partial, false);
});

test("2.3(9) a late CONFERRING unit stays as co-authority; a late unit that speaks of the act sets partial", () => {
  const a = act(Q_RESUME);
  const both = citeTargetLatePass({ act: a, before: [SO990_2], ruled: [SO990_2], candidates: [SO990_2, SO990_1], after: [SO990_2, SO990_1], primaryId: SO990_2.sectionId });
  assert.deepEqual(labels(both.authorities), ["SO 990(2)", "SO 990(1)"]);
  const b = act("May a convener grant leave?");
  const qualified = citeTargetLatePass({ act: b, before: [SO997_LEAVE], ruled: [SO997_LEAVE], candidates: [SO997_LEAVE, SO992A_PASSIVE_NO_ACTOR], after: [SO997_LEAVE, SO992A_PASSIVE_NO_ACTOR], primaryId: SO997_LEAVE.sectionId });
  assert.deepEqual(labels(qualified.authorities), ["SO 997"]);
  assert.equal(qualified.partial, true);
});

test("2.3(9) the late pass withholds only when the primary or a CONFERRING unit fails a STOP guard", () => {
  const a = act(Q_RESUME);
  const outside = citeTargetLatePass({ act: a, before: [SO990_2], ruled: [SO990_2], candidates: [SR990_1], after: [SO990_2, SO995], primaryId: SO990_2.sectionId });
  assert.deepEqual(outside.authorities, []);
  assert.equal(outside.stop, "stop3_outside_candidates");
  const gone = citeTargetLatePass({ act: a, before: [SO990_2], ruled: [SO990_2], candidates: [SO990_2, SO995], after: [SO995], primaryId: SO990_2.sectionId });
  assert.deepEqual(gone.authorities, []);
  assert.deepEqual(labels(gone.dropped), ["SO 995"]);
});

// L3: tie-breaks and the not-actor-power list.

const SO997A_ANY = unit("SO 997A", "Pause motion", "Any member may move that the panel pause its review.");
const SO990A_SPONSOR = unit("SO 990A", "Pause motion", "The sponsor may move that the panel pause its review.");

test("L3 c09 the grantee tie-break prefers the paragraph granted to the named actor", () => {
  const result = run("Can the sponsor move that the panel pause its review?", [SO997A_ANY, SO990A_SPONSOR]);
  assert.equal(result.primaryId, SO990A_SPONSOR.sectionId);
  assert.equal(result.monitor?.flags.non_grantee, undefined);
});

test("L3 c10 the served-unit tie-break keeps an equal served unit rather than swapping one in", () => {
  const result = applyCiteTargetRule({
    question: "Who may move that the panel pause its review?",
    served: [SO990A_SPONSOR, SR990_1], candidates: [SO997A_ANY, SO990A_SPONSOR, SR990_1],
  });
  assert.equal(result.primaryId, SO990A_SPONSOR.sectionId);
  assert.deepEqual(result.monitor?.added, []);
});

test("L3 c16 a purpose question is not an actor-power question", () => {
  assert.equal(parseActorPowerQuestion("Who may state the purpose of a pause motion?"), null);
});
