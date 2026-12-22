import assert from "node:assert/strict";
import test from "node:test";
import {
  countDirectGovernAdmissions,
  withholdForUnverifiedGoverningAuthority,
  type GoverningAuthorityGuardInput,
  type GoverningAuthorityUnit,
} from "../lib/ai/governing-authority-guard";

const ORDER = "The office does adjourn the debate after written notice.";
const RULING = "The office does adjourn the debate after written notice. The note records SO 812.";
const MINUTE = "A written minute of the proceeding is kept by the office.";

function unit(label: string, body: string, corpus: "standing_orders" | "speakers_rulings" = "standing_orders"): GoverningAuthorityUnit {
  return { citationLabel: label, sectionContent: body, documentCorpus: corpus };
}

function input(overrides: Partial<GoverningAuthorityGuardInput> = {}): GoverningAuthorityGuardInput {
  return {
    nominationCount: 0,
    evidenceRecovery: false,
    actAttestationUnconfirmed: false,
    authorities: [unit("SO 712", ORDER)],
    action: "adjourn the debate",
    verb: "adjourn",
    object: "debate",
    governsDirectlyCount: null,
    ...overrides,
  };
}

test("an attesting order with no facet is left in place", () => {
  assert.equal(withholdForUnverifiedGoverningAuthority(input()), false);
});

test("the act facet withholds an attesting survivor when nothing was nominated or recovered", () => {
  assert.equal(withholdForUnverifiedGoverningAuthority(input({
    actAttestationUnconfirmed: true,
    authorities: [unit("SO 712", ORDER), unit("SO 713", MINUTE)],
  })), true);
});

test("the act facet does not withhold a nominated or recovered pack", () => {
  const authorities = [unit("SO 712", ORDER)];
  assert.equal(withholdForUnverifiedGoverningAuthority(input({
    actAttestationUnconfirmed: true,
    nominationCount: 1,
    authorities,
  })), false);
  assert.equal(withholdForUnverifiedGoverningAuthority(input({
    actAttestationUnconfirmed: true,
    evidenceRecovery: true,
    authorities,
  })), false);
});

test("a ruling that cites an absent order is withheld", () => {
  assert.equal(withholdForUnverifiedGoverningAuthority(input({
    authorities: [unit("SR 712/1", RULING, "speakers_rulings")],
  })), true);
});

test("a ruling co-served with the order it cites is left in place", () => {
  assert.equal(withholdForUnverifiedGoverningAuthority(input({
    authorities: [
      unit("SR 712/1", RULING, "speakers_rulings"),
      unit("SO 812", ORDER),
    ],
  })), false);
});

test("a ruling that cites no order is left in place", () => {
  assert.equal(withholdForUnverifiedGoverningAuthority(input({
    authorities: [unit("SR 714/1", ORDER, "speakers_rulings")],
  })), false);
});

test("verify with no direct governing assessment withholds only when no survivor attests", () => {
  assert.equal(withholdForUnverifiedGoverningAuthority(input({
    authorities: [unit("SO 715", MINUTE)],
    governsDirectlyCount: 0,
  })), true);
  assert.equal(withholdForUnverifiedGoverningAuthority(input({
    authorities: [unit("SO 715", ORDER)],
    governsDirectlyCount: 0,
  })), false);
  assert.equal(withholdForUnverifiedGoverningAuthority(input({
    authorities: [unit("SO 715", MINUTE)],
    governsDirectlyCount: 1,
  })), false);
  assert.equal(withholdForUnverifiedGoverningAuthority(input({
    authorities: [unit("SO 716", MINUTE)],
    governsDirectlyCount: null,
  })), false);
});

test("an empty pack is not flipped", () => {
  assert.equal(withholdForUnverifiedGoverningAuthority(input({
    authorities: [],
    actAttestationUnconfirmed: true,
  })), false);
});

test("the same shape withholds for another order number", () => {
  const first = withholdForUnverifiedGoverningAuthority(input({
    actAttestationUnconfirmed: true,
    authorities: [unit("SO 720", ORDER)],
  }));
  const second = withholdForUnverifiedGoverningAuthority(input({
    actAttestationUnconfirmed: true,
    authorities: [unit("SO 844", ORDER)],
  }));
  assert.equal(first, true);
  assert.equal(second, true);
});

test("direct governing admissions count only boolean true", () => {
  assert.equal(countDirectGovernAdmissions({
    assessments: [
      { governsDirectly: false },
      { governsDirectly: true },
      { governsDirectly: "true" },
    ],
  }), 1);
  assert.equal(countDirectGovernAdmissions(null), 0);
  assert.equal(countDirectGovernAdmissions({ assessments: "no" }), 0);
});
