// Site 3 outside span on an unguarded named-may unit. Synthetic SO 9090–SO 9099 only.
// Offline: no network and no model call. The selector is default-off.
import assert from "node:assert/strict";
import test from "node:test";
import {
  checkHolder,
  producerView,
  verifyClaimSupport,
  witnessCandidates,
  type VerifierUnit,
  type WitnessSpan,
} from "../lib/ai/claim-support-verifier";
import {
  GOVERNING_CHECK_ENV,
  GOVERNING_CHECK_V2_ENV,
  SITE3_UNGUARDED_SPAN_ENV,
  buildGranteeAttestationBundle,
  site3UnguardedSpanEnabled,
  spanWithinAttestedClause,
  verifyV1AttestationForUnit,
  type GranteeAttestationBundle,
} from "../lib/ai/governing-check";
import { createHybridAdmissionGuards } from "../lib/ai/hybrid-retrieval-guards";
import { HYBRID_RETRIEVAL_PARAMS } from "../lib/ai/hybrid-retrieval";
import { granteeGuard } from "../lib/procedural-mechanisms.js";
import type { ProceduralSearchResult } from "../lib/procedural-search";

const V1 = GOVERNING_CHECK_ENV;
const V2 = GOVERNING_CHECK_V2_ENV;
const SPAN = SITE3_UNGUARDED_SPAN_ENV;

type Item = {
  id: string;
  key: string;
  order: string;
  question: string;
  actor: string;
  verb: string;
  attested: string;
  content: string;
};

const HEADING = "House sittings — Notices";
const PATH = ["Chapter 9", "House sittings"];

function withFlags(v1: string | undefined, v2: string | undefined, span: string | undefined, run: () => void): void {
  const previous = { v1: process.env[V1], v2: process.env[V2], span: process.env[SPAN] };
  const set = (name: string, value: string | undefined) => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  };
  set(V1, v1);
  set(V2, v2);
  set(SPAN, span);
  try {
    run();
  } finally {
    set(V1, previous.v1);
    set(V2, previous.v2);
    set(SPAN, previous.span);
  }
}

function item(partial: Item): Item {
  return partial;
}

const DIFF_QUAL = item({
  id: "diff-qual",
  key: "so-9095",
  order: "SO 9095",
  question: "Can a member withdraw a notice of motion?",
  actor: "member",
  verb: "withdraw",
  attested: "A member may withdraw a notice of motion before it is called.",
  content: [
    "(2) A member may withdraw a notice of motion before it is called.",
    "(3) A member may withdraw a notice of motion after the debate has opened.",
  ].join("\n"),
});

const NO_QUAL = item({
  id: "no-qual",
  key: "so-9096",
  order: "SO 9096",
  question: "Can a member table a written correction to the order paper?",
  actor: "member",
  verb: "table",
  attested: "A member may table a written correction to the order paper if the correction is lodged before noon.",
  content: [
    "(2) A member may table a written correction to the order paper if the correction is lodged before noon.",
    "(3) A member may table a written correction to the order paper.",
  ].join("\n"),
});

const SAME_ITEM_QUAL = item({
  id: "same-item-qual",
  key: "so-9093",
  order: "SO 9093",
  question: "Can a member withdraw a notice of motion?",
  actor: "member",
  verb: "withdraw",
  attested: "A member may withdraw a notice of motion before it is called.",
  content: "(2) A member may withdraw a notice of motion before it is called. A member may withdraw a notice of motion after the debate has opened.",
});

const LIST_ITEM_QUAL = item({
  id: "list-item-qual",
  key: "so-9092",
  order: "SO 9092",
  question: "Can a member withdraw a notice of motion?",
  actor: "member",
  verb: "withdraw",
  attested: "A member may withdraw a notice of motion before it is called.",
  content: [
    "(2) A member may withdraw a notice of motion before it is called.",
    "(3) A member may—",
    "(a) withdraw a notice of motion after the debate has opened; or",
    "(b) withdraw a notice of motion without notice.",
  ].join("\n"),
});

const ATT_LIST = item({
  id: "att-list",
  key: "so-9098",
  order: "SO 9098",
  question: "Can a member withdraw a notice of motion?",
  actor: "member",
  verb: "withdraw",
  attested: "A member may withdraw a notice of motion before it is called.",
  content: [
    "(2) A member may withdraw a notice of motion before it is called.",
    "(a) by notice in writing; and",
    "(b) by leave of the House.",
    "(3) A member may withdraw a notice of motion after the debate has opened.",
  ].join("\n"),
});

const LIST = item({
  id: "list",
  key: "so-9097",
  order: "SO 9097",
  question: "Can a member withdraw a notice of motion?",
  actor: "member",
  verb: "withdraw",
  attested: "A member may withdraw a notice of motion before it is called.",
  content: [
    "(2) A member may withdraw a notice of motion before it is called.",
    "(3) A member may—",
    "(a) move an amendment to the order paper; or",
    "(b) request a division on a procedural motion.",
  ].join("\n"),
});

const SPEAKER = item({
  id: "speaker",
  key: "so-9090",
  order: "SO 9090",
  question: "May the Speaker call a further division on a procedural motion?",
  actor: "Speaker",
  verb: "call",
  attested: "The Speaker may call a further division on a procedural motion.",
  content: [
    "(2) The Speaker may call a further division on a procedural motion.",
    "(3) The Speaker may suspend the broadcasting of proceedings.",
  ].join("\n"),
});

const GUARDED_QUAL = item({
  ...DIFF_QUAL,
  id: "guarded-qual",
  content: [
    "(1) The Clerk may withdraw a notice of motion before it is called.",
    DIFF_QUAL.content,
  ].join("\n"),
});

function unitOf(entry: Item): VerifierUnit {
  return {
    sectionId: entry.key,
    citationLabel: entry.order,
    documentCorpus: "standing_orders",
    heading: HEADING,
    path: [...PATH],
    sectionContent: entry.content,
  };
}

function bundleOf(entry: Item): GranteeAttestationBundle {
  const bundle = buildGranteeAttestationBundle({
    candidate: {
      sectionId: entry.key,
      sectionKey: entry.key,
      heading: HEADING,
      path: PATH,
      sectionContent: entry.content,
    },
    assessment: {
      operativeRuleQuote: entry.attested,
      actorInRule: entry.actor,
      actionInRule: entry.verb,
      forumInRule: "house",
      governsDirectly: true,
    },
    params: HYBRID_RETRIEVAL_PARAMS,
  });
  assert.ok(bundle, `${entry.id} bundle`);
  assert.equal(bundle.attestation.formEnum, "NAMED_ACTOR_MAY", entry.id);
  return bundle;
}

function spansOf(entry: Item): WitnessSpan[] {
  return witnessCandidates(unitOf(entry), entry.order) ?? [];
}

function insideSpan(entry: Item, bundle: GranteeAttestationBundle): WitnessSpan {
  const span = spansOf(entry).find((candidate) => candidate.kind === "sentence" && spanWithinAttestedClause(candidate.text, entry.content, bundle));
  assert.ok(span, `${entry.id} in-span`);
  return span;
}

function outsideSpan(entry: Item, bundle: GranteeAttestationBundle, snippet: string, kind: WitnessSpan["kind"]): WitnessSpan {
  const span = spansOf(entry).find((candidate) => candidate.kind === kind && candidate.text.includes(snippet) && !spanWithinAttestedClause(candidate.text, entry.content, bundle));
  assert.ok(span, `${entry.id} outside ${kind} ${snippet}`);
  return span;
}

function held(entry: Item, bundle: GranteeAttestationBundle, span: WitnessSpan, first: boolean): string | null {
  const map = new Map<string, GranteeAttestationBundle>([[entry.key, bundle]]);
  return checkHolder(
    { proposition: span.text, text: span.text, isFirstBottomLine: first },
    span,
    entry.question,
    { governingCheck: true, attestations: map, setting: "House", servedClaim: span.text },
  );
}

function sourceOf(entry: Item): ProceduralSearchResult {
  return {
    sectionId: entry.key,
    sectionKey: entry.key,
    citationLabel: entry.order,
    heading: HEADING,
    path: [...PATH],
    pathText: PATH.join(" > "),
    documentSlug: "synthetic-orders",
    documentTitle: "Synthetic Orders",
    documentCorpus: "standing_orders",
    sourceUrl: null,
    sourceAnchor: null,
    rank: 0,
    sectionRank: 0,
    pathRank: 0,
    bodyRank: 0,
    chunkRank: null,
    clusterSupportCount: 1,
    sectionContent: entry.content,
    matchSignals: {
      exactSectionKeyMatch: false,
      exactCitationMatch: false,
      exactHeadingMatch: false,
      headingPhraseMatch: false,
      bodyPhraseMatch: false,
      pathPhraseMatch: false,
    },
  };
}

function cited(entry: Item, text: string, yes: boolean): string {
  const body = text.replace(/[.]+\s*$/, "");
  return `${yes ? "Yes. " : ""}${body}. [${entry.order}]`;
}

function verify(entry: Item, bundle: GranteeAttestationBundle, answerText: string) {
  const unit = unitOf(entry);
  return verifyClaimSupport({
    question: entry.question,
    answerText,
    authorities: [unit],
    askedAct: null,
    corpus: { editionOk: true },
    producerViews: [producerView([unit])],
    routeAuthoredLines: new Set<string>(),
    governingCheck: true,
    granteeAttestations: new Map([[entry.key, bundle]]),
    forumSetting: "House",
  });
}

test("the selector enables only for the exact value 1", () => {
  const base = { ...process.env };
  delete base[SPAN];
  assert.equal(site3UnguardedSpanEnabled(base), false);
  assert.equal(site3UnguardedSpanEnabled({ ...base, [SPAN]: "1" }), true);
  for (const value of ["", "0", "true", "yes", "11", " 1", "1 "]) {
    assert.equal(site3UnguardedSpanEnabled({ ...base, [SPAN]: value }), false, JSON.stringify(value));
  }
});

test("an outside span on an unguarded named-may unit stays accepted unless the selector is exactly 1", () => {
  const entry = DIFF_QUAL;
  withFlags("1", "1", undefined, () => {
    const bundle = bundleOf(entry);
    const outside = outsideSpan(entry, bundle, "after the debate has opened", "sentence");
    const guard = granteeGuard("", entry.content, { question: entry.question, label: entry.order });
    assert.equal(guard.fires, false, "same-body clause is unguarded");
    assert.equal(guard.reason, "same-body");
    const absent = [undefined, "", "0", "true", "yes", "11", " 1", "1 "];
    for (const value of absent) {
      withFlags("1", "1", value, () => {
        assert.equal(held(entry, bundle, outside, true), null, `first bottom line ${JSON.stringify(value)}`);
        assert.equal(held(entry, bundle, outside, false), null, `later line ${JSON.stringify(value)}`);
      });
    }
    withFlags(undefined, "1", "1", () => {
      assert.equal(held(entry, bundle, outside, true), null, "v1 off");
    });
    withFlags("1", undefined, "1", () => {
      assert.equal(held(entry, bundle, outside, true), null, "v2 off");
    });
    withFlags("1", "0", "1", () => {
      assert.equal(held(entry, bundle, outside, false), null, "v2 other value");
    });
    assert.equal(checkHolder(
      { proposition: outside.text, text: outside.text, isFirstBottomLine: true },
      outside,
      entry.question,
    ), null, "no governing-check clearance");
  });
});

test("the selector rejects an outside span and still clears the attested span", () => {
  withFlags("1", "1", "1", () => {
    const cases: Array<{ entry: Item; snippet: string; kind: WitnessSpan["kind"] }> = [
      { entry: DIFF_QUAL, snippet: "after the debate has opened", kind: "sentence" },
      { entry: NO_QUAL, snippet: "A member may table a written correction to the order paper.", kind: "sentence" },
      { entry: SAME_ITEM_QUAL, snippet: "after the debate has opened", kind: "sentence" },
      { entry: LIST_ITEM_QUAL, snippet: "without notice", kind: "paragraph" },
      { entry: LIST_ITEM_QUAL, snippet: "A member may—", kind: "sentence" },
      { entry: ATT_LIST, snippet: "after the debate has opened", kind: "sentence" },
      { entry: ATT_LIST, snippet: "by notice in writing", kind: "paragraph" },
      { entry: LIST, snippet: "A member may—", kind: "sentence" },
    ];
    for (const { entry, snippet, kind } of cases) {
      const bundle = bundleOf(entry);
      assert.equal(granteeGuard("", entry.content, { question: entry.question, label: entry.order }).fires, false, entry.id);
      const outside = outsideSpan(entry, bundle, snippet, kind);
      const inside = insideSpan(entry, bundle);
      for (const first of [true, false]) {
        assert.equal(held(entry, bundle, outside, first), "verify_holder_asked", `${entry.id} ${kind} outside first=${first}`);
        assert.equal(held(entry, bundle, inside, first), null, `${entry.id} in-span first=${first}`);
      }
      for (const witnessKind of ["sentence", "item", "paragraph"] as const) {
        const renamed = { ...outside, kind: witnessKind };
        assert.equal(held(entry, bundle, renamed, false), "verify_holder_asked", `${entry.id} kind ${witnessKind}`);
      }
    }

    const diffOutside = outsideSpan(DIFF_QUAL, bundleOf(DIFF_QUAL), "after the debate has opened", "sentence");
    assert.equal(checkHolder(
      { proposition: diffOutside.text, text: diffOutside.text, isFirstBottomLine: true },
      diffOutside,
      DIFF_QUAL.question,
    ), null, "selector on does not run without the governing-check clearance");

    const speaker = bundleOf(SPEAKER);
    const speakerOutside = outsideSpan(SPEAKER, speaker, "suspend the broadcasting", "sentence");
    assert.equal(held(SPEAKER, speaker, speakerOutside, true), "verify_holder_asked", "different act already rejected");
    assert.equal(held(SPEAKER, speaker, insideSpan(SPEAKER, speaker), true), null, "speaker in-span");

    const guarded = bundleOf(GUARDED_QUAL);
    const guardedGuard = granteeGuard("", GUARDED_QUAL.content, { question: GUARDED_QUAL.question, label: GUARDED_QUAL.order });
    assert.equal(guardedGuard.fires, true);
    assert.equal(guardedGuard.reason, "different-body");
    const guardedOutside = outsideSpan(GUARDED_QUAL, guarded, "after the debate has opened", "sentence");
    assert.equal(held(GUARDED_QUAL, guarded, guardedOutside, true), "verify_holder_asked", "guarded outside stays rejected");
    assert.equal(held(GUARDED_QUAL, guarded, insideSpan(GUARDED_QUAL, guarded), false), null, "guarded in-span");
  });
});

test("full claim support rejects the outside witness and still clears an in-span witness", () => {
  const run = (spanFlag: string | undefined) => withFlags("1", "1", spanFlag, () => {
    const diff = bundleOf(DIFF_QUAL);
    const diffIn = insideSpan(DIFF_QUAL, diff);
    const diffOut = outsideSpan(DIFF_QUAL, diff, "after the debate has opened", "sentence");
    const inAnswer = `Bottom line:\n${cited(DIFF_QUAL, diffIn.text, true)}`;
    const outAnswer = `Bottom line:\n${cited(DIFF_QUAL, diffOut.text, true)}`;
    const explanatory = `Bottom line:\n${cited(DIFF_QUAL, diffIn.text, true)}\n\nWhat this means:\n${cited(DIFF_QUAL, diffOut.text, false)}`;
    const later = `Bottom line:\n${cited(DIFF_QUAL, diffIn.text, true)}\n${cited(DIFF_QUAL, diffOut.text, false)}`;
    const bare = spanFlag !== "1";
    assert.equal(verify(DIFF_QUAL, diff, inAnswer).ok, true, "in-span bottom line");
    assert.equal(verify(DIFF_QUAL, diff, outAnswer).ok, bare, "outside bottom line");
    assert.equal(verify(DIFF_QUAL, diff, explanatory).ok, bare, "explanatory segment");
    assert.equal(verify(DIFF_QUAL, diff, later).ok, bare, "later bottom line");
    if (spanFlag === "1") {
      const outsideBottom = verify(DIFF_QUAL, diff, outAnswer);
      const explained = verify(DIFF_QUAL, diff, explanatory);
      const laterLine = verify(DIFF_QUAL, diff, later);
      assert.deepEqual(outsideBottom, { ok: false, claims: 1, failedClaims: 1, codes: ["verify_holder_asked"] });
      assert.equal(explained.ok, false);
      assert.equal(laterLine.ok, false);
      if (!explained.ok) assert.deepEqual(explained.codes, ["verify_holder_asked"]);
      if (!laterLine.ok) assert.deepEqual(laterLine.codes, ["verify_holder_asked"]);
    }

    const unqualified = bundleOf(NO_QUAL);
    const short = outsideSpan(NO_QUAL, unqualified, "A member may table a written correction to the order paper.", "sentence");
    const conditional = insideSpan(NO_QUAL, unqualified);
    const shortAnswer = `Bottom line:\n${cited(NO_QUAL, short.text, true)}`;
    const conditionalAnswer = `Bottom line:\n${cited(NO_QUAL, conditional.text, false)}`;
    assert.equal(verify(NO_QUAL, unqualified, shortAnswer).ok, bare, "unqualified sibling");
    assert.equal(verify(NO_QUAL, unqualified, conditionalAnswer).ok, true, "conditional in-span");
    if (spanFlag === "1") assert.equal(verify(NO_QUAL, unqualified, shortAnswer).ok, false);

    const listed = bundleOf(LIST_ITEM_QUAL);
    const paragraph = outsideSpan(LIST_ITEM_QUAL, listed, "without notice", "paragraph");
    const listedAnswer = `Bottom line:\n${cited(LIST_ITEM_QUAL, insideSpan(LIST_ITEM_QUAL, listed).text, true)}\n\nWhat this means:\n${cited(LIST_ITEM_QUAL, paragraph.text, false)}`;
    assert.equal(verify(LIST_ITEM_QUAL, listed, listedAnswer).ok, bare, "list paragraph");

    const second = bundleOf(SAME_ITEM_QUAL);
    const sibling = outsideSpan(SAME_ITEM_QUAL, second, "after the debate has opened", "sentence");
    const secondAnswer = `Bottom line:\n${cited(SAME_ITEM_QUAL, insideSpan(SAME_ITEM_QUAL, second).text, true)}\n${cited(SAME_ITEM_QUAL, sibling.text, false)}`;
    assert.equal(verify(SAME_ITEM_QUAL, second, secondAnswer).ok, bare, "same subitem second sentence");

    const children = bundleOf(ATT_LIST);
    const laterClause = outsideSpan(ATT_LIST, children, "after the debate has opened", "sentence");
    const childAnswer = `Bottom line:\n${cited(ATT_LIST, insideSpan(ATT_LIST, children).text, true)}\n${cited(ATT_LIST, laterClause.text, false)}`;
    assert.equal(verify(ATT_LIST, children, childAnswer).ok, bare, "clause after an attested list");
  });
  run(undefined);
  run("1");
});

function tamper(bundle: GranteeAttestationBundle): GranteeAttestationBundle {
  const flipped = Buffer.from(bundle.attestation.predicateInputHash, "hex");
  flipped[0] ^= 0x01;
  return { ...bundle, attestation: { ...bundle.attestation, predicateInputHash: flipped.toString("hex") } };
}

test("a named-may bundle that does not verify does not clear the span", () => {
  const entry = DIFF_QUAL;
  withFlags("1", "1", "1", () => {
    const bundle = bundleOf(entry);
    const broken = tamper(bundle);
    assert.equal(broken.attestation.formEnum, "NAMED_ACTOR_MAY");
    assert.equal(verifyV1AttestationForUnit(broken, sourceOf(entry), entry.question, "House"), false);
    const outside = outsideSpan(entry, bundle, "after the debate has opened", "sentence");
    const inside = insideSpan(entry, bundle);
    assert.equal(held(entry, broken, outside, true), "verify_holder_asked", "bottom line outside");
    assert.equal(held(entry, broken, inside, true), "verify_holder_asked", "bottom line in span");
    assert.equal(held(entry, broken, outside, false), "verify_holder_asked", "secondary outside");
    assert.equal(held(entry, broken, inside, false), "verify_holder_asked", "secondary in span");
    assert.equal(held(entry, bundle, inside, true), null, "valid bundle in span still clears");

    const outsideAnswer = `Bottom line:\n${cited(entry, outside.text, true)}`;
    const explanatory = `Bottom line:\n${cited(entry, inside.text, true)}\n\nWhat this means:\n${cited(entry, outside.text, false)}`;
    const outsideResult = verify(entry, broken, outsideAnswer);
    const explained = verify(entry, broken, explanatory);
    assert.deepEqual(outsideResult, { ok: false, claims: 1, failedClaims: 1, codes: ["verify_holder_asked"] });
    assert.equal(explained.ok, false);
    if (!explained.ok) assert.deepEqual(explained.codes, ["verify_holder_asked"]);
    assert.equal(verify(entry, bundle, `Bottom line:\n${cited(entry, inside.text, true)}`).ok, true, "valid bundle full check");
  });
  withFlags("1", "1", undefined, () => {
    const bundle = bundleOf(entry);
    const broken = tamper(bundle);
    const outside = outsideSpan(entry, bundle, "after the debate has opened", "sentence");
    assert.equal(held(entry, broken, outside, true), null, "selector off bottom line");
    assert.equal(held(entry, broken, outside, false), null, "selector off secondary");
    assert.equal(verify(entry, broken, `Bottom line:\n${cited(entry, outside.text, true)}`).ok, true, "selector off full check");
  });
});

function withoutBundle(
  entry: Item,
  span: WitnessSpan,
  first: boolean,
) {
  return checkHolder(
    { proposition: span.text, text: span.text, isFirstBottomLine: first },
    span,
    entry.question,
    { governingCheck: true, attestations: new Map(), setting: "House", servedClaim: span.text },
  );
}

test("no bundle derives one clause, and another form or a straddling span does not clear", () => {
  const entry = DIFF_QUAL;
  const duty = item({
    id: "duty-only",
    key: "so-9091",
    order: "SO 9091",
    question: "Can a member lodge a petition before presenting it?",
    actor: "member",
    verb: "lodge",
    attested: "A member must lodge the petition with the Clerk at least one sitting day in advance.",
    content: "(1) A member must lodge the petition with the Clerk at least one sitting day in advance.",
  });
  const dutySpan = spansOf(duty)[0];
  assert.ok(dutySpan);
  let dutyOn: string | null = null;
  withFlags("1", "1", "1", () => {
    const bundle = bundleOf(entry);
    const outside = outsideSpan(entry, bundle, "after the debate has opened", "sentence");
    const inside = insideSpan(entry, bundle);
    const whole = { ...inside, text: entry.content, scope: entry.content };
    assert.equal(withoutBundle(entry, inside, true), null, "claim honours the witness sibling");
    assert.equal(withoutBundle(entry, inside, false), null, "no bundle in span secondary");
    assert.equal(checkHolder(
      { proposition: inside.text, text: inside.text, isFirstBottomLine: true },
      outside,
      entry.question,
      { governingCheck: true, attestations: new Map(), setting: "House", servedClaim: inside.text },
    ), "verify_holder_asked", "witness is the sibling the claim does not honour");
    assert.equal(withoutBundle(entry, whole, true), "verify_holder_asked", "whole order bottom line");
    assert.equal(withoutBundle(entry, whole, false), "verify_holder_asked", "whole order secondary");

    const bareAnswer = (text: string, yes: boolean) => verifyClaimSupport({
      question: entry.question,
      answerText: `Bottom line:\n${cited(entry, text, yes)}`,
      authorities: [unitOf(entry)],
      askedAct: null,
      corpus: { editionOk: true },
      producerViews: [producerView([unitOf(entry)])],
      routeAuthoredLines: new Set<string>(),
      governingCheck: true,
      granteeAttestations: new Map(),
      forumSetting: "House",
    });
    const outsideFull = bareAnswer(outside.text, true);
    const insideFull = bareAnswer(inside.text, true);
    assert.equal(outsideFull.ok, true, "a claim that honours the other sibling is that sibling");
    assert.equal(insideFull.ok, true, "no bundle in span full check");

    const other = { ...bundle, attestation: { ...bundle.attestation, formEnum: "NON_MODAL_OR_AMBIGUOUS" as const } };
    assert.equal(held(entry, other, inside, true), "verify_holder_asked", "other form in span");
    assert.equal(held(entry, other, outside, false), "verify_holder_asked", "other form outside");
    assert.equal(verify(entry, other, `Bottom line:\n${cited(entry, inside.text, true)}`).ok, false, "other form full check");

    dutyOn = withoutBundle(duty, dutySpan, true);
  });
  withFlags("1", "1", undefined, () => {
    const bundle = bundleOf(entry);
    const outside = outsideSpan(entry, bundle, "after the debate has opened", "sentence");
    const inside = insideSpan(entry, bundle);
    const whole = { ...inside, text: entry.content, scope: entry.content };
    assert.equal(withoutBundle(entry, outside, true), null, "selector off no bundle");
    assert.equal(withoutBundle(entry, inside, true), null, "selector off in span");
    assert.equal(withoutBundle(entry, whole, true), null, "selector off whole order");
    const other = { ...bundle, attestation: { ...bundle.attestation, formEnum: "NON_MODAL_OR_AMBIGUOUS" as const } };
    assert.equal(held(entry, other, inside, true), null, "selector off other form");
    assert.equal(withoutBundle(duty, dutySpan, true), dutyOn, "a duty unit stays on the existing path");
  });
});

function bareHeld(content: string, question: string, text: string, claim = text, order = "SO 9094") {
  const unit = {
    sectionId: "so-9094",
    citationLabel: order,
    documentCorpus: "standing_orders",
    heading: HEADING,
    path: [...PATH],
    sectionContent: content,
  };
  const span: WitnessSpan = { unit, citation: order, text, scope: text, kind: "sentence", listItems: [] };
  return checkHolder(
    { proposition: claim, text: claim, isFirstBottomLine: true },
    span,
    question,
    { governingCheck: true, attestations: new Map(), setting: "House", servedClaim: claim },
  );
}

test("derivation covers other guard reasons, the granting clause, carried qualifiers, and a list lead", () => {
  const negative = [
    "(1) A member may not withdraw a notice of motion after the House has risen.",
    "(2) A member may withdraw a notice of motion before it is called.",
    "(3) A member may move an amendment to the order paper.",
  ].join("\n");
  const negativeQuestion = "Can a member withdraw a notice of motion?";
  const negativeIn = "A member may withdraw a notice of motion before it is called.";
  const negativeOut = "A member may not withdraw a notice of motion after the House has risen.";
  const noActor = [
    "(1) The Clerk may withdraw a notice of motion after the debate has opened.",
    "(2) A member may withdraw a notice of motion before it is called.",
  ].join("\n");
  const noActorQuestion = "May a notice of motion be withdrawn before it is called?";
  const bareSibling = [
    "(1) A member may withdraw a notice of motion before it is called.",
    "(2) A member may withdraw a notice of motion.",
  ].join("\n");
  const qualifiedSibling = [
    "(1) A member may withdraw a notice of motion.",
    "(2) A member may withdraw a notice of motion before it is called.",
  ].join("\n");
  const asked = "Can a member withdraw a notice of motion?";
  const askedBefore = "Can a member withdraw a notice of motion before it is called?";
  const following = "(2) A member may withdraw a notice of motion.\nThe member may do so only before it is called.";
  const neighbour = [
    "(2) A member may withdraw a notice of motion.",
    "(3) A withdrawal under paragraph (2) may be made only before it is called.",
  ].join("\n");
  const grant = "A member may withdraw a notice of motion.";
  const withQualifier = "A member may withdraw a notice of motion only before it is called.";
  const list = [
    "(3) A member may—",
    "(a) withdraw a notice of motion before it is called; or",
    "(b) withdraw a notice of motion after the debate has opened.",
  ].join("\n");
  const listIn = "A member may— withdraw a notice of motion before it is called; or";
  const listOut = "A member may— withdraw a notice of motion after the debate has opened.";
  withFlags("1", "1", "1", () => {
    assert.equal(granteeGuard("", negative, { question: negativeQuestion, label: "SO 9094" }).reason, "negative-same-body");
    assert.equal(bareHeld(negative, negativeQuestion, negativeIn), null, "negative-same in span");
    assert.equal(bareHeld(negative, negativeQuestion, negativeOut), "verify_holder_asked", "negative sibling");
    assert.equal(bareHeld(negative, negativeQuestion, "A member may move an amendment to the order paper."), "verify_holder_asked", "different act");
    const clerk = "The Clerk may withdraw a notice of motion after the debate has opened.";
    assert.equal(granteeGuard("", noActor, { question: noActorQuestion, label: "SO 9094" }).reason, "no-asked-actor");
    assert.equal(bareHeld(noActor, noActorQuestion, negativeIn), null, "no asked actor member claim");
    assert.equal(bareHeld(noActor, noActorQuestion, clerk), null, "no asked actor clerk claim");
    assert.notEqual(bareHeld(noActor, noActorQuestion, clerk, negativeIn), null, "no asked actor witness the claim does not honour");
    assert.equal(bareHeld(bareSibling, asked, "A member may withdraw a notice of motion."), null, "bare grant");
    assert.equal(bareHeld(bareSibling, asked, negativeIn), null, "qualified claim honours the qualified sibling");
    assert.equal(bareHeld(bareSibling, asked, negativeIn, "A member may withdraw a notice of motion."), "verify_holder_asked", "qualified witness of a bare claim");
    assert.equal(bareHeld(qualifiedSibling, askedBefore, negativeIn), null, "claim honours the qualified sibling");
    assert.equal(bareHeld(qualifiedSibling, askedBefore, grant, negativeIn), "verify_holder_asked", "bare witness of a qualified claim");
    assert.equal(bareHeld(following, asked, grant), "verify_holder_asked", "following qualifier dropped");
    assert.equal(bareHeld(following, asked, grant, withQualifier), null, "following qualifier honoured");
    assert.equal(bareHeld(neighbour, asked, grant), "verify_holder_asked", "neighbouring qualifier dropped");
    assert.equal(bareHeld(neighbour, asked, grant, withQualifier), null, "neighbouring qualifier honoured");
    assert.equal(bareHeld(list, asked, listIn), null, "list lead in span");
    assert.equal(bareHeld(list, asked, listOut), null, "list sibling whose own qualifiers the claim honours");
    assert.equal(bareHeld(list, asked, listOut, listIn), "verify_holder_asked", "list witness the claim does not honour");
    assert.equal(bareHeld(list, asked, "A member may— withdraw a notice of motion before it is called; or withdraw a notice of motion after the debate has opened."), "verify_holder_asked", "list paragraph");
    const other = { ...bundleOf(DIFF_QUAL), attestation: { ...bundleOf(DIFF_QUAL).attestation, formEnum: "NON_MODAL_OR_AMBIGUOUS" as const } };
    const negativeUnit = {
      sectionId: "so-9094",
      citationLabel: "SO 9094",
      documentCorpus: "standing_orders" as const,
      heading: HEADING,
      path: [...PATH],
      sectionContent: negative,
    };
    const negativeSpan: WitnessSpan = { unit: negativeUnit, citation: "SO 9094", text: negativeIn, scope: negativeIn, kind: "sentence", listItems: [] };
    assert.equal(checkHolder(
      { proposition: negativeIn, text: negativeIn, isFirstBottomLine: false },
      negativeSpan,
      negativeQuestion,
      { governingCheck: true, attestations: new Map([["so-9094", other]]), setting: "House", servedClaim: negativeIn },
    ), "verify_holder_asked", "other form on a negative-same unit");
  });
  withFlags("1", "1", undefined, () => {
    assert.equal(bareHeld(negative, negativeQuestion, negativeOut), null, "selector off negative sibling");
    assert.equal(bareHeld(noActor, noActorQuestion, "The Clerk may withdraw a notice of motion after the debate has opened."), null, "selector off no asked actor");
    assert.equal(bareHeld(following, asked, grant), null, "selector off dropped qualifier");
    assert.equal(bareHeld(list, asked, "A member may— withdraw a notice of motion before it is called; or withdraw a notice of motion after the debate has opened."), null, "selector off list paragraph");
  });
});

test("sibling qualifiers are chosen by the served claim, and a limiting passive stays deferred", () => {
  const report = "(1) A Minister may table the annual report within ten sitting days. A Minister may table the annual report after the recess.";
  const question = "Can a Minister table the annual report?";
  const within = "A Minister may table the annual report within ten sitting days.";
  const after = "A Minister may table the annual report after the recess.";
  const both = "A Minister may table the annual report within ten sitting days after the recess.";
  const neither = "A Minister may table the annual report.";
  const passive = "(1) A motion for urgent allocation may be moved only by a Minister.";
  const passiveQuestion = "Can a Minister move a motion for urgent allocation?";
  const passiveSpan = "A motion for urgent allocation may be moved only by a Minister.";
  let passiveOn: string | null = null;
  withFlags("1", "1", "1", () => {
    assert.equal(bareHeld(report, question, within), null, "within claim");
    assert.equal(bareHeld(report, question, after, within), "verify_holder_asked", "after witness, within claim");
    assert.equal(bareHeld(report, question, after), null, "after claim");
    assert.equal(bareHeld(report, question, within, after), "verify_holder_asked", "within witness, after claim");
    assert.equal(bareHeld(report, question, within, both), "verify_holder_asked", "both qualifiers");
    assert.equal(bareHeld(report, question, within, neither), "verify_holder_asked", "neither qualifier");
    passiveOn = bareHeld(passive, passiveQuestion, passiveSpan);
  });
  withFlags("1", "1", undefined, () => {
    assert.equal(bareHeld(report, question, after, within), null, "selector off cross sibling");
    assert.equal(bareHeld(passive, passiveQuestion, passiveSpan), passiveOn, "limiting passive is unchanged");
  });
});

test("a qualified list lead and a preceding limiter are part of the governing clause", () => {
  const question = "Can a member withdraw a notice of motion?";
  const lead = [
    "(3) A member may, before the notice is called,—",
    "(a) withdraw a notice of motion; or",
    "(b) move an amendment to the order paper.",
  ].join("\n");
  const leadIn = "A member may, before the notice is called,— withdraw a notice of motion; or";
  const precede = [
    "(2) This subclause applies only before the notice is called.",
    "A member may withdraw a notice of motion.",
    "(3) The Clerk must record the withdrawal after the debate has opened.",
  ].join("\n");
  const grant = "A member may withdraw a notice of motion.";
  const honoured = "A member may withdraw a notice of motion only before the notice is called.";
  const chapeau = [
    "(2) The following powers apply only before the notice is called.",
    "(3) A member may—",
    "(a) withdraw a notice of motion; or",
    "(b) move an amendment to the order paper.",
  ].join("\n");
  const item = "A member may— withdraw a notice of motion; or";
  withFlags("1", "1", "1", () => {
    assert.equal(bareHeld(lead, question, leadIn), null, "qualified lead in span");
    assert.equal(bareHeld(lead, question, lead), "verify_holder_asked", "qualified lead whole order");
    assert.equal(bareHeld(lead, question, "move an amendment to the order paper."), "verify_holder_asked", "other list item");
    assert.equal(bareHeld(precede, question, grant), "verify_holder_asked", "preceding limiter dropped");
    assert.equal(bareHeld(precede, question, grant, honoured), null, "preceding limiter honoured");
    assert.equal(bareHeld(precede, question, "The Clerk must record the withdrawal after the debate has opened."), "verify_holder_asked", "later duty is not the grant");
    assert.equal(bareHeld(chapeau, question, item), "verify_holder_asked", "chapeau dropped");
    assert.equal(bareHeld(chapeau, question, item, honoured), null, "chapeau honoured");
  });
  withFlags("1", "1", undefined, () => {
    assert.equal(bareHeld(lead, question, lead), null, "selector off qualified lead");
    assert.equal(bareHeld(precede, question, grant), null, "selector off preceding limiter");
    assert.equal(bareHeld(chapeau, question, item), null, "selector off chapeau");
  });
});

test("a chapeau limits a lettered item that is itself a named-may grant", () => {
  const question = "Can a member withdraw a notice of motion?";
  const content = [
    "(2) The following powers apply only before the notice is called.",
    "(a) A member may withdraw a notice of motion before noon.",
    "(b) A member may withdraw a notice of motion after the recess.",
    "(c) The Clerk must record the withdrawal after the debate has opened.",
  ].join("\n");
  const before = "A member may withdraw a notice of motion before noon.";
  const after = "A member may withdraw a notice of motion after the recess.";
  const honoured = "A member may withdraw a notice of motion before noon only before the notice is called.";
  withFlags("1", "1", "1", () => {
    assert.equal(bareHeld(content, question, before), "verify_holder_asked", "chapeau dropped");
    assert.equal(bareHeld(content, question, before, honoured), null, "chapeau and item qualifier honoured");
    assert.equal(bareHeld(content, question, after, honoured), "verify_holder_asked", "other lettered grant");
  });
  withFlags("1", "1", undefined, () => {
    assert.equal(bareHeld(content, question, before), null, "selector off lettered grant");
  });
});

test("a verified named-may bundle honours carried qualifiers, and a passive grant rejects an outside span", () => {
  const question = "Can a member withdraw a notice of motion?";
  const chapeau = item({
    id: "bundle-chapeau",
    key: "so-9094",
    order: "SO 9094",
    question,
    actor: "member",
    verb: "withdraw",
    attested: "A member may withdraw a notice of motion before noon.",
    content: [
      "(2) The following powers apply only before the notice is called.",
      "(a) A member may withdraw a notice of motion before noon.",
      "(b) A member may withdraw a notice of motion after the recess.",
      "(c) The Clerk must record the withdrawal after the debate has opened.",
    ].join("\n"),
  });
  const neighbour = item({
    id: "bundle-neighbour",
    key: "so-9094",
    order: "SO 9094",
    question,
    actor: "member",
    verb: "withdraw",
    attested: "A member may withdraw a notice of motion.",
    content: "(2) A member may withdraw a notice of motion. The member must do so only before the notice is called.\n(3) The Clerk must record the withdrawal after the debate has opened.",
  });
  const passive = [
    "(1) A member gives notice of the motion in writing.",
    "(2) A notice of motion may be withdrawn by a member before it is called.",
    "(3) A notice of motion may be withdrawn by the Clerk after the debate has opened.",
  ].join("\n");
  const passiveIn = "A notice of motion may be withdrawn by a member before it is called.";
  const passiveOut = "A member gives notice of the motion in writing.";
  const limiting = "(1) A motion for urgent allocation may be moved only by a Minister.";
  const limitingQuestion = "Can a Minister move a motion for urgent allocation?";
  const limitingSpan = "A motion for urgent allocation may be moved only by a Minister.";
  let limitingOn: string | null = null;
  withFlags("1", "1", "1", () => {
    const bundle = bundleOf(chapeau);
    const inside = insideSpan(chapeau, bundle);
    const dropped = "A member may withdraw a notice of motion before noon.";
    const honoured = "A member may withdraw a notice of motion before noon only before the notice is called.";
    const withChapeau = `${chapeau.content.split("\n").slice(0, 2).join(" ")}`;
    assert.equal(checkHolder(
      { proposition: dropped, text: dropped, isFirstBottomLine: true },
      inside,
      question,
      { governingCheck: true, attestations: new Map([[chapeau.key, bundle]]), setting: "House", servedClaim: dropped },
    ), "verify_holder_asked", "bundle drops the chapeau");
    assert.equal(checkHolder(
      { proposition: honoured, text: honoured, isFirstBottomLine: true },
      inside,
      question,
      { governingCheck: true, attestations: new Map([[chapeau.key, bundle]]), setting: "House", servedClaim: honoured },
    ), null, "bundle honours the chapeau");
    const joined: WitnessSpan = { ...inside, text: withChapeau, scope: withChapeau };
    assert.equal(checkHolder(
      { proposition: honoured, text: honoured, isFirstBottomLine: false },
      joined,
      question,
      { governingCheck: true, attestations: new Map([[chapeau.key, bundle]]), setting: "House", servedClaim: honoured },
    ), null, "grant together with its chapeau");
    const whole: WitnessSpan = { ...inside, text: chapeau.content, scope: chapeau.content };
    assert.equal(checkHolder(
      { proposition: honoured, text: honoured, isFirstBottomLine: true },
      whole,
      question,
      { governingCheck: true, attestations: new Map([[chapeau.key, bundle]]), setting: "House", servedClaim: honoured },
    ), "verify_holder_asked", "bundle whole order");

    const dutyBundle = bundleOf(neighbour);
    const dutySpan = insideSpan(neighbour, dutyBundle);
    const bare = "A member may withdraw a notice of motion.";
    const withDuty = "A member may withdraw a notice of motion only before the notice is called.";
    assert.equal(checkHolder(
      { proposition: bare, text: bare, isFirstBottomLine: true },
      dutySpan,
      question,
      { governingCheck: true, attestations: new Map([[neighbour.key, dutyBundle]]), setting: "House", servedClaim: bare },
    ), "verify_holder_asked", "bundle drops the later duty in the same subclause");
    assert.equal(checkHolder(
      { proposition: withDuty, text: withDuty, isFirstBottomLine: true },
      dutySpan,
      question,
      { governingCheck: true, attestations: new Map([[neighbour.key, dutyBundle]]), setting: "House", servedClaim: withDuty },
    ), null, "bundle honours the same-subclause duty and not the later subclause");

    const limiter = item({
      id: "bundle-limiter",
      key: "so-9096",
      order: "SO 9096",
      question,
      actor: "member",
      verb: "withdraw",
      attested: "A member may withdraw a notice of motion.",
      content: [
        "(2) A member may withdraw a notice of motion.",
        "(3) A withdrawal under paragraph (2) may be made only before it is called.",
      ].join("\n"),
    });
    const limiterBundle = bundleOf(limiter);
    const limiterSpan = insideSpan(limiter, limiterBundle);
    assert.equal(checkHolder(
      { proposition: bare, text: bare, isFirstBottomLine: true },
      limiterSpan,
      question,
      { governingCheck: true, attestations: new Map([[limiter.key, limiterBundle]]), setting: "House", servedClaim: bare },
    ), "verify_holder_asked", "bundle drops the neighbouring limiter");
    const withLimiter = "A member may withdraw a notice of motion only before it is called.";
    assert.equal(checkHolder(
      { proposition: withLimiter, text: withLimiter, isFirstBottomLine: true },
      limiterSpan,
      question,
      { governingCheck: true, attestations: new Map([[limiter.key, limiterBundle]]), setting: "House", servedClaim: withLimiter },
    ), null, "bundle honours the neighbouring limiter");

    assert.equal(bareHeld(passive, question, passiveIn), null, "passive grant in span");
    assert.equal(bareHeld(passive, question, passiveOut), "verify_holder_asked", "passive outside span");
    assert.equal(bareHeld(passive, question, passive), "verify_holder_asked", "passive whole order");
    limitingOn = bareHeld(limiting, limitingQuestion, limitingSpan);
  });
  withFlags("1", "1", undefined, () => {
    const bundle = bundleOf(chapeau);
    const inside = insideSpan(chapeau, bundle);
    const dropped = "A member may withdraw a notice of motion before noon.";
    assert.equal(checkHolder(
      { proposition: dropped, text: dropped, isFirstBottomLine: true },
      inside,
      question,
      { governingCheck: true, attestations: new Map([[chapeau.key, bundle]]), setting: "House", servedClaim: dropped },
    ), null, "selector off bundle");
    assert.equal(bareHeld(passive, question, passiveIn), null, "selector off passive in span");
    assert.equal(bareHeld(passive, question, passiveOut), null, "selector off passive outside");
    assert.equal(bareHeld(passive, question, passive), null, "selector off passive whole order");
    assert.equal(bareHeld(limiting, limitingQuestion, limitingSpan), limitingOn, "limiting passive stays deferred");
  });
});

test("agentless and limiting passives, another bundle form, and a chapeau-only span stay closed", () => {
  const question = "Can a member withdraw a notice of motion?";
  const agentless = [
    "(1) A notice of motion may be withdrawn only before it is called.",
    "(2) A notice of motion may be withdrawn only after the debate has opened.",
  ].join("\n");
  const limiting = [
    "(1) A motion for urgent allocation may be moved only by a Minister.",
    "(2) The Minister gives notice of the allocation in writing.",
  ].join("\n");
  const limitingQuestion = "Can a Minister move a motion for urgent allocation?";
  const chapeau = [
    "(1) The following rules apply until the notice is called.",
    "(a) A member may withdraw a notice of motion.",
  ].join("\n");
  const mixed = [
    "(1) A member may withdraw a notice of motion before it is called.",
    "(2) A notice of motion may be withdrawn by a member after the debate has opened.",
  ].join("\n");
  const unitFor = (content: string, order = "SO 9094") => ({
    sectionId: "so-9094",
    citationLabel: order,
    documentCorpus: "standing_orders" as const,
    heading: HEADING,
    path: [...PATH],
    sectionContent: content,
  });
  const secondary = (content: string, text: string, claim = text, bundle: GranteeAttestationBundle | null = null, asked = question) => {
    const unit = unitFor(content);
    const span = (witnessCandidates(unit, unit.citationLabel) ?? []).find((candidate) => candidate.text === text);
    assert.ok(span, text);
    return checkHolder(
      { proposition: claim, text: claim, isFirstBottomLine: false },
      span,
      asked,
      { governingCheck: true, attestations: new Map(bundle ? [[unit.sectionId, bundle]] : []), setting: "House", servedClaim: claim },
    );
  };
  const before = "A notice of motion may be withdrawn only before it is called.";
  const after = "A notice of motion may be withdrawn only after the debate has opened.";
  const notice = "The Minister gives notice of the allocation in writing.";
  const rules = "The following rules apply until the notice is called.";
  const grant = "A member may withdraw a notice of motion.";
  const together = `${rules} ${grant}`;
  const passiveWitness = "A notice of motion may be withdrawn by a member after the debate has opened.";
  withFlags("1", "1", "1", () => {
    assert.equal(secondary(agentless, before), null, "agentless passive in span");
    assert.equal(secondary(agentless, after, before), "verify_holder_asked", "agentless passive outside span");
    const agentlessUnit = unitFor(agentless);
    const agentlessSpan = (witnessCandidates(agentlessUnit, "SO 9094") ?? []).find((candidate) => candidate.text === before);
    assert.ok(agentlessSpan);
    assert.equal(checkHolder(
      { proposition: before, text: before, isFirstBottomLine: false },
      { ...agentlessSpan, text: agentless, scope: agentless },
      question,
      { governingCheck: true, attestations: new Map(), setting: "House", servedClaim: before },
    ), "verify_holder_asked", "agentless passive whole order");
    assert.equal(secondary(limiting, notice, notice, null, limitingQuestion), "verify_holder_asked", "limiting passive outside span");
    const passiveBundle = buildGranteeAttestationBundle({
      candidate: { sectionId: "so-9094", sectionKey: "so-9094", heading: HEADING, path: PATH, sectionContent: mixed },
      assessment: {
        operativeRuleQuote: passiveWitness,
        actorInRule: "member",
        actionInRule: "withdrawn",
        forumInRule: "house",
        governsDirectly: true,
      },
      params: HYBRID_RETRIEVAL_PARAMS,
    });
    assert.equal(passiveBundle?.attestation.formEnum, "PASSIVE_MAY");
    assert.equal(secondary(mixed, passiveWitness, passiveWitness, passiveBundle), "verify_holder_asked", "deferred bundle of another form");
    assert.equal(secondary(chapeau, rules), "verify_holder_asked", "chapeau outside span");
    assert.equal(secondary(chapeau, together, together), null, "grant together with its chapeau");
    const named = bundleOf(item({
      id: "chapeau-bundle",
      key: "so-9094",
      order: "SO 9094",
      question,
      actor: "member",
      verb: "withdraw",
      attested: grant,
      content: chapeau,
    }));
    assert.equal(secondary(chapeau, rules, rules, named), "verify_holder_asked", "bundle chapeau outside span");
    assert.equal(secondary(chapeau, together, together, named), null, "bundle grant together with its chapeau");
  });
  withFlags("1", "1", undefined, () => {
    assert.equal(secondary(agentless, after, before), null, "selector off agentless outside");
    assert.equal(secondary(limiting, notice, notice, null, limitingQuestion), null, "selector off limiting outside");
    const passiveBundle = buildGranteeAttestationBundle({
      candidate: { sectionId: "so-9094", sectionKey: "so-9094", heading: HEADING, path: PATH, sectionContent: mixed },
      assessment: {
        operativeRuleQuote: passiveWitness,
        actorInRule: "member",
        actionInRule: "withdrawn",
        forumInRule: "house",
        governsDirectly: true,
      },
      params: HYBRID_RETRIEVAL_PARAMS,
    });
    assert.ok(passiveBundle);
    assert.equal(secondary(mixed, passiveWitness, passiveWitness, passiveBundle), null, "selector off deferred bundle");
    assert.equal(secondary(chapeau, rules), null, "selector off chapeau");
    const named = bundleOf(item({
      id: "chapeau-bundle-off",
      key: "so-9094",
      order: "SO 9094",
      question,
      actor: "member",
      verb: "withdraw",
      attested: grant,
      content: chapeau,
    }));
    assert.equal(secondary(chapeau, rules, rules, named), null, "selector off bundle chapeau");
    assert.equal(secondary(chapeau, together, together, named), null, "selector off bundle grant with chapeau");
  });
});

test("a chapeau above a lead stays with the chosen grant when the claim honours it", () => {
  const question = "Can a member withdraw a notice of motion?";
  const content = [
    "(1) The following rules apply until the notice is called.",
    "(2) A member may—",
    "(a) withdraw a notice of motion; or",
    "(b) amend a notice of motion.",
  ].join("\n");
  const witness = "The following rules apply until the notice is called. A member may— withdraw a notice of motion";
  const dropped = "A member may— withdraw a notice of motion";
  const whole = "The following rules apply until the notice is called. A member may— withdraw a notice of motion; or amend a notice of motion.";
  const unit = {
    sectionId: "so-9094",
    citationLabel: "SO 9094",
    documentCorpus: "standing_orders" as const,
    heading: HEADING,
    path: [...PATH],
    sectionContent: content,
  };
  const held = (text: string, claim: string, bundle: GranteeAttestationBundle | null) => checkHolder(
    { proposition: claim, text: claim, isFirstBottomLine: false },
    { unit, citation: "SO 9094", text, scope: text, kind: "sentence", listItems: [] },
    question,
    { governingCheck: true, attestations: new Map(bundle ? [[unit.sectionId, bundle]] : []), setting: "House", servedClaim: claim },
  );
  const built = () => {
    const bundle = buildGranteeAttestationBundle({
      candidate: { sectionId: "so-9094", sectionKey: "so-9094", heading: HEADING, path: PATH, sectionContent: content },
      assessment: {
        operativeRuleQuote: "A member may— withdraw a notice of motion",
        actorInRule: "member",
        actionInRule: "withdraw",
        forumInRule: "house",
        governsDirectly: true,
      },
      params: HYBRID_RETRIEVAL_PARAMS,
    });
    return bundle;
  };
  withFlags("1", "1", "1", () => {
    const bundle = built();
    assert.equal(bundle?.attestation.formEnum, "NAMED_ACTOR_MAY");
    assert.equal(verifyV1AttestationForUnit(bundle, unit, question, "House"), true);
    assert.equal(held(witness, witness, null), null, "no bundle chapeau with the grant");
    assert.equal(held(witness, dropped, null), "verify_holder_asked", "no bundle drops the chapeau");
    assert.equal(held(whole, witness, null), "verify_holder_asked", "no bundle whole order");
    assert.equal(held(witness, witness, bundle), null, "bundle chapeau with the grant");
    assert.equal(held(witness, dropped, bundle), "verify_holder_asked", "bundle drops the chapeau");
    assert.equal(held(whole, witness, bundle), "verify_holder_asked", "bundle whole order");
  });
  withFlags("1", "1", undefined, () => {
    assert.equal(built(), null, "selector off builds no lead bundle");
    assert.equal(held(witness, witness, null), null, "selector off no bundle");
    assert.equal(held(witness, dropped, null), null, "selector off dropped chapeau");
    assert.equal(held(whole, witness, null), null, "selector off whole order");
  });
});

test("the serving verifier offers a chapeau above a lead when the claim honours it", () => {
  const question = "Can a member withdraw a notice of motion?";
  const content = [
    "(1) The following rules apply until the notice is called.",
    "(2) A member may—",
    "(a) withdraw a notice of motion; or",
    "(b) amend a notice of motion.",
  ].join("\n");
  const witness = "The following rules apply until the notice is called. A member may— withdraw a notice of motion";
  const dropped = "A member may— withdraw a notice of motion";
  const whole = "The following rules apply until the notice is called. A member may— withdraw a notice of motion; or amend a notice of motion.";
  const entry = item({
    id: "serve-chapeau-lead",
    key: "so-9094",
    order: "SO 9094",
    question,
    actor: "member",
    verb: "withdraw",
    attested: "A member may— withdraw a notice of motion",
    content,
  });
  const answer = (text: string, bundle: GranteeAttestationBundle | null) => verifyClaimSupport({
    question,
    answerText: `Bottom line:\n${text} [${entry.order}]`,
    authorities: [unitOf(entry)],
    askedAct: null,
    corpus: { editionOk: true },
    producerViews: [producerView([unitOf(entry)])],
    routeAuthoredLines: new Set<string>(),
    governingCheck: true,
    granteeAttestations: new Map(bundle ? [[entry.key, bundle]] : []),
    forumSetting: "House",
  });
  const built = () => buildGranteeAttestationBundle({
    candidate: { sectionId: entry.key, sectionKey: entry.key, heading: HEADING, path: PATH, sectionContent: content },
    assessment: {
      operativeRuleQuote: "A member may— withdraw a notice of motion",
      actorInRule: "member",
      actionInRule: "withdraw",
      forumInRule: "house",
      governsDirectly: true,
    },
    params: HYBRID_RETRIEVAL_PARAMS,
  });
  withFlags("1", "1", "1", () => {
    const bundle = built();
    assert.equal(bundle?.attestation.formEnum, "NAMED_ACTOR_MAY");
    assert.equal(answer(witness, null).ok, true, "no bundle honouring witness");
    assert.equal(answer(witness, bundle).ok, true, "bundle honouring witness");
    assert.equal(answer(dropped, null).ok, false, "no bundle drops the chapeau");
    assert.equal(answer(dropped, bundle).ok, false, "bundle drops the chapeau");
    assert.equal(answer(whole, null).ok, false, "no bundle whole order");
    assert.equal(answer(whole, bundle).ok, false, "bundle whole order");
    const yes = verifyClaimSupport({
      question,
      answerText: `Bottom line:\nYes. ${witness}. [${entry.order}]`,
      authorities: [unitOf(entry)],
      askedAct: null,
      corpus: { editionOk: true },
      producerViews: [producerView([unitOf(entry)])],
      routeAuthoredLines: new Set<string>(),
      governingCheck: true,
      granteeAttestations: new Map(),
      forumSetting: "House",
    });
    assert.equal(yes.ok, true, "bottom line begins with Yes");
    const paraphrase = "A member may withdraw a notice of motion until the notice is called.";
    const later = verifyClaimSupport({
      question,
      answerText: `Bottom line:\n${paraphrase} [${entry.order}]\nWhat this means:\n${paraphrase} [${entry.order}]`,
      authorities: [unitOf(entry)],
      askedAct: null,
      corpus: { editionOk: true },
      producerViews: [producerView([unitOf(entry)])],
      routeAuthoredLines: new Set<string>(),
      governingCheck: true,
      granteeAttestations: new Map(),
      forumSetting: "House",
    });
    assert.equal(later.ok, true, "a later section keeps the bottom line");
    const denied = (answerText: string) => verifyClaimSupport({
      question,
      answerText,
      authorities: [unitOf(entry)],
      askedAct: null,
      corpus: { editionOk: true },
      producerViews: [producerView([unitOf(entry)])],
      routeAuthoredLines: new Set<string>(),
      governingCheck: true,
      granteeAttestations: new Map(),
      forumSetting: "House",
    });
    const order = entry.order;
    assert.equal(denied(`Bottom line:\nYes. ${witness}. [${order}]\nWhat this means:\nNo. ${witness}. [${order}]`).ok, false, "later section No");
    assert.equal(denied(`Bottom line:\nYes. ${paraphrase} [${order}]\nWhat this means:\nNo. ${paraphrase} [${order}]`).ok, false, "later paraphrase No");
    assert.equal(denied(`Bottom line:\nYes. ${witness}. [${order}] No. ${witness}. [${order}]`).ok, false, "later sentence No");
    const chapeau = "The following rules apply until the notice is called.";
    const grant = "A member may— withdraw a notice of motion.";
    assert.equal(denied(`Bottom line:\nNo. ${chapeau} [${order}] ${grant} [${order}]`).ok, false, "No on a cited chapeau");
    assert.equal(denied(`Bottom line:\nYes. ${witness}. [${order}]\nWhat this means:\nNo. ${chapeau} [${order}] ${grant} [${order}]`).ok, false, "later No on a cited chapeau");
    assert.equal(denied(`Bottom line:\nYes. ${chapeau} A member may— withdraw a notice of motion [${order}] No. ${chapeau} A member may— withdraw a notice of motion [${order}]`).ok, false, "bare No after a citation");
    assert.equal(denied(`Bottom line:\nYes. ${witness}. [${order}] No.`).ok, false, "bare No at the end of the bottom line");
    assert.equal(denied(`Bottom line:\nYes. ${witness}. [${order}]\nWhat this means:\nNo.`).ok, false, "bare No in a later section");
    const fullwidthNo = "\uFF2E\uFF4F.";
    assert.equal(denied(`Bottom line:\n${fullwidthNo} ${witness}. [${order}]`).ok, false, "fullwidth No on the bottom line");
    assert.equal(denied(`Bottom line:\nYes. ${witness}. [${order}]\nWhat this means:\n${fullwidthNo} ${witness}. [${order}]`).ok, false, "fullwidth No in a later section");
    assert.equal(denied(`Bottom line:\nYes. ${witness}. [${order}]\nWhat this means:\n${fullwidthNo} ${chapeau} [${order}] ${grant} [${order}]`).ok, false, "fullwidth No on a cited chapeau");
    const smallNo = "\u0274\u1D0F.";
    assert.equal(denied(`Bottom line:\nYes. ${chapeau} A member may— withdraw a notice of motion [${order}] ${fullwidthNo} ${chapeau} A member may— withdraw a notice of motion [${order}]`).ok, false, "fullwidth No after a citation");
    assert.equal(denied(`Bottom line:\nYes. ${witness}. [${order}]\nWhat this means:\n${smallNo} ${witness}. [${order}]`).ok, false, "small-capital No");
    assert.equal(denied(`Bottom line:\nYes. ${chapeau} A member may— withdraw a notice of motion [${order}] ${smallNo} ${chapeau} A member may— withdraw a notice of motion [${order}]`).ok, false, "small-capital No after a citation");
    const lookalikes = [
      ["Greek", "\u039Do."],
      ["Coptic", "\u2C9A\u2C9F."],
      ["Lisu", "\uA4E0\uA4F3."],
      ["parenthesized", "\u24A9\u24AA."],
      ["regional", "\u{1F1F3}\u{1F1F4}."],
      ["mixed", "\u0274\u043E."],
    ] as const;
    for (const [name, token] of lookalikes) {
      assert.equal(denied(`Bottom line:\nYes. ${witness}. [${order}]\nWhat this means:\n${token} ${witness}. [${order}]`).ok, false, `${name} No in a later section`);
      assert.equal(denied(`Bottom line:\nYes. ${chapeau} A member may— withdraw a notice of motion [${order}] ${token} ${chapeau} A member may— withdraw a notice of motion [${order}]`).ok, false, `${name} No after a citation`);
    }
    const enclosed = [
      ["negative circled", "\u{1F15D}\u{1F15E}."],
      ["negative squared", "\u{1F17D}\u{1F17E}."],
      ["underscore", "_No._"],
    ] as const;
    for (const [name, token] of enclosed) {
      assert.equal(denied(`Bottom line:\nYes. ${witness}. [${order}]\nWhat this means:\n${token} ${witness}. [${order}]`).ok, false, `${name} No in a later section`);
      assert.equal(denied(`Bottom line:\nYes. ${chapeau} A member may— withdraw a notice of motion [${order}] ${token} ${chapeau} A member may— withdraw a notice of motion [${order}]`).ok, false, `${name} No after a citation`);
    }
    const skeletons = [
      ["Cherokee", "\u13C1\u13A3."],
      ["Cherokee small", "\uAB91\uAB73."],
      ["Old Italic", "\u{1030D}\u{1030F}."],
      ["Gothic", "\u{1033D}\u{1033F}."],
      ["N with descender", "\uA790o."],
      ["N with dot", "\u1E44o."],
      ["combining dot", "N\u0307o."],
      ["combining low line", "N\u0332o\u0332."],
      ["Coptic small", "\u2C9B\u2C9F."],
    ] as const;
    for (const [name, token] of skeletons) {
      assert.equal(denied(`Bottom line:\n${token} ${witness}. [${order}]`).ok, false, `${name} No on the bottom line`);
      assert.equal(denied(`Bottom line:\nYes. ${paraphrase} [${order}]\nWhat this means:\n${token} ${paraphrase} [${order}]`).ok, false, `${name} No in a later paraphrase`);
      assert.equal(denied(`Bottom line:\nYes. ${chapeau} A member may— withdraw a notice of motion [${order}] ${token} ${chapeau} A member may— withdraw a notice of motion [${order}]`).ok, false, `${name} No after a citation`);
    }
    const emphasisedYes = verifyClaimSupport({
      question,
      answerText: `Bottom line:\n\`Yes.\` ${witness}. [${order}]`,
      authorities: [unitOf(entry)],
      askedAct: null,
      corpus: { editionOk: true },
      producerViews: [producerView([unitOf(entry)])],
      routeAuthoredLines: new Set<string>(),
      governingCheck: true,
      granteeAttestations: new Map(),
      forumSetting: "House",
    });
    assert.equal(emphasisedYes.ok, true, "backtick-wrapped Yes");
    const onlyBefore = "The following rules apply only before the notice is called. A member may— withdraw a notice of motion";
    const onlyContent = [
      "(1) The following rules apply only before the notice is called.",
      "(2) A member may—",
      "(a) withdraw a notice of motion; or",
      "(b) amend a notice of motion.",
    ].join("\n");
    const onlyEntry = item({
      id: "only-before-chapeau",
      key: "so-9094",
      order: "SO 9094",
      question,
      actor: "member",
      verb: "withdraw",
      attested: "A member may— withdraw a notice of motion",
      content: onlyContent,
    });
    const onlyAnswer = verifyClaimSupport({
      question,
      answerText: `Bottom line:\n${onlyBefore}. [${onlyEntry.order}]`,
      authorities: [unitOf(onlyEntry)],
      askedAct: null,
      corpus: { editionOk: true },
      producerViews: [producerView([unitOf(onlyEntry)])],
      routeAuthoredLines: new Set<string>(),
      governingCheck: true,
      granteeAttestations: new Map(),
      forumSetting: "House",
    });
    assert.equal(onlyAnswer.ok, true, "only-before chapeau stays accepted");
  });
  withFlags("1", "1", undefined, () => {
    assert.equal(answer(witness, null).ok, false, "selector off serving verifier");
    assert.equal(answer(whole, null).ok, false, "selector off whole order");
  });
});

test("a non-chapeau sibling and a lead alone stay outside the chosen grant", () => {
  const question = "Can a member withdraw a notice of motion?";
  const claim = "A member may withdraw a notice of motion";
  const siblings = [
    [
      "independent grant",
      ["(1) A member may amend a notice of motion.", "(2) A member may—", "(a) withdraw a notice of motion; or", "(b) move a question."].join("\n"),
      "A member may amend a notice of motion. A member may— withdraw a notice of motion",
    ],
    [
      "duty",
      ["(1) The Clerk must record the notice.", "(2) A member may—", "(a) withdraw a notice of motion; or", "(b) amend a notice of motion."].join("\n"),
      "The Clerk must record the notice. A member may— withdraw a notice of motion",
    ],
    [
      "other actor",
      ["(1) The Speaker may adjourn the House.", "(2) A member may—", "(a) withdraw a notice of motion; or", "(b) amend a notice of motion."].join("\n"),
      "The Speaker may adjourn the House. A member may— withdraw a notice of motion",
    ],
  ] as const;
  const lead = [
    "(1) A member may, before the notice is called,—",
    "(a) withdraw a notice of motion; or",
    "(b) amend a notice of motion.",
  ].join("\n");
  const leadOnly = "A member may, before the notice is called,—";
  const leadItem = "A member may, before the notice is called,— withdraw a notice of motion";
  const leadClaim = "A member may withdraw a notice of motion before the notice is called";
  const clerk = [
    "(1) The Clerk may withdraw a notice of motion.",
    "(2) A member may—",
    "(a) withdraw a notice of motion; or",
    "(b) amend a notice of motion.",
  ].join("\n");
  const unitFor = (content: string) => ({
    sectionId: "so-9094",
    citationLabel: "SO 9094",
    documentCorpus: "standing_orders" as const,
    heading: HEADING,
    path: [...PATH],
    sectionContent: content,
  });
  const held = (content: string, text: string, served: string, bundle: GranteeAttestationBundle | null) => checkHolder(
    { proposition: served, text: served, isFirstBottomLine: false },
    { unit: unitFor(content), citation: "SO 9094", text, scope: text, kind: "sentence", listItems: [] },
    question,
    { governingCheck: true, attestations: new Map(bundle ? [["so-9094", bundle]] : []), setting: "House", servedClaim: served },
  );
  const built = (content: string, quote: string) => buildGranteeAttestationBundle({
    candidate: { sectionId: "so-9094", sectionKey: "so-9094", heading: HEADING, path: PATH, sectionContent: content },
    assessment: { operativeRuleQuote: quote, actorInRule: "member", actionInRule: "withdraw", forumInRule: "house", governsDirectly: true },
    params: HYBRID_RETRIEVAL_PARAMS,
  });
  withFlags("1", "1", "1", () => {
    for (const [name, content, text] of siblings) {
      const bundle = built(content, "A member may— withdraw a notice of motion");
      assert.equal(bundle?.attestation.formEnum, "NAMED_ACTOR_MAY", name);
      assert.equal(held(content, text, claim, null), "verify_holder_asked", `${name} no bundle`);
      assert.equal(held(content, text, claim, bundle), "verify_holder_asked", `${name} bundle`);
    }
    const bundle = built(lead, "A member may, before the notice is called,— withdraw a notice of motion");
    assert.equal(bundle?.attestation.formEnum, "NAMED_ACTOR_MAY");
    assert.equal(held(lead, leadOnly, leadClaim, null), "verify_holder_asked", "lead alone no bundle");
    assert.equal(held(lead, leadOnly, leadClaim, bundle), "verify_holder_asked", "lead alone bundle");
    const independent = [
      [
        "notice book",
        ["(1) The Clerk keeps the notice book only in the Chamber.", "(2) A member may—", "(a) withdraw a notice of motion; or", "(b) amend a notice of motion."].join("\n"),
        "The Clerk keeps the notice book only in the Chamber. A member may— withdraw a notice of motion",
      ],
      [
        "sitting",
        ["(1) The House sits until six o'clock.", "(2) A member may—", "(a) withdraw a notice of motion; or", "(b) amend a notice of motion."].join("\n"),
        "The House sits until six o'clock. A member may— withdraw a notice of motion",
      ],
    ] as const;
    for (const [name, content, text] of independent) {
      const bundle = built(content, "A member may— withdraw a notice of motion");
      assert.equal(held(content, text, claim, null), "verify_holder_asked", `${name} is not a chapeau`);
      assert.equal(held(content, text, claim, bundle), "verify_holder_asked", `${name} bundle is not a chapeau`);
      const served = verifyClaimSupport({
        question,
        answerText: `Bottom line:\n${text}. [SO 9094]`,
        authorities: [unitFor(content)],
        askedAct: null,
        corpus: { editionOk: true },
        producerViews: [producerView([unitFor(content)])],
        routeAuthoredLines: new Set<string>(),
        governingCheck: true,
        granteeAttestations: new Map(),
        forumSetting: "House",
      });
      assert.equal(served.ok, false, `${name} composed witness stays refused`);
    }
    const chapeaus = [
      ["these rules", "These rules apply until the notice is called."],
      ["provisions below", "The provisions below apply until the notice is called."],
      ["rules below", "The rules below govern until the notice is called."],
      ["limiter first", "Until the notice is called, the following rules apply."],
      ["preface in committee", "In committee, the following provisions apply until the notice is called."],
      ["preface purposes", "For the purposes of this order, the following rules apply until the notice is called."],
      ["before noon", "Before noon, these rules apply."],
      ["following is", "The following is the procedure until the notice is called."],
      ["as follows", "The procedure until the notice is called is as follows."],
      ["conditions below", "The conditions below apply until the notice is called."],
      ["powers below", "The powers below apply until the notice is called."],
      ["clauses below", "The clauses below apply until the notice is called."],
      ["orders below", "The orders below apply until the notice is called."],
      ["in force", "These rules are in force until the notice is called."],
      ["operate", "These rules operate until the notice is called."],
      ["set out below", "The rules set out below apply until the notice is called."],
      ["all rules below", "All rules below apply until the notice is called."],
      ["each rule below", "Each rule below applies until the notice is called."],
    ] as const;
    for (const [name, sentence] of chapeaus) {
      const content = ["(1) " + sentence, "(2) A member may—", "(a) withdraw a notice of motion; or", "(b) amend a notice of motion."].join("\n");
      const text = `${sentence} A member may— withdraw a notice of motion`;
      assert.equal(held(content, text, text, null), null, `${name} chapeau`);
      const served = verifyClaimSupport({
        question,
        answerText: `Bottom line:\n${text}. [SO 9094]`,
        authorities: [unitFor(content)],
        askedAct: null,
        corpus: { editionOk: true },
        producerViews: [producerView([unitFor(content)])],
        routeAuthoredLines: new Set<string>(),
        governingCheck: true,
        granteeAttestations: new Map(),
        forumSetting: "House",
      });
      assert.equal(served.ok, true, `${name} serving`);
    }
    const falseFollowing = [
      "(1) The Clerk applies the following notice book only in the Chamber.",
      "(2) A member may—",
      "(a) withdraw a notice of motion; or",
      "(b) amend a notice of motion.",
    ].join("\n");
    const falseText = "The Clerk applies the following notice book only in the Chamber. A member may— withdraw a notice of motion";
    assert.equal(held(falseFollowing, falseText, claim, null), "verify_holder_asked", "following inside an independent rule");
    const falseServed = verifyClaimSupport({
      question,
      answerText: `Bottom line:\n${falseText}. [SO 9094]`,
      authorities: [unitFor(falseFollowing)],
      askedAct: null,
      corpus: { editionOk: true },
      producerViews: [producerView([unitFor(falseFollowing)])],
      routeAuthoredLines: new Set<string>(),
      governingCheck: true,
      granteeAttestations: new Map(),
      forumSetting: "House",
    });
    assert.equal(falseServed.ok, false, "following inside an independent rule stays refused");
    const ownRules = [
      "The rules apply to the Clerk only in the Chamber.",
      "The rules apply only to the Clerk.",
      "Those rules apply only to the Clerk.",
    ];
    for (const sentence of ownRules) {
      const content = ["(1) " + sentence, "(2) A member may—", "(a) withdraw a notice of motion; or", "(b) amend a notice of motion."].join("\n");
      const text = `${sentence} A member may— withdraw a notice of motion`;
      assert.equal(held(content, text, claim, null), "verify_holder_asked", `${sentence} is its own rule`);
      const served = verifyClaimSupport({
        question,
        answerText: `Bottom line:\n${text}. [SO 9094]`,
        authorities: [unitFor(content)],
        askedAct: null,
        corpus: { editionOk: true },
        producerViews: [producerView([unitFor(content)])],
        routeAuthoredLines: new Set<string>(),
        governingCheck: true,
        granteeAttestations: new Map(),
        forumSetting: "House",
      });
      assert.equal(served.ok, false, `${sentence} stays refused`);
    }
    assert.equal(held(lead, leadItem, leadClaim, null), null, "lead with the chosen grant");
    assert.equal(held(lead, leadItem, leadClaim, bundle), null, "bundle lead with the chosen grant");
    const clerkBundle = built(clerk, "A member may— withdraw a notice of motion");
    assert.equal(clerkBundle?.attestation.formEnum, "NAMED_ACTOR_MAY", "guarded may-lead bundle");
    const clerkEntry = item({
      id: "clerk-lead-on",
      key: "so-9094",
      order: "SO 9094",
      question,
      actor: "member",
      verb: "withdraw",
      attested: "A member may— withdraw a notice of motion",
      content: clerk,
    });
    const admit = (bundle: GranteeAttestationBundle | null) => createHybridAdmissionGuards(question, {
      setting: "House",
      actor: "member",
      governingCheck: true,
    })(sourceOf(clerkEntry), bundle);
    assert.equal(admit(null), "grantee_guard", "no bundle stays guarded");
    assert.equal(admit(clerkBundle), null, "verified bundle admits the guarded may-lead");
  });
  withFlags("1", "1", undefined, () => {
    const bundle = built(clerk, "A member may— withdraw a notice of motion");
    assert.equal(bundle, null, "selector off builds no bundle");
    const entry = item({
      id: "clerk-lead",
      key: "so-9094",
      order: "SO 9094",
      question,
      actor: "member",
      verb: "withdraw",
      attested: "A member may— withdraw a notice of motion",
      content: clerk,
    });
    const admitted = createHybridAdmissionGuards(question, { setting: "House", actor: "member", governingCheck: true })(sourceOf(entry), bundle);
    assert.equal(admitted, "grantee_guard", "selector off admission");
    assert.equal(held(clerk, "A member may— withdraw a notice of motion", "A member may— withdraw a notice of motion", null), "verify_holder_asked", "selector off lead witness");
    for (const [name, content, text] of siblings) {
      assert.equal(built(content, "A member may— withdraw a notice of motion"), null, `selector off ${name} bundle`);
      assert.equal(held(content, text, claim, null), null, `selector off ${name}`);
    }
  });
});

test("the selector does not change which unit is admitted", () => {
  const admit = (entry: Item, bundle: GranteeAttestationBundle | null) => createHybridAdmissionGuards(entry.question, {
    setting: "House",
    actor: entry.actor,
    governingCheck: true,
  })(sourceOf(entry), bundle);
  withFlags("1", "1", undefined, () => {
    const unguarded = bundleOf(DIFF_QUAL);
    const guarded = bundleOf(GUARDED_QUAL);
    assert.equal(admit(DIFF_QUAL, null), null);
    assert.equal(admit(DIFF_QUAL, unguarded), null);
    assert.equal(admit(GUARDED_QUAL, null), "grantee_guard");
    assert.equal(admit(GUARDED_QUAL, guarded), null);
    withFlags("1", "1", "1", () => {
      assert.equal(admit(DIFF_QUAL, null), null, "unguarded stays admitted");
      assert.equal(admit(DIFF_QUAL, unguarded), null);
      assert.equal(admit(GUARDED_QUAL, null), "grantee_guard", "guarded still needs the attestation");
      assert.equal(admit(GUARDED_QUAL, guarded), null);
    });
  });
});
