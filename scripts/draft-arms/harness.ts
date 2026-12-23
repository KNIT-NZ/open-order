import { parseQuestionAct } from "@/lib/ai/question-act";
import { extractPart3Answer, stripPartScratchpad, buildP807Exchange } from "@/lib/p807cq/q04-prompt";
import {
  applyBodyMigration,
  assembleClosing,
  buildArmPrompt,
  buildClosingRequest,
  citedParagraphs,
  mergeClauses,
  parseHoldings,
  pointedClauses,
  relatedLines,
  validateModelClosing,
  type HoldingRecord,
} from "./arms";
import { buildConditionSet, indexSources, type ConditionAuthority, type ConditionSet } from "./condition-set";
import { readDraftArm, type DraftArmName } from "./flag";
import { createStubModel, type DraftModel } from "./stub-model";

export type ArmName = DraftArmName;

export type ArmStatus = "assembled" | "partial" | "withheld";

export type ArmReason =
  | "ok"
  | "flag_invalid"
  | "production_runtime"
  | "anchor_missing"
  | "fixture_invalid"
  | "draft_unparseable"
  | "holdings_unparseable"
  | "closing_invalid"
  | "body_migration_trimmed"
  | "guard_unavailable"
  | "model_error";

export type DropLineCounts = {
  readonly droppedBodyLinesUncited: number;
  readonly droppedBodyLinesOutsideChecked: number;
  readonly droppedBodyLinesBeforeAfterOnly: number;
};

type ArmCore = {
  readonly status: ArmStatus;
  readonly reason: ArmReason;
  readonly modelCalls: number;
  readonly conditionCount: number;
  readonly droppedBodyLines: number;
  /** In memory only. Never written, logged, or hashed. */
  readonly text: string | null;
};

export type ArmResult = ArmCore & (
  | { readonly arm: "baseline" }
  | ({ readonly arm: Exclude<ArmName, "baseline"> } & DropLineCounts)
);

export type AnswerCheck = (input: {
  readonly answer: string;
  readonly body: string;
}) => Promise<{ readonly status: "clean" | "g1v28_edited" | "residual"; readonly text: string }>;

export type DraftArmInput = {
  readonly question: string;
  readonly authorities: readonly ConditionAuthority[];
  readonly stubDraft?: string;
  readonly stubClosing?: string;
  readonly model?: DraftModel;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly regenerationBudget?: number;
  readonly answerCheck?: AnswerCheck;
};

export type PreparedDraft =
  | {
    readonly ok: true;
    readonly arm: ArmName;
    readonly systemInstruction: string;
    readonly prompt: string;
    readonly guardBody: string;
    readonly conditionSet: ConditionSet;
    readonly regenerationBudget: 0 | 1 | 2;
  }
  | {
    readonly ok: false;
    readonly arm: ArmName;
    readonly reason: ArmReason;
    readonly conditionCount: number;
  };

function productionRuntime(env: Readonly<Record<string, string | undefined>>): boolean {
  if (Object.prototype.hasOwnProperty.call(env, "VERCEL")) return true;
  if (Object.prototype.hasOwnProperty.call(env, "VERCEL_ENV")) return true;
  if (Object.prototype.hasOwnProperty.call(env, "NEXT_RUNTIME")) return true;
  return env.NODE_ENV === "production";
}

function validShape(input: DraftArmInput): boolean {
  if (typeof input.question !== "string" || !Array.isArray(input.authorities)) return false;
  for (const authority of input.authorities) {
    if (!authority || typeof authority !== "object") return false;
    if (authority.citationLabel != null && typeof authority.citationLabel !== "string") return false;
    if (authority.sectionContent != null && typeof authority.sectionContent !== "string") return false;
  }
  if (input.stubDraft != null && typeof input.stubDraft !== "string") return false;
  if (input.stubClosing != null && typeof input.stubClosing !== "string") return false;
  return true;
}

function budgetOf(value: number | undefined): 0 | 1 | 2 | null {
  if (value === undefined) return 0;
  if (value === 0 || value === 1 || value === 2) return value;
  return null;
}

const ZERO_DROPS = {
  droppedBodyLines: 0,
  droppedBodyLinesUncited: 0,
  droppedBodyLinesOutsideChecked: 0,
  droppedBodyLinesBeforeAfterOnly: 0,
} as const;

function baselineResult(input: {
  status: ArmStatus;
  reason: ArmReason;
  modelCalls: number;
  conditionCount: number;
  droppedBodyLines?: number;
  text: string | null;
}): ArmResult {
  return {
    arm: "baseline",
    status: input.status,
    reason: input.reason,
    modelCalls: input.modelCalls,
    conditionCount: input.conditionCount,
    droppedBodyLines: input.droppedBodyLines ?? 0,
    text: input.text,
  };
}

function countedResult(input: {
  arm: Exclude<ArmName, "baseline">;
  status: ArmStatus;
  reason: ArmReason;
  modelCalls: number;
  conditionCount: number;
  droppedBodyLines: number;
  droppedBodyLinesUncited: number;
  droppedBodyLinesOutsideChecked: number;
  droppedBodyLinesBeforeAfterOnly: number;
  text: string | null;
}): ArmResult {
  return input;
}

function stopped(arm: ArmName, reason: ArmReason, conditionCount = 0): ArmResult {
  if (arm === "baseline") {
    return baselineResult({ status: "withheld", reason, modelCalls: 0, conditionCount, text: null });
  }
  return countedResult({
    arm,
    status: "withheld",
    reason,
    modelCalls: 0,
    conditionCount,
    ...ZERO_DROPS,
    text: null,
  });
}

/** Draft request and guard body. Does not call a model. */
export function prepareDraft(input: DraftArmInput): PreparedDraft {
  const env = input.env ?? process.env;
  const flag = readDraftArm(env);
  if (!flag.ok) return { ok: false, arm: "baseline", reason: "flag_invalid", conditionCount: 0 };
  if (productionRuntime(env)) return { ok: false, arm: flag.arm, reason: "production_runtime", conditionCount: 0 };
  const budget = budgetOf(input.regenerationBudget);
  if (!validShape(input) || budget === null) {
    return { ok: false, arm: flag.arm, reason: "fixture_invalid", conditionCount: 0 };
  }
  const conditionSet = buildConditionSet(input.question, input.authorities);
  const exchange = buildP807Exchange({ question: input.question, authorities: input.authorities });
  if (flag.arm === "baseline") {
    return {
      ok: true,
      arm: "baseline",
      systemInstruction: exchange.systemInstruction,
      prompt: exchange.prompt,
      guardBody: exchange.body,
      conditionSet,
      regenerationBudget: budget,
    };
  }
  const built = buildArmPrompt({
    arm: flag.arm,
    question: input.question,
    authorities: input.authorities,
    conditionSet,
  });
  if (!built.ok) return { ok: false, arm: flag.arm, reason: "anchor_missing", conditionCount: conditionSet.clauses.length };
  return {
    ok: true,
    arm: flag.arm,
    systemInstruction: built.systemInstruction,
    prompt: built.prompt,
    guardBody: exchange.body,
    conditionSet,
    regenerationBudget: budget,
  };
}

function fromStop(stoppedDraft: Extract<PreparedDraft, { ok: false }>): ArmResult {
  return stopped(stoppedDraft.arm, stoppedDraft.reason, stoppedDraft.conditionCount);
}

type CallState = { modelCalls: number };

async function callModel(
  model: DraftModel,
  state: CallState,
  step: "draft" | "closing",
  systemInstruction: string,
  prompt: string,
): Promise<string | null> {
  state.modelCalls += 1;
  try {
    return await model({ step, systemInstruction, prompt });
  } catch {
    return null;
  }
}

async function runAnswerCheck(answerCheck: AnswerCheck | undefined, answer: string, guardBody: string): Promise<boolean> {
  if (!answerCheck || !answer) return true;
  try {
    const checked = await answerCheck({ answer, body: guardBody });
    return checked.status === "clean" || checked.status === "g1v28_edited" || checked.status === "residual";
  } catch {
    return false;
  }
}

function joinAnswer(body: string, blocks: readonly string[]): string {
  const present = blocks.filter((block) => block.length > 0);
  return present.length === 0 ? body : `${body}\n${present.join("\n")}`;
}

async function runBaseline(
  prepared: Extract<PreparedDraft, { ok: true }>,
  model: DraftModel,
  answerCheck: AnswerCheck | undefined,
): Promise<ArmResult> {
  const state: CallState = { modelCalls: 0 };
  const raw = await callModel(model, state, "draft", prepared.systemInstruction, prepared.prompt);
  const conditionCount = prepared.conditionSet.clauses.length;
  if (raw === null) {
    return baselineResult({ status: "withheld", reason: "model_error", modelCalls: state.modelCalls, conditionCount, text: null });
  }
  const extracted = extractPart3Answer(raw);
  const body = extracted ? stripPartScratchpad(extracted) : "";
  if (!body) {
    return baselineResult({ status: "withheld", reason: "draft_unparseable", modelCalls: state.modelCalls, conditionCount, text: null });
  }
  if (!await runAnswerCheck(answerCheck, body, prepared.guardBody)) {
    return baselineResult({ status: "withheld", reason: "guard_unavailable", modelCalls: state.modelCalls, conditionCount, text: null });
  }
  return baselineResult({
    status: "assembled",
    reason: "ok",
    modelCalls: state.modelCalls,
    conditionCount,
    text: body,
  });
}

type DraftPass = {
  readonly body: string;
  readonly droppedBodyLines: number;
  readonly droppedBodyLinesUncited: number;
  readonly droppedBodyLinesOutsideChecked: number;
  readonly droppedBodyLinesBeforeAfterOnly: number;
  readonly holdingsOk: boolean;
  readonly records: readonly HoldingRecord[];
};

function dropCounts(pass: DraftPass): {
  droppedBodyLines: number;
  droppedBodyLinesUncited: number;
  droppedBodyLinesOutsideChecked: number;
  droppedBodyLinesBeforeAfterOnly: number;
} {
  return {
    droppedBodyLines: pass.droppedBodyLines,
    droppedBodyLinesUncited: pass.droppedBodyLinesUncited,
    droppedBodyLinesOutsideChecked: pass.droppedBodyLinesOutsideChecked,
    droppedBodyLinesBeforeAfterOnly: pass.droppedBodyLinesBeforeAfterOnly,
  };
}

async function runArm(
  prepared: Extract<PreparedDraft, { ok: true }>,
  model: DraftModel,
  input: DraftArmInput,
): Promise<ArmResult> {
  const arm = prepared.arm;
  if (arm === "baseline") return runBaseline(prepared, model, input.answerCheck);
  const state: CallState = { modelCalls: 0 };
  const conditionCount = prepared.conditionSet.clauses.length;
  const checked = prepared.conditionSet.checkedHeaders;
  let pass: DraftPass | null = null;
  let remaining = prepared.regenerationBudget;
  for (;;) {
    const raw = await callModel(model, state, "draft", prepared.systemInstruction, prepared.prompt);
    if (raw === null) {
      return countedResult({ arm, status: "withheld", reason: "model_error", modelCalls: state.modelCalls, conditionCount, ...ZERO_DROPS, text: null });
    }
    const extracted = extractPart3Answer(raw);
    if (!extracted) {
      return countedResult({ arm, status: "withheld", reason: "draft_unparseable", modelCalls: state.modelCalls, conditionCount, ...ZERO_DROPS, text: null });
    }
    const holdings = arm === "structured_holdings" ? parseHoldings(extracted) : null;
    const bodySource = holdings ? holdings.body : extracted;
    const migrated = applyBodyMigration(stripPartScratchpad(bodySource), checked);
    const holdingsBad = holdings !== null && !holdings.ok;
    const migrationBad = migrated.dropped > 0;
    pass = {
      body: migrated.body,
      droppedBodyLines: migrated.dropped,
      droppedBodyLinesUncited: migrated.uncited,
      droppedBodyLinesOutsideChecked: migrated.outsideChecked,
      droppedBodyLinesBeforeAfterOnly: migrated.beforeAfterOnly,
      holdingsOk: !holdingsBad,
      records: holdings?.records ?? [],
    };
    if ((holdingsBad || migrationBad) && remaining > 0) {
      remaining -= 1;
      continue;
    }
    break;
  }
  if (!pass) {
    return countedResult({ arm, status: "withheld", reason: "draft_unparseable", modelCalls: state.modelCalls, conditionCount, ...ZERO_DROPS, text: null });
  }
  if (!pass.body) {
    const reason = !pass.holdingsOk ? "holdings_unparseable" : pass.droppedBodyLines > 0 ? "body_migration_trimmed" : "draft_unparseable";
    return countedResult({ arm, status: "withheld", reason, modelCalls: state.modelCalls, conditionCount, ...dropCounts(pass), text: null });
  }
  if (!await runAnswerCheck(input.answerCheck, pass.body, prepared.guardBody)) {
    return countedResult({ arm, status: "withheld", reason: "guard_unavailable", modelCalls: state.modelCalls, conditionCount, ...dropCounts(pass), text: null });
  }
  const sources = indexSources(input.authorities);
  const sourceOrder = [...sources.keys()];
  if (!pass.holdingsOk) {
    return countedResult({
      arm,
      status: "partial",
      reason: "holdings_unparseable",
      modelCalls: state.modelCalls,
      conditionCount,
      ...dropCounts(pass),
      text: pass.body,
    });
  }
  return finishArm({
    arm,
    body: pass.body,
    drops: dropCounts(pass),
    records: pass.records,
    prepared,
    model,
    state,
    sources,
    sourceOrder,
    question: input.question,
  });
}

async function finishArm(input: {
  arm: Exclude<ArmName, "baseline">;
  body: string;
  drops: {
    droppedBodyLines: number;
    droppedBodyLinesUncited: number;
    droppedBodyLinesOutsideChecked: number;
    droppedBodyLinesBeforeAfterOnly: number;
  };
  records: readonly HoldingRecord[];
  prepared: Extract<PreparedDraft, { ok: true }>;
  model: DraftModel;
  state: CallState;
  sources: ReadonlyMap<string, string>;
  sourceOrder: readonly string[];
  question: string;
}): Promise<ArmResult> {
  const conditionSet = input.prepared.conditionSet;
  const conditionCount = conditionSet.clauses.length;
  let reason: ArmReason = input.drops.droppedBodyLines > 0 ? "body_migration_trimmed" : "ok";
  let closingText = "";
  let related: readonly string[] = [];
  if (input.arm === "separate_closing") {
    if (conditionSet.clauses.length > 0) {
      const request = buildClosingRequest({
        question: input.question,
        body: input.body,
        conditionSet,
        sources: input.sources,
      });
      const paragraphs = citedParagraphs(conditionSet, input.sources);
      let remaining = input.prepared.regenerationBudget;
      for (;;) {
        const raw = await callModel(input.model, input.state, "closing", request.systemInstruction, request.prompt);
        if (raw === null) {
          return countedResult({
            arm: input.arm,
            status: "withheld",
            reason: "model_error",
            modelCalls: input.state.modelCalls,
            conditionCount,
            ...input.drops,
            text: null,
          });
        }
        const validated = validateModelClosing(raw, {
          checkedHeaders: conditionSet.checkedHeaders,
          paragraphs,
          askedAct: parseQuestionAct(input.question).act,
        });
        if (validated.ok) {
          closingText = validated.text;
          break;
        }
        if (remaining > 0) {
          remaining -= 1;
          continue;
        }
        reason = "closing_invalid";
        closingText = "";
        break;
      }
    }
  } else {
    const clauses = input.arm === "structured_holdings"
      ? mergeClauses(
        conditionSet.clauses,
        pointedClauses(input.records, input.sources, conditionSet.checkedHeaders),
        input.sourceOrder,
        input.sources,
      )
      : conditionSet.clauses;
    const closing = assembleClosing(clauses, input.sources, conditionSet.checkedHeaders);
    if (!closing.ok) reason = "closing_invalid";
    else closingText = closing.text;
    if (input.arm === "structured_holdings") {
      related = relatedLines(input.records, input.sources, conditionSet.checkedHeaders, input.sourceOrder);
    }
  }
  const status: ArmStatus = reason === "ok" ? "assembled" : "partial";
  return countedResult({
    arm: input.arm,
    status,
    reason,
    modelCalls: input.state.modelCalls,
    conditionCount,
    ...input.drops,
    text: joinAnswer(input.body, [closingText, related.join("\n")]),
  });
}

export async function runDraftArm(input: DraftArmInput): Promise<ArmResult> {
  const prepared = prepareDraft(input);
  if (!prepared.ok) return fromStop(prepared);
  if (!input.model && typeof input.stubDraft !== "string") {
    return stopped(prepared.arm, "fixture_invalid", prepared.conditionSet.clauses.length);
  }
  const model = input.model ?? createStubModel({ stubDraft: input.stubDraft ?? "", stubClosing: input.stubClosing });
  if (prepared.arm === "baseline") return runBaseline(prepared, model, input.answerCheck);
  return runArm(prepared, model, input);
}
