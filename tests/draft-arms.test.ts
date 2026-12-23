// Synthetic draft-arm coverage. The stub adapter is local. No provider call is made.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildP807Exchange } from "../lib/p807cq/q04-prompt";
import { Q04_INSTRUCTION_LINES } from "../lib/p807cq/q04-instructions";
import { transformInstructions } from "../scripts/draft-arms/arms";
import { buildConditionSet } from "../scripts/draft-arms/condition-set";
import { prepareDraft, runDraftArm, type ArmResult, type DropLineCounts } from "../scripts/draft-arms/harness";
import { acceptFixture } from "../scripts/draft-arms/run";
import type { DraftModel, DraftModelRequest } from "../scripts/draft-arms/stub-model";

const root = fileURLToPath(new URL("..", import.meta.url));
const QUESTION = "May the House suspend the sitting?";
const SO_LEAVE = "The House may suspend the sitting only with leave.";
const SO_SECOND = "The House may suspend the sitting once the presiding officer has recorded an agreed mark in the book.";
const RULING_SAME = "The House may suspend the sitting only with leave.";
const RULING_OTHER = "The Speaker may name a member only with leave of the House today.";
const RULING_UNKNOWN = "Notice must be given before the debate begins.";
const ARMS = ["code_closing", "separate_closing", "structured_holdings"] as const;

let fetchCalls = 0;
const originalFetch = globalThis.fetch;
let savedDraftArm: string | undefined;

before(() => {
  fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    throw new Error("network");
  }) as typeof fetch;
  savedDraftArm = process.env.OPEN_ORDER_DRAFT_ARM;
  delete process.env.OPEN_ORDER_DRAFT_ARM;
});

after(() => {
  globalThis.fetch = originalFetch;
  if (savedDraftArm === undefined) delete process.env.OPEN_ORDER_DRAFT_ARM;
  else process.env.OPEN_ORDER_DRAFT_ARM = savedDraftArm;
  if (fetchCalls !== 0) throw new Error("no-provider fetch");
});

function check(ok: boolean, caseName: string, reason: string): void {
  if (!ok) throw new Error(`${caseName} ${reason}`);
}

function mismatch(left: string, right: string): string {
  if (left === right) return "ok";
  const limit = Math.min(left.length, right.length);
  for (let index = 0; index < limit; index += 1) {
    if (left.charCodeAt(index) !== right.charCodeAt(index)) return `at-${index}`;
  }
  return `len-${left.length}-${right.length}`;
}

function draft(part3: string): string {
  return [
    "Part 1, CONDITIONS.",
    "CONDITION 1: the sitting | matching sources: [SO 9001]",
    "",
    "Part 2, PLACEMENT.",
    "PLACEMENT question_conditions: the sitting | source_conditions: leave [SO 9001]",
    "QUESTION-ACT ACTOR the House | ACTION suspend | OBJECT the sitting | PROCEEDING a sitting",
    "",
    "Part 3, ANSWER.",
    part3,
  ].join("\n");
}

function sources(section = SO_LEAVE) {
  return [
    { citationLabel: "SO 9001", sectionContent: section },
    { citationLabel: "Speaker ruling 902/1", sectionContent: RULING_OTHER },
    { citationLabel: "Speaker ruling 903/1", sectionContent: RULING_UNKNOWN },
  ];
}

function counts(result: ArmResult): DropLineCounts | null {
  if (result.arm === "baseline") return null;
  return {
    droppedBodyLinesUncited: result.droppedBodyLinesUncited,
    droppedBodyLinesOutsideChecked: result.droppedBodyLinesOutsideChecked,
    droppedBodyLinesBeforeAfterOnly: result.droppedBodyLinesBeforeAfterOnly,
  };
}

function assertPartition(result: ArmResult, caseName: string): void {
  const drop = counts(result);
  check(drop !== null, caseName, "baseline");
  if (!drop) return;
  assert.equal(drop.droppedBodyLinesUncited + drop.droppedBodyLinesOutsideChecked, result.droppedBodyLines, caseName);
  check(drop.droppedBodyLinesBeforeAfterOnly <= result.droppedBodyLines, caseName, "before-after-cap");
}

function selfLabelIssue(prompt: string): string | null {
  const unlabeled = prompt.split("Do not label any source as governing the same act or a different act.").join("");
  if (unlabeled.includes("SCOPE")) return "scope";
  if (unlabeled.includes("same act")) return "same-act";
  if (unlabeled.includes("different act")) return "different-act";
  const unclosed = prompt.split("Do not write a closing sentence.").join("");
  if (unclosed.includes("closing sentence")) return "closing-sentence";
  if (!prompt.includes("Part 1, CONDITIONS.")) return "part-1";
  if (!prompt.includes("Part 2, PLACEMENT.")) return "part-2";
  if (!prompt.includes("Part 3, ANSWER.")) return "part-3";
  if (!prompt.includes("LIMBS") || !prompt.includes("BEARING")) return "sweep";
  if (prompt.includes("| ACTS ")) return "acts";
  if (prompt.includes("End with one sentence that states the overall outcome")) return "end-sentence";
  if (!prompt.includes("Do not write a condition on the asked act in the answer body.")) return "body-rule";
  if (!prompt.includes("An empty checked-source list does not mean the act is unconditional.")) return "empty-list";
  if (!prompt.includes("Prefer a partial answer that states what is settled over declining to answer.")) return "partial-rule";
  return null;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else out.push(path);
  }
  return out;
}

test("baseline exchange stays byte-identical when the selector is unset, empty, or off", async () => {
  const authorities = sources();
  const exchange = buildP807Exchange({ question: QUESTION, authorities });
  const envs = [{}, { OPEN_ORDER_DRAFT_ARM: "" }, { OPEN_ORDER_DRAFT_ARM: "off" }];
  for (const env of envs) {
    const seen: { request: DraftModelRequest | null } = { request: null };
    let guard = "";
    const prepared = prepareDraft({ question: QUESTION, authorities, env, stubDraft: draft("The House may suspend the sitting.") });
    check(prepared.ok, "baseline-byte-identity", "prepare");
    if (!prepared.ok) return;
    check(mismatch(prepared.systemInstruction, exchange.systemInstruction) === "ok", "baseline-byte-identity", mismatch(prepared.systemInstruction, exchange.systemInstruction));
    check(mismatch(prepared.prompt, exchange.prompt) === "ok", "baseline-byte-identity", mismatch(prepared.prompt, exchange.prompt));
    check(mismatch(prepared.guardBody, exchange.body) === "ok", "baseline-byte-identity", mismatch(prepared.guardBody, exchange.body));
    const result = await runDraftArm({
      question: QUESTION,
      authorities,
      env,
      stubDraft: draft("The House may suspend the sitting."),
      model: async (request) => {
        seen.request = request;
        return draft("The House may suspend the sitting.");
      },
      answerCheck: async (input) => {
        guard = input.body;
        return { status: "clean", text: input.answer };
      },
    });
    check(result.arm === "baseline" && result.reason === "ok", "baseline-byte-identity", result.reason);
    const sent = seen.request;
    check(sent !== null && mismatch(sent.prompt, exchange.prompt) === "ok" && mismatch(sent.systemInstruction, exchange.systemInstruction) === "ok", "baseline-byte-identity", "sent");
    check(mismatch(guard, exchange.body) === "ok", "baseline-byte-identity", "checked-body");
    check(!("droppedBodyLinesUncited" in result), "baseline-byte-identity", "diagnostic-field");
  }
  const unset = prepareDraft({ question: QUESTION, authorities, stubDraft: draft("The House may suspend the sitting.") });
  check(unset.ok && unset.prompt === exchange.prompt, "baseline-byte-identity", "process-env");
});

test("baseline does not run body migration", async () => {
  const result = await runDraftArm({
    question: QUESTION,
    authorities: sources(),
    env: {},
    model: async () => draft("Leave is required before the vote."),
  });
  check(result.arm === "baseline" && result.droppedBodyLines === 0 && result.reason === "ok", "baseline-no-migration", result.reason);
  check(result.text !== null && result.text.includes("Leave is required before the vote."), "baseline-no-migration", "kept");
  check(!("droppedBodyLinesUncited" in result) && !("droppedBodyLinesOutsideChecked" in result) && !("droppedBodyLinesBeforeAfterOnly" in result), "baseline-no-migration", "fields");
});

test("exact arm tokens select that arm and other tokens make no model call", async () => {
  const authorities = sources();
  for (const arm of ARMS) {
    const result = await runDraftArm({
      question: QUESTION,
      authorities,
      env: { OPEN_ORDER_DRAFT_ARM: arm },
      model: async () => draft("The House may suspend the sitting."),
    });
    const expectedCalls = arm === "separate_closing" ? 2 : 1;
    check(result.arm === arm && result.modelCalls === expectedCalls, "selector", `${result.arm}-${result.modelCalls}`);
    check(counts(result) !== null, "selector", "counts");
  }
  for (const token of [" code_closing", "CODE_CLOSING", "off ", "on", "baseline", "code-closing"]) {
    let calls = 0;
    const result = await runDraftArm({
      question: QUESTION,
      authorities,
      env: { OPEN_ORDER_DRAFT_ARM: token },
      model: async () => {
        calls += 1;
        return draft("The House may suspend the sitting.");
      },
    });
    check(result.reason === "flag_invalid" && result.modelCalls === 0 && calls === 0 && result.text === null, "selector-invalid", result.reason);
  }
});

test("a production runtime refuses before any model call", async () => {
  for (const env of [{ VERCEL: "1" }, { NODE_ENV: "production" }, { VERCEL_ENV: "preview" }, { NEXT_RUNTIME: "nodejs" }, { VERCEL: "" }]) {
    let calls = 0;
    const result = await runDraftArm({
      question: QUESTION,
      authorities: sources(),
      env: { ...env, OPEN_ORDER_DRAFT_ARM: "code_closing" },
      model: async () => {
        calls += 1;
        return draft("The House may suspend the sitting.");
      },
    });
    check(result.reason === "production_runtime" && result.modelCalls === 0 && calls === 0, "production-runtime", result.reason);
  }
});

test("application code does not import the harness or read the selector", () => {
  const roots = ["app", "lib", "components", "hooks"].map((name) => join(root, name));
  for (const dir of roots) {
    for (const file of walk(dir)) {
      const text = readFileSync(file);
      if (text.includes(0)) continue;
      const source = text.toString("utf8");
      check(!source.includes("scripts/draft-arms") && !source.includes("OPEN_ORDER_DRAFT_ARM"), "production-isolation", "import");
    }
  }
  for (const file of walk(join(root, "scripts", "draft-arms"))) {
    const source = readFileSync(file, "utf8");
    for (const banned of ["lib/ai/gemini", "lib/ai/groq", "lib/ai/cloudflare", "lib/ai/openai-compatible", "lib/ai/index", "createHash", "console.log"]) {
      check(!source.includes(banned), "no-provider", "import");
    }
  }
});

test("condition set keeps same-act and attested sources only", () => {
  const same = buildConditionSet(QUESTION, [
    { citationLabel: "Speaker ruling 901/1", sectionContent: RULING_SAME },
    { citationLabel: "Speaker ruling 902/1", sectionContent: RULING_OTHER },
    { citationLabel: "Speaker ruling 903/1", sectionContent: RULING_UNKNOWN },
    { citationLabel: "SO 9001", sectionContent: `The House may suspend the sitting only with leave.\r\n` },
    { citationLabel: "Appendix A sample note", sectionContent: "Leave is required before the House may suspend the sitting." },
    { citationLabel: "loose note", sectionContent: "Leave is required before the House may suspend the sitting." },
    { citationLabel: "SO 9002", sectionContent: "The House may suspend the sitting." },
  ]);
  check(same.checkedHeaders.includes("[Speaker ruling 901/1]") && same.checkedHeaders.includes("[SO 9001]"), "condition-set", "checked");
  check(!same.checkedHeaders.includes("[Speaker ruling 902/1]") && !same.checkedHeaders.includes("[Speaker ruling 903/1]"), "condition-set", "rulings");
  check(!same.checkedHeaders.some((header) => header.startsWith("[Appendix ")) && !same.otherHeaders.includes("loose note"), "condition-set", "appendix");
  check(same.otherHeaders.includes("[Speaker ruling 902/1]") && same.otherHeaders.includes("[Speaker ruling 903/1]") && same.otherHeaders.includes("[SO 9002]"), "condition-set", "other");
  check(same.clauses.some((clause) => clause.header === "[SO 9001]" && clause.clause === SO_LEAVE && !clause.clause.includes("\r")), "condition-set", "verbatim");
  const emptyAct = buildConditionSet("What is recorded in the book?", [
    { citationLabel: "SO 9001", sectionContent: SO_LEAVE },
  ]);
  check(emptyAct.checkedHeaders.length === 0 && emptyAct.clauses.length === 0, "condition-set", "empty-act");
  const otherActor = buildConditionSet("May the Speaker suspend a member?", [
    { citationLabel: "SO 9003", sectionContent: "The House may suspend a member only with leave." },
  ]);
  check(otherActor.checkedHeaders.length === 0, "condition-set", "other-actor");
  check(SO_SECOND.length >= 24 && RULING_OTHER.length >= 24, "condition-set", "quote-length");
});

test("code closing is one stub call and appends the verbatim closing", async () => {
  const closing = `Closing:\n- Under [SO 9001]: "${SO_LEAVE}"`;
  const result = await runDraftArm({
    question: QUESTION,
    authorities: sources(),
    env: { OPEN_ORDER_DRAFT_ARM: "code_closing" },
    model: async () => draft("The House may suspend the sitting."),
  });
  check(result.modelCalls === 1 && result.status === "assembled" && result.reason === "ok", "code-closing", result.reason);
  check(result.text !== null && result.text.endsWith(closing), "code-closing", "closing");
  const prepared = prepareDraft({ question: QUESTION, authorities: sources(), env: { OPEN_ORDER_DRAFT_ARM: "code_closing" }, stubDraft: "x" });
  check(prepared.ok && prepared.prompt.includes("Checked conditions for the asked act:") && prepared.prompt.includes(`[SO 9001]: "${SO_LEAVE}"`), "code-closing", "prompt");
  const empty = await runDraftArm({
    question: QUESTION,
    authorities: sources("The House may suspend the sitting."),
    env: { OPEN_ORDER_DRAFT_ARM: "code_closing" },
    model: async () => draft("The House may suspend the sitting."),
  });
  check(empty.modelCalls === 1 && empty.conditionCount === 0 && empty.text !== null && !empty.text.includes("Closing:"), "code-closing-empty", empty.reason);
  const long = `The House may suspend the sitting only with leave ${"under a written arrangement ".repeat(12)}today.`;
  check(long.length > 300, "long-clause", "length");
  const kept = await runDraftArm({
    question: QUESTION,
    authorities: sources(long),
    env: { OPEN_ORDER_DRAFT_ARM: "code_closing" },
    model: async () => draft("The House may suspend the sitting."),
  });
  check(kept.status === "assembled" && kept.reason === "ok" && kept.text !== null && kept.text.endsWith(`Closing:\n- Under [SO 9001]: "${long}"`), "long-clause", kept.reason);
});

test("an uncited condition line is dropped and counted on its own", async () => {
  const result = await runDraftArm({
    question: QUESTION,
    authorities: sources(),
    env: { OPEN_ORDER_DRAFT_ARM: "code_closing" },
    model: async () => draft("The House may suspend the sitting.\nLeave is required for this step."),
  });
  check(result.arm === "code_closing" && result.status === "partial" && result.reason === "body_migration_trimmed", "uncited-drop", result.reason);
  check(result.modelCalls === 1 && result.text !== null && !result.text.includes("Leave is required for this step."), "uncited-drop", "line");
  if (result.arm !== "code_closing") return;
  assert.equal(result.droppedBodyLines, 1, "uncited-drop");
  assert.equal(result.droppedBodyLinesUncited, 1, "uncited-drop");
  assert.equal(result.droppedBodyLinesOutsideChecked, 0, "uncited-drop");
  assert.equal(result.droppedBodyLinesBeforeAfterOnly, 0, "uncited-drop");
  assertPartition(result, "uncited-drop");
});

test("a citation outside the checked sources is dropped and counted on its own", async () => {
  const result = await runDraftArm({
    question: QUESTION,
    authorities: sources(),
    env: { OPEN_ORDER_DRAFT_ARM: "code_closing" },
    model: async () => draft("The House may suspend the sitting.\nNotice is required [SR 902/1]."),
  });
  check(result.arm === "code_closing" && result.status === "partial" && result.reason === "body_migration_trimmed", "outside-drop", result.reason);
  check(result.modelCalls === 1 && result.text !== null && !result.text.includes("[SR 902/1]"), "outside-drop", "line");
  if (result.arm !== "code_closing") return;
  assert.equal(result.droppedBodyLines, 1, "outside-drop");
  assert.equal(result.droppedBodyLinesUncited, 0, "outside-drop");
  assert.equal(result.droppedBodyLinesOutsideChecked, 1, "outside-drop");
  assert.equal(result.droppedBodyLinesBeforeAfterOnly, 0, "outside-drop");
  assertPartition(result, "outside-drop");
});

test("a before or after cue is counted only when it is the line's only cue", async () => {
  const part3 = [
    "The House may suspend the sitting.",
    "Members arrive before the roll [SO 9001].",
    "The House gathers before the vote and after the bell.",
    "Leave is required before the vote.",
  ].join("\n");
  const result = await runDraftArm({
    question: QUESTION,
    authorities: sources(),
    env: { OPEN_ORDER_DRAFT_ARM: "code_closing" },
    model: async () => draft(part3),
  });
  check(result.arm === "code_closing" && result.status === "partial" && result.reason === "body_migration_trimmed", "before-after-drop", result.reason);
  check(result.modelCalls === 1 && result.text !== null, "before-after-drop", "text");
  check(result.text !== null && result.text.includes("before the roll") && result.text.includes("[SO 9001]"), "before-after-drop", "kept");
  check(result.text !== null && !result.text.includes("after the bell") && !result.text.includes("Leave is required before the vote."), "before-after-drop", "dropped");
  if (result.arm !== "code_closing") return;
  assert.equal(result.droppedBodyLines, 2, "before-after-drop");
  assert.equal(result.droppedBodyLinesUncited, 2, "before-after-drop");
  assert.equal(result.droppedBodyLinesOutsideChecked, 0, "before-after-drop");
  assert.equal(result.droppedBodyLinesBeforeAfterOnly, 1, "before-after-drop");
  assertPartition(result, "before-after-drop");
});

test("separate closing uses two calls only when clauses exist and withholds a bad citation", async () => {
  const empty = await runDraftArm({
    question: QUESTION,
    authorities: sources("The House may suspend the sitting."),
    env: { OPEN_ORDER_DRAFT_ARM: "separate_closing" },
    stubClosing: "NONE",
    model: async (request) => {
      check(request.step === "draft", "separate-empty", request.step);
      return draft("The House may suspend the sitting.");
    },
  });
  check(empty.modelCalls === 1 && empty.text !== null && !empty.text.includes("Closing:"), "separate-empty", empty.reason);
  const requests: DraftModelRequest[] = [];
  const good = "Closing:\n- The House may suspend the sitting only with leave [SO 9001]";
  const body = "The House may suspend the sitting.\n\nMARKERSECOND stays in the body.";
  const accepted = await runDraftArm({
    question: QUESTION,
    authorities: sources(),
    env: { OPEN_ORDER_DRAFT_ARM: "separate_closing" },
    model: async (request) => {
      requests.push(request);
      return request.step === "closing" ? good : draft(body);
    },
  });
  check(accepted.modelCalls === 2 && accepted.status === "assembled" && accepted.reason === "ok", "separate-closing", accepted.reason);
  check(requests.length === 2 && requests[0].step === "draft" && requests[1].step === "closing", "separate-closing", "steps");
  const draftPrompt = requests[0]?.prompt ?? "";
  const closingPrompt = `${requests[1]?.systemInstruction ?? ""}\n${requests[1]?.prompt ?? ""}`;
  check(draftPrompt.includes("Checked sources for the asked act:") && !draftPrompt.includes("Checked conditions for the asked act:"), "separate-closing", "step-1");
  check(closingPrompt.includes("[SO 9001]") && !closingPrompt.includes("[Speaker ruling 902/1]") && !closingPrompt.includes("MARKERSECOND"), "separate-closing", "step-2");
  check(!closingPrompt.includes("SCOPE") && !closingPrompt.includes("same act") && !closingPrompt.includes("different act"), "separate-closing", "label");
  check(accepted.text !== null && accepted.text.includes("The House may suspend the sitting only with leave [SO 9001]") && accepted.text.includes("MARKERSECOND"), "separate-closing", "kept");
  const rejected = await runDraftArm({
    question: QUESTION,
    authorities: sources(),
    env: { OPEN_ORDER_DRAFT_ARM: "separate_closing" },
    model: async (request) => request.step === "closing"
      ? "Closing:\n- A member must obtain leave [Speaker ruling 902/1]"
      : draft("The House may suspend the sitting."),
  });
  check(rejected.modelCalls === 2 && rejected.status === "partial" && rejected.reason === "closing_invalid", "separate-rejected", rejected.reason);
  check(rejected.text !== null && !rejected.text.includes("Closing:"), "separate-rejected", "closing");
  let steps = 0;
  const retried = await runDraftArm({
    question: QUESTION,
    authorities: sources(),
    env: { OPEN_ORDER_DRAFT_ARM: "separate_closing" },
    regenerationBudget: 1,
    model: async (request) => {
      steps += 1;
      check(steps === 1 ? request.step === "draft" : request.step === "closing", "separate-retry", request.step);
      return request.step === "closing"
        ? "Closing:\n- A member must obtain leave [Speaker ruling 902/1]"
        : draft("The House may suspend the sitting.");
    },
  });
  check(retried.modelCalls === 3 && steps === 3 && retried.reason === "closing_invalid", "separate-retry", retried.reason);
});

test("structured holdings are stripped and only checked pointed clauses close", async () => {
  const both = `${SO_LEAVE} ${SO_SECOND}`;
  const records = [
    {
      header: "[SO 9001]",
      actor: "The House",
      verb: "suspend",
      object: "the sitting",
      quote: SO_SECOND,
      conditions: [
        { kind: "leave", quote: SO_LEAVE },
        { kind: "manner", quote: SO_SECOND },
      ],
    },
    {
      header: "[Speaker ruling 902/1]",
      actor: "Nobody Special",
      verb: "notaword",
      object: "absent object",
      quote: RULING_OTHER,
      conditions: [{ kind: "leave", quote: RULING_OTHER }],
    },
  ];
  const result = await runDraftArm({
    question: QUESTION,
    authorities: sources(both),
    env: { OPEN_ORDER_DRAFT_ARM: "structured_holdings" },
    model: async () => draft(`The House may suspend the sitting.\nHOLDINGS:\n${JSON.stringify(records, null, 2)}`),
  });
  check(result.modelCalls === 1 && result.status === "assembled" && result.reason === "ok", "holdings", result.reason);
  check(result.text !== null && !result.text.includes("HOLDINGS:"), "holdings", "stripped");
  check(result.text !== null && result.text.includes(`- Under [SO 9001]: "${SO_LEAVE}"`) && result.text.includes(`- Under [SO 9001]: "${SO_SECOND}"`), "holdings", "closing");
  check(result.text !== null && result.text.includes(`Related ruling: [Speaker ruling 902/1] holds: "${RULING_OTHER}"`), "holdings", "related");
  check(result.text !== null && !result.text.includes("- Under [Speaker ruling 902/1]:"), "holdings", "promote");
  const malformed = await runDraftArm({
    question: QUESTION,
    authorities: sources(),
    env: { OPEN_ORDER_DRAFT_ARM: "structured_holdings" },
    model: async () => draft("The House may suspend the sitting.\nHOLDINGS:\n{ \"header\": \"[SO 9001]\""),
  });
  check(malformed.modelCalls === 1 && malformed.status === "partial" && malformed.reason === "holdings_unparseable", "holdings-malformed", malformed.reason);
  check(malformed.text === "The House may suspend the sitting.", "holdings-malformed", "body");
  const prepared = prepareDraft({ question: QUESTION, authorities: sources(), env: { OPEN_ORDER_DRAFT_ARM: "structured_holdings" }, stubDraft: "x" });
  check(prepared.ok && !prepared.prompt.includes("Checked conditions for the asked act:"), "holdings", "prompt");
});

test("arm prompts do not ask for a scope line or an act verdict", () => {
  for (const arm of ARMS) {
    const prepared = prepareDraft({
      question: QUESTION,
      authorities: sources(),
      env: { OPEN_ORDER_DRAFT_ARM: arm },
      stubDraft: "x",
    });
    check(prepared.ok, "self-label", arm);
    if (!prepared.ok) return;
    check(selfLabelIssue(prepared.prompt) === null, "self-label", selfLabelIssue(prepared.prompt) ?? arm);
    check(prepared.prompt.includes("Checked sources for the asked act:") && prepared.prompt.includes("Other retrieved sources:"), "self-label", "lists");
  }
  const removed = transformInstructions(Q04_INSTRUCTION_LINES.filter((line) => !line.startsWith("Part 3, ANSWER.")), "code_closing");
  check(!removed.ok && removed.reason === "anchor_missing", "anchor-missing", removed.ok ? "ok" : removed.reason);
  const duplicated = transformInstructions([...Q04_INSTRUCTION_LINES, "Part 3, ANSWER."], "code_closing");
  check(!duplicated.ok && duplicated.reason === "anchor_missing", "anchor-duplicate", duplicated.ok ? "ok" : duplicated.reason);
});

test("fail closed paths do not serve an answer", async () => {
  const thrown = await runDraftArm({
    question: QUESTION,
    authorities: sources(),
    env: { OPEN_ORDER_DRAFT_ARM: "code_closing" },
    model: async () => {
      throw new Error("boom");
    },
  });
  check(thrown.reason === "model_error" && thrown.modelCalls === 1 && thrown.status === "withheld" && thrown.text === null, "model-error", thrown.reason);
  const blank = await runDraftArm({
    question: QUESTION,
    authorities: sources(),
    env: { OPEN_ORDER_DRAFT_ARM: "code_closing" },
    model: async () => "no heading here",
  });
  check(blank.reason === "draft_unparseable" && blank.text === null && blank.modelCalls === 1, "draft-unparseable", blank.reason);
  let steps = 0;
  const guard = await runDraftArm({
    question: QUESTION,
    authorities: sources(),
    env: { OPEN_ORDER_DRAFT_ARM: "separate_closing" },
    model: async () => {
      steps += 1;
      return draft("The House may suspend the sitting.");
    },
    answerCheck: async () => {
      throw new Error("down");
    },
  });
  check(guard.reason === "guard_unavailable" && guard.text === null && steps === 1 && guard.modelCalls === 1, "guard-unavailable", guard.reason);
  const appendix = await runDraftArm({
    question: QUESTION,
    authorities: [{ citationLabel: "Appendix A sample note", sectionContent: "Leave is required before the House may suspend the sitting." }],
    env: {},
    model: async () => draft("The House may suspend the sitting."),
  });
  check(appendix.reason === "ok" && appendix.arm === "baseline", "runner-shape", appendix.reason);
});

const CHILD_BASE_KEYS = ["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "LANG", "LC_ALL"] as const;
const ARM_COUNTERS = ["droppedBodyLinesUncited", "droppedBodyLinesOutsideChecked", "droppedBodyLinesBeforeAfterOnly"] as const;

function childEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { NODE_ENV: "test" };
  for (const key of CHILD_BASE_KEYS) {
    const value = process.env[key];
    if (typeof value === "string" && value.length > 0) env[key] = value;
  }
  return { ...env, ...extra };
}

function runCli(args: readonly string[], extra: Record<string, string> = {}) {
  return spawnSync(process.execPath, ["--import", "tsx", "scripts/draft-arms/run.ts", ...args], {
    cwd: root,
    encoding: "utf8",
    env: childEnv(extra),
    timeout: 30_000,
  });
}

function omitsArmCounters(stdout: string, caseName: string): void {
  const parsed = JSON.parse(stdout) as Record<string, unknown>;
  for (const key of ARM_COUNTERS) check(!(key in parsed), caseName, key);
}

test("the cli prints counts only", () => {
  const run = runCli(["--fixture", "tests/fixtures/draft-arms/leave.json"]);
  const baselineLine = /^{"arm":"baseline","status":"(?:assembled|partial|withheld)","reason":"(?:ok|flag_invalid|production_runtime|anchor_missing|fixture_invalid|draft_unparseable|holdings_unparseable|closing_invalid|body_migration_trimmed|guard_unavailable|model_error)","modelCalls":\d+,"conditionCount":\d+,"droppedBodyLines":\d+}\n$/;
  check(run.status === 0 && baselineLine.test(run.stdout) && run.stderr === "", "privacy", "output");
  check(!run.stdout.includes("May the House") && !run.stdout.includes("leave") && !run.stdout.includes("droppedBodyLinesUncited"), "privacy", "leak");
  omitsArmCounters(run.stdout, "baseline-counters");
  const armed = runCli(["--fixture", "tests/fixtures/draft-arms/leave.json"], { OPEN_ORDER_DRAFT_ARM: "code_closing" });
  const armLine = /^{"arm":"code_closing","status":"(?:assembled|partial|withheld)","reason":"(?:ok|flag_invalid|production_runtime|anchor_missing|fixture_invalid|draft_unparseable|holdings_unparseable|closing_invalid|body_migration_trimmed|guard_unavailable|model_error)","modelCalls":\d+,"conditionCount":\d+,"droppedBodyLines":\d+,"droppedBodyLinesUncited":\d+,"droppedBodyLinesOutsideChecked":\d+,"droppedBodyLinesBeforeAfterOnly":\d+}\n$/;
  check(armed.status === 0 && armLine.test(armed.stdout) && armed.stderr === "", "privacy-arm", "output");
  check(!armed.stdout.includes("May the House") && !armed.stdout.includes("leave"), "privacy-arm", "leak");
  const missing = runCli([]);
  check(missing.status === 1 && baselineLine.test(missing.stdout), "privacy-missing", "output");
  omitsArmCounters(missing.stdout, "baseline-counters-missing");
  const directory = mkdtempSync(join(tmpdir(), "draft-arms-"));
  try {
    const badPath = join(directory, "bad.json");
    writeFileSync(badPath, JSON.stringify({
      id: "bad",
      question: QUESTION,
      authorities: [{ citationLabel: "SO 1", sectionContent: SO_LEAVE }],
      stubDraft: draft("The House may suspend the sitting."),
      expectedCheckedHeaders: ["[SO 1]"],
    }));
    const bad = runCli(["--fixture", badPath]);
    check(bad.status === 1 && baselineLine.test(bad.stdout) && !bad.stdout.includes("May the House"), "fixture-invalid", "output");
    omitsArmCounters(bad.stdout, "baseline-counters-invalid");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  const fixture = acceptFixture(JSON.parse(readFileSync(join(root, "tests/fixtures/draft-arms/leave.json"), "utf8")));
  check(fixture !== null, "fixture-synthetic", "shape");
  if (!fixture) return;
  const set = buildConditionSet(fixture.question, fixture.authorities);
  check(set.checkedHeaders.join("|") === fixture.expectedCheckedHeaders.join("|"), "fixture-synthetic", "headers");
  check(acceptFixture({ ...fixture, authorities: [{ citationLabel: "SO 1", sectionContent: SO_LEAVE }] }) === null, "fixture-synthetic", "reject");
});
