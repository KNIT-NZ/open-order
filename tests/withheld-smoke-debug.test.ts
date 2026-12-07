// Smoke and admission debug records on a local smoke run (never in production): a withheld answer sends their
// unit label lists empty, each with its count; a served answer keeps them. Synthetic labels; mocks only.
import assert from "node:assert/strict";
import test from "node:test";
import { runAnswerRoute } from "../lib/open-order/answer-route";
import { withheldDonePayload } from "../lib/open-order/withheld-payload";
import { answerDraft, askRoute, authority, EF_OK, QUOTE, type AskInput } from "./answer-route-harness";

const SO = authority("SO 990", "s990");
const SR = authority("SR 990/1", "r990", "speakers_rulings");
const DRAFT = answerDraft([
  ["Bottom line:", [QUOTE + " [SO 990]"]],
  ["What this means:", [QUOTE + " [SR 990/1]"]],
]);
// Labels that only the smoke and admission debug records carry.
const DEBUG_LABELS = ["SO 993", "SO 994", "SO 995"];

type Deps = NonNullable<Parameters<typeof runAnswerRoute>[1]>;

function withDebugSelection(input: AskInput): AskInput {
  return {
    ...input,
    route: (request, deps?: Deps) => runAnswerRoute(request, {
      // Harness fixture: edition facts come from the shared harness, never from a database. The harness deps, spread next, keep any facts a case sets.
      loadEditionFacts: async () => EF_OK,
      ...deps,
      selectV517ProductionAuthorities: async (...args) => ({
        ...(await deps!.selectV517ProductionAuthorities!(...args)),
        selectedLabels: ["SO 993"],
        officeFiltered: ["SO 994"],
        admissionDebug: {
          packSource: "matrix", directAdmission: "admitted", operativeAdmission: "admitted", tieResolution: null,
          silentIneligible: [{ sectionId: "s995", citationLabel: "SO 995", documentCorpus: "standing_orders", reason: "grantee-scope" }],
          servedAs: [],
        },
      }),
    }),
  };
}

async function smokeRun<T>(run: () => Promise<T>): Promise<T> {
  const env = process.env as Record<string, string | undefined>;
  const saved = { smoke: env.OPEN_ORDER_SMOKE, vercel: env.VERCEL_ENV, node: env.NODE_ENV };
  env.OPEN_ORDER_SMOKE = "1";
  delete env.VERCEL_ENV;
  env.NODE_ENV = "test";
  try {
    return await run();
  } finally {
    for (const [key, value] of [["OPEN_ORDER_SMOKE", saved.smoke], ["VERCEL_ENV", saved.vercel], ["NODE_ENV", saved.node]] as const) {
      if (value === undefined) delete env[key]; else env[key] = value;
    }
  }
}

test("smoke run: a served answer keeps its smoke and admission debug labels", async () => {
  const result = await smokeRun(() => askRoute(withDebugSelection({ draft: DRAFT, authorities: [SO, SR] })));
  assert.equal(result.done.abstained, false);
  const smoke = result.done.smoke as { selectedLabels: string[]; officeFiltered: string[] };
  assert.deepEqual(smoke.selectedLabels, ["SO 993"]);
  assert.deepEqual(smoke.officeFiltered, ["SO 994"]);
  const admission = result.done.admissionDebug as { silentIneligible: Array<{ citationLabel: string }> };
  assert.deepEqual(admission.silentIneligible.map((item) => item.citationLabel), ["SO 995"]);
});

for (const [name, input] of [
  ["claim check rejected", { draft: DRAFT, authorities: [SO, SR], reject: ["claim-1", "claim-2"] }],
  ["claim check unavailable", { draft: DRAFT, authorities: [SO, SR], validator: "throw" }],
  ["drafting failed", { draft: DRAFT, authorities: [SO, SR], drafter: "throw" }],
] as Array<[string, AskInput]>) {
  test("smoke run: a withheld answer (" + name + ") sends its debug label lists empty with counts", async () => {
    const result = await smokeRun(() => askRoute(withDebugSelection(input)));
    assert.equal(result.done.abstained !== false || result.done.answerState === "not_answered", true, "withheld");
    const smoke = result.done.smoke as Record<string, unknown>;
    assert.deepEqual(smoke.selectedLabels, []);
    assert.equal(smoke.selectedLabelCount, 1);
    assert.deepEqual(smoke.officeFiltered, []);
    assert.equal(smoke.officeFilteredCount, 1);
    assert.equal(Array.isArray(smoke.claimCheckTrace), true, "codes stay");
    const admission = result.done.admissionDebug as Record<string, unknown>;
    assert.deepEqual(admission.silentIneligible, []);
    assert.equal(admission.silentIneligibleCount, 1);
    assert.equal(admission.packSource, "matrix", "codes stay");
    assert.equal("firstDraft" in result.done, false);
    for (const label of DEBUG_LABELS) assert.equal(result.text.includes(label), false, "stream: " + label);
  });
}

test("withheld done: smoke and admission debug label lists are empty with counts; the server record is not changed", () => {
  const smoke = { claimCheckTrace: ["no_citation"], claimRemovalCounts: {}, selectedLabels: ["SO 993", "SO 990"], officeFiltered: ["SO 994"] };
  const admissionDebug = { packSource: "v39", silentIneligible: [{ sectionId: "s995", citationLabel: "SO 995" }] };
  const done = { answerText: "", authorities: [], abstained: true, answerState: "not_answered", smoke, admissionDebug };
  const shown = withheldDonePayload(done, 0);
  assert.deepEqual(shown.smoke, {
    claimCheckTrace: ["no_citation"], claimRemovalCounts: {}, selectedLabels: [], selectedLabelCount: 2, officeFiltered: [], officeFilteredCount: 1,
  });
  assert.deepEqual(shown.admissionDebug, { packSource: "v39", silentIneligible: [], silentIneligibleCount: 1 });
  assert.equal(smoke.selectedLabels.length, 2, "the server record is not changed");
  assert.equal(admissionDebug.silentIneligible.length, 1, "the server record is not changed");
  const plain = withheldDonePayload({ answerText: "", authorities: [] }, 0);
  assert.equal("smoke" in plain, false, "no smoke field is added");
  assert.equal("admissionDebug" in plain, false, "no admission debug field is added");
});
