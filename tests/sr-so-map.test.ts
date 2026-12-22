// The reviewed ruling-to-order map: both gate limbs, the pinned bytes, and the two consumers.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { producerView, verifyClaimSupport, type VerifierInput, type VerifierUnit } from "../lib/ai/claim-support-verifier";
import {
  governingSoForRuling,
  loadMapRows,
  mapCandidatePaths,
  readMapFile,
  resolveSoPin,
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

test("limb 2 guard mutation: Unknown and spaced unknown stay unset", () => {
  const probes: SrSoMapRow[] = [
    { ruling: "probe-unknown-case", so_pin: "Unknown", confidence: "none", reason: "case", evidence_line: "L1", review_state: "reviewed" },
    { ruling: "probe-unknown-space", so_pin: " unknown ", confidence: "none", reason: "space", evidence_line: "L1", review_state: "reviewed" },
  ];
  const exactOnly = (row: SrSoMapRow) => reviewStateAllowsGoverning(row.review_state)
    && row.so_pin !== "unknown"
    && row.so_pin.trim() !== "";
  assert.equal(probes.filter(exactOnly).length, 2);
  assert.equal(probes.filter(rowMayGovern).length, 0);
  assert.equal(soPinAllowsGoverning("Unknown"), false);
  assert.equal(soPinAllowsGoverning(" unknown "), false);
});

test("the loader reads the fallback path when the primary path is missing", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sr-so-map-"));
  const fallback = path.join(dir, "SR-SO-MAP-v1d.tsv");
  writeFileSync(fallback, mapBytes);
  const missing = path.join(dir, "absent.tsv");
  const bytes = readMapFile([missing, fallback]);
  assert.ok(bytes);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), MAP_SHA256);
  assert.equal(readMapFile([missing]), null);
  const candidates = mapCandidatePaths();
  assert.equal(candidates[1], path.join(process.cwd(), "data/authority/SR-SO-MAP-v1d.tsv"));
  assert.equal(candidates[0].endsWith(`${path.sep}data${path.sep}authority${path.sep}SR-SO-MAP-v1d.tsv`), true);
  rmSync(dir, { recursive: true });
});

const MINUTES = "A member may speak for 10 minutes.";
const ruling = (label: string, body = MINUTES) => ({ citationLabel: label, sectionContent: body, documentCorpus: "speakers_rulings" });
const order = (label: string, body = MINUTES) => ({ citationLabel: label, sectionContent: body, documentCorpus: "standing_orders" });

const COUNT_CLAIM = "A member may speak for 10 minutes [SR 2/3].";

test("sentenceCountFailure: an eligible pin turns an SR-only count withhold into a pass", () => {
  assert.equal(countClaimFailure(COUNT_CLAIM, [ruling("2/3")]), "sr");
  assert.equal(countClaimFailure(COUNT_CLAIM, [ruling("2/3"), order("SO 6")]), null);
});

test("sentenceCountFailure: an ambiguous row stays withheld", () => {
  assert.equal(countClaimFailure("A member may speak for 10 minutes [SR 99/3].", [ruling("99/3"), order("SO 115", MINUTES)]), "sr");
});

test("sentenceCountFailure: a general-practice row stays withheld", () => {
  assert.equal(countClaimFailure("A member may speak for 10 minutes [SR 2/1].", [ruling("2/1"), order("SO 6")]), "sr");
});

test("sentenceCountFailure: a pin whose order is outside the admitted pack stays withheld", () => {
  assert.equal(countClaimFailure(COUNT_CLAIM, [ruling("2/3"), order("SO 121")]), "sr");
});

test("sentenceCountFailure: a pinned order whose text does not support the count stays withheld", () => {
  assert.equal(countClaimFailure(COUNT_CLAIM, [ruling("2/3"), order("SO 6", "A member may speak for 5 minutes.")]), "no_match");
});

const COUNT_SENTENCE = "The report must be presented not more than 15 working days after referral";
const OTHER_SENTENCE = "The report must be presented not more than 5 working days after referral";

test("sentenceCountFailure: each applied pin serves only when its order is admitted and the text passes", () => {
  const applied = loadMapRows().filter((row) => rowMayGovern(row) && resolveSoPin(row.so_pin) !== null);
  assert.equal(applied.length, 133);
  for (const id of ["162/1", "181/5", "226/1"]) assert.equal(governingSoForRuling(id), null, id);
  for (const row of applied) {
    const resolved = governingSoForRuling(row.ruling);
    assert.ok(resolved, row.ruling);
    const marker = /\(([^)]+)\)$/.exec(resolved.cpk)?.[1];
    const supporting = marker ? `(${marker}) ${COUNT_SENTENCE}.` : `${COUNT_SENTENCE}.`;
    const other = marker ? `(${marker}) ${OTHER_SENTENCE}.` : `${OTHER_SENTENCE}.`;
    const claim = `${COUNT_SENTENCE} [SR ${row.ruling}].`;
    const cited = ruling(row.ruling, `${COUNT_SENTENCE}.`);
    const admitted = order(resolved.parentCpk, supporting);
    const mismatched = order(resolved.parentCpk, other);
    assert.notEqual(countClaimFailure(claim, [cited]), null, `${row.ruling} outside the pack`);
    assert.notEqual(countClaimFailure(claim, [cited, mismatched]), null, `${row.ruling} text does not pass`);
    assert.equal(countClaimFailure(claim, [cited, admitted]), null, `${row.ruling} admitted and supported`);
  }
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

test("verifier: an eligible pin turns a regulating-only withhold into a pass", () => {
  const sr = (label: string, body = QUOTE): VerifierUnit => ({
    sectionId: label, citationLabel: label, documentCorpus: "speakers_rulings", heading: "Ruling", sectionContent: body,
  });
  const so = (label: string, body = QUOTE): VerifierUnit => ({
    sectionId: label, citationLabel: label, documentCorpus: "standing_orders", heading: "Order", sectionContent: body,
  });
  const claim = `${QUOTE} [SR 2/3].`;
  assert.deepEqual(verify(claim, [sr("2/3")]), ["verify_regulating_only"]);
  assert.deepEqual(verify(claim, [sr("2/3"), so("SO 6")]), []);
});

test("verifier: an ambiguous row stays withheld", () => {
  const sr: VerifierUnit = {
    sectionId: "99/3", citationLabel: "99/3", documentCorpus: "speakers_rulings", heading: "Ruling", sectionContent: QUOTE,
  };
  const so: VerifierUnit = {
    sectionId: "SO 6", citationLabel: "SO 6", documentCorpus: "standing_orders", heading: "Order", sectionContent: QUOTE,
  };
  assert.deepEqual(verify(`${QUOTE} [SR 99/3].`, [sr, so]), ["verify_regulating_only"]);
});

test("verifier: a general-practice row stays withheld", () => {
  const sr: VerifierUnit = {
    sectionId: "2/1", citationLabel: "2/1", documentCorpus: "speakers_rulings", heading: "Ruling", sectionContent: QUOTE,
  };
  const so: VerifierUnit = {
    sectionId: "SO 6", citationLabel: "SO 6", documentCorpus: "standing_orders", heading: "Order", sectionContent: QUOTE,
  };
  assert.deepEqual(verify(`${QUOTE} [SR 2/1].`, [sr, so]), ["verify_regulating_only"]);
});

test("verifier: a pin whose order is outside the admitted pack stays withheld", () => {
  const sr: VerifierUnit = {
    sectionId: "2/3", citationLabel: "2/3", documentCorpus: "speakers_rulings", heading: "Ruling", sectionContent: QUOTE,
  };
  const other: VerifierUnit = {
    sectionId: "SO 121", citationLabel: "SO 121", documentCorpus: "standing_orders", heading: "Order", sectionContent: QUOTE,
  };
  assert.deepEqual(verify(`${QUOTE} [SR 2/3].`, [sr, other]), ["verify_regulating_only"]);
});

test("verifier: a pinned order whose text does not support the claim stays withheld", () => {
  const sr: VerifierUnit = {
    sectionId: "2/3", citationLabel: "2/3", documentCorpus: "speakers_rulings", heading: "Ruling", sectionContent: QUOTE,
  };
  const so: VerifierUnit = {
    sectionId: "SO 6", citationLabel: "SO 6", documentCorpus: "standing_orders", heading: "Order", sectionContent: "The House may adjourn.",
  };
  assert.deepEqual(verify(`${QUOTE} [SR 2/3].`, [sr, so]), ["verify_regulating_only"]);
});
