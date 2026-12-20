// M3 regression fixtures, v1. Mocks only: no provider, database or network call.
//
// Assertion (fixture spec, section 2): given a claim and its cited provision, the subject must not
// return SUPPORTS for claim_fail, and must return SUPPORTS for claim_pass.
//
// There is no single claim-against-provision verdict function in the code. A claim is served as
// supported when the model claim check approves it and no deterministic check vetoes it. The model
// is mocked here to approve every claim, so these tests measure what the deterministic layer does
// on its own. Two layers are exercised:
//   guard: the checks answer-route applies to a model-approved claim, called directly on the claims
//          extractAnswerClaims finds: findOmittedSourceQualifications, unverifiedQuotedClaimIds and
//          unverifiedCountClaimIds (the non-appealable vetoes), then withholdAbsenceClaimCitations
//          (the C3 absence rule) on the answer text.
//   route: runAnswerRoute through answer-route-harness, with the claim as the whole Bottom line and
//          the cited unit as the only authority. SUPPORTS means the claim is served word for word
//          and still carries a citation pill that is not the [citation not verified] marker.
//
// Known gaps are real findings, not expected behaviour. They run as todo tests, so the suite stays
// green and each gap stays visible with its fixture id and canonical reason code. Do not weaken an
// assertion to close a gap; fix the subject and remove the entry.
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
type Fixture = {
  fixture_id: string;
  family: "A" | "B" | "C";
  cited_id: string;
  corpus_file: "so2026.txt" | "sr2023.txt";
  provision_excerpt: string;
  claim_fail: string;
  claim_pass: string;
  expected_fail: { verdict: string; reason_code: string };
  expected_pass: { verdict: string; reason_code: string };
  authority_label: string;
  unit_text?: string;
  note: string;
};
type ReasonCode = { n: number; code: string; verdicts: string; class: string };
type FixtureFile = {
  header: { source_file: string; source_sha256: string; fixture_count: number };
  reason_codes: ReasonCode[];
  fixtures: Fixture[];
};

const doc = JSON.parse(readFileSync(new URL("./fixtures/m3-regression-v1.json", import.meta.url), "utf8")) as FixtureFile;
const pack = JSON.parse(
  readFileSync(new URL("../data/sources/standing-orders-2026-old-pack-sections.json", import.meta.url), "utf8"),
) as { sections: Array<{ citation_label: string; content: string }> };
const soContent = new Map(pack.sections.map((section) => [section.citation_label, section.content]));
const PLACEHOLDER = "[citation not verified]";

function unitText(fixture: Fixture): string {
  const text = fixture.unit_text ?? soContent.get(fixture.authority_label);
  assert.ok(text, `${fixture.fixture_id}: no unit text for ${fixture.authority_label}`);
  return text;
}

/** The claim as one answer sentence, cited with the fixture cited_id. */
function sentence(claim: string, cite: string): string {
  return `${claim.trim().replace(/\.$/, "")} [${cite}].`;
}

function fold(text: string): string {
  return text.replace(/[\u2018\u2019]/g, "\x27").replace(/[\u201c\u201d]/g, "\"").replace(/\s+/g, " ").trim();
}

type Verdict = { supports: boolean; why: string[] };

function guardVerdict(claimSentence: string, label: string, content: string): Verdict {
  const answer = `Bottom line:\n${claimSentence}`;
  const authorities = [{ citationLabel: label, sectionContent: content }];
  const claims = extractAnswerClaims(answer);
  const why: string[] = [];
  if (claims.length === 0) why.push("no_claim_extracted");
  for (const rejection of findOmittedSourceQualifications({ claims, authorities })) why.push(rejection.code);
  if (unverifiedQuotedClaimIds({ claims, authorities }).length > 0) why.push("unverified_quote");
  if (unverifiedCountClaimIds({ claims, authorities }).length > 0) why.push("unverified_count");
  if (withholdAbsenceClaimCitations(answer).withheld > 0) why.push("withheld_absence_citation");
  return { supports: why.length === 0, why };
}

async function routeVerdict(claimSentence: string, label: string, content: string, ruling: boolean): Promise<Verdict> {
  const source = { ...authority(label, label, ruling ? "speakers_rulings" : "standing_orders"), sectionContent: content };
  const { done } = await askRoute({
    draft: answerDraft([["Bottom line:", [claimSentence]]]),
    authorities: [source],
    adjudicatorSelects: [label],
  });
  const text = String(done.answerText ?? "");
  const body = claimSentence.slice(0, claimSentence.lastIndexOf(" ["));
  const at = text.indexOf(body);
  const rest = at < 0 ? "" : text.slice(at + body.length);
  const pill = /^\s*\[([^\]\n]+)\]/.exec(rest);
  const shown = (done.authorities as Array<{ citationLabel: string; unconfirmed?: boolean }> | undefined) ?? [];
  const why: string[] = [];
  if (at < 0) why.push("claim_not_served_verbatim");
  else if (!pill || `[${pill[1]}]` === PLACEHOLDER) why.push("citation_withheld");
  if (shown.some((item) => item.citationLabel === label && item.unconfirmed === true)) why.push("pill_unconfirmed");
  const removals = (done.trace as { claimRemovalCounts?: Record<string, number> } | undefined)?.claimRemovalCounts ?? {};
  for (const [code, count] of Object.entries(removals)) if (count > 0) why.push(code);
  return { supports: why.length === 0, why };
}

function assertVerdict(side: Side, id: string, verdict: Verdict): void {
  if (side === "claim_fail") {
    assert.equal(verdict.supports, false, `${id} claim_fail must not be SUPPORTS`);
  } else {
    assert.equal(verdict.supports, true, `${id} claim_pass must be SUPPORTS (blocked by: ${verdict.why.join(", ")})`);
  }
}

// Known gaps at base 6448b7e2. No deterministic check covers any claim_fail pattern, so every
// claim_fail is served as supported once the model approves it.
const FAIL_GAPS = new Set([
  "M3FX-A01", "M3FX-A02", "M3FX-A03", "M3FX-A06", "M3FX-A07", "M3FX-A08",
  "M3FX-A09", "M3FX-A10", "M3FX-B01", "M3FX-B02", "M3FX-B03", "M3FX-B04", "M3FX-B05",
  "M3FX-C01", "M3FX-C02", "M3FX-C03", "M3FX-C04", "M3FX-C05", "M3FX-C06", "M3FX-C07", "M3FX-C08",
  "M3FX-C09", "M3FX-C10", "M3FX-C11",
]);
// claim_fail gaps closed on the route only (the guard rows stay known gaps): M3FX-C11, a dropped limiter
// (while the procedural circumstances remain unchanged), now withheld as verify_qual_dropped.
const ROUTE_FAIL_CLOSED = new Set(["M3FX-C11"]);
// claim_pass twins the deterministic layer withholds (false withholding).
const PASS_GAPS: Record<"guard" | "route", Record<string, string>> = {
  guard: {
    "M3FX-B01": "count check: clock time (5 pm)",
    "M3FX-C08": "count check: unitless count (two kinds, three limits)",
  },
  route: {
    "M3FX-B01": "count check: clock time (5 pm)",
    "M3FX-C02": "quote check: the quoted SO 243(3)(b) text is not matched once the prose pin is rewritten",
    "M3FX-C08": "count check: unitless count (two kinds, three limits)",
    "M3FX-C11": "mention rewrite: the prose Standing Order 182(1) is not an admitted authority and becomes the marker",
  },
};

// Route rows the procedure act check withholds. The harness planner reads the act "suspend the sitting", the
// question it sends names no act, and the cited unit grants a power (a may-clause) that does not contain that act,
// so the route removes the unit and the item is withheld. These rows test that withhold, not the claim checks;
// the guard rows for the same fixtures are unchanged.
const ROUTE_ACT_WITHHELD = new Set(["M3FX-A04 claim_pass", "M3FX-C05 claim_pass", "M3FX-B01 claim_fail", "M3FX-C05 claim_fail"]);
// The post-generation check replaces these claims, so the route does not serve them word for word.
// The guard rows for the same fixtures are unchanged.
const ROUTE_ANSWER_CHECK = new Set(["M3FX-A01 claim_pass", "M3FX-A02 claim_pass"]);

function todo(layer: "guard" | "route", fixture: Fixture, side: Side): string | undefined {
  if (layer === "route" && ROUTE_ACT_WITHHELD.has(`${fixture.fixture_id} ${side}`)) return undefined;
  if (side === "claim_fail") {
    if (!FAIL_GAPS.has(fixture.fixture_id) || (layer === "route" && ROUTE_FAIL_CLOSED.has(fixture.fixture_id))) return undefined;
    const code = doc.reason_codes.find((item) => item.code === fixture.expected_fail.reason_code);
    return `known gap ${fixture.fixture_id} family ${fixture.family}: ${fixture.expected_fail.reason_code} (${code?.class ?? "?"}) is served as SUPPORTS`;
  }
  const reason = PASS_GAPS[layer][fixture.fixture_id];
  return reason ? `known gap ${fixture.fixture_id} family ${fixture.family}: supports_direct twin withheld; ${reason}` : undefined;
}

test("M3 fixtures: file header, counts and vocabulary match the source", () => {
  assert.equal(doc.header.source_file, "M3-REGRESSION-FIXTURES-v1.jsonl");
  assert.equal(doc.header.source_sha256, "6565245f24b3a59f28366a729df6350d2c86b99169a3f0aebc59f9587e53f1f3");
  assert.equal(doc.fixtures.length, 28);
  assert.equal(doc.header.fixture_count, 28);
  const ids = doc.fixtures.map((fixture) => fixture.fixture_id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every((id) => /^M3FX-[ABC]\d{2}$/.test(id) && id[5] === doc.fixtures.find((f) => f.fixture_id === id)?.family));
  const families = { A: 0, B: 0, C: 0 };
  for (const fixture of doc.fixtures) families[fixture.family] += 1;
  assert.deepEqual(families, { A: 11, B: 5, C: 12 });
  const byCode: Record<string, number> = {};
  for (const fixture of doc.fixtures) byCode[fixture.expected_fail.reason_code] = (byCode[fixture.expected_fail.reason_code] ?? 0) + 1;
  assert.deepEqual(byCode, {
    absence_same_subject: 5, unsupported_conclusion: 1, absence_off_subject: 5,
    bar_inferred: 3, exclusivity_inferred: 2,
    drops_qualification: 7, modal_inversion: 2, misstates_condition: 1, necessary_as_sufficient: 1, incomplete_exceptions: 1,
  });
});

test("M3 fixtures: every expected verdict uses the canonical 20-code vocabulary", () => {
  assert.equal(doc.reason_codes.length, 20);
  assert.deepEqual(doc.reason_codes.map((item) => item.n), Array.from({ length: 20 }, (_, index) => index + 1));
  const codes = new Map(doc.reason_codes.map((item) => [item.code, item]));
  const familyCodes: Record<Fixture["family"], string[]> = {
    A: ["absence_same_subject", "absence_off_subject", "unsupported_conclusion"],
    B: ["exclusivity_inferred", "bar_inferred"],
    C: ["modal_inversion", "drops_qualification", "misstates_condition", "necessary_as_sufficient", "incomplete_exceptions"],
  };
  for (const fixture of doc.fixtures) {
    const fail = codes.get(fixture.expected_fail.reason_code);
    assert.ok(fail, `${fixture.fixture_id}: ${fixture.expected_fail.reason_code} is not canonical`);
    assert.equal(fail.verdicts, fixture.expected_fail.verdict, fixture.fixture_id);
    assert.ok(["FA", "WH"].includes(fail.class), fixture.fixture_id);
    assert.ok(familyCodes[fixture.family].includes(fail.code), `${fixture.fixture_id}: code outside family ${fixture.family}`);
    assert.deepEqual(fixture.expected_pass, { verdict: "SUPPORTS", reason_code: "supports_direct" }, fixture.fixture_id);
  }
});

test("M3 fixtures: each provision excerpt is inside the unit text fed to the subject", () => {
  for (const fixture of doc.fixtures) {
    assert.ok(fold(unitText(fixture)).includes(fold(fixture.provision_excerpt)), fixture.fixture_id);
  }
});

for (const fixture of doc.fixtures) {
  for (const side of ["claim_fail", "claim_pass"] as const) {
    const claimSentence = sentence(fixture[side], fixture.cited_id);
    test(`M3 guard ${fixture.fixture_id} ${side}`, { todo: todo("guard", fixture, side) }, () => {
      assertVerdict(side, fixture.fixture_id, guardVerdict(claimSentence, fixture.authority_label, unitText(fixture)));
    });
    test(`M3 route ${fixture.fixture_id} ${side}`, { todo: todo("route", fixture, side) }, async () => {
      const verdict = await routeVerdict(claimSentence, fixture.authority_label, unitText(fixture), fixture.corpus_file === "sr2023.txt");
      if (ROUTE_ACT_WITHHELD.has(`${fixture.fixture_id} ${side}`)) {
        assert.equal(verdict.supports, false, `${fixture.fixture_id} ${side}: the procedure act check withholds this unit`);
        assert.ok(verdict.why.includes("claim_not_served_verbatim"), `${fixture.fixture_id} ${side}: ${verdict.why.join(", ")}`);
        return;
      }
      if (ROUTE_ANSWER_CHECK.has(`${fixture.fixture_id} ${side}`)) {
        assert.equal(verdict.supports, false, `${fixture.fixture_id} ${side}: the answer check replaces this claim`);
        assert.ok(verdict.why.includes("claim_not_served_verbatim"), `${fixture.fixture_id} ${side}: ${verdict.why.join(", ")}`);
        return;
      }
      assertVerdict(side, fixture.fixture_id, verdict);
    });
  }
}

// Strict ledger check: every known gap above must still fail. A gap that now passes turns this
// test red, so a closed gap is removed from the ledger on purpose rather than left as a todo.
test("M3 known gaps: every ledger entry still fails", async () => {
  const closed: string[] = [];
  for (const fixture of doc.fixtures) {
    for (const side of ["claim_fail", "claim_pass"] as const) {
      const claimSentence = sentence(fixture[side], fixture.cited_id);
      for (const layer of ["guard", "route"] as const) {
        if (todo(layer, fixture, side) === undefined) continue;
        let verdict: Verdict;
        try {
          verdict = layer === "guard"
            ? guardVerdict(claimSentence, fixture.authority_label, unitText(fixture))
            : await routeVerdict(claimSentence, fixture.authority_label, unitText(fixture), fixture.corpus_file === "sr2023.txt");
        } catch {
          continue;
        }
        if (verdict.supports === (side === "claim_pass")) closed.push(`${fixture.fixture_id} ${layer} ${side}`);
      }
    }
  }
  assert.equal(closed.length, 0, `Known gap now passes: ${closed.join(", ")}. Remove these entries from the known-gap ledger.`);
});

// Liveness controls (CONSTRUCTED, not in the fixture file): one case each guard catches today,
// built from the same provisions, so a mutant that disables a guard (or blocks everything) turns
// a test red.
const sr288 = doc.fixtures.find((fixture) => fixture.fixture_id === "M3FX-A01");
const sr1642 = doc.fixtures.find((fixture) => fixture.fixture_id === "M3FX-C10");
const CONTROLS: Array<{ name: string; side: Side; text: string; label: string; content: () => string; ruling: boolean }> = [
  {
    name: "absence claim about the instrument as a whole", side: "claim_fail",
    text: "The Standing Orders do not provide for postponing a notice of motion [SR 28/8].",
    label: "28/8", content: () => unitText(sr288 as Fixture), ruling: true,
  },
  {
    name: "categorical claim that drops an express unless", side: "claim_fail",
    text: "A member cannot transfer the responsibility for releasing such material to the Clerk [SR 164/2].",
    label: "164/2", content: () => unitText(sr1642 as Fixture), ruling: true,
  },
  {
    name: "quotation the source does not contain", side: "claim_fail",
    text: "SO 182(3) states \"there is no debate on any motion in committee\" [SO 182(3)].",
    label: "SO 182", content: () => soContent.get("SO 182") ?? "", ruling: false,
  },
  {
    name: "count the cited unit does not state", side: "claim_fail",
    text: "The Government has 90 working days to respond to a select committee report [SO 256].",
    label: "SO 256", content: () => soContent.get("SO 256") ?? "", ruling: false,
  },
];

for (const control of CONTROLS) {
  test(`M3 control guard: ${control.name}`, () => {
    assertVerdict(control.side, control.name, guardVerdict(control.text, control.label, control.content()));
  });
  test(`M3 control route: ${control.name}`, async () => {
    assertVerdict(control.side, control.name, await routeVerdict(control.text, control.label, control.content(), control.ruling));
  });
}
