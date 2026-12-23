import assert from "node:assert/strict";
import test from "node:test";
import {
  withholdForUnverifiedGoverningAuthority,
  type GoverningAuthorityGuardInput,
  type GoverningAuthorityUnit,
} from "../lib/ai/governing-authority-guard";

const ORDER = "The office does adjourn the debate after written notice.";
const RULING = "The office does adjourn the debate after written notice. The note records SO 812.";

function unit(label: string, body: string, corpus: "standing_orders" | "speakers_rulings" = "standing_orders"): GoverningAuthorityUnit {
  return { citationLabel: label, sectionContent: body, documentCorpus: corpus };
}

function input(overrides: Partial<GoverningAuthorityGuardInput> = {}): GoverningAuthorityGuardInput {
  return {
    nominationCount: 0,
    evidenceRecovery: false,
    actAttestationUnconfirmed: false,
    authorities: [unit("SO 712", ORDER)],
    verification: null,
    ...overrides,
  };
}

const completed = (admittedLabels: string[]) => ({
  verifyCalls: 1,
  skippedReason: null,
  admittedCount: admittedLabels.length,
  admittedLabels,
  verifyStatus: "completed" as const,
});

test("a pack that already governs the asked act is not withheld because verify admitted a different unit", () => {
  assert.equal(withholdForUnverifiedGoverningAuthority(input({
    authorities: [unit("SO 107", ORDER)],
    verification: completed(["SO 844"]),
    packGovernsAskedAct: true,
  })), false);
  assert.equal(withholdForUnverifiedGoverningAuthority(input({
    authorities: [unit("SO 107", ORDER)],
    verification: completed(["SO 844"]),
  })), true);
});

test("shape A withholds when a verified label is absent from the pack", () => {
  assert.equal(withholdForUnverifiedGoverningAuthority(input({
    authorities: [unit("SO 712", ORDER)],
    verification: completed(["SO 844"]),
    actAttestationUnconfirmed: true,
  })), true);
  assert.equal(withholdForUnverifiedGoverningAuthority(input({
    authorities: [unit("SO 712", ORDER)],
    verification: completed(["SO 844"]),
    actAttestationUnconfirmed: false,
  })), true);
});

test("shape B serves when a verified label remains", () => {
  assert.equal(withholdForUnverifiedGoverningAuthority(input({
    authorities: [unit("SO 712", ORDER), unit("SO 713", "A member may reserve the gallery.")],
    verification: completed(["SO 712"]),
    actAttestationUnconfirmed: true,
  })), false);
});

test("shape C serves when verification never ran or was skipped", () => {
  assert.equal(withholdForUnverifiedGoverningAuthority(input({
    verification: null,
    actAttestationUnconfirmed: true,
  })), false);
  assert.equal(withholdForUnverifiedGoverningAuthority(input({
    verification: {
      verifyCalls: 0,
      skippedReason: "no_candidates",
      admittedCount: 0,
      admittedLabels: [],
      verifyStatus: "skipped",
    },
    actAttestationUnconfirmed: true,
  })), false);
});

test("shape D serves when verification completed with no admissions, with or without the act facet", () => {
  for (const facet of [false, true]) {
    assert.equal(withholdForUnverifiedGoverningAuthority(input({
      verification: completed([]),
      actAttestationUnconfirmed: facet,
    })), false, String(facet));
  }
});

test("shape E never restores an empty, nominated, or recovered pack", () => {
  const verification = completed(["SO 844"]);
  assert.equal(withholdForUnverifiedGoverningAuthority(input({
    authorities: [],
    verification,
    actAttestationUnconfirmed: true,
  })), false);
  assert.equal(withholdForUnverifiedGoverningAuthority(input({
    nominationCount: 2,
    verification,
  })), false);
  assert.equal(withholdForUnverifiedGoverningAuthority(input({
    evidenceRecovery: true,
    verification,
  })), false);
});

test("shape F withholds a ruling that cites an order absent from the pack", () => {
  assert.equal(withholdForUnverifiedGoverningAuthority(input({
    authorities: [unit("SR 712/1", RULING, "speakers_rulings")],
  })), true);
  assert.equal(withholdForUnverifiedGoverningAuthority(input({
    authorities: [
      unit("SR 712/1", RULING, "speakers_rulings"),
      unit("SO 812", ORDER),
    ],
  })), false);
});

test("a failed verify withholds only when the act facet is set", () => {
  const failed = {
    verifyCalls: 1,
    skippedReason: null,
    admittedCount: 0,
    admittedLabels: [] as string[],
    verifyStatus: "failed" as const,
  };
  assert.equal(withholdForUnverifiedGoverningAuthority(input({
    verification: failed,
    actAttestationUnconfirmed: true,
  })), true);
  assert.equal(withholdForUnverifiedGoverningAuthority(input({
    verification: failed,
    actAttestationUnconfirmed: false,
  })), false);
});
