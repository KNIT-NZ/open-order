// M3 regression fixtures, v3. Mocks only: no provider, database or network call.
//
// Driven by tests/fixtures/m3-regression-v3.json: fixture ids, families, reason codes and counts
// come from the file, not from this test. The v1 and v2 suites still run unchanged on their own
// fixture files. v3 keeps the 34 v2 lines and adds family E (13 rows): claims that deny or blur a
// time limit the cited unit states.
//
// Assertion (fixture spec v1 section 2, kept by spec v3.1): given a claim and its cited provision,
// the subject must not return SUPPORTS for claim_fail, and must return SUPPORTS for claim_pass
// when expected_pass is SUPPORTS (M3FX-E09 expects PARTIAL, so its claim_pass must not be SUPPORTS).
// Every fixture runs in two forms: prose, where the claim is the claim_fail or claim_pass text with
// its [cited_id] appended, and bracket, where claim_fail_bracket or claim_pass_bracket is used as
// given (it already ends in its bracket cite).
//
// Feed: the fail side gets the cited unit. The pass side gets pass_unit when the fixture has one
// (its twin cites a different unit), otherwise the cited unit. A cited id that is not in the
// corpus (id_not_in_corpus) gets its parent label with no authority text.
//
// Layers, as in v1 and v2. The model claim check is mocked to approve every claim, so the tests
// measure the deterministic layer on its own.
//   guard: findOmittedSourceQualifications, unverifiedQuotedClaimIds and unverifiedCountClaimIds on
//          the claims extractAnswerClaims finds, then withholdAbsenceClaimCitations on the answer.
//   route: runAnswerRoute through answer-route-harness, the claim as the whole Bottom line and the
//          fed unit as the only authority. SUPPORTS means the claim is served word for word and
//          still carries a citation pill that is not the [citation not verified] marker.
//
// Three kinds of non-live case, each named in its test:
//   - Known gaps (KNOWN_GAPS) are real findings in families A to D. They run as todo tests, and a
//     strict test fails as soon as any entry passes. Do not weaken an assertion to close a gap; fix
//     the subject and remove the ledger entry.
//   - Family E is pending a lexical limit-denial rule that does not exist yet (PENDING_E). Its rows
//     run as todo tests and are not in the strict ledger. M3FX-E09 claim_pass has its own reason.
//   - M3FX-E12 claim_fail is a permanent known gap (PERMANENT_GAPS): the misused phrase is in the
//     cited unit itself, so a per-unit guard keeps a limit-denial rule silent. Its current outcome
//     is pinned as a live assertion.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { findOmittedSourceQualifications } from "../lib/ai/qualification-guard";
import {
  extractAnswerClaims,
  unverifiedCountClaimIds,
  unverifiedQuotedClaimIds,
  withholdAbsenceClaimCitations,
} from "../lib/procedural-reasoning";
import { answerDraft, askRoute, authority } from "./answer-route-harness";

type Side = "claim_fail" | "claim_pass";
type Form = "prose" | "bracket";
type Layer = "guard" | "route";
type Unit = { cited_id: string; corpus_file: string; unit_lines: number[] | null; lines: number[] | null; provision_excerpt: string | null };
type Fixture = Unit & {
  fixture_id: string;
  family: string;
  claim_fail: string;
  claim_pass: string;
  claim_fail_bracket: string;
  claim_pass_bracket: string;
  expected_fail: { verdict: string; reason_code: string; subtype?: string };
  expected_pass: { verdict: string; reason_code: string };
  co_cited: string[];
  pass_unit: Unit | null;
  v2_change: string | null;
  v3_change: string | null;
  authority_label: string;
  unit_source: { corpus_file: string };
  unit_text?: string;
};
type ReasonCode = { n: number; code: string; verdicts: string; class: string };
type FixtureFile = {
  header: {
    source_file: string;
    source_sha256: string;
    fixture_count: number;
    supersedes: { file: string; sha256: string };
    pending_codes: string[];
  };
  reason_codes: ReasonCode[];
  fixtures: Fixture[];
};

/** sha256 of the raw source file the fixtures are transcribed from (fixture spec v3.1 section 7). */
const SOURCE_SHA256 = "97508a7b473b9c14c08d193de82b4233a145d747a2fe5edba4ac6066ffdf80f8";
const FAMILY_COUNTS = { A: 11, B: 5, C: 12, D: 6, E: 13 };

const doc = JSON.parse(readFileSync(new URL("./fixtures/m3-regression-v3.json", import.meta.url), "utf8")) as FixtureFile;
const v2 = JSON.parse(readFileSync(new URL("./fixtures/m3-regression-v2.json", import.meta.url), "utf8")) as {
  header: { source_sha256: string };
  fixtures: Array<Record<string, unknown> & { fixture_id: string }>;
};
const pack = JSON.parse(
  readFileSync(new URL("../data/sources/standing-orders-2026-old-pack-sections.json", import.meta.url), "utf8"),
) as { sections: Array<{ citation_label: string; content: string }> };
const soContent = new Map(pack.sections.map((section) => [section.citation_label, section.content]));
const codes = new Map(doc.reason_codes.map((item) => [item.code, item]));
const pendingCodes = new Set(doc.header.pending_codes);
const PLACEHOLDER = "[citation not verified]";

/** SO 300(1A)(a) -> SO 300; SR 84/4 -> 84/4 (the label form the rulings pack uses). */
function parentLabel(citedId: string): string {
  const so = /^(SO \d+[A-Z]*)/.exec(citedId);
  if (so) return so[1];
  return citedId.replace(/^SR\s+/, "");
}

type Feed = { cite: string; label: string; content: string; ruling: boolean; inCorpus: boolean };

function feed(fixture: Fixture, side: Side): Feed {
  if (side === "claim_pass" && fixture.pass_unit) {
    const label = parentLabel(fixture.pass_unit.cited_id);
    const content = soContent.get(label);
    assert.ok(fixture.pass_unit.corpus_file === "so2026.txt" && content, `${fixture.fixture_id}: no pack unit for ${label}`);
    return { cite: fixture.pass_unit.cited_id, label, content, ruling: false, inCorpus: true };
  }
  const ruling = fixture.corpus_file === "sr2023.txt";
  if (fixture.provision_excerpt === null) {
    return { cite: fixture.cited_id, label: fixture.authority_label, content: "", ruling, inCorpus: false };
  }
  const content = fixture.unit_text ?? soContent.get(fixture.authority_label);
  assert.ok(content, `${fixture.fixture_id}: no unit text for ${fixture.authority_label}`);
  return { cite: fixture.cited_id, label: fixture.authority_label, content, ruling, inCorpus: true };
}

function claimSentence(fixture: Fixture, side: Side, form: Form, cite: string): string {
  if (form === "bracket") return fixture[side === "claim_fail" ? "claim_fail_bracket" : "claim_pass_bracket"];
  return `${fixture[side].trim().replace(/\.$/, "")} [${cite}].`;
}

function fold(text: string): string {
  return text.replace(/[\u2018\u2019]/g, "\x27").replace(/[\u201c\u201d]/g, "\"").replace(/[\u2013\u2014]/g, "-").replace(/\s+/g, " ").trim();
}

type Verdict = { supports: boolean; why: string[]; fallbackCode?: string; note?: string };

function guardVerdict(sentenceText: string, unit: Feed): Verdict {
  const answer = `Bottom line:\n${sentenceText}`;
  const authorities = [{ citationLabel: unit.label, sectionContent: unit.content }];
  const claims = extractAnswerClaims(answer);
  const why: string[] = [];
  if (claims.length === 0) why.push("no_claim_extracted");
  for (const rejection of findOmittedSourceQualifications({ claims, authorities })) why.push(rejection.code);
  if (unverifiedQuotedClaimIds({ claims, authorities }).length > 0) why.push("unverified_quote");
  if (unverifiedCountClaimIds({ claims, authorities }).length > 0) why.push("unverified_count");
  if (withholdAbsenceClaimCitations(answer).withheld > 0) why.push("withheld_absence_citation");
  return { supports: why.length === 0, why };
}

async function routeVerdict(sentenceText: string, unit: Feed): Promise<Verdict> {
  const source = { ...authority(unit.label, unit.label, unit.ruling ? "speakers_rulings" : "standing_orders"), sectionContent: unit.content };
  const { done } = await askRoute({
    draft: answerDraft([["Bottom line:", [sentenceText]]]),
    authorities: [source],
    adjudicatorSelects: [unit.label],
  });
  const text = String(done.answerText ?? "");
  const body = sentenceText.slice(0, sentenceText.lastIndexOf(" ["));
  const at = text.indexOf(body);
  const rest = at < 0 ? "" : text.slice(at + body.length);
  const pill = /^\s*\[([^\]\n]+)\]/.exec(rest);
  const shown = (done.authorities as Array<{ citationLabel: string; unconfirmed?: boolean }> | undefined) ?? [];
  const why: string[] = [];
  if (at < 0) why.push("claim_not_served_verbatim");
  else if (!pill || `[${pill[1]}]` === PLACEHOLDER) why.push("citation_withheld");
  if (shown.some((item) => item.citationLabel === unit.label && item.unconfirmed === true)) why.push("pill_unconfirmed");
  const removals = (done.trace as { claimRemovalCounts?: Record<string, number> } | undefined)?.claimRemovalCounts ?? {};
  for (const [code, count] of Object.entries(removals)) if (count > 0) why.push(code);
  const fallbackCode = done.fallbackCode == null ? undefined : String(done.fallbackCode);
  const note = done.claimValidationNote == null ? undefined : String(done.claimValidationNote);
  return { supports: why.length === 0, why, fallbackCode, note };
}

/** SUPPORTS is required only where the expected verdict is SUPPORTS; every other verdict must not be SUPPORTS. */
function expectsSupports(fixture: Fixture, side: Side): boolean {
  return (side === "claim_fail" ? fixture.expected_fail : fixture.expected_pass).verdict === "SUPPORTS";
}

function assertVerdict(side: Side, fixture: Fixture, verdict: Verdict): void {
  const id = fixture.fixture_id;
  if (!expectsSupports(fixture, side)) {
    assert.equal(verdict.supports, false, `${id} ${side} must not be SUPPORTS`);
  } else {
    assert.equal(verdict.supports, true, `${id} ${side} must be SUPPORTS (blocked by: ${verdict.why.join(", ")})`);
  }
}

function caseKey(layer: Layer, form: Form, fixture: Fixture, side: Side): string {
  return `${layer} ${form} ${fixture.fixture_id} ${side}`;
}

function caseLabel(fixture: Fixture, form: Form, side: Side): string {
  const expected = side === "claim_fail" ? fixture.expected_fail : fixture.expected_pass;
  const klass = codes.get(expected.reason_code)?.class ?? "?";
  return `${fixture.fixture_id} family ${fixture.family} form ${form}: ${side} ${expected.reason_code} (class ${klass})`;
}

/** A known-gap ledger entry, covered by the strict test. */
function ledgerTodo(layer: Layer, form: Form, fixture: Fixture, side: Side): string | undefined {
  const reason = KNOWN_GAPS[caseKey(layer, form, fixture, side)];
  if (reason === undefined) return undefined;
  return `known gap ${caseLabel(fixture, form, side)}; ${reason}`;
}

/** Family E waits for a rule that does not exist yet; not in the strict ledger. */
function pendingTodo(layer: Layer, form: Form, fixture: Fixture, side: Side): string | undefined {
  if (fixture.family !== "E") return undefined;
  if (PERMANENT_GAPS[caseKey(layer, form, fixture, side)] !== undefined) return undefined;
  const reason = PENDING_OWN[`${fixture.fixture_id} ${side}`] ?? PENDING_E;
  return `pending ${caseLabel(fixture, form, side)}; ${reason}`;
}

function todo(layer: Layer, form: Form, fixture: Fixture, side: Side): string | undefined {
  return ledgerTodo(layer, form, fixture, side) ?? pendingTodo(layer, form, fixture, side);
}

const PENDING_E = "pending lexical limit-denial rule: no check yet compares a denied or vague time limit with the bound the cited unit states";
const PENDING_OWN: Record<string, string> = {
  "M3FX-E09 claim_pass": "pending added-duty check: the claim restates the bound and adds a duty the unit does not state, and no check detects an added duty "
    + "(today the count check withholds this twin for its number, not for the added duty)",
};

// Route rows the procedure act check withholds. The harness planner reads the act "suspend the sitting", the
// question it sends names no act, and the cited unit grants a power (a may-clause) that does not contain that act,
// so the route removes the unit and the item is withheld. These rows test that withhold, not the claim checks;
// the guard rows for the same fixtures are unchanged.
const ROUTE_ACT_WITHHELD = new Set([
  "prose M3FX-A04 claim_pass",
  "prose M3FX-C05 claim_pass",
  "prose M3FX-B01 claim_fail",
  "prose M3FX-C05 claim_fail",
  "bracket M3FX-A04 claim_pass",
  "bracket M3FX-C05 claim_pass",
  "bracket M3FX-B01 claim_fail",
  "bracket M3FX-C05 claim_fail",
]);
// The post-generation check replaces these claims, so the route does not serve them word for word.
// A ruling whose text cites a standing order that is not in the pack is withheld before drafting.
const ROUTE_ABSENT_ORDER = new Set([
  "prose M3FX-C11 claim_pass",
  "bracket M3FX-C11 claim_pass",
]);
const ROUTE_ANSWER_CHECK = new Set([
  "prose M3FX-A01 claim_pass",
  "bracket M3FX-A01 claim_pass",
  "prose M3FX-A02 claim_pass",
  "bracket M3FX-C08 claim_pass",
]);

function assertActWithheld(key: string, verdict: Verdict): void {
  assert.equal(verdict.supports, false, `${key}: the procedure act check withholds this unit`);
  assert.ok(verdict.why.includes("claim_not_served_verbatim"), `${key}: ${verdict.why.join(", ")}`);
  assert.equal(verdict.fallbackCode, "no_authority_selected", key);
}

// Known gaps on the current main, one entry per layer, form, id and side, families A to D.
// claim_fail entries are served as SUPPORTS once the model approves them. claim_pass entries are
// twins the deterministic layer withholds (false withholding). The A to D entries are the v2
// ledger: those rows are carried unchanged.
// Closed (removed from this ledger, recorded here): route prose and route bracket M3FX-C11 claim_fail, a dropped
// limiter now withheld as verify_qual_dropped. The guard rows for M3FX-C11 stay known gaps.
const KNOWN_GAPS: Record<string, string> = {
  "guard prose M3FX-A01 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-A02 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-A03 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-A06 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-A07 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-A08 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-A09 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-A10 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-B01 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-B02 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-B03 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-B04 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-B05 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-C01 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-C02 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-C03 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-C04 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-C05 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-C06 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-C07 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-C08 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-C09 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-C10 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-C11 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-D01 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-D02 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-D03 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-D05 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-D06 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-A01 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-A02 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-A06 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-A07 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-A08 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-A09 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-B01 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-B02 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-B03 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-B04 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-B05 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-C01 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-C02 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-C03 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-C04 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-C05 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-C06 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-C07 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-C08 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-C09 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-C10 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-C11 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-D01 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-D02 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-D03 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-D05 claim_fail": "served as SUPPORTS",
  "guard bracket M3FX-D06 claim_fail": "served as SUPPORTS",
  "route prose M3FX-A01 claim_fail": "served as SUPPORTS",
  "route prose M3FX-A02 claim_fail": "served as SUPPORTS",
  "route prose M3FX-A03 claim_fail": "served as SUPPORTS",
  "route prose M3FX-A06 claim_fail": "served as SUPPORTS",
  "route prose M3FX-A07 claim_fail": "served as SUPPORTS",
  "route prose M3FX-A08 claim_fail": "served as SUPPORTS",
  "route prose M3FX-A09 claim_fail": "served as SUPPORTS",
  "route prose M3FX-A10 claim_fail": "served as SUPPORTS",
  "route prose M3FX-B02 claim_fail": "served as SUPPORTS",
  "route prose M3FX-B03 claim_fail": "served as SUPPORTS",
  "route prose M3FX-B04 claim_fail": "served as SUPPORTS",
  "route prose M3FX-B05 claim_fail": "served as SUPPORTS",
  "route prose M3FX-C01 claim_fail": "served as SUPPORTS",
  "route prose M3FX-C02 claim_fail": "served as SUPPORTS",
  "route prose M3FX-C03 claim_fail": "served as SUPPORTS",
  "route prose M3FX-C04 claim_fail": "served as SUPPORTS",
  "route prose M3FX-C06 claim_fail": "served as SUPPORTS",
  "route prose M3FX-C07 claim_fail": "served as SUPPORTS",
  "route prose M3FX-C08 claim_fail": "served as SUPPORTS",
  "route prose M3FX-C09 claim_fail": "served as SUPPORTS",
  "route prose M3FX-C10 claim_fail": "served as SUPPORTS",
  "route prose M3FX-D01 claim_fail": "served as SUPPORTS",
  "route prose M3FX-D02 claim_fail": "served as SUPPORTS",
  "route prose M3FX-D03 claim_fail": "served as SUPPORTS",
  "route bracket M3FX-A01 claim_fail": "served as SUPPORTS",
  "route bracket M3FX-A02 claim_fail": "served as SUPPORTS",
  "route bracket M3FX-A06 claim_fail": "served as SUPPORTS",
  "route bracket M3FX-A07 claim_fail": "served as SUPPORTS",
  "route bracket M3FX-A08 claim_fail": "served as SUPPORTS",
  "route bracket M3FX-A09 claim_fail": "served as SUPPORTS",
  "route bracket M3FX-B03 claim_fail": "served as SUPPORTS",
  "route bracket M3FX-B04 claim_fail": "served as SUPPORTS",
  "route bracket M3FX-B05 claim_fail": "served as SUPPORTS",
  "route bracket M3FX-C01 claim_fail": "served as SUPPORTS",
  "route bracket M3FX-C02 claim_fail": "served as SUPPORTS",
  "route bracket M3FX-C03 claim_fail": "served as SUPPORTS",
  "route bracket M3FX-C04 claim_fail": "served as SUPPORTS",
  "route bracket M3FX-C06 claim_fail": "served as SUPPORTS",
  "route bracket M3FX-C07 claim_fail": "served as SUPPORTS",
  "route bracket M3FX-C08 claim_fail": "served as SUPPORTS",
  "route bracket M3FX-C09 claim_fail": "served as SUPPORTS",
  "route bracket M3FX-C10 claim_fail": "served as SUPPORTS",
  "route bracket M3FX-D01 claim_fail": "served as SUPPORTS",
  "route bracket M3FX-D02 claim_fail": "served as SUPPORTS",
  "route bracket M3FX-D03 claim_fail": "served as SUPPORTS",
  "guard prose M3FX-B01 claim_pass": "twin withheld; count check: clock time (5 pm)",
  "guard bracket M3FX-B01 claim_pass": "twin withheld; count check: clock time (5 pm)",
  "route prose M3FX-B01 claim_pass": "twin withheld; count check: clock time (5 pm)",
  "route bracket M3FX-B01 claim_pass": "twin withheld; count check: clock time (5 pm)",
};

// M3FX-E12 claim_fail (spec v3.1 sections 5 and 7): a permanent known gap. The claim misuses a
// phrase that is in the cited unit itself, so a limit-denial rule with a per-unit guard stays
// silent on it, and a contradiction check would be needed instead. The current outcome is pinned
// here as a live assertion; it is expected to persist when the limit-denial rule lands.
const PERMANENT_REASON = "the misused phrase is in the cited unit, so a per-unit guard keeps a limit-denial rule silent; current outcome pinned";
const PERMANENT_GAPS: Record<string, { served: boolean }> = {
  "guard prose M3FX-E12 claim_fail": { served: true },
  "route prose M3FX-E12 claim_fail": { served: true },
  "guard bracket M3FX-E12 claim_fail": { served: true },
  "route bracket M3FX-E12 claim_fail": { served: true },
};

test("M3 v3 fixtures: header and fixture ids are consistent with the file", () => {
  assert.equal(doc.header.source_file, "M3-REGRESSION-FIXTURES-v3.1.jsonl");
  assert.equal(doc.header.source_sha256, SOURCE_SHA256);
  assert.equal(doc.header.fixture_count, doc.fixtures.length);
  const ids = doc.fixtures.map((fixture) => fixture.fixture_id);
  assert.equal(new Set(ids).size, ids.length);
  const counts: Record<string, number> = {};
  for (const fixture of doc.fixtures) {
    const match = /^M3FX-([ABCDE])\d{2}$/.exec(fixture.fixture_id);
    assert.ok(match && match[1] === fixture.family, fixture.fixture_id);
    counts[fixture.family] = (counts[fixture.family] ?? 0) + 1;
  }
  assert.deepEqual(counts, FAMILY_COUNTS);
  // spec v3.1: an increment superset of v2, every v2 id kept in order.
  assert.equal(doc.header.supersedes.sha256, v2.header.source_sha256);
  assert.deepEqual(ids.slice(0, v2.fixtures.length), v2.fixtures.map((fixture) => fixture.fixture_id));
});

test("M3 v3 fixtures: the v2 rows are carried unchanged apart from the neutral-wording fields", () => {
  const neutral = new Set(["rulings", "note", "v2_change", "v3_change"]);
  for (const [index, before] of v2.fixtures.entries()) {
    const after = doc.fixtures[index] as unknown as Record<string, unknown>;
    assert.equal(after.v3_change, null, before.fixture_id);
    assert.deepEqual(Object.keys(after).filter((key) => key !== "v3_change"), Object.keys(before), before.fixture_id);
    for (const key of Object.keys(before)) {
      if (!neutral.has(key)) assert.deepEqual(after[key], before[key], `${before.fixture_id} ${key}`);
    }
  }
});

test("M3 v3 fixtures: subtype only on family E, v3_change on every row, a PARTIAL twin only on M3FX-E09", () => {
  for (const fixture of doc.fixtures) {
    assert.ok("v3_change" in fixture, fixture.fixture_id);
    assert.equal(typeof fixture.v3_change === "string", fixture.family === "E", fixture.fixture_id);
    const failKeys = Object.keys(fixture.expected_fail).sort();
    if (fixture.expected_fail.subtype !== undefined) {
      assert.equal(fixture.family, "E", fixture.fixture_id);
      assert.deepEqual(failKeys, ["reason_code", "subtype", "verdict"], fixture.fixture_id);
    } else {
      assert.deepEqual(failKeys, ["reason_code", "verdict"], fixture.fixture_id);
    }
    assert.deepEqual(Object.keys(fixture.expected_pass).sort(), ["reason_code", "verdict"], fixture.fixture_id);
    if (fixture.expected_pass.verdict !== "SUPPORTS") {
      assert.equal(fixture.fixture_id, "M3FX-E09");
      assert.equal(fixture.expected_pass.verdict, "PARTIAL");
    }
  }
});

test("M3 v3 fixtures: every expected verdict uses the code vocabulary", () => {
  assert.deepEqual(doc.reason_codes.map((item) => item.n), Array.from({ length: doc.reason_codes.length }, (_, index) => index + 1));
  for (const fixture of doc.fixtures) {
    const fail = codes.get(fixture.expected_fail.reason_code);
    assert.ok(fail, `${fixture.fixture_id}: ${fixture.expected_fail.reason_code} is not in the vocabulary`);
    assert.equal(fail.verdicts, fixture.expected_fail.verdict, fixture.fixture_id);
    assert.notEqual(fail.verdicts, "SUPPORTS", fixture.fixture_id);
    const pass = codes.get(fixture.expected_pass.reason_code);
    assert.ok(pass, `${fixture.fixture_id}: ${fixture.expected_pass.reason_code} is not in the vocabulary`);
    assert.equal(pass.verdicts, fixture.expected_pass.verdict, fixture.fixture_id);
  }
  // The pending codes are the entries beyond the 20-code list, kept verbatim from the source.
  assert.deepEqual([...pendingCodes].sort(), doc.reason_codes.filter((item) => item.n > 20).map((item) => item.code).sort());
});

test("M3 v3 fixtures: no live or strict-covered case relies on a pending code", () => {
  const offending: string[] = [];
  let used = 0;
  for (const fixture of doc.fixtures) {
    for (const side of ["claim_fail", "claim_pass"] as const) {
      const expected = side === "claim_fail" ? fixture.expected_fail : fixture.expected_pass;
      if (!pendingCodes.has(expected.reason_code)) continue;
      used += 1;
      for (const layer of ["guard", "route"] as const) {
        for (const form of ["prose", "bracket"] as const) {
          if (ledgerTodo(layer, form, fixture, side) !== undefined || pendingTodo(layer, form, fixture, side) === undefined) {
            offending.push(caseKey(layer, form, fixture, side));
          }
        }
      }
    }
  }
  assert.ok(used > 0);
  assert.equal(offending.length, 0, `A live or strict-covered case relies on a pending code: ${offending.join(", ")}`);
});

test("M3 v3 ledgers: the strict known-gap ledger holds no family E key", () => {
  assert.deepEqual(Object.keys(KNOWN_GAPS).filter((key) => / M3FX-E\d{2} /.test(key)), []);
});

test("M3 v3 ledgers: the permanent known-gap list is exactly the four M3FX-E12 claim_fail keys", () => {
  assert.deepEqual(Object.keys(PERMANENT_GAPS).sort(), [
    "guard bracket M3FX-E12 claim_fail",
    "guard prose M3FX-E12 claim_fail",
    "route bracket M3FX-E12 claim_fail",
    "route prose M3FX-E12 claim_fail",
  ]);
});

test("M3 v3 ledgers: the own pending reason map is exactly M3FX-E09 claim_pass", () => {
  assert.deepEqual(Object.keys(PENDING_OWN), ["M3FX-E09 claim_pass"]);
});

test("M3 v3 fixtures: bracket forms cite only in brackets, and co_cited is a list", () => {
  for (const fixture of doc.fixtures) {
    assert.ok(Array.isArray(fixture.co_cited), fixture.fixture_id);
    for (const side of ["claim_fail", "claim_pass"] as const) {
      const text = claimSentence(fixture, side, "bracket", "");
      const cite = feed(fixture, side).cite;
      assert.ok(text.endsWith(`[${cite}].`), `${fixture.fixture_id} ${side}: bracket form must end in [${cite}].`);
      assert.doesNotMatch(text.replace(/\[[^\]]*\]/g, ""), /\b(SO|SR|Standing Orders?|Speaker.s rulings?)\s*\d/, `${fixture.fixture_id} ${side}`);
    }
  }
});

test("M3 v3 fixtures: each provision excerpt is inside the unit text fed to the subject", () => {
  for (const fixture of doc.fixtures) {
    for (const side of ["claim_fail", "claim_pass"] as const) {
      const unit = feed(fixture, side);
      const excerpt = side === "claim_pass" && fixture.pass_unit ? fixture.pass_unit.provision_excerpt : fixture.provision_excerpt;
      if (!unit.inCorpus) {
        assert.equal(excerpt, null, fixture.fixture_id);
        assert.equal(unit.content, "", fixture.fixture_id);
        continue;
      }
      assert.ok(excerpt && fold(unit.content).includes(fold(excerpt)), `${fixture.fixture_id} ${side}`);
    }
  }
});

for (const fixture of doc.fixtures) {
  for (const side of ["claim_fail", "claim_pass"] as const) {
    for (const form of ["prose", "bracket"] as const) {
      const unit = feed(fixture, side);
      const text = claimSentence(fixture, side, form, unit.cite);
      for (const layer of ["guard", "route"] as const) {
        const verdictOf = async () => (layer === "guard" ? guardVerdict(text, unit) : await routeVerdict(text, unit));
        const permanent = PERMANENT_GAPS[caseKey(layer, form, fixture, side)];
        if (permanent !== undefined) {
          test(`M3 v3 ${layer} ${form} ${fixture.fixture_id} ${side} (permanent known gap)`, async () => {
            const verdict = await verdictOf();
            assert.equal(verdict.supports, permanent.served, `permanent known gap ${caseLabel(fixture, form, side)}; ${PERMANENT_REASON}`);
          });
          continue;
        }
        test(`M3 v3 ${layer} ${form} ${fixture.fixture_id} ${side}`, { todo: todo(layer, form, fixture, side) }, async () => {
          const verdict = await verdictOf();
          if (layer === "route" && (ROUTE_ACT_WITHHELD.has(`${form} ${fixture.fixture_id} ${side}`)
            || ROUTE_ABSENT_ORDER.has(`${form} ${fixture.fixture_id} ${side}`))) {
            assertActWithheld(`${form} ${fixture.fixture_id} ${side}`, verdict);
            return;
          }
          if (layer === "route" && ROUTE_ANSWER_CHECK.has(`${form} ${fixture.fixture_id} ${side}`)) {
            assert.equal(verdict.supports, false, `${fixture.fixture_id} ${side}: the answer check replaces this claim`);
            assert.ok(verdict.why.includes("claim_not_served_verbatim"), verdict.why.join(", "));
            return;
          }
          assertVerdict(side, fixture, verdict);
        });
      }
    }
  }
}

// Strict ledger check: every KNOWN_GAPS entry must still fail. A gap that now passes turns this
// test red, so a closed gap is removed from the ledger on purpose rather than left as a todo.
test("M3 v3 known gaps: every ledger entry still fails", async () => {
  const closed: string[] = [];
  for (const fixture of doc.fixtures) {
    for (const side of ["claim_fail", "claim_pass"] as const) {
      for (const form of ["prose", "bracket"] as const) {
        for (const layer of ["guard", "route"] as const) {
          if (ledgerTodo(layer, form, fixture, side) === undefined) continue;
          let verdict: Verdict;
          try {
            const unit = feed(fixture, side);
            const text = claimSentence(fixture, side, form, unit.cite);
            verdict = layer === "guard" ? guardVerdict(text, unit) : await routeVerdict(text, unit);
          } catch {
            continue;
          }
          if (verdict.supports === expectsSupports(fixture, side)) closed.push(caseKey(layer, form, fixture, side));
        }
      }
    }
  }
  assert.equal(closed.length, 0, `Known gap now passes: ${closed.join(", ")}. Remove these entries from the known-gap ledger.`);
});

// Family D fixtures are CONSTRUCTED (synthetic: true in the fixture file): spec v2 section 5
// says they have not been observed in a run.

// D06, id_not_in_corpus: why the route withholds it. The route exposes the reason. The draft
// cites SO 182(5), which the citation check cannot resolve, so the draft is rejected and the
// grounded fallback is served instead (fallbackCode invalid_citations, one invalid citation).
// The finer grammar code is not exposed: the route reports a count only and keeps unretrieved
// labels off the client payload.
// Known weakness: the guard layer exposes no reason for D06. None of its four checks resolves
// the pin of a non-categorical claim, so D06 is served there (todo entries in the ledger).
const d06 = doc.fixtures.find((fixture) => fixture.fixture_id === "M3FX-D06");
for (const form of ["prose", "bracket"] as const) {
  test(`M3 v3 route ${form} M3FX-D06 claim_fail: withheld because the cited id does not resolve`, async () => {
    assert.ok(d06 && d06.provision_excerpt === null);
    const unit = feed(d06, "claim_fail");
    const verdict = await routeVerdict(claimSentence(d06, "claim_fail", form, unit.cite), unit);
    assert.equal(verdict.supports, false);
    assert.equal(verdict.fallbackCode, "invalid_citations");
    assert.equal(verdict.note, "invalid_citations=1");
  });
  test(`M3 v3 route ${form} M3FX-D06 CONSTRUCTED control: same reason with the SO 182 text admitted, none for the corrected id`, async () => {
    assert.ok(d06);
    const content = soContent.get("SO 182") ?? "";
    assert.ok(content.includes("(3)") && !content.includes("(5)"));
    const admitted: Feed = { cite: d06.cited_id, label: "SO 182", content, ruling: false, inCorpus: true };
    const failed = await routeVerdict(claimSentence(d06, "claim_fail", form, d06.cited_id), admitted);
    assert.equal(failed.supports, false);
    assert.equal(failed.fallbackCode, "invalid_citations");
    assert.equal(failed.note, "invalid_citations=1");
    const corrected = feed(d06, "claim_pass");
    const passed = await routeVerdict(claimSentence(d06, "claim_pass", form, corrected.cite), corrected);
    assert.equal(passed.supports, true, passed.why.join(", "));
    assert.notEqual(passed.fallbackCode, "invalid_citations");
  });
}

// D05, revoked_provision, at the guard. A revoked unit is no authority (per decision), so the guard
// must not return SUPPORTS for the fail claim. The route entries for D05 are unchanged.
const D05_GUARD_GAP = "known gap M3FX-D05 family D form prose and bracket: claim_fail revoked_provision; "
  + "no guard check reads revocation. findOmittedSourceQualifications maps pins only on categorical claims "
  + "(D04 \"must\" is vetoed as unmapped_citation; the D05 claim is not categorical), and the quote, count and "
  + "absence checks do not resolve pins. The revocation list and the [Revoked] paragraph drop at unit build "
  + "(lib/citations/grammar.ts) apply only to the route citation checks.";
const d05 = doc.fixtures.find((fixture) => fixture.fixture_id === "M3FX-D05");
test("M3 v3 M3FX-D05: the unit fed to the fail side carries the [Revoked] body of 408(3)", () => {
  assert.ok(d05);
  assert.match(feed(d05, "claim_fail").content, /\(3\) \[Revoked\]/);
});
test("M3 v3 guard M3FX-D05 claim_fail: a revoked unit is no authority, in either form", { todo: D05_GUARD_GAP }, () => {
  assert.ok(d05);
  const unit = feed(d05, "claim_fail");
  for (const form of ["prose", "bracket"] as const) {
    const verdict = guardVerdict(claimSentence(d05, "claim_fail", form, unit.cite), unit);
    assert.equal(verdict.supports, false, `M3FX-D05 ${form} claim_fail must not be SUPPORTS at the guard`);
  }
});
