import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { conditionDataCalls, conditionDataEnabled } from "../lib/condition-data/flag";
import { covers, keyDisplayLabel, parseKey, unitOf } from "../lib/condition-data/keys";
import { conditionDataProductionReads, loadConditionUnit, type ConditionSource, type LoadResult } from "../lib/condition-data/loader";
import { conditionServeWithholds } from "../lib/condition-data/serve";
import { declarationMarkerPresent, extractConditionDeclaration, textsHaveDeclarationMarker, type Claim, type PlanInput, type Sentence } from "../lib/condition-data/declaration";
import { renderConditionBlock, renderConditionPrompt } from "../lib/condition-data/prompt-block";
import { fieldSetDigest, reviewDigest, sealFieldSet, validateFieldSet, type FieldSet } from "../lib/condition-data/schema";
import { verifyConditionClaim, type FailCode, type VerifyResult } from "../lib/condition-data/verifier";
import { fixtureContentArm, type FixtureFile } from "./condition-data-make";
import { answerDraft, askRoute, authority, QUOTE } from "./answer-route-harness";

assert.equal(conditionDataProductionReads(), 0, "importing condition-data does not read a file");

const dir = new URL("./fixtures/condition-data/", import.meta.url);

function readFixture(name: string): FixtureFile {
  return JSON.parse(readFileSync(new URL(name, dir), "utf8")) as FixtureFile;
}

const A = readFixture("so-9001.json");
const B = readFixture("so-9002.json");
const C = readFixture("so-9003.json");
const D = readFixture("so-9004.json");
const E = readFixture("so-9005.json");
const EA = readFixture("so-9005a.json");
const F = readFixture("sr-901-1.json");
const FCopula = readFixture("sr-901-1-copula.json");

function sourceOf(file: FixtureFile, fieldSet: FieldSet = file.field_set): ConditionSource {
  const doctrine = fieldSet.review.find((item) => item.role === "doctrine");
  const keys = fieldSet.review.find((item) => item.role === "keys");
  const entry = {
    file: `${file.unit_key}.json`,
    section_sha256: fieldSet.section_sha256,
    field_set_sha256: fieldSet.field_set_sha256,
    review_sha256: {
      doctrine: doctrine ? reviewDigest(doctrine) : "",
      keys: keys ? reviewDigest(keys) : "",
    },
  };
  return {
    readManifest: () => JSON.stringify({ schema_version: "condition-data/1", units: { [file.unit_key]: entry } }),
    readUnit: (name) => (name === entry.file ? JSON.stringify(fieldSet) : null),
  };
}

function loadOf(file: FixtureFile, fieldSet = file.field_set, text = file.unit_text): LoadResult {
  return loadConditionUnit(file.unit_key, text, sourceOf(file, fieldSet));
}

function reseal(file: FixtureFile, edit: (draft: FieldSet) => void, text = file.unit_text): FixtureFile {
  const draft = structuredClone(file.field_set);
  edit(draft);
  const fieldSet = sealFieldSet(draft, text);
  return { ...file, unit_text: text, field_set: fieldSet };
}

function retie(fieldSet: FieldSet): FieldSet {
  const next = structuredClone(fieldSet);
  next.field_set_sha256 = fieldSetDigest(next);
  const sign = (role: "doctrine" | "keys") => ({
    role,
    verdict: "accept" as const,
    field_set_sha256: next.field_set_sha256,
    section_sha256: next.section_sha256,
    open_annotations: 0,
  });
  next.review = [sign("doctrine"), sign("keys")];
  return next;
}

function ruleSentences(cited: string, neighbor: Partial<Sentence> = {}): Sentence[] {
  return [
    { idx: 0, paragraph_idx: 0, in_bottom_line: true, role: "rule", cited_cpk: cited },
    {
      idx: 1,
      paragraph_idx: 0,
      in_bottom_line: true,
      role: "conditional",
      cited_cpk: cited,
      ...neighbor,
    },
  ];
}

function claimOf(over: Partial<Claim> & Pick<Claim, "cited_cpk">): Claim {
  return {
    claim_sentence_idx: 0,
    polarity: "yes",
    holder_id: null,
    act: { act_id: "act" },
    carried: [],
    fixed_by_question: [],
    entailed: [],
    exceptions_addressed: [],
    ...over,
  };
}

function planOf(act: string, actor: string | null, fixed: PlanInput["fixed_conditions"] = []): PlanInput {
  return { act_id: act, actor_id: actor, fixed_conditions: fixed };
}

function run(file: FixtureFile, claim: Claim | null, plan: PlanInput, sentences: Sentence[] = ruleSentences(claim?.cited_cpk ?? file.unit_key), fieldSet = file.field_set, text = file.unit_text, answerText = ""): VerifyResult {
  return verifyConditionClaim({
    load: loadOf(file, fieldSet, text),
    unitText: text,
    claim,
    sentences,
    plan,
    answerText,
  });
}

function expectCode(result: VerifyResult, code: FailCode): void {
  assert.equal(result.outcome, "withhold", result.recorded_codes.join(","));
  assert.equal(result.primary_code, code, result.recorded_codes.join(","));
}

test("keys keep suffix boundaries, two-letter pins and ruling parts", () => {
  assert.equal(parseKey("so-9001(4)(B)").ok, false);
  assert.equal(parseKey("SO-9001").ok, false);
  assert.equal(parseKey("so-09001").ok, false);
  assert.equal(parseKey("so-9001(01)").ok, false);
  assert.equal(parseKey("so-9002(1aa)").ok, true);
  assert.equal(parseKey("so-9001(aa)").ok, true);
  assert.equal(parseKey("so-9001a").ok, true);
  assert.notEqual(unitOf("so-9005"), unitOf("so-9005a"));
  assert.equal(covers("so-9005", "subtree", "so-9005a"), false);
  assert.equal(covers("so-9001(4)", "node", "so-9001(4)"), true);
  assert.equal(covers("so-9001(4)", "node", "so-9001(4)~lead"), false);
  assert.equal(covers("so-9001(4)", "subtree", "so-9001(4)(a)"), true);
  assert.equal(covers("so-9001(4)", "subtree", "so-9001(4)~lead"), true);
  assert.equal(covers("so-9001(4)(a)", "subtree", "so-9001(4)~lead"), false);
  assert.equal(covers("so-9001", "subtree", "so-9002(1)"), false);
  assert.equal(parseKey("sr-901-1-2").ok, false);
  assert.equal(parseKey("sr-901-1-2", { confirmedParts: ["sr-901-1-2"] }).ok, true);
  assert.equal(parseKey("appendix-a-note(1)").ok, false);
  assert.equal(parseKey("appendix-a-note~lead").ok, false);
  assert.equal(keyDisplayLabel("so-9001(4)(a)"), "SO 9001(4)(a)");
  assert.equal(keyDisplayLabel("sr-901-1"), "SR 901/1");
});

test("positive controls pass", () => {
  const a = run(A, claimOf({
    cited_cpk: "so-9001(4)(a)",
    holder_id: "committee",
    act: { act_id: "act-meet" },
    carried: [{ cond_id: "C1", connective: "any", limb_ids: ["C1.1"], qual_ids: [], sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-meet", "committee"));
  assert.equal(a.outcome, "pass", a.recorded_codes.join(","));

  const b = run(B, claimOf({
    cited_cpk: "so-9002(2)",
    holder_id: "registrar",
    act: { act_id: "act-withhold" },
    carried: [{ cond_id: "C2", connective: "all", limb_ids: ["C2.a", "C2.b"], qual_ids: ["Q2o"], sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-withhold", "registrar"));
  assert.equal(b.outcome, "pass", b.recorded_codes.join(","));

  const c = run(C, claimOf({
    cited_cpk: "so-9003(1)",
    holder_id: "secretary",
    act: { act_id: "act-table" },
    carried: [{ cond_id: "C3", connective: "single", limb_ids: [], qual_ids: ["Q3t"], sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-table", "secretary"));
  assert.equal(c.outcome, "pass", c.recorded_codes.join(","));

  const d = run(D, claimOf({
    cited_cpk: "so-9004(1)",
    holder_id: "member",
    act: { act_id: "act-move" },
    exceptions_addressed: [{ exc_id: "E4", sense: "not_applicable" }],
  }), planOf("act-move", "member"));
  assert.equal(d.outcome, "pass", d.recorded_codes.join(","));

  const eSentences: Sentence[] = [
    { idx: 0, paragraph_idx: 0, in_bottom_line: true, role: "rule", cited_cpk: "so-9005(2)" },
    { idx: 1, paragraph_idx: 0, in_bottom_line: true, role: "conditional", cited_cpk: "so-9005(1)(c)" },
  ];
  const e = run(E, claimOf({
    cited_cpk: "so-9005(2)",
    holder_id: "chair",
    act: { act_id: "act-adjourn" },
    entailed: [{ cond_id: "C5", entailed_by_id: "E5r", sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-adjourn", "chair"), eSentences);
  assert.equal(e.outcome, "pass", e.recorded_codes.join(","));

  const fixed = run(C, claimOf({
    cited_cpk: "so-9003(1)",
    holder_id: "secretary",
    act: { act_id: "act-table" },
    fixed_by_question: [{ cond_id: "C3", limb_ids: [], qual_ids: ["Q3t"], sense: "met" }],
  }), planOf("act-table", "secretary", [{ cond_id: "C3", limb_ids: [], sense: "met" }]));
  assert.equal(fixed.outcome, "pass", fixed.recorded_codes.join(","));
});

test("fail-closed negatives withhold with the stated code", () => {
  const empty = loadConditionUnit("so-9001", A.unit_text, {
    readManifest: () => JSON.stringify({ schema_version: "condition-data/1", units: {} }),
    readUnit: () => null,
  });
  expectCode(verifyConditionClaim({ load: empty, unitText: A.unit_text, claim: null, sentences: [], plan: planOf("act-meet", "committee") }), "CF-FIELDS-UNSEALED");
  const missingFile = loadConditionUnit("so-9001", A.unit_text, {
    readManifest: () => JSON.stringify({ schema_version: "condition-data/1", units: { "so-9001": A.manifest_entry } }),
    readUnit: () => null,
  });
  assert.equal(missingFile.status, "unsealed");
  const badJson = loadConditionUnit("so-9001", A.unit_text, {
    readManifest: () => JSON.stringify({ schema_version: "condition-data/1", units: { "so-9001": A.manifest_entry } }),
    readUnit: () => "{",
  });
  expectCode(verifyConditionClaim({ load: badJson, unitText: A.unit_text, claim: null, sentences: [], plan: planOf("act-meet", null) }), "CF-FIELDS-UNSEALED");

  expectCode(run(A, null, planOf("act-meet", "committee"), ruleSentences("so-9001(4)(a)"), A.field_set, `${A.unit_text}x`), "CF-FIELDS-UNSEALED");

  const tweaked = structuredClone(A.field_set);
  tweaked.citation_label = `${tweaked.citation_label}x`;
  expectCode(run(A, null, planOf("act-meet", "committee"), ruleSentences("so-9001"), tweaked), "CF-FIELDS-UNSEALED");

  const dropDoctrine = structuredClone(A.field_set);
  dropDoctrine.review = dropDoctrine.review.filter((item) => item.role !== "doctrine");
  expectCode(run(A, null, planOf("act-meet", "committee"), [], dropDoctrine), "CF-FIELDS-UNSEALED");
  const rejected = structuredClone(A.field_set);
  rejected.review[0].verdict = "reject";
  expectCode(run(A, null, planOf("act-meet", "committee"), [], rejected), "CF-FIELDS-UNSEALED");
  const otherDigest = structuredClone(A.field_set);
  otherDigest.review[0].field_set_sha256 = "a".repeat(64);
  expectCode(run(A, null, planOf("act-meet", "committee"), [], otherDigest), "CF-FIELDS-UNSEALED");
  const open = structuredClone(A.field_set);
  open.review[0].open_annotations = 1;
  expectCode(run(A, null, planOf("act-meet", "committee"), [], open), "CF-FIELDS-UNSEALED");

  const extra = JSON.parse(JSON.stringify(A.field_set)) as Record<string, unknown>;
  extra.unexpected = true;
  assert.equal(validateFieldSet(extra).ok, false);
  const untyped = structuredClone(A.field_set) as unknown as { lead_ins: Array<Record<string, unknown>> };
  delete untyped.lead_ins[0].lead_in_type;
  assert.equal(validateFieldSet(untyped).ok, false);
  const badDeontic = structuredClone(A.field_set) as unknown as { provisions: Array<Record<string, unknown>> };
  badDeontic.provisions[0].deontic = "should";
  assert.equal(validateFieldSet(badDeontic).ok, false);
  const badSpan = structuredClone(A.field_set);
  badSpan.conditions[0].span_sha = "aaaaaaaa";
  const retied = retie(badSpan);
  expectCode(run(A, null, planOf("act-meet", "committee"), [], retied), "CF-FIELDS-UNSEALED");

  const absent = reseal(C, (draft) => {
    draft.nodes.push({ key: "so-9003(1)(a)", ord: 2, parent: "so-9003(1)" });
  });
  const absentResult = run(absent, claimOf({
    cited_cpk: "so-9003(1)(a)",
    holder_id: "secretary",
    act: { act_id: "act-table" },
  }), planOf("act-table", "secretary"));
  expectCode(absentResult, "CF-FIELDS-UNSEALED");
  assert.equal(absentResult.trace.reason, "provision_absent_from_sealed_set");

  expectCode(run(A, claimOf({ cited_cpk: "so-9001", act: { act_id: "missing" } }), planOf("missing", null), ruleSentences("so-9001")), "CF-PIN-AMBIG");
  const two = reseal(A, (draft) => {
    for (const provision of draft.provisions) provision.act_id = "act-same";
  });
  expectCode(run(two, claimOf({ cited_cpk: "so-9001", act: { act_id: "act-same" } }), planOf("act-same", null), ruleSentences("so-9001")), "CF-PIN-AMBIG");

  expectCode(run(B, claimOf({
    cited_cpk: "so-9002(2)(a)",
    holder_id: "registrar",
    act: { act_id: "act-withhold" },
  }), planOf("act-withhold", "registrar")), "CF-LIMB-AS-PROVISION");

  expectCode(run(A, claimOf({
    cited_cpk: "so-9001(4)(a)",
    holder_id: "committee",
    act: { act_id: "act-other" },
    carried: [{ cond_id: "C1", connective: "any", limb_ids: ["C1.1"], qual_ids: [], sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-other", "committee")), "CF-WRONG-UNIT");

  expectCode(run(B, claimOf({
    cited_cpk: "so-9002(2)",
    holder_id: null,
    act: { act_id: "act-withhold" },
    carried: [{ cond_id: "C2", connective: "all", limb_ids: ["C2.a", "C2.b"], qual_ids: ["Q2o"], sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-withhold", "registrar")), "CF-DECL-MISSING");
  expectCode(run(B, claimOf({
    cited_cpk: "so-9002(2)",
    holder_id: "clerk",
    act: { act_id: "act-withhold" },
    carried: [{ cond_id: "C2", connective: "all", limb_ids: ["C2.a", "C2.b"], qual_ids: ["Q2o"], sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-withhold", "clerk")), "CF-HOLDER");

  const limbHolder = reseal(C, (draft) => {
    draft.provisions[0].holder_id = null;
    draft.conditions[0].limbs[0].lemmas = [["registrar"]];
  });
  const adopted = run(limbHolder, claimOf({
    cited_cpk: "so-9003(1)",
    holder_id: "registrar",
    act: { act_id: "act-table" },
    carried: [{ cond_id: "C3", connective: "single", limb_ids: [], qual_ids: ["Q3t"], sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-table", "registrar"));
  expectCode(adopted, "CF-HOLDER");
  const neutral = run(limbHolder, claimOf({
    cited_cpk: "so-9003(1)",
    holder_id: null,
    act: { act_id: "act-table" },
    carried: [{ cond_id: "C3", connective: "single", limb_ids: [], qual_ids: ["Q3t"], sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-table", null));
  assert.equal(neutral.outcome, "pass", neutral.recorded_codes.join(","));

  expectCode(run(A, null, planOf("act-meet", "committee")), "CF-DECL-MISSING");
  expectCode(run(B, claimOf({
    cited_cpk: "so-9002(2)",
    holder_id: "registrar",
    act: { act_id: "act-withhold" },
    carried: [{ cond_id: "C1", connective: "any", limb_ids: [], qual_ids: [], sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-withhold", "registrar")), "CF-DECL-INVALID");
  expectCode(run(E, claimOf({
    cited_cpk: "so-9005(2)",
    holder_id: "chair",
    act: { act_id: "act-adjourn" },
    entailed: [{ cond_id: "C5", entailed_by_id: "E-missing", sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-adjourn", "chair"), [
    { idx: 0, paragraph_idx: 0, in_bottom_line: true, role: "rule", cited_cpk: "so-9005(2)" },
    { idx: 1, paragraph_idx: 0, in_bottom_line: true, role: "conditional", cited_cpk: "so-9005(1)(c)" },
  ]), "CF-DECL-INVALID");

  const siblingOnly = reseal(A, (draft) => {
    draft.conditions[0].attaches_to = ["so-9001(4)(a)"];
    draft.conditions[0].narrowed = true;
    draft.conditions[0].scope_end = { kind: "list_end", at: "so-9001(4)(a)" };
    draft.provisions[1].conditions = [];
  });
  expectCode(run(siblingOnly, claimOf({
    cited_cpk: "so-9001(4)(b)",
    holder_id: "secretary",
    act: { act_id: "act-circulate" },
    carried: [{ cond_id: "C1", connective: "any", limb_ids: ["C1.1"], qual_ids: [], sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-circulate", "secretary")), "CF-DECL-INVALID");
  const foreign = run(siblingOnly, claimOf({
    cited_cpk: "so-9001(4)(b)",
    holder_id: "secretary",
    act: { act_id: "act-circulate" },
  }), planOf("act-circulate", "secretary"));
  assert.equal(foreign.outcome, "pass", foreign.recorded_codes.join(","));

  const carriedA = [{ cond_id: "C1", connective: "any" as const, limb_ids: ["C1.1"], qual_ids: [] as string[], sentence_idx: 1, condition_sense: "affirmed" as const }];
  expectCode(run(A, claimOf({
    cited_cpk: "so-9001(4)(a)",
    holder_id: "committee",
    act: { act_id: "act-meet" },
    carried: [{ ...carriedA[0], condition_sense: "negated" }],
  }), planOf("act-meet", "committee")), "CF-NO-CARRY");
  expectCode(run(A, claimOf({
    cited_cpk: "so-9001(4)(a)",
    holder_id: "committee",
    act: { act_id: "act-meet" },
    carried: [{ ...carriedA[0], condition_sense: "unknown" }],
  }), planOf("act-meet", "committee")), "CF-NO-CARRY");
  expectCode(run(C, claimOf({
    cited_cpk: "so-9003(1)",
    holder_id: "secretary",
    act: { act_id: "act-table" },
    fixed_by_question: [{ cond_id: "C3", limb_ids: [], qual_ids: ["Q3t"], sense: "not_met" }],
  }), planOf("act-table", "secretary", [{ cond_id: "C3", limb_ids: [], sense: "not_met" }])), "CF-NO-CARRY");
  expectCode(run(C, claimOf({
    cited_cpk: "so-9003(1)",
    holder_id: "secretary",
    act: { act_id: "act-table" },
    fixed_by_question: [{ cond_id: "C3", limb_ids: [], qual_ids: ["Q3t"], sense: "met" }],
  }), planOf("act-table", "secretary")), "CF-DECL-INVALID");

  expectCode(run(A, claimOf({
    cited_cpk: "so-9001(4)(a)",
    holder_id: "committee",
    act: { act_id: "act-meet" },
    carried: [{ cond_id: "C1", connective: "any", limb_ids: [], qual_ids: [], sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-meet", "committee")), "CF-LIMB-DROP");
  expectCode(run(B, claimOf({
    cited_cpk: "so-9002(2)",
    holder_id: "registrar",
    act: { act_id: "act-withhold" },
    carried: [{ cond_id: "C2", connective: "all", limb_ids: ["C2.a"], qual_ids: ["Q2o"], sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-withhold", "registrar")), "CF-LIMB-DROP");
  expectCode(run(B, claimOf({
    cited_cpk: "so-9002(2)",
    holder_id: "registrar",
    act: { act_id: "act-withhold" },
    carried: [{ cond_id: "C2", connective: "any", limb_ids: ["C2.a", "C2.b"], qual_ids: ["Q2o"], sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-withhold", "registrar")), "CF-CONN-FLIP");
  expectCode(run(A, claimOf({
    cited_cpk: "so-9001(4)(a)",
    holder_id: "committee",
    act: { act_id: "act-meet" },
    carried: [{ cond_id: "C1", connective: "all", limb_ids: ["C1.1"], qual_ids: [], sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-meet", "committee")), "CF-CONN-FLIP");
  expectCode(run(B, claimOf({
    cited_cpk: "so-9002(2)",
    holder_id: "registrar",
    act: { act_id: "act-withhold" },
    carried: [{ cond_id: "C2", connective: "all", limb_ids: ["C2.a", "C2.b"], qual_ids: [], sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-withhold", "registrar")), "CF-OPINION-DROP");
  expectCode(run(C, claimOf({
    cited_cpk: "so-9003(1)",
    holder_id: "secretary",
    act: { act_id: "act-table" },
    carried: [{ cond_id: "C3", connective: "single", limb_ids: [], qual_ids: [], sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-table", "secretary")), "CF-NO-CARRY");

  expectCode(run(E, claimOf({
    cited_cpk: "so-9005(2)",
    holder_id: "chair",
    act: { act_id: "act-adjourn" },
  }), planOf("act-adjourn", "chair"), [
    { idx: 0, paragraph_idx: 0, in_bottom_line: true, role: "rule", cited_cpk: "so-9005(2)" },
    { idx: 1, paragraph_idx: 0, in_bottom_line: true, role: "conditional", cited_cpk: "so-9005(1)(c)" },
  ]), "CF-NO-CARRY");
  const parentRef = reseal(E, (draft) => {
    draft.conditions[0].entailed_by[0].form_ref = "so-9005(1)";
  });
  const parent = run(parentRef, claimOf({
    cited_cpk: "so-9005(2)",
    holder_id: "chair",
    act: { act_id: "act-adjourn" },
    entailed: [{ cond_id: "C5", entailed_by_id: "E5r", sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-adjourn", "chair"), [
    { idx: 0, paragraph_idx: 0, in_bottom_line: true, role: "rule", cited_cpk: "so-9005(2)" },
    { idx: 1, paragraph_idx: 0, in_bottom_line: true, role: "conditional", cited_cpk: "so-9005(1)(c)" },
  ]);
  assert.equal(parent.outcome, "withhold");

  expectCode(run(A, claimOf({
    cited_cpk: "so-9001(4)(a)",
    holder_id: "committee",
    act: { act_id: "act-meet" },
    carried: [{ cond_id: "C1", connective: "any", limb_ids: ["C1.1"], qual_ids: [], sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-meet", "committee"), [
    { idx: 0, paragraph_idx: 0, in_bottom_line: true, role: "rule", cited_cpk: "so-9001(4)(a)" },
    { idx: 1, paragraph_idx: 1, in_bottom_line: true, role: "conditional", cited_cpk: "so-9001(4)(a)" },
  ]), "CF-DECL-UNANCHORED");
  expectCode(run(A, claimOf({
    cited_cpk: "so-9001(4)(a)",
    holder_id: "committee",
    act: { act_id: "act-meet" },
    carried: [{ cond_id: "C1", connective: "any", limb_ids: ["C1.1"], qual_ids: [], sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-meet", "committee"), [
    { idx: 0, paragraph_idx: 0, in_bottom_line: true, role: "rule", cited_cpk: "so-9001(4)(a)" },
    { idx: 1, paragraph_idx: 0, in_bottom_line: false, role: "conditional", cited_cpk: "so-9001(4)(a)" },
  ]), "CF-DECL-UNANCHORED");

  const consequence = reseal(E, (draft) => {
    draft.conditions[0].entailed_by[0].basis = "carried_by_consequence";
  });
  expectCode(run(consequence, claimOf({
    cited_cpk: "so-9005(2)",
    holder_id: "chair",
    act: { act_id: "act-adjourn" },
    entailed: [{ cond_id: "C5", entailed_by_id: "E5r", sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-adjourn", "chair"), [
    { idx: 0, paragraph_idx: 0, in_bottom_line: true, role: "rule", cited_cpk: "so-9005(2)" },
    { idx: 1, paragraph_idx: 0, in_bottom_line: true, role: "consequence", cited_cpk: "so-9005(2)" },
  ]), "CF-DECL-UNANCHORED");

  expectCode(run(A, claimOf({
    cited_cpk: "so-9001(4)(a)",
    holder_id: "committee",
    polarity: "unknown",
    act: { act_id: "act-meet" },
    carried: carriedA,
  }), planOf("act-meet", "committee")), "CF-POLARITY");
  expectCode(run(A, claimOf({
    cited_cpk: "so-9001(4)(a)",
    holder_id: "committee",
    polarity: "no",
    act: { act_id: "act-meet" },
    carried: carriedA,
  }), planOf("act-meet", "committee")), "CF-POLARITY");

  for (const sense of ["applicable", "unknown"] as const) {
    expectCode(run(D, claimOf({
      cited_cpk: "so-9004(1)",
      holder_id: "member",
      act: { act_id: "act-move" },
      exceptions_addressed: [{ exc_id: "E4", sense }],
    }), planOf("act-move", "member")), "CF-EXC-DROP");
  }
  expectCode(run(D, claimOf({
    cited_cpk: "so-9004(1)",
    holder_id: "member",
    act: { act_id: "act-move" },
  }), planOf("act-move", "member")), "CF-EXC-DROP");

  expectCode(run(FCopula, claimOf({
    cited_cpk: "sr-901-1",
    holder_id: "chair",
    act: { act_id: "act-accept" },
  }), planOf("act-accept", "chair"), ruleSentences("sr-901-1")), "CF-RO1");
  const ruling = run(F, claimOf({
    cited_cpk: "sr-901-1",
    holder_id: "chair",
    act: { act_id: "act-accept" },
  }), planOf("act-accept", "chair"), ruleSentences("sr-901-1"));
  assert.equal(ruling.outcome, "pass", ruling.recorded_codes.join(","));

  const otherUnit = run(E, claimOf({
    cited_cpk: "so-9005a",
    holder_id: "deputy",
    act: { act_id: "act-note" },
  }), planOf("act-note", "deputy"), ruleSentences("so-9005a"));
  expectCode(otherUnit, "CF-PIN-AMBIG");
  assert.equal(loadOf(EA).status, "sealed");

  const revokedKey = "so-9099";
  const revoked = structuredClone(C.field_set);
  revoked.unit_key = revokedKey;
  revoked.nodes = [{ key: revokedKey, ord: 0, parent: null }];
  revoked.provisions[0].pin_key = revokedKey;
  revoked.provisions[0].host = revokedKey;
  revoked.conditions[0].host = revokedKey;
  revoked.conditions[0].rec = `${revokedKey}|1`;
  revoked.conditions[0].attaches_to = [revokedKey];
  revoked.conditions[0].scope_end.at = revokedKey;
  revoked.qualifiers = [];
  revoked.provisions[0].qualifiers = [];
  assert.equal(validateFieldSet(revoked, { revokedKeys: [revokedKey] }).ok, false);
  const revokedLoad = loadConditionUnit(revokedKey, C.unit_text, {
    readManifest: () => JSON.stringify({ schema_version: "condition-data/1", units: { [revokedKey]: { ...C.manifest_entry, file: `${revokedKey}.json` } } }),
    readUnit: () => JSON.stringify(revoked),
  }, { revokedKeys: [revokedKey] });
  expectCode(verifyConditionClaim({ load: revokedLoad, unitText: C.unit_text, claim: null, sentences: [], plan: planOf("act-table", "secretary") }), "CF-FIELDS-UNSEALED");

  const arm = fixtureContentArm();
  assert.equal(validateFieldSet(arm.field_set).ok, true);
  const armPass = run(arm, claimOf({
    cited_cpk: "so-9006(1)",
    holder_id: "clerk",
    act: { act_id: "act-note" },
  }), planOf("act-note", "clerk"), ruleSentences("so-9006(1)"));
  assert.equal(armPass.outcome, "pass", armPass.recorded_codes.join(","));
});

test("declaration blocks that are not one trailing valid object withhold", () => {
  const body = "Bottom line:\nYes. [SO 9001].";
  const declaration = { sentences: [], claims: [] };
  const block = `<<<CONDITION_DECLARATION>>>\n${JSON.stringify(declaration)}\n<<<END_CONDITION_DECLARATION>>>`;
  const ok = extractConditionDeclaration(`${body}\n${block}`);
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.text, body);
  assert.equal(extractConditionDeclaration(body).ok, false);
  assert.equal(extractConditionDeclaration(`${body}\n${block}\n${block}`).ok, false);
  assert.equal(extractConditionDeclaration(`${block}\n${body}`).ok, false);
  assert.equal(extractConditionDeclaration(`${body}\n<<<CONDITION_DECLARATION>>>\n{]\n<<<END_CONDITION_DECLARATION>>>`).ok, false);
  const unknown = extractConditionDeclaration(`${body}\n<<<CONDITION_DECLARATION>>>\n{"sentences":[],"claims":[],"extra":1}\n<<<END_CONDITION_DECLARATION>>>`);
  assert.equal(unknown.ok, false);
});

test("changing lemmas does not change a verifier outcome", () => {
  const before = run(C, claimOf({
    cited_cpk: "so-9003(1)",
    holder_id: "secretary",
    act: { act_id: "act-table" },
    carried: [{ cond_id: "C3", connective: "single", limb_ids: [], qual_ids: ["Q3t"], sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-table", "secretary"));
  const changed = reseal(C, (draft) => {
    draft.conditions[0].limbs[0].lemmas = [["table", "tables"]];
  });
  const after = run(changed, claimOf({
    cited_cpk: "so-9003(1)",
    holder_id: "secretary",
    act: { act_id: "act-table" },
    carried: [{ cond_id: "C3", connective: "single", limb_ids: [], qual_ids: ["Q3t"], sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-table", "secretary"));
  assert.equal(before.outcome, after.outcome);
  assert.notEqual(before.trace.field_set_sha256, after.trace.field_set_sha256);
  const negative = run(changed, claimOf({
    cited_cpk: "so-9003(1)",
    holder_id: "secretary",
    polarity: "no",
    act: { act_id: "act-table" },
    carried: [{ cond_id: "C3", connective: "single", limb_ids: [], qual_ids: ["Q3t"], sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-table", "secretary"));
  assert.equal(negative.primary_code, "CF-POLARITY");
});

test("the trace lists only its closed fields and the prompt block uses display labels", () => {
  const passed = run(C, claimOf({
    cited_cpk: "so-9003(1)",
    holder_id: "secretary",
    act: { act_id: "act-table" },
    carried: [{ cond_id: "C3", connective: "single", limb_ids: [], qual_ids: ["Q3t"], sentence_idx: 1, condition_sense: "affirmed" }],
  }), planOf("act-table", "secretary"));
  assert.deepEqual(Object.keys(passed.trace).sort(), [
    "field_set_sha256",
    "pack_section_sha256",
    "pin_key",
    "primary_code",
    "reason",
    "recorded_codes",
    "unit_key",
  ]);
  assert.equal(JSON.stringify(passed.trace).includes("committee has sat"), false);
  const block = renderConditionBlock(loadOf(A));
  assert.match(block, /Condition C1/);
  assert.match(block, /polarity=if/);
  assert.match(block, /connective=any/);
  assert.match(block, /SO 9001\(4\)\(a\)/);
  assert.equal(block.includes("SO 9001(4)(a)-"), false);
  assert.equal(renderConditionBlock({ status: "unsealed", unit_key: "so-9001", reason: "unit_missing" }), "Conditions: unsealed");
  const prompt = renderConditionPrompt([{ unitKey: "so-1", unitText: "text" }], {
    readManifest: () => JSON.stringify({ schema_version: "condition-data/1", units: {} }),
    readUnit: () => null,
  });
  assert.match(prompt, /Conditions: unsealed/);
  assert.match(prompt, /<<<CONDITION_DECLARATION>>>/);
});

test("the flag is on only for the exact value 1", () => {
  for (const value of [undefined, "", "0", "true", " 1", "1\n", "01"]) {
    const env: NodeJS.ProcessEnv = { NODE_ENV: "test" };
    if (value !== undefined) env.OPEN_ORDER_CONDITION_DATA = value;
    assert.equal(conditionDataEnabled(env), false, JSON.stringify(value));
  }
  assert.equal(conditionDataEnabled({ NODE_ENV: "test", OPEN_ORDER_CONDITION_DATA: "1" }), true);
});

function stableRoute(text: string): string {
  return text
    .replace(/"requestId":"[^"]+"/g, '"requestId":"id"')
    .replace(/"latencyMs":\d+/g, '"latencyMs":0')
    .replace(/"atMs":\d+/g, '"atMs":0');
}

test("flag-off route output is unchanged and flag-on withholds", async () => {
  const saved = process.env.OPEN_ORDER_CONDITION_DATA;
  const draft = answerDraft([["Bottom line:", [`${QUOTE} [SO 1]`]], ["What this means:", [`${QUOTE} [SO 1]`]]]);
  const input = { draft, authorities: [authority("SO 1", "s1")], question: "What does the cited provision provide?" };
  try {
    delete process.env.OPEN_ORDER_CONDITION_DATA;
    conditionDataCalls.load = 0;
    conditionDataCalls.verify = 0;
    conditionDataCalls.render = 0;
    conditionDataCalls.extract = 0;
    const unset = await askRoute(input);
    assert.equal(conditionDataCalls.load, 0);
    assert.equal(conditionDataCalls.verify, 0);
    assert.equal(conditionDataCalls.render, 0);
    assert.equal(conditionDataCalls.extract, 0);
    for (const value of ["0", "true", " 1"]) {
      process.env.OPEN_ORDER_CONDITION_DATA = value;
      const again = await askRoute(input);
      assert.equal(stableRoute(again.text), stableRoute(unset.text), value);
      assert.equal(conditionDataCalls.extract, 0);
    }
    const on = await askRoute({ ...input, conditionData: true });
    assert.equal(on.done.abstained === true || on.done.answerState === "not_answered", true);
    assert.equal(on.events.includes("answer_delta"), false);
    assert.equal(on.text.includes("<<<CONDITION_DECLARATION>>>"), false);
    assert.equal(conditionDataCalls.render > 0, true);
    assert.equal(conditionDataCalls.extract > 0, true);
    const marked = await askRoute({
      ...input,
      conditionData: true,
      draft: `${draft}\n<<<CONDITION_DECLARATION>>>\n{"sentences":[],"claims":[]}\n<<<END_CONDITION_DECLARATION>>>`,
    });
    assert.equal(marked.text.includes("<<<CONDITION_DECLARATION>>>"), false);
    assert.equal(marked.done.abstained === true || marked.done.answerState === "not_answered", true);
    const duplicate = await askRoute({
      ...input,
      conditionData: true,
      draft: `${draft}\n<<<CONDITION_DECLARATION>>>\n{"sentences":[],"claims":[]}\n<<<END_CONDITION_DECLARATION>>>\n<<<CONDITION_DECLARATION>>>\n{"sentences":[],"claims":[]}\n<<<END_CONDITION_DECLARATION>>>`,
    });
    assert.equal(duplicate.text.includes("CONDITION_DECLARATION"), false);
    assert.equal(duplicate.events.includes("answer_delta"), false);
    delete process.env.OPEN_ORDER_CONDITION_DATA;
    const withheldOff = await askRoute({ ...input, draft: "" });
    const withheldOn = await askRoute({ ...input, draft: "", conditionData: true });
    assert.equal(withheldOff.done.abstained === true || withheldOff.done.answerState === "not_answered", true);
    assert.equal(withheldOn.done.abstained === true || withheldOn.done.answerState === "not_answered", true);
    assert.equal(withheldOn.events.includes("answer_delta"), false);
  } finally {
    if (saved === undefined) delete process.env.OPEN_ORDER_CONDITION_DATA;
    else process.env.OPEN_ORDER_CONDITION_DATA = saved;
  }
});

test("a null claim serves only when the bottom line's actor and whole polarity match", () => {
  const bottom = (line: string) => `Bottom line:\n${line}`;
  const deputy = (line: string) => run(EA, null, planOf("act-note", "deputy"), [], EA.field_set, EA.unit_text, bottom(line));
  assert.equal(deputy("Yes. The deputy may note the time.").outcome, "pass");
  const multi = reseal(EA, (draft) => {
    draft.provisions[0].holder_id = "deputy clerk";
  });
  const multiRun = (line: string) => run(multi, null, planOf("act-note", "deputy clerk"), [], multi.field_set, multi.unit_text, `Bottom line:\n${line}`);
  assert.equal(multiRun("Yes. The deputy clerk may note the time.").outcome, "pass");
  expectCode(multiRun("Yes. The deputy the clerk may note the time."), "CF-HOLDER");
  expectCode(multiRun("Yes. The deputy's clerk may note the time."), "CF-HOLDER");
  expectCode(multiRun("Yes. The deputy-clerk may note the time."), "CF-HOLDER");
  expectCode(deputy("Yes. The clerk may note the time.\nThe deputy keeps the book."), "CF-HOLDER");
  expectCode(deputy("Yes. Not the deputy. The clerk may note the time."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy's clerk may note the time."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy-clerk may note the time."), "CF-HOLDER");
  expectCode(deputy("Yes. The clerk may note the time [the deputy]."), "CF-HOLDER");
  expectCode(deputy("Yes? The deputy may note the time."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy cannot note the time."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy must not note the time."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time.\nNo."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may never note the time."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may no longer note the time."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may be noted by the clerk."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time.\n\nNo."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time.\n\nThe clerk may note the time."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time. The clerk notes it."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time; the clerk notes it."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time and the clerk notes it."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time instead of the clerk."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time on behalf of the clerk."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may decline."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time, which is forbidden."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time, the clerk notes it."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time, clerk notes it."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time, he notes it."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may be noted by clerk."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time. Never."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy should note the time."), "CF-POLARITY");
  assert.equal(deputy("Yes. The deputy may note the time and the deputy may note the time.").outcome, "pass");
  assert.equal(deputy("Yes. The deputy may note the time and may note the time.").outcome, "pass");
  const listed = (tail: string) => run(EA, null, planOf("act-note", "deputy"), [], EA.field_set, EA.unit_text, `Bottom line:\nYes. The deputy may note the time.\n\n${tail}`);
  expectCode(listed("Authorities:\nSO 9005A\n\nSettlement: supported"), "CF-HOLDER");
  assert.equal(listed("Authorities:").outcome, "pass");
  expectCode(listed("Authorities: this concerns the registrar."), "CF-POLARITY");
  expectCode(listed("Authorities: reversed."), "CF-POLARITY");
  expectCode(listed("Settlement: reversed."), "CF-POLARITY");
  expectCode(listed("Authorities: prohibited."), "CF-POLARITY");
  expectCode(listed("Authorities: the registrar."), "CF-HOLDER");
  expectCode(listed("Authorities: the clerk."), "CF-HOLDER");
  expectCode(listed("Authorities: clerk."), "CF-HOLDER");
  expectCode(listed("Authorities: false."), "CF-HOLDER");
  expectCode(listed("Settlement: false."), "CF-HOLDER");
  expectCode(listed("Authorities: the clerk may note the time."), "CF-HOLDER");
  expectCode(listed("Authorities the clerk notes it."), "CF-HOLDER");
  expectCode(deputy("Yes. May note the time."), "CF-HOLDER");
  expectCode(listed("Settlement: the deputy may never note the time."), "CF-POLARITY");
  expectCode(listed("{ the clerk may note the time }"), "CF-HOLDER");
  expectCode(listed("<<<CONDITION_DECLARATION>>>"), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time while the clerk notes it."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time in place of the clerk."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time via the clerk."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time via clerk."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time while they note it."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy omits the time."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy skips the time."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time instead clerk."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time without leave."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time only if leave isn't given."), "CF-HOLDER");
  expectCode(deputy("Yes. Clerk, note the time."), "CF-HOLDER");
  expectCode(deputy(`Yes. The deputy may note the time. The deputy m${"\u0430"}y omit the time.`), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time when asked."), "CF-HOLDER");
  expectCode(listed("Best authorities to inspect or cite:\nSO 9005A"), "CF-HOLDER");
  const lookalikeO = "\u043e";
  expectCode(deputy(`Yes. The deputy may n${lookalikeO}t note the time.`), "CF-POLARITY");
  expectCode(deputy(`Yes. The deputy may n${lookalikeO} note the time.`), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time. This is for the clerk."), "CF-HOLDER");
  expectCode(listed("Authorities: this is for the clerk."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time. This belongs to the clerk."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time. This omits the time."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time. This skips the time."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time. This concerns the clerk."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time. This leaves out the time."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time. This concerns the registrar."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time. This concerns someone else."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time. This concerns the date."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time. Reversed."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time. Prohibited."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time. Cancelled."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the clerk."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time. This is false."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time. This is optional."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time. This is the registrar."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time. Only the registrar."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time. This concerns clerk."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time. This reverses it."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time. The deputy notes time deputy."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note time deputy."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time. The deputy notes the time of the deputy."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time of the deputy."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time. The deputy notes the time for the deputy."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time for the deputy."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time. The time is the deputy."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time. The deputy is the time."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time. The deputy notes the deputy."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time. This is the time of the deputy."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time. This is 2."), "CF-POLARITY");
  expectCode(listed("Authorities: 2."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time. This follows the rule."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time. The rule is clear."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time. This means the deputy notes the time."), "CF-POLARITY");
  expectCode(deputy("Yes. This means the deputy notes the time."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time. This denies the deputy notes the time."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time. This doubts the deputy notes the time."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time. This forbids the deputy notes the time."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time. This says the deputy notes the time."), "CF-POLARITY");
  for (const prefix of ["No", "If", "But", "When", "That", "As", "Or", "And"]) {
    const result = deputy(`Yes. The deputy may note the time. ${prefix} the deputy notes the time.`);
    assert.equal(result.outcome, "withhold", `${prefix} ${result.recorded_codes.join(",")}`);
  }
  expectCode(deputy("Yes. The deputy may note the time the."), "CF-HOLDER");
  expectCode(multiRun("Yes. The deputy may note the time."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may omit."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may skip."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy must note the time."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy shall note the time."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy notes the time?"), "CF-POLARITY");
  assert.equal(deputy("Yes. The deputy notes the time.").outcome, "pass");
  assert.equal(deputy("Yes. The deputy notes the time!").outcome, "pass");
  for (const mark of ["\uFF1F", "\uFE56", "\u203D", "\u061F", "\u037E"]) {
    expectCode(deputy(`Yes. The deputy notes the time${mark}`), "CF-POLARITY");
  }
  expectCode(deputy("Yes. \u00BFThe deputy notes the time."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy notes the time\u055E"), "CF-POLARITY");
  for (const mark of ["\u055C", "\u055B", "\u055A", "\u055F"]) {
    assert.equal(deputy(`Yes. The deputy notes the time${mark}`).outcome, "pass", mark);
  }
  expectCode(deputy("Yes. The deputy notes the time\u2E18"), "CF-POLARITY");
  expectCode(deputy("Yes. \u2E18The deputy notes the time."), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time\u2E18"), "CF-POLARITY");
  expectCode(deputy(`Yes. The deputy may note the time${String.fromCodePoint(0xe003f)}`), "CF-POLARITY");
  expectCode(deputy(`Yes. The deputy notes the time${String.fromCodePoint(0x1e95f)}`), "CF-POLARITY");
  assert.equal(deputy(`Yes. The deputy notes the time${String.fromCodePoint(0x1e95e)}`).outcome, "pass");
  for (const mark of ["\u0835", "\u0709"]) {
    expectCode(deputy(`Yes. The deputy notes the time${mark}`), "CF-POLARITY");
    expectCode(deputy(`Yes. ${mark}The deputy notes the time.`), "CF-POLARITY");
    expectCode(deputy(`Yes. The deputy may note the time${mark}`), "CF-POLARITY");
  }
  assert.equal(deputy("Yes. The deputy notes the time;").outcome, "pass");
  assert.equal(deputy("Yes. The deputy may be noting the time.").outcome, "pass");
  expectCode(deputy("Yes. The deputy may be noting the time time."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may be noting the time note."), "CF-HOLDER");
  for (const tail of ["note.", "time.", "the time."]) {
    expectCode(deputy(`Yes. The deputy may note the time ${tail}`), "CF-HOLDER");
    expectCode(deputy(`Yes. The deputy notes the time ${tail}`), "CF-HOLDER");
  }
  for (const word of ["which", "who"]) {
    expectCode(deputy(`Yes. The deputy may note the time ${word}.`), "CF-HOLDER");
    expectCode(deputy(`Yes. The deputy notes the time ${word}.`), "CF-HOLDER");
  }
  expectCode(deputy("Yes. The deputy notes the time but."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the time.\n\nSettlement: supported"), "CF-POLARITY");
  expectCode(deputy("Yes. The deputy may note the time.\n\nSettlement: partial"), "CF-HOLDER");
  assert.equal(deputy("Yes. The deputy may note the time.\n\nSettlement:").outcome, "pass");
  expectCode(deputy("Clerk:"), "CF-HOLDER");
  for (const line of ["Clerk:", "Never:", "False:", "Omit:", "No:", "Speaker:", "Forbidden:", "Not:", "Clerk :", "Deputy clerk:", "Prohibited:", "Unless:", "- Clerk:", "# Clerk:"]) {
    assert.equal(deputy(`Yes. The deputy may note the time.\n${line}`).outcome, "withhold", line);
  }
  expectCode(deputy("Yes. The deputy may note the time. [CONDITION_DECLARATION]"), "CF-HOLDER");
  expectCode(deputy(`Yes. The deputy may note the time. \u201CCONDITION_DECLARATION\u201D`), "CF-HOLDER");
  for (const wrapped of ["'CONDITION_DECLARATION'", "`CONDITION_DECLARATION`", "\u2032CONDITION_DECLARATION\u2032", "\u02BCCONDITION_DECLARATION\u02BC", "\uFF07CONDITION_DECLARATION\uFF07"]) {
    expectCode(deputy(`Yes. The deputy may note the time.\n${wrapped}`), "CF-HOLDER");
  }
  expectCode(deputy("Yes. The deputy may note the time which is banned."), "CF-HOLDER");
  const kept = `Bottom line:\nYes. The deputy may note the time.\n\nWhat this means:\nThis means the deputy notes the time.\n\nAuthorities:\nSO 9005A\n\nSettlement: supported`;
  expectCode(run(EA, null, planOf("act-note", "deputy"), [], EA.field_set, EA.unit_text, kept), "CF-HOLDER");
  const later = (line: string) => run(EA, null, planOf("act-note", "deputy"), [], EA.field_set, EA.unit_text, `Bottom line:\nYes. The deputy may note the time.\n\nWhat this means:\n${line}`);
  assert.equal(later("The deputy may note the time.").outcome, "pass");
  expectCode(later("The clerk may note the time."), "CF-HOLDER");
  expectCode(later("The deputy may never note the time."), "CF-POLARITY");
  expectCode(later("The deputy may be noted by the clerk."), "CF-HOLDER");
  expectCode(deputy("Yes. The deputy may note the condition declaration."), "CF-HOLDER");
  const banned = reseal(EA, (draft) => {
    draft.provisions[0].deontic = "must_not";
    draft.provisions[0].kind = "prohibition";
  });
  expectCode(run(banned, null, planOf("act-note", "deputy"), [], banned.field_set, banned.unit_text, bottom("No. The deputy may note the time.")), "CF-POLARITY");
  expectCode(run(banned, null, planOf("act-note", "deputy"), [], banned.field_set, banned.unit_text, bottom("No. The deputy must not refuse to note the time.")), "CF-HOLDER");
  assert.equal(run(banned, null, planOf("act-note", "deputy"), [], banned.field_set, banned.unit_text, bottom("No. The deputy must not note the time.")).outcome, "pass");
  const neutral = reseal(EA, (draft) => {
    draft.provisions[0].holder_id = null;
  });
  const neutralRun = (line: string) => run(neutral, null, planOf("act-note", null), [], neutral.field_set, neutral.unit_text, bottom(line));
  expectCode(neutralRun("The deputy may note the time."), "CF-POLARITY");
  expectCode(neutralRun("No. The deputy may not note the time."), "CF-POLARITY");
  expectCode(neutralRun("Yes. The deputy is forbidden to note the time."), "CF-POLARITY");
  expectCode(neutralRun("Yes. The deputy may never note the time."), "CF-POLARITY");
  assert.equal(neutralRun("Yes. The deputy may note the time.").outcome, "pass");
});

test("an empty declaration does not pass a holder provision unless the served answer confirms it", () => {
  const answer = "Bottom line:\nYes. The chair may accept a point of order during the count.";
  const missing = run(F, null, planOf("act-accept", "chair"), [], F.field_set, F.unit_text, "Bottom line:\nYes. A member may speak.");
  expectCode(missing, "CF-HOLDER");
  const unnamedPolarity = run(F, null, planOf("act-accept", "chair"), [], F.field_set, F.unit_text, "Bottom line:\nThe chair may accept a point of order.");
  expectCode(unnamedPolarity, "CF-POLARITY");
  const confirmed = run(F, null, planOf("act-accept", "chair"), [], F.field_set, F.unit_text, answer);
  assert.equal(confirmed.outcome, "pass", confirmed.recorded_codes.join(","));
  assert.equal(conditionServeWithholds({
    declaration: { sentences: [], claims: [] },
    fault: false,
    units: [],
    answerText: answer,
  }), true);
});

test("later model and guard text cannot emit a declaration block", async () => {
  const text = QUOTE;
  const draftSet = structuredClone(F.field_set);
  draftSet.unit_key = "so-9001";
  draftSet.citation_label = "SO 9001";
  draftSet.nodes = [{ key: "so-9001", ord: 0, parent: null }];
  draftSet.lead_ins = [];
  draftSet.conditions = [];
  draftSet.exceptions = [];
  draftSet.qualifiers = [];
  draftSet.provisions = [{
    ...draftSet.provisions[0],
    pin_key: "so-9001",
    host: "so-9001",
    span: [0, text.length],
    span_sha: "00000000",
    holder_id: "chair",
    deontic: "may",
    kind: "permission",
    source: "so",
    conditions: [],
    exceptions: [],
    qualifiers: [],
    complement: null,
  }];
  const fieldSet = sealFieldSet(draftSet, text);
  const file: FixtureFile = {
    synthetic: true,
    unit_key: "so-9001",
    unit_text: text,
    field_set: fieldSet,
    manifest_entry: {
      file: "so-9001.json",
      section_sha256: fieldSet.section_sha256,
      field_set_sha256: fieldSet.field_set_sha256,
      review_sha256: {
        doctrine: reviewDigest(fieldSet.review[0]),
        keys: reviewDigest(fieldSet.review[1]),
      },
    },
  };
  const pack = {
    ...authority("SO 9001", "so-9001"),
    sectionKey: "so-9001",
    sectionContent: text,
  };
  const source = sourceOf(file);
  const marker = "<<<CONDITION_DECLARATION>>>";
  const end = "<<<END_CONDITION_DECLARATION>>>";
  const emptyBlock = `${marker}\n${JSON.stringify({ sentences: [], claims: [] })}\n${end}`;
  const cited = `${QUOTE} [SO 9001]`;
  const hidden = (result: { text: string; serverAnswerText: string | null }) => {
    assert.equal(result.text.includes(marker), false);
    assert.equal(result.text.includes(end), false);
    assert.equal(String(result.serverAnswerText ?? "").includes(marker), false);
  };
  const repair = await askRoute({
    draft: `${answerDraft([["What this means:", [cited]]])}\n${emptyBlock}`,
    incident: true,
    repair: `${answerDraft([["Bottom line:", ["Yes. The chair records the REPAIRED BODY. [SO 9001]"]], ["What this means:", [cited]]])}\n${marker}\n{]\n${end}`,
    authorities: [pack],
    conditionData: true,
    conditionSource: source,
    question: "What does the cited provision provide?",
  });
  hidden(repair);
  assert.equal(repair.done.repairAccepted, true);
  assert.equal(repair.done.abstained === true || repair.done.answerState === "not_answered", true);
  assert.equal(repair.events.includes("answer_delta"), false);
  assert.match(String(repair.serverAnswerText), /REPAIRED BODY/);

  const recovery = await askRoute({
    draft: answerDraft([["What this means:", [cited]]]),
    bottomLine: `Yes. ${cited} ${marker}${JSON.stringify({ sentences: [], claims: [] })}${end}`,
    authorities: [pack],
    conditionData: true,
    conditionSource: source,
    question: "What does the cited provision provide?",
  });
  hidden(recovery);
  assert.match(String(recovery.done.claimValidationNote), /bottom_line_recovery=accepted_after_recheck/);

  const edited = `${answerDraft([["Bottom line:", [`Yes. ${cited}`]], ["What this means:", [cited]]])}\n${marker}\n{]\n${end}`;
  const guard = await askRoute({
    draft: answerDraft([["Bottom line:", [`Yes. ${cited}`]], ["What this means:", [cited]]]),
    authorities: [pack],
    conditionData: true,
    conditionSource: source,
    question: "What does the cited provision provide?",
    applyAnswerCheck: async () => ({ status: "g1v28_edited", text: edited }),
  });
  hidden(guard);
  assert.equal(guard.events.includes("answer_delta"), false);
  assert.equal(guard.done.abstained === true || guard.done.answerState === "not_answered", true);

  const unnamed = await askRoute({
    draft: `${answerDraft([["Bottom line:", ["Yes. A member may speak. [SO 9001]"]], ["What this means:", ["A member may speak. [SO 9001]"]]])}\n${emptyBlock}`,
    authorities: [pack],
    conditionData: true,
    conditionSource: source,
    question: "What does the cited provision provide?",
  });
  hidden(unnamed);
  assert.equal(unnamed.events.includes("answer_delta"), false);
  assert.equal(unnamed.done.abstained === true || unnamed.done.answerState === "not_answered", true);

  const served = answerDraft([["Bottom line:", ["Yes. The chair may suspend the sitting. [SO 9001]"]], ["What this means:", [cited]]]);
  const variants = [
    "<<<condition_declaration>>>",
    "<<< CONDITION_DECLARATION >>>",
    "<< <CONDITION_DECLARATION> >>",
    "<<CONDITION_DECLARATION>>",
    "＜＜＜CONDITION_DECLARATION＞＞＞",
    "<<<CONDITION-DECLARATION>>>",
    "<<<CONDITIONDECLARATION>>>",
    `<<<CONDITION\u200B_DECLARATION>>>`,
    `<<<CONDITION\u2060DECLARATION>>>`,
    `<<<CONDITION\u00AD_DECLARATION>>>`,
    "<< <END_CONDITION_DECLARATION> >>",
    "＜＜＜END_CONDITION_DECLARATION＞＞＞",
  ];
  for (const variant of variants) {
    assert.equal(declarationMarkerPresent(variant), true, variant);
    const varied = await askRoute({
      draft: `${served}\n${variant}\n${emptyBlock}`,
      authorities: [pack],
      conditionData: true,
      conditionSource: source,
      question: "What does the cited provision provide?",
    });
    assert.equal(varied.events.includes("answer_delta"), false, variant);
    assert.equal(declarationMarkerPresent(varied.text), false, variant);
    assert.equal(varied.done.abstained === true || varied.done.answerState === "not_answered", true, variant);
  }
  const matchingLater = "The chair may suspend the sitting. [SO 9001]";
  const confirming = answerDraft([["Bottom line:", ["Yes. The chair may suspend the sitting. [SO 9001]"]], ["What this means:", [matchingLater]]]);
  const repairServes = await askRoute({
    draft: answerDraft([["What this means:", [matchingLater]]]),
    incident: true,
    repair: `${confirming}\n${emptyBlock}`,
    authorities: [pack],
    conditionData: true,
    conditionSource: source,
    question: "What does the cited provision provide?",
  });
  assert.equal(repairServes.done.repairAccepted, true);
  assert.equal(repairServes.done.abstained, false);
  assert.equal(declarationMarkerPresent(String(repairServes.serverAnswerText ?? "")), false);
  const prose = answerDraft([
    ["Bottom line:", ["Yes. The chair may suspend the sitting. [SO 9001]"]],
    ["What this means:", ["This means the condition declaration is why the chair suspends the sitting. [SO 9001]"]],
    ["Authorities:", ["SO 9001"]],
    ["Settlement:", ["supported"]],
  ]);
  const proseServed = await askRoute({
    draft: `${prose}\n${emptyBlock}`,
    authorities: [pack],
    conditionData: true,
    conditionSource: source,
    question: "What does the cited provision provide?",
  });
  assert.equal(proseServed.done.abstained === true || proseServed.done.answerState === "not_answered", true);
  assert.equal(proseServed.events.includes("answer_delta"), false);
  const residual = await askRoute({
    draft: `${confirming}\n${emptyBlock}`,
    authorities: [pack],
    conditionData: true,
    conditionSource: source,
    question: "What does the cited provision provide?",
    applyAnswerCheck: async () => ({ status: "residual", text: "" }),
  });
  const removalCounts = (residual.done.trace as { claimRemovalCounts?: Record<string, number> } | undefined)?.claimRemovalCounts;
  assert.ok((removalCounts?.condition_data_withheld ?? 0) > 0);
  assert.equal(declarationMarkerPresent(residual.text), false);
  const repairKeeps = await askRoute({
    draft: `${answerDraft([["What this means:", [cited]]])}\n${emptyBlock}`,
    incident: true,
    repair: `${confirming}\n${marker}\n{]\n${end}`,
    authorities: [pack],
    conditionData: true,
    conditionSource: source,
    question: "What does the cited provision provide?",
  });
  assert.equal(repairKeeps.done.repairAccepted, true);
  assert.equal(repairKeeps.events.includes("answer_delta"), false);
  assert.equal(repairKeeps.done.abstained === true || repairKeeps.done.answerState === "not_answered", true);
  assert.match(String(repairKeeps.serverAnswerText), /may suspend the sitting/);
  assert.equal(declarationMarkerPresent(String(repairKeeps.serverAnswerText ?? "")), false);
  assert.equal(String(repairKeeps.serverAnswerText).includes("CONDITION_DECLARATION"), false);
  const replaced = await askRoute({
    draft: answerDraft([["What this means:", [matchingLater]]]),
    bottomLine: `Yes. The chair may suspend the sitting. [SO 9001] ${marker}${JSON.stringify({ sentences: [], claims: [] })}${end}`,
    authorities: [pack],
    conditionData: true,
    conditionSource: source,
    question: "What does the cited provision provide?",
  });
  assert.match(String(replaced.done.claimValidationNote), /bottom_line_recovery=accepted_after_recheck/);
  assert.equal(replaced.done.abstained, false);
  assert.match(String(replaced.done.answerText), /The chair may suspend the sitting/);
  assert.equal(String(replaced.done.answerText).includes(marker), false);
  assert.equal(textsHaveDeclarationMarker(["<<<CONDITION_", "DECLARATION>>>"]), true);
  assert.equal(textsHaveDeclarationMarker(["＜＜＜END_", "CONDITION_DECLARATION＞＞＞"]), true);
  assert.equal(textsHaveDeclarationMarker(["<< <CONDITION", "_DECLARATION> >>"]), true);
  assert.equal(textsHaveDeclarationMarker(["<<<CONDITION", "\u200BDECLARATION>>>"]), true);
  assert.equal(textsHaveDeclarationMarker(["<<<CONDITION-", "DECLARATION>>>"]), true);
  assert.equal(textsHaveDeclarationMarker(["plain", " text"]), false);
  assert.equal(declarationMarkerPresent("The condition declaration is a note."), true);
  assert.equal(declarationMarkerPresent("CONDITION_DECLARATION"), true);
  assert.equal(declarationMarkerPresent("END_CONDITION_DECLARATION"), true);
  assert.equal(declarationMarkerPresent("<<<COND\u200BITION_DECLARATION>>>"), true);
  assert.equal(declarationMarkerPresent("<<<conditio\u0301n_declaration>>>"), true);
  assert.equal(declarationMarkerPresent("\u3008CONDITION_DECLARATION\u3009"), true);
  assert.equal(declarationMarkerPresent("\u00ABEND_CONDITION_DECLARATION\u00BB"), true);
  assert.equal(declarationMarkerPresent(`<<<${"\u0421"}ONDITION_DECLARATION>>>`), true);
  assert.equal(declarationMarkerPresent(`<<<END_CONDITIO${"\u041D"}_DECLARATION>>>`), true);
  assert.equal(declarationMarkerPresent(`<<<${String.fromCodePoint(0x1D402)}ONDITION_DECLARATION>>>`), true);
  assert.equal(declarationMarkerPresent("&lt;&lt;CONDITION_DECLARATION&gt;&gt;"), true);
  assert.equal(declarationMarkerPresent("&#60;&#60;END_CONDITION_DECLARATION&#62;&#62;"), true);
  assert.equal(declarationMarkerPresent("<<<CONDITIO\uFE0EN_DECLARATION>>>"), true);
  assert.equal(declarationMarkerPresent("<<<COND\u3164ITION_DECLARATION>>>"), true);
  assert.equal(declarationMarkerPresent(`<<<CONDITION${" - ".repeat(20)}DECLARATION>>>`), true);
  assert.equal(declarationMarkerPresent(`<<<COND\u2800ITION_DECLARATION>>>`), true);
  assert.equal(declarationMarkerPresent("The condition declaration is a note."), true);
  assert.equal(declarationMarkerPresent("CONDITION_DECLARATION"), true);
  assert.equal(declarationMarkerPresent("END_CONDITION_DECLARATION"), true);
  assert.equal(declarationMarkerPresent("<<<condition_declaration>>>"), true);
  assert.equal(declarationMarkerPresent("<<<C0NDITION_DECLARATION>>>"), true);
  assert.equal(declarationMarkerPresent("<<<COND1TION_DECLARATION>>>"), true);
  assert.equal(declarationMarkerPresent("<<<CONDlTION_DECLARATION>>>"), true);
  assert.equal(declarationMarkerPresent("<<<CONDITION_1_DECLARATION>>>"), true);
  assert.equal(declarationMarkerPresent("&lang;CONDITION_DECLARATION&rang;"), true);
  assert.equal(declarationMarkerPresent("&lsaquo;END_CONDITION_DECLARATION&rsaquo;"), true);
  assert.equal(declarationMarkerPresent("&langCONDITION_DECLARATION&rang"), true);
  assert.equal(declarationMarkerPresent("&amp;lang;CONDITION_DECLARATION&amp;rang;"), true);
  assert.equal(declarationMarkerPresent("<<<abcdefghij klmnopqrst>>>"), false);
  assert.equal(declarationMarkerPresent("<see the standing order>"), false);
  assert.equal(declarationMarkerPresent("(see the standing order)"), false);
  assert.equal(declarationMarkerPresent("[CONDITION_DECLARATION]"), true);
  assert.equal(declarationMarkerPresent("[END_CONDITION_DECLARATION]"), true);
  assert.equal(declarationMarkerPresent("(CONDITION_DECLARATION)"), true);
  assert.equal(declarationMarkerPresent("{CONDITION_DECLARATION}"), true);
  assert.equal(declarationMarkerPresent("\"CONDITION_DECLARATION\""), true);
  assert.equal(declarationMarkerPresent("\u201CCONDITION_DECLARATION\u201D"), true);
  assert.equal(declarationMarkerPresent("[CONDITION_DECLARATION"), true);
  assert.equal(declarationMarkerPresent("(END_CONDITION_DECLARATION"), true);
  assert.equal(declarationMarkerPresent("{CONDITION DECLARATION"), true);
  assert.equal(declarationMarkerPresent("[SO 9005A]"), false);
  assert.equal(declarationMarkerPresent("'CONDITION_DECLARATION'"), true);
  assert.equal(declarationMarkerPresent("'END_CONDITION_DECLARATION'"), true);
  assert.equal(declarationMarkerPresent("`CONDITION_DECLARATION`"), true);
  assert.equal(declarationMarkerPresent("\u2032CONDITION_DECLARATION\u2032"), true);
  assert.equal(declarationMarkerPresent("\u02BCCONDITION_DECLARATION\u02BC"), true);
  assert.equal(declarationMarkerPresent("\uFF07CONDITION_DECLARATION\uFF07"), true);
  assert.equal(declarationMarkerPresent("'see the standing order'"), false);
  assert.equal(declarationMarkerPresent("\u201Csee the standing order\u201D"), false);
  assert.equal(declarationMarkerPresent("&ltCONDITION_DECLARATION&gt"), true);
  assert.equal(declarationMarkerPresent("&amp;lt;CONDITION_DECLARATION&amp;gt;"), true);
  assert.equal(declarationMarkerPresent("%3CCONDITION_DECLARATION%3E"), true);
  assert.equal(declarationMarkerPresent("%253CCONDITION_DECLARATION%253E"), true);
  const routeSource = readFileSync(new URL("../lib/open-order/answer-route.ts", import.meta.url), "utf8");
  const scannerSource = readFileSync(new URL("../lib/condition-data/declaration.ts", import.meta.url), "utf8");
  assert.match(routeSource, /const heldAnswer = textsHaveDeclarationMarker\(heldTexts\)/);
  assert.match(scannerSource, /\\p\{Cf\}/);
  assert.match(scannerSource, /\\p\{M\}/);
  assert.match(scannerSource, /\\p\{Ps\}/);
  assert.equal(routeSource.match(/declarationMarkerPresent\(answerText\)/g)?.length, 2);
  const leaked = "<< <END_CONDITION_DECLARATION> >>";
  for (const path of ["repair", "recovery", "edit"] as const) {
    const leakedAnswer = `${confirming} ${leaked}`;
    const result = await askRoute({
      draft: path === "edit" ? served : answerDraft([["What this means:", [cited]]]),
      incident: path === "repair",
      repair: path === "repair" ? leakedAnswer : undefined,
      bottomLine: path === "recovery" ? `Yes. The chair may suspend the sitting. [SO 9001] ${leaked}` : undefined,
      applyAnswerCheck: path === "edit" ? async () => ({ status: "g1v28_edited", text: leakedAnswer }) : undefined,
      authorities: [pack],
      conditionData: true,
      conditionSource: source,
      question: "What does the cited provision provide?",
    });
    assert.equal(result.events.includes("answer_delta"), false, path);
    assert.equal(declarationMarkerPresent(result.text), false, path);
    assert.equal(String(result.serverAnswerText ?? "").includes("CONDITION_DECLARATION"), false, path);
  }
});

test("condition-data modules do not log and fixtures are synthetic", () => {
  for (const name of readdirSync(new URL("../lib/condition-data/", import.meta.url))) {
    const text = readFileSync(new URL(`../lib/condition-data/${name}`, import.meta.url), "utf8");
    assert.equal(text.includes("console."), false, name);
  }
  for (const name of readdirSync(dir)) {
    const text = readFileSync(new URL(name, dir), "utf8");
    assert.equal(text.includes("\"synthetic\": true"), true, name);
  }
});
