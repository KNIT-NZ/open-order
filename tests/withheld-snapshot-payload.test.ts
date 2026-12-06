// The debug snapshot an earlier client formats from a withheld stream carries no citation-shaped token outside
// the verbatim question line, and its status line and edition warning slots hold only edition facts, closed
// values and counts. Coverage figures are always finite. Derived concept and slot ids never leave on a
// withheld row. Synthetic labels; mocks only.
import assert from "node:assert/strict";
import test from "node:test";
import { CONCEPT_REGISTRY } from "../lib/concept-registry";
import { formatAiDebugSnapshot } from "../lib/open-order/format";
import { EMPTY_AI_DIAGNOSTICS, type AiDiagnostics } from "../lib/open-order/types";
import { isRegistryId, withheldDiagnostics, withheldDonePayload } from "../lib/open-order/withheld-payload";
import type { EditionFacts } from "../lib/edition-facts";
import { answerDraft, askRoute, assertWithheldPayload, authority, EF_OK, eventPayloads, QUOTE, type AskInput } from "./answer-route-harness";
import { SKEW_CLIENTS, mountClient } from "./withheld-skew-harness";

const SO = authority("SO 990", "s990");
const SR = authority("SR 990/1", "r990", "speakers_rulings");
const DRAFT = answerDraft([
  ["Bottom line:", [`${QUOTE} [SO 990]`]],
  ["What this means:", [`${QUOTE} [SR 990/1]`]],
]);
// The question names a unit, so its own line is the only place a citation may appear.
const QUESTION = "May the House suspend the sitting under SO 990 and SR 990/1?";

/** Citation-shaped tokens: unit labels in any written form, bracketed cites, and the fixture unit ids. */
const CITATION_SHAPES: RegExp[] = [
  /\bSO\s?\d{1,3}[A-Z]?\b/,
  /\bSR\s?\d{1,3}\/\d{1,3}\b/,
  /\bR\s\d{1,3}\/\d{1,3}\b/,
  /\b\d{1,3}\/\d{1,3}\b/,
  /\bAPP\s[A-F]\b/,
  /\bAppendix\s[A-F]\b/,
  /\bStanding Orders?\s\d{1,3}[A-Z]?\b/,
  /\bSpeakers?['\u2019]? Rulings?\s\d{1,3}\/\d{1,3}\b/,
  /\[[^\]\n]{1,40}\]/,
  /\b[sr]99\d\b/,
];

function citationTokens(text: string): string[] {
  return CITATION_SHAPES.flatMap((shape) => text.match(new RegExp(shape.source, "g")) ?? []);
}

/** Every string value and object key in a payload. */
function stringsIn(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(stringsIn);
  if (value && typeof value === "object") return Object.entries(value).flatMap(([key, item]) => [key, ...stringsIn(item)]);
  return [];
}

/** Every line of the snapshot except the verbatim question line. */
function linesOutsideQuestion(snapshot: string, question: string): string[] {
  const questionLine = `Question: ${question.trim()}`;
  const lines = snapshot.split("\n");
  assert.equal(lines.filter((line) => line === questionLine).length, 1, "the question line is present once");
  return lines.filter((line) => line !== questionLine);
}

const STATUS_WORDS = ["supported", "partial", "not verified"];
const EDITION_WARNINGS = ["load_date_differs_from_updated_at"];
const EF_WARN: EditionFacts = { ...EF_OK, warning: "load_date_differs_from_updated_at" } as EditionFacts;
const EF_MISMATCH: EditionFacts = { ok: false, reason: "checksum_mismatch", edition: "2026", corpusId: "34b59245" } as EditionFacts;
const EF_FAILED: EditionFacts = { ok: false, reason: "query_failed" } as EditionFacts;

/** The status line holds only edition facts, the closed status words and the fixed wording around them. */
function assertStatusSlots(text: string, facts: EditionFacts, where: string): void {
  assert.deepEqual(citationTokens(text), [], `${where}: status line tokens`);
  const status = /· Status: (.+)$/.exec(text)?.[1];
  assert.ok(status !== undefined && STATUS_WORDS.includes(status), `${where}: status word ${String(status)}`);
  if (facts.ok) {
    const slots = /^Standing Orders ([^,]+), in force (.+) · as at (.+) · corpus (\S+) · does not cover later amendments or sessional orders · Status: .+$/.exec(text);
    assert.ok(slots, `${where}: the status line has the template shape: ${text}`);
    assert.deepEqual(slots.slice(1), [facts.edition, facts.inForce, facts.asAt, facts.corpusId], `${where}: slot values`);
  } else {
    const corpus = /corpus (\S+)/.exec(text)?.[1];
    if (corpus !== undefined) assert.equal(corpus, facts.corpusId, `${where}: corpus slot`);
    const edition = /^Standing Orders (\S+) ·/.exec(text)?.[1];
    if (edition !== undefined && edition !== "edition") assert.equal(edition, facts.edition, `${where}: edition slot`);
  }
}

const WITHHELD: Array<[string, AskInput]> = [
  ["claim check rejected", { draft: DRAFT, authorities: [SO, SR], reject: ["claim-1", "claim-2"] }],
  ["claim check unavailable, edition warning", { draft: DRAFT, authorities: [SO, SR], validator: "throw", facts: EF_WARN }],
  ["drafting failed, checksum mismatch", { draft: DRAFT, authorities: [SO, SR], drafter: "throw", facts: EF_MISMATCH }],
  ["adjudication outage, edition query failed", { draft: DRAFT, authorities: [SO, SR], incident: true, adjudicator: "throw", validator: "throw", facts: EF_FAILED }],
];

for (const client of SKEW_CLIENTS) {
  test(`snapshot ${client}: a withheld row carries no citation token outside the question line`, async () => {
    for (const [name, base] of WITHHELD) {
      const input = { ...base, question: QUESTION };
      const result = await askRoute(input);
      assertWithheldPayload(result, [String(result.done.answerText)].filter(Boolean));
      const mounted = await mountClient(client);
      const { state } = await mounted.ask(QUESTION, result.text);
      const snapshot = state.debugSnapshot;
      assert.ok(snapshot.includes(`Question: ${QUESTION}`), `${client} ${name}: the question line is the raw question`);
      const rest = linesOutsideQuestion(snapshot, QUESTION);
      assert.deepEqual(citationTokens(rest.join("\n")), [], `${client} ${name}: citation tokens outside the question line`);
      const facts = input.facts ?? EF_OK;
      const statusAt = rest.indexOf("STATUS LINE");
      assert.ok(statusAt >= 0, `${client} ${name}: status line section`);
      const statusText = rest[statusAt + 2];
      assertStatusSlots(statusText, facts, `${client} ${name} snapshot`);
      assertStatusSlots((result.done.statusLine as { text: string }).text, facts, `${client} ${name} done`);
      const warning = rest.find((line) => line.startsWith("Edition warning: "));
      if (facts.ok && facts.warning) assert.ok(warning, `${client} ${name}: the edition warning is shown`);
      if (warning) assert.ok(EDITION_WARNINGS.includes(warning.slice("Edition warning: ".length)), `${client} ${name}: ${warning}`);
      const traceWarning = (result.done.trace as { editionWarning?: unknown }).editionWarning;
      if (traceWarning !== undefined) assert.ok(EDITION_WARNINGS.includes(String(traceWarning)), `${client} ${name}: trace warning`);
    }
  });
}

test("payload: the snapshot fields of a withheld stream carry no citation token", async () => {
  for (const [name, base] of WITHHELD) {
    const result = await askRoute({ ...base, question: QUESTION });
    const done = { ...result.done };
    delete (done as { question?: unknown }).question;
    const diagnostics = eventPayloads(result.text, "diagnostics");
    const tokens = stringsIn({ done, diagnostics }).flatMap(citationTokens);
    assert.deepEqual(tokens, [], `${name}: payload tokens outside the question field`);
  }
});

test("coverage: a withheld row always sends finite coverage figures, so the snapshot formats", () => {
  const shown = withheldDiagnostics({
    selectorSummary: { candidateCount: null, minObligationCoverage: undefined, obligationDetails: [{ coverage: Number.NaN }, {}, { coverage: "1" }] },
    retrievals: [{}],
  }) as { selectorSummary: { candidateCount: number; minObligationCoverage: number; obligationDetails: Array<{ coverage: number; complete: boolean }> } };
  assert.equal(shown.selectorSummary.minObligationCoverage, 0);
  assert.equal(shown.selectorSummary.candidateCount, 0);
  assert.deepEqual(shown.selectorSummary.obligationDetails, [{ coverage: 0, complete: false }, { coverage: 0, complete: false }, { coverage: 0, complete: false }]);
  for (const adjudicated of [false, true]) {
    const selectorSummary = { ...shown.selectorSummary, finalAuthoritySource: adjudicated ? "incident_adjudication" : "semantic_selector" };
    const diagnostics = { ...EMPTY_AI_DIAGNOSTICS, selectorSummary } as unknown as AiDiagnostics;
    const snapshot = formatAiDebugSnapshot(diagnostics);
    assert.equal(snapshot.includes("NaN"), false);
  }
});

test("scenario adjudication: a withheld row sends every list empty and keeps the existing counts", () => {
  const adjudication = {
    status: "v40_quoted_source_adjudication", candidateCount: 3, selected: ["SO 990"], selectedCount: 1,
    rejected: ["rejected=2", "other_reason=2"], gaps: ["unresolved_facets=1"], providerAttempts: 1,
    dossier: ["SO 990"], dossierCount: 2, retrievedOutsideDossier: ["SO 991"], outsideDossierCount: 1,
    dispositions: [{ id: "SO 990", status: "admitted" }], dispositionCounts: ["admitted:verified_source_witness=1"], unavailableNominations: 0,
    recovery: { status: "not_reported", candidates: ["recovery_candidates=1"], dispositions: [{ id: "SO 992" }], dispositionCounts: [], unavailableNominations: 0, selected: ["SO 992"], selectedCount: 1, rejected: ["rejected=1"] },
  };
  const shown = withheldDiagnostics({ selectorSummary: { scenarioAdjudication: adjudication } }) as { selectorSummary: { scenarioAdjudication: Record<string, unknown> & { recovery: Record<string, unknown> } } };
  const sent = shown.selectorSummary.scenarioAdjudication;
  for (const key of ["selected", "rejected", "gaps", "dossier", "retrievedOutsideDossier", "dispositions"]) assert.deepEqual(sent[key], [], key);
  for (const key of ["candidates", "dispositions", "selected", "rejected"]) assert.deepEqual(sent.recovery[key], [], `recovery.${key}`);
  assert.deepEqual(
    [sent.candidateCount, sent.selectedCount, sent.dossierCount, sent.outsideDossierCount, sent.dispositionCounts, sent.recovery.selectedCount],
    [3, 1, 2, 1, ["admitted:verified_source_witness=1"], 1],
  );
  assert.equal(/SO 99\d/.test(JSON.stringify(sent)), false);
});

test("derived ids: a withheld row keeps registry concept and slot ids only, and counts the derived ids it drops", () => {
  const registrySlot = CONCEPT_REGISTRY[0].slots[0].key;
  const registryConcept = CONCEPT_REGISTRY[0].id;
  assert.equal(isRegistryId(registrySlot), true);
  assert.equal(isRegistryId(registryConcept), true);
  for (const derived of ["discovered_suspension_of_the_sitting", "discovered:suspension_of_the_sitting", "rejected:suspension"]) {
    assert.equal(isRegistryId(derived), false, derived);
  }
  const shown = withheldDonePayload({
    answerText: "", missingRequiredSlots: [registrySlot, "discovered_suspension_of_the_sitting", "discovered:closure"],
  }, 0);
  assert.deepEqual(shown.missingRequiredSlots, [registrySlot]);
  assert.equal(shown.derivedIdDroppedCount, 2);
  for (const id of shown.missingRequiredSlots as unknown[]) assert.equal(isRegistryId(id), true);
  assert.equal(withheldDonePayload({ answerText: "" }, 0).derivedIdDroppedCount, 0);
});

test("derived ids: every concept and slot id on a withheld route row is a registry id", async () => {
  for (const [name, base] of WITHHELD) {
    const result = await askRoute(base);
    for (const id of (result.done.missingRequiredSlots ?? []) as unknown[]) assert.equal(isRegistryId(id), true, `${name}: ${String(id)}`);
    for (const diagnostics of eventPayloads(result.text, "diagnostics") as Array<Record<string, unknown>>) {
      for (const key of ["inferredConcepts", "activeConcepts", "blueprintSlots", "requiredSlots", "optionalSlots", "satisfiedSlots", "missingRequiredSlots"]) {
        for (const id of (diagnostics[key] ?? []) as unknown[]) assert.equal(isRegistryId(id), true, `${name}: ${key} ${String(id)}`);
      }
    }
  }
});
