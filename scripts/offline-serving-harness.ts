/**
 * Offline serving counts.
 *
 * Recorded synthetic drafts only. The answer route's model calls are in-memory
 * stubs. This process makes no provider call.
 *
 *   node --import tsx scripts/offline-serving-harness.ts
 *
 * The first arm sets OPEN_ORDER_PLANNER_RETRY and OPEN_ORDER_THREE_PART_BOTTOM_LINE.
 * The second arm also sets OPEN_ORDER_AUTHORITY_RECOVERY. Both are compared with
 * every selector off. The report is counts and stop stages only.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AUTHORITY_RECOVERY_ENV, plannerActRecord, unitGovernsAskedAct } from "../lib/ai/authority-recovery";
import { PLANNER_RETRY_ENV } from "../lib/ai/provider-resilience";
import { THREE_PART_BOTTOM_LINE_ENV } from "../lib/ai/three-part-bottom-line";
import {
  FALLBACK_NOTICE,
  OUTAGE_DRAFT_MARKER,
  OUTAGE_NOTICE_SECTION,
  WITHHELD_BODY_LEAD,
  WITHHELD_CARD_NOTICE,
  WITHHELD_OUTAGE_NOTICE,
  splitLeadNotices,
} from "../lib/open-order/status-line";
import type { ProceduralSearchResult } from "../lib/procedural-search";
import { QUOTE, answerDraft, askRoute } from "../tests/answer-route-harness";

const PLANNER = plannerActRecord({ action: "suspend the sitting", verb: "suspend", object: "sitting" });
const HOUSE = "May the House suspend the sitting?";
const SPEAKER = "May the Speaker suspend the sitting in an emergency?";
const STORED_BODY = `${QUOTE} The Speaker may suspend the sitting in an emergency.`;
const SENTENCE = `${QUOTE} [SO 50]`;
const REBUILT = `The Speaker may suspend the sitting in an emergency. [SO 50]`;
const UNSTORED_SENTENCE = `${QUOTE} [SO 1]`;

type Draw = {
  id: string;
  draft: string;
  question: string;
  label: string;
  sectionKey: string;
  /** This fixture's label has no stored governing identity and is counted apart. */
  unstored?: boolean;
  outage?: boolean;
  part3?: boolean;
  /** A bare cited sentence or another answer heading. Served without a Bottom line heading. */
  bare?: boolean;
};

const NO_ANSWER_NOTICES = [
  OUTAGE_NOTICE_SECTION,
  FALLBACK_NOTICE,
  WITHHELD_CARD_NOTICE,
  WITHHELD_OUTAGE_NOTICE,
  WITHHELD_BODY_LEAD,
];

const STORED = { question: SPEAKER, label: "SO 50", sectionKey: "so-50" };

const DRAWS: readonly Draw[] = [
  { id: "ordinary", ...STORED, draft: answerDraft([["Bottom line:", [SENTENCE]], ["What this means:", [SENTENCE]]]) },
  {
    id: "three_part",
    ...STORED,
    part3: true,
    draft: [
      "Part 1, CONDITIONS.",
      "CONDITION 1: a violet lantern vote | matching sources: [SO 50]",
      "",
      "Part 2, PLACEMENT.",
      "PLACEMENT question_conditions: a violet lantern vote | source_conditions: the Speaker decides [SO 50]",
      "",
      "Part 3, ANSWER.",
      SENTENCE,
    ].join("\n"),
  },
  { id: "three_part_broad", ...STORED, part3: true, draft: ["Part 1", "CONDITION 1: a violet lantern vote", "", "Part 3", SENTENCE].join("\n") },
  { id: "marked_heading", ...STORED, draft: ["**Bottom line:**", SENTENCE].join("\n") },
  { id: "repair", ...STORED, draft: ["Bottom line:", SENTENCE, "", "What this means:", SENTENCE].join("\n") },
  {
    id: "reconstruction",
    ...STORED,
    draft: ["Bottom line:", REBUILT, "", "What this means:", SENTENCE].join("\n"),
  },
  { id: "outage", ...STORED, outage: true, draft: answerDraft([["Bottom line:", [SENTENCE]], ["What this means:", [SENTENCE]]]) },
  { id: "bare_sentence", ...STORED, bare: true, draft: SENTENCE },
  { id: "answer_heading", ...STORED, bare: true, draft: ["Answer:", SENTENCE].join("\n") },
  {
    id: "unstored",
    unstored: true,
    question: HOUSE,
    label: "SO 1",
    sectionKey: "s1",
    draft: answerDraft([["Bottom line:", [UNSTORED_SENTENCE]]]),
  },
];

export type OfflineArmName = "off" | "three_part" | "authority_recovery";

export type OfflineArmCounts = {
  arm: OfflineArmName;
  servedBottomLine: number;
  servedPart3: number;
  servedBareBody: number;
  servedDraws: number;
  governingServedUnits: number;
  nongoverningServedUnits: number;
  falseAuthority: number;
  falseWithholding: number;
  unitsGained: number;
  unitsLost: number;
  providerCalls: number;
  stopStages: Record<string, number>;
  unstoredServed: number;
  unstoredStop: string | null;
  uncheckedDraftGoverning: number;
};

type DrawResult = {
  id: string;
  unstored: boolean;
  form: "bottom_line" | "part3" | "bare_body" | null;
  labels: string[];
  governs: boolean[];
  stopStage: string | null;
  falseWithholding: boolean;
  uncheckedGoverning: boolean;
};

const SELECTORS = [PLANNER_RETRY_ENV, THREE_PART_BOTTOM_LINE_ENV, AUTHORITY_RECOVERY_ENV];

function unit(label: string, sectionKey: string, sectionContent: string): ProceduralSearchResult {
  return {
    sectionId: sectionKey, sectionKey, citationLabel: label, heading: "Suspension",
    path: ["Debate"], pathText: "Debate", documentSlug: "standing-orders", documentTitle: "Standing Orders",
    documentCorpus: "standing_orders", sourceUrl: null, sourceAnchor: null, rank: 1, sectionRank: 1,
    pathRank: 0, bodyRank: 0, chunkRank: null, clusterSupportCount: 1, sectionContent,
    matchSignals: {
      exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false,
      headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false,
    },
  };
}

function servedLabels(done: Record<string, unknown>, answer: string): string[] {
  const listed = Array.isArray(done.authorities)
    ? done.authorities.flatMap((item) => {
      const label = item && typeof item === "object" ? (item as { citationLabel?: unknown }).citationLabel : "";
      return typeof label === "string" && label.trim() ? [label.trim()] : [];
    })
    : [];
  if (listed.length > 0) return listed;
  return [...answer.matchAll(/\[([^\]]+)\]/g)].map((match) => match[1].trim()).filter(Boolean);
}

function armEnv(arm: OfflineArmName): Record<string, string | undefined> {
  if (arm === "off") return { [PLANNER_RETRY_ENV]: undefined, [THREE_PART_BOTTOM_LINE_ENV]: undefined, [AUTHORITY_RECOVERY_ENV]: undefined };
  const on: Record<string, string | undefined> = {
    [PLANNER_RETRY_ENV]: "1",
    [THREE_PART_BOTTOM_LINE_ENV]: "1",
    [AUTHORITY_RECOVERY_ENV]: undefined,
  };
  if (arm === "authority_recovery") on[AUTHORITY_RECOVERY_ENV] = "1";
  return on;
}

async function withEnv(values: Record<string, string | undefined>, run: () => Promise<void>): Promise<void> {
  const previous = new Map(SELECTORS.map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    await run();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function isNoAnswerNotice(answer: string): boolean {
  const text = answer.trim();
  return NO_ANSWER_NOTICES.some((notice) => text === notice || text.startsWith(`${notice}\n`) || text.includes(notice));
}

function answerForm(answer: string, draw: Draw, routeServed: boolean): "bottom_line" | "part3" | "bare_body" | null {
  if (isNoAnswerNotice(answer)) return null;
  if (!routeServed) return null;
  const body = splitLeadNotices(answer).body.trim();
  if (/^bottom line\b/i.test(body)) return "bottom_line";
  if (draw.part3 === true && body.length > 0 && !/^bottom line\b/i.test(body)) return "part3";
  if (draw.bare === true && body.length > 0 && !/^bottom line\b/i.test(body)) return "bare_body";
  return null;
}

async function runDraw(draw: Draw): Promise<DrawResult> {
  const content = draw.unstored ? QUOTE : STORED_BODY;
  const pack = [unit(draw.label, draw.sectionKey, content)];
  const result = await askRoute({
    draft: draw.draft,
    question: draw.question,
    incident: draw.outage === true,
    adjudicator: draw.outage ? "throw" : "ok",
    authorities: pack,
    applyAnswerCheck: async (input) => ({ status: "clean", text: input.answer }),
  });
  const answer = String(result.done.answerText ?? "");
  const routeServed = result.done.abstained === false && result.done.answerState !== "not_answered" && !isNoAnswerNotice(answer);
  const form = answerForm(answer, draw, routeServed);
  const labels = form ? servedLabels(result.done, answer) : [];
  const governs = labels.map((label) => pack.some((item) => item.citationLabel === label && unitGovernsAskedAct(item, PLANNER, draw.question)));
  const citedGoverning = pack.some((item) => unitGovernsAskedAct(item, PLANNER, draw.question) && draw.draft.includes(`[${item.citationLabel}]`));
  let stop: string | null = null;
  if (!form) {
    const code = String(result.done.fallbackCode ?? "withheld");
    if (code !== "none" && code !== "withheld") stop = code;
    else if (answer.includes(OUTAGE_DRAFT_MARKER) || answer.includes(OUTAGE_NOTICE_SECTION)) stop = "unchecked_draft";
    else if (isNoAnswerNotice(answer)) stop = "no_answer_notice";
    else stop = code;
  }
  const withheldAnswer = !form && stop !== "unchecked_draft";
  return {
    id: draw.id,
    unstored: draw.unstored === true,
    form,
    labels,
    governs,
    stopStage: stop,
    falseWithholding: withheldAnswer && citedGoverning && !draw.unstored,
    uncheckedGoverning: stop === "unchecked_draft" && citedGoverning && !draw.unstored,
  };
}

export async function runOfflineArm(arm: OfflineArmName, baseline?: Map<string, string[]>): Promise<{ counts: OfflineArmCounts; labels: Map<string, string[]> }> {
  const labels = new Map<string, string[]>();
  let providerCalls = 0;
  const fetch = globalThis.fetch;
  globalThis.fetch = async () => {
    providerCalls += 1;
    throw new Error("provider_call");
  };
  const results: DrawResult[] = [];
  try {
    await withEnv(armEnv(arm), async () => {
      for (const draw of DRAWS) results.push(await runDraw(draw));
    });
  } finally {
    globalThis.fetch = fetch;
  }
  const stopStages: Record<string, number> = {};
  let governingServedUnits = 0;
  let nongoverningServedUnits = 0;
  let falseAuthority = 0;
  let unitsGained = 0;
  let unitsLost = 0;
  let servedBottomLine = 0;
  let servedPart3 = 0;
  let servedBareBody = 0;
  let unstoredServed = 0;
  let unstoredStop: string | null = null;
  let uncheckedDraftGoverning = 0;
  for (const result of results) {
    labels.set(result.id, result.labels);
    if (result.uncheckedGoverning) uncheckedDraftGoverning += 1;
    if (result.unstored) {
      unstoredServed = result.form ? 1 : 0;
      unstoredStop = result.stopStage;
      continue;
    }
    if (result.form === "bottom_line") servedBottomLine += 1;
    if (result.form === "part3") servedPart3 += 1;
    if (result.form === "bare_body") servedBareBody += 1;
    if (result.stopStage) stopStages[result.stopStage] = (stopStages[result.stopStage] ?? 0) + 1;
    for (const governs of result.governs) {
      if (governs) governingServedUnits += 1;
      else {
        nongoverningServedUnits += 1;
        falseAuthority += 1;
      }
    }
    if (baseline) {
      const before = new Set(baseline.get(result.id) ?? []);
      const after = new Set(result.labels);
      for (const label of after) if (!before.has(label)) unitsGained += 1;
      for (const label of before) if (!after.has(label)) unitsLost += 1;
    }
  }
  return {
    labels,
    counts: {
      arm,
      servedBottomLine,
      servedPart3,
      servedBareBody,
      servedDraws: servedBottomLine + servedPart3 + servedBareBody,
      governingServedUnits,
      nongoverningServedUnits,
      falseAuthority,
      falseWithholding: results.filter((result) => result.falseWithholding).length,
      unitsGained,
      unitsLost,
      providerCalls,
      stopStages,
      unstoredServed,
      unstoredStop,
      uncheckedDraftGoverning,
    },
  };
}

export async function runOfflineServingReport(): Promise<OfflineArmCounts[]> {
  const off = await runOfflineArm("off");
  const threePart = await runOfflineArm("three_part", off.labels);
  const recovery = await runOfflineArm("authority_recovery", off.labels);
  return [off.counts, threePart.counts, recovery.counts];
}

export function renderOfflineServingReport(arms: readonly OfflineArmCounts[]): string {
  const lines: string[] = [];
  for (const arm of arms) {
    lines.push(`arm ${arm.arm}`);
    lines.push(`served_bottom_line ${arm.servedBottomLine}`);
    lines.push(`served_part3 ${arm.servedPart3}`);
    lines.push(`served_bare_body ${arm.servedBareBody}`);
    lines.push(`served_draws ${arm.servedDraws}`);
    lines.push(`unchecked_draft_governing ${arm.uncheckedDraftGoverning}`);
    lines.push(`unstored_served ${arm.unstoredServed}`);
    if (arm.unstoredStop) lines.push(`unstored_stop ${arm.unstoredStop}`);
    lines.push(`governing_served_units ${arm.governingServedUnits}`);
    lines.push(`nongoverning_served_units ${arm.nongoverningServedUnits}`);
    lines.push(`false_authority ${arm.falseAuthority}`);
    lines.push(`false_withholding ${arm.falseWithholding}`);
    lines.push(`units_gained ${arm.unitsGained}`);
    lines.push(`units_lost ${arm.unitsLost}`);
    lines.push(`provider_calls ${arm.providerCalls}`);
    const stages = Object.entries(arm.stopStages).sort(([left], [right]) => left.localeCompare(right));
    for (const [stage, count] of stages) lines.push(`stop_stage ${stage} ${count}`);
  }
  return `${lines.join("\n")}\n`;
}

const isEntry = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntry) {
  runOfflineServingReport().then((report) => {
    process.stdout.write(renderOfflineServingReport(report));
  }).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "offline harness failed";
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  });
}
