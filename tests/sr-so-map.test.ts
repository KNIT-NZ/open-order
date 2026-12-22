// The reviewed ruling-to-order map: both gate limbs, the pinned bytes, and the two consumers.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { producerView, verifyClaimSupport, type VerifierInput, type VerifierUnit } from "../lib/ai/claim-support-verifier";
import {
  governingSoForRuling,
  loadMapRows,
  reviewStateAllowsGoverning,
  rowMayGovern,
  soPinAllowsGoverning,
  type SrSoMapRow,
} from "../lib/authority/sr-so-map";
import { countClaimFailure } from "../lib/citations/grammar";

const MAP_SHA256 = "31dfb84c6be4e12d4c83a3640ade58549d342399d96a7fda29791224508970ae";
const ELIGIBLE = 136;

const mapBytes = readFileSync(new URL("../data/authority/SR-SO-MAP-v1d.tsv", import.meta.url));

function probeRows(): SrSoMapRow[] {
  const extra: SrSoMapRow[] = [
    { ruling: "probe-amb", so_pin: "so-115", confidence: "single", reason: "ambiguous", evidence_line: "L1", review_state: "ambiguous" },
    { ruling: "probe-unk", so_pin: "so-115", confidence: "single", reason: "unreviewed", evidence_line: "L1", review_state: "unreviewed-unknown" },
    { ruling: "probe-head", so_pin: "so-115", confidence: "single", reason: "heading", evidence_line: "L1", review_state: "heading-level-unreviewed: subclause check required before governing use" },
    { ruling: "probe-empty", so_pin: "", confidence: "none", reason: "empty", evidence_line: "L1", review_state: "reviewed" },
    { ruling: "probe-blank", so_pin: "   ", confidence: "none", reason: "blank", evidence_line: "L1", review_state: "explicit-so-ref-verified-v2" },
  ];
  return [...loadMapRows(), ...extra];
}

/** Throws when a gate admits a row that must not govern. */
function assertEligibleUse(rows: readonly SrSoMapRow[], gate: (row: SrSoMapRow) => boolean): void {
  const used = rows.filter(gate);
  const bad = used.filter((row) => !reviewStateAllowsGoverning(row.review_state)
    || !soPinAllowsGoverning(row.so_pin)
    || row.reason === "general-practice"
    || row.review_state === "ambiguous"
    || row.review_state === "unreviewed-unknown"
    || row.review_state.startsWith("heading-level-unreviewed"));
  if (bad.length > 0) throw new Error("ineligible governing row");
}

test("the map bytes and the eligible count are pinned", () => {
  assert.equal(createHash("sha256").update(mapBytes).digest("hex"), MAP_SHA256);
  const rows = loadMapRows();
  assert.equal(rows.length, 1337);
  const eligible = rows.filter(rowMayGovern);
  assert.equal(eligible.length, ELIGIBLE);
  assert.equal(eligible.filter((row) => governingSoForRuling(row.ruling) !== null).length, 133);
  assert.equal(eligible.filter((row) => row.so_pin.startsWith("act.")).length, 3);
});

test("ambiguous, unreviewed-unknown, heading-level-unreviewed and general-practice rows are never governing", () => {
  const rows = loadMapRows();
  const used = new Set(rows.filter(rowMayGovern).map((row) => row.ruling));
  for (const row of rows) {
    const blocked = row.review_state === "ambiguous"
      || row.review_state === "unreviewed-unknown"
      || row.review_state.startsWith("heading-level-unreviewed")
      || row.reason === "general-practice"
      || row.so_pin === "unknown"
      || row.so_pin.trim() === "";
    if (blocked) assert.equal(used.has(row.ruling), false, row.ruling);
  }
  assert.equal(rows.some((row) => row.review_state.startsWith("heading-level-unreviewed")), false);
  assert.equal(rowMayGovern({ review_state: "ambiguous", so_pin: "so-115" }), false);
  assert.equal(rowMayGovern({ review_state: "unreviewed-unknown", so_pin: "so-115" }), false);
  assert.equal(rowMayGovern({ review_state: "heading-level-unreviewed: subclause check required before governing use", so_pin: "so-121" }), false);
  assert.equal(rowMayGovern({ review_state: "reviewed", so_pin: "unknown" }), false);
  assert.equal(rowMayGovern({ review_state: "reviewed", so_pin: "" }), false);
  assert.equal(rowMayGovern({ review_state: "reviewed", so_pin: "   " }), false);
  assert.equal(rowMayGovern({ review_state: "Reviewed", so_pin: "so-6" }), false);
  assert.equal(soPinAllowsGoverning("unknown"), false);
  assert.equal(governingSoForRuling("2/1"), null);
  assert.equal(governingSoForRuling("99/3"), null);
  assert.equal(governingSoForRuling("1/1"), null);
  assert.equal(governingSoForRuling("162/1"), null);
  assert.deepEqual(governingSoForRuling("2/3"), { parentCpk: "SO 6", cpk: "SO 6" });
  assert.deepEqual(governingSoForRuling("SR 13/1"), { parentCpk: "SO 53", cpk: "SO 53(1)" });
});

test("limb 1 guard mutation: removing the review allowlist admits a pinned ambiguous row", () => {
  const rows = probeRows();
  const withoutLimb1 = (row: SrSoMapRow) => soPinAllowsGoverning(row.so_pin);
  assert.throws(() => assertEligibleUse(rows, withoutLimb1));
  assert.doesNotThrow(() => assertEligibleUse(rows, rowMayGovern));
});

test("limb 2 guard mutation: removing the pin check admits a general-practice row", () => {
  const rows = probeRows();
  const withoutLimb2 = (row: SrSoMapRow) => reviewStateAllowsGoverning(row.review_state);
  assert.throws(() => assertEligibleUse(rows, withoutLimb2));
  assert.doesNotThrow(() => assertEligibleUse(rows, rowMayGovern));
});

const MINUTES = "A member may speak for 10 minutes.";
const ruling = (label: string, body = MINUTES) => ({ citationLabel: label, sectionContent: body, documentCorpus: "speakers_rulings" });
const order = (label: string, body = MINUTES) => ({ citationLabel: label, sectionContent: body, documentCorpus: "standing_orders" });

test("an eligible pin supplies the governing order for a ruling count, and an ineligible row does not", () => {
  const claim = "A member may speak for 10 minutes [SR 2/3].";
  assert.equal(countClaimFailure(claim, [ruling("2/3")]), "sr");
  assert.equal(countClaimFailure(claim, [ruling("2/3"), order("SO 6", "A member may speak for 5 minutes.")]), "no_match");
  assert.equal(countClaimFailure(claim, [ruling("2/3", "A member may speak."), order("SO 6")]), "sr");
  assert.equal(countClaimFailure(claim, [ruling("2/3"), order("SO 6")]), null);
  assert.equal(countClaimFailure("A member may speak for 10 minutes [SR 2/1].", [ruling("2/1"), order("SO 6")]), "sr");
  assert.equal(countClaimFailure("A member may speak for 10 minutes [SR 99/3].", [ruling("99/3"), order("SO 115", MINUTES)]), "sr");
  assert.equal(countClaimFailure("A member may speak for 10 minutes [SR 1/1].", [ruling("1/1"), order("SO 1", MINUTES)]), "sr");
  assert.equal(countClaimFailure("A member may speak for 10 minutes [SR 162/1].", [ruling("162/1"), order("SO 386", MINUTES)]), "sr");
  assert.equal(countClaimFailure("A member may speak for 10 minutes [SR 12/3].", [ruling("12/3")]), "sr");
});

const QUOTE = "The House may suspend the sitting when the Speaker so decides.";
const HOUSE_Q = "May the House suspend the sitting?";

function verify(answer: string, authorities: VerifierUnit[]): string[] {
  const input: VerifierInput = {
    question: HOUSE_Q,
    answerText: `Bottom line:\n${answer}`,
    authorities,
    askedAct: null,
    corpus: { editionOk: true },
    producerViews: [producerView(authorities)],
    routeAuthoredLines: new Set<string>(),
  };
  const result = verifyClaimSupport(input);
  return result.ok ? [] : result.codes;
}

test("an eligible pin attests a regulating claim only when the admitted order supports it", () => {
  const sr = (label: string, body = QUOTE): VerifierUnit => ({
    sectionId: label, citationLabel: label, documentCorpus: "speakers_rulings", heading: "Ruling", sectionContent: body,
  });
  const so = (label: string, body = QUOTE): VerifierUnit => ({
    sectionId: label, citationLabel: label, documentCorpus: "standing_orders", heading: "Order", sectionContent: body,
  });
  const claim = `${QUOTE} [SR 2/3].`;
  assert.deepEqual(verify(claim, [sr("2/3")]), ["verify_regulating_only"]);
  assert.deepEqual(verify(claim, [sr("2/3"), so("SO 6", "The House may adjourn.")]), ["verify_regulating_only"]);
  assert.deepEqual(verify(claim, [sr("2/3"), so("SO 6")]), []);
  assert.deepEqual(verify(`${QUOTE} [SR 2/1].`, [sr("2/1"), so("SO 6")]), ["verify_regulating_only"]);
  assert.deepEqual(verify(`${QUOTE} [SR 99/3].`, [sr("99/3"), so("SO 6")]), ["verify_regulating_only"]);
  assert.deepEqual(verify(`${QUOTE} [SR 162/1].`, [sr("162/1"), so("SO 386")]), ["verify_regulating_only"]);
  assert.deepEqual(verify(`${QUOTE} [SR 14/1].`, [sr("SR 14/1"), so("SO 1")]), ["verify_regulating_only"]);
});
