// The admission debug record of a withheld answer is rebuilt from known fields only: closed codes, the
// recovery timing and flag, and each label list empty with its count. A field the payload code does not list
// is dropped, labels and all. Synthetic labels; mocks only.
import assert from "node:assert/strict";
import test from "node:test";
import { runAnswerRoute } from "../lib/open-order/answer-route";
import { withheldAdmissionDebug, withheldDonePayload } from "../lib/open-order/withheld-payload";
import { answerDraft, askRoute, authority, EF_OK, QUOTE, type AskInput } from "./answer-route-harness";

const SO = authority("SO 990", "s990");
const DRAFT = answerDraft([
  ["Bottom line:", [QUOTE + " [SO 990]"]],
  ["What this means:", [QUOTE + " [SO 990]"]],
]);
// Rows shaped like a label list the payload code does not know about.
const UNLISTED_ROWS = [
  { citationLabel: "SO 996", sectionId: "s996", granteeScope: { holder: "SO 997", reach: ["SO 998"] } },
  { citationLabel: "SO 999", sectionId: "s999", granteeScope: { holder: "SO 997", reach: [] } },
];
const UNLISTED_LABELS = ["SO 995", "SO 996", "SO 997", "SO 998", "SO 999", "s995", "s996", "s999"];

type Deps = NonNullable<Parameters<typeof runAnswerRoute>[1]>;

function withDebugSelection(input: AskInput): AskInput {
  const admissionDebug = {
    packSource: "matrix" as const, directAdmission: "admitted", operativeAdmission: "admitted", tieResolution: null,
    silentIneligible: [{ sectionId: "s995", citationLabel: "SO 995", documentCorpus: "standing_orders", reason: "grantee-scope" }],
    servedAs: [],
    guardAbstained: [],
  };
  return {
    ...input,
    route: (request, deps?: Deps) => runAnswerRoute(request, {
      // Harness fixture: edition facts come from the shared harness, never from a database. The harness deps, spread next, keep any facts a case sets.
      loadEditionFacts: async () => EF_OK,
      ...deps,
      selectV517ProductionAuthorities: async (...args) => ({
        ...(await deps!.selectV517ProductionAuthorities!(...args)),
        admissionDebug,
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

test("smoke run: an unlisted admission debug label list never reaches a withheld done payload", async () => {
  // The admission debug record exactly as a smoke run builds it, with a label list added that the
  // withheld payload code does not list.
  const served = await smokeRun(() => askRoute(withDebugSelection({ draft: DRAFT, authorities: [SO] })));
  assert.equal(served.done.abstained, false);
  const built = served.done.admissionDebug as Record<string, unknown>;
  assert.ok(built, "the smoke run built an admission debug record");
  const admissionDebug = { ...built, unlistedRows: structuredClone(UNLISTED_ROWS) };
  const done = { ...served.done, answerText: "", abstained: true, answerState: "not_answered", admissionDebug };
  const shown = withheldDonePayload(done, 1);
  const admission = shown.admissionDebug as Record<string, unknown>;
  assert.equal("unlistedRows" in admission, false, "the unlisted field is dropped");
  assert.deepEqual(Object.keys(admission).sort(), [
    "directAdmission", "operativeAdmission", "packSource", "recoveryGateElapsedMs", "recoveryRan",
    "silentIneligible", "silentIneligibleCount", "tieResolution",
  ]);
  assert.deepEqual([admission.silentIneligible, admission.silentIneligibleCount], [[], 1]);
  const text = JSON.stringify(shown);
  assert.equal(text.includes("unlistedRows"), false);
  assert.equal(text.includes("granteeScope"), false);
  for (const label of UNLISTED_LABELS) assert.equal(text.includes(label), false, label);
  assert.equal(admissionDebug.unlistedRows.length, 2, "the server record is not changed");

  // The same smoke run, withheld by the route itself, sends none of the debug labels.
  const withheld = await smokeRun(() => askRoute(withDebugSelection({ draft: DRAFT, authorities: [SO], validator: "throw" })));
  assert.equal(withheld.done.abstained !== false || withheld.done.answerState === "not_answered", true, "withheld");
  assert.deepEqual((withheld.done.admissionDebug as Record<string, unknown>).silentIneligible, []);
  assert.equal(withheld.text.includes("SO 995"), false);
});

test("withheld admission debug: known codes, timing and flag stay; label lists are empty with counts; anything else is dropped", () => {
  const admission = {
    packSource: "v39", directAdmission: "admitted", operativeAdmission: "v39_unique_operative_source", tieResolution: "step_a",
    recoveryGateElapsedMs: 12, recoveryRan: true,
    silentIneligible: [{ sectionId: "s995", citationLabel: "SO 995", documentCorpus: "standing_orders", reason: "grantee-scope" }],
    servedAs: [{ citationLabel: "SO 994", role: "qualified", carry: ["SO 994(1)"] }],
    unlistedRows: structuredClone(UNLISTED_ROWS),
    unlistedNote: "SO 993 heading",
    unlistedCount: 4,
  };
  assert.deepEqual(withheldAdmissionDebug(admission), {
    packSource: "v39", directAdmission: "admitted", operativeAdmission: "v39_unique_operative_source", tieResolution: "step_a",
    recoveryGateElapsedMs: 12, recoveryRan: true,
    silentIneligible: [], silentIneligibleCount: 1,
  });
  assert.equal(admission.unlistedRows.length, 2, "the server record is not changed");
  assert.equal(admission.silentIneligible.length, 1, "the server record is not changed");
});

test("withheld admission debug: free text in a code field is sent as other, and absent fields stay absent", () => {
  const shown = withheldAdmissionDebug({ packSource: "SO 990 pack", tieResolution: null, recoveryGateElapsedMs: "12", recoveryRan: "yes" });
  assert.deepEqual(shown, {
    packSource: "other", tieResolution: null, recoveryGateElapsedMs: null, recoveryRan: false,
    silentIneligible: [], silentIneligibleCount: 0,
  });
  assert.deepEqual(withheldAdmissionDebug({}), { silentIneligible: [], silentIneligibleCount: 0 });
});
