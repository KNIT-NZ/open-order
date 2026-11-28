/**
 * Compose and check a procedure run. Opt-in and non-production, like the gatherer.
 * The answer route does not call this module.
 */

import { ANSWER_CLAIM_VALIDATOR_SYSTEM_PROMPT, buildAnswerClaimValidationPrompt } from "@/lib/ai/prompts";
import { PLACEHOLDER_BRACKET } from "@/lib/citations/placeholder";
import { validateAnswerCitations } from "@/lib/procedural-reasoning";
import {
  PROCEDURE_RUN_MAX_PROMPT_SECTIONS,
  PROCEDURE_RUN_MAX_RULINGS,
  PROCEDURE_RUN_MAX_SECTION_CHARS,
  type ProcedureRun,
  type ProcedureSection,
  type ProcedureStep,
} from "@/lib/open-order/procedure-run";

export type StepStatus = "supported" | "partial" | "not verified";

export type ProcedureAnswerStep = {
  citationLabel: string;
  heading: string;
  citation: string;
  grounded: boolean;
  status: StepStatus;
};

export type ProcedureAnswer = {
  text: string;
  bottomLine: string;
  steps: ProcedureAnswerStep[];
  further: Array<{ citationLabel: string; heading: string }>;
  truncated: boolean;
  partial: string[];
};

export type ProcedureClaim = { id: string; text: string; citations: string[] };

export type ProcedureCheck = (input: {
  systemInstruction: string;
  prompt: string;
  claims: ProcedureClaim[];
  batch: number;
}) => Promise<{ claims: Array<{ id: string; supported: boolean }> }>;

const BATCH_UNDER = 6;
const BATCH_SIZE = 5;

function sectionText(section: ProcedureSection): string {
  const body = section.content ?? "";
  if (body.length <= PROCEDURE_RUN_MAX_SECTION_CHARS) return body;
  return `${body.slice(0, PROCEDURE_RUN_MAX_SECTION_CHARS)}\n[text continues — see ${section.citation_label}]`;
}

function authoritiesOf(sections: ProcedureSection[]) {
  return sections.map((section) => ({ citationLabel: section.citation_label }));
}

function citationFor(label: string, sections: ProcedureSection[]): { citation: string; grounded: boolean } {
  const ok = validateAnswerCitations({
    answerText: `Noted [${label}].`,
    authorities: authoritiesOf(sections),
  }).ok;
  return { citation: ok ? `[${label}]` : PLACEHOLDER_BRACKET, grounded: ok };
}

function spanPhrase(labels: string[]): string {
  if (labels.length < 2) return labels[0] ?? "";
  return `${labels[0]} to ${labels[labels.length - 1]}`;
}

export function procedureBottomLine(labels: string[], statuses: StepStatus[]): string {
  const span = spanPhrase(labels);
  if (labels.length > 1 && statuses.length === labels.length && statuses.every((status) => status === "supported")) {
    return `The procedure runs from ${span}.`;
  }
  const anchor = labels[0] ?? "the next order";
  return `Start with ${anchor}. The full run is not confirmed.`;
}

function render(input: {
  bottomLine: string;
  shown: ProcedureAnswerStep[];
  further: Array<{ citationLabel: string; heading: string }>;
}): string {
  const lines = ["Bottom line:", input.bottomLine, "", "Steps:"];
  input.shown.forEach((step, index) => {
    lines.push(`${index + 1}. ${step.heading} ${step.citation}`);
  });
  if (input.further.length > 0) {
    lines.push("", "Further steps:");
    for (const item of input.further) lines.push(`- ${item.citationLabel} (${item.heading}) ${PLACEHOLDER_BRACKET}`);
  }
  return lines.join("\n");
}

export function composeProcedureAnswer(input: {
  run: ProcedureRun;
  sections: ProcedureSection[];
}): ProcedureAnswer | null {
  const primary = input.run.steps.filter((step) => step.role === "step" || step.role === "stage");
  const rulings = input.run.steps.filter((step) => step.role === "ruling").slice(0, PROCEDURE_RUN_MAX_RULINGS);
  const ordered = [...primary, ...rulings];
  if (ordered.length === 0) return null;
  const shownSteps = ordered.slice(0, PROCEDURE_RUN_MAX_PROMPT_SECTIONS);
  const overflow = ordered.slice(PROCEDURE_RUN_MAX_PROMPT_SECTIONS);
  const truncated = overflow.length > 0;
  const shown = shownSteps.map((step) => {
    const cited = citationFor(step.citationLabel, input.sections);
    return {
      citationLabel: step.citationLabel,
      heading: step.heading,
      citation: cited.citation,
      grounded: cited.grounded,
      status: (cited.grounded ? "partial" : "not verified") as StepStatus,
    };
  });
  const further = overflow.map((step) => ({ citationLabel: step.citationLabel, heading: step.heading }));
  const bottomLine = procedureBottomLine(shown.map((step) => step.citationLabel), shown.map((step) => step.status));
  return {
    text: render({ bottomLine, shown, further }),
    bottomLine,
    steps: shown,
    further,
    truncated,
    partial: truncated ? ["procedure_run_truncated"] : [],
  };
}

export function buildProcedureRunPrompt(input: {
  question: string;
  steps: Array<{ citationLabel: string; heading: string; content: string }>;
  further: Array<{ citationLabel: string; heading: string }>;
}): string {
  if (input.steps.length > PROCEDURE_RUN_MAX_PROMPT_SECTIONS) {
    throw new Error("procedure prompt exceeds the section budget");
  }
  const rulings = input.steps.filter((step) => /^\d+\//.test(step.citationLabel));
  if (rulings.length > PROCEDURE_RUN_MAX_RULINGS) throw new Error("procedure prompt exceeds the ruling budget");
  const bodies = input.steps.map((step) => {
    if (step.content.length > PROCEDURE_RUN_MAX_SECTION_CHARS) {
      throw new Error("procedure prompt exceeds the section character budget");
    }
    return `[${step.citationLabel}] ${step.heading}\n${step.content}`;
  });
  const tail = input.further.map((item) => `${item.citationLabel} (${item.heading})`).join("; ");
  return [`Question: ${input.question}`, ...bodies, tail ? `Further steps: ${tail}` : ""].filter(Boolean).join("\n\n");
}

export function estimateProcedurePromptSize(input: {
  question: string;
  run: ProcedureRun;
  sections: ProcedureSection[];
}): { characters: number; estimatedTokens: number; modelSteps: number; rulings: number; truncated: boolean } {
  const answer = composeProcedureAnswer({ run: input.run, sections: input.sections });
  if (!answer) return { characters: 0, estimatedTokens: 0, modelSteps: 0, rulings: 0, truncated: false };
  const byLabel = new Map(input.sections.map((section) => [section.citation_label, section]));
  const steps = answer.steps.filter((step) => step.grounded).map((step) => {
    const section = byLabel.get(step.citationLabel);
    return {
      citationLabel: step.citationLabel,
      heading: step.heading,
      content: section ? sectionText(section) : "",
    };
  });
  const prompt = buildProcedureRunPrompt({ question: input.question, steps, further: answer.further });
  const characters = ANSWER_CLAIM_VALIDATOR_SYSTEM_PROMPT.length + prompt.length;
  return {
    characters,
    estimatedTokens: Math.ceil(characters / 4),
    modelSteps: steps.length,
    rulings: steps.filter((step) => /^\d+\//.test(step.citationLabel)).length,
    truncated: answer.truncated,
  };
}

function claimsFor(steps: ProcedureAnswerStep[]): ProcedureClaim[] {
  return steps.filter((step) => step.grounded).map((step, index) => ({
    id: `claim-${index + 1}`,
    text: `${step.heading} [${step.citationLabel}]`,
    citations: [step.citationLabel],
  }));
}

export async function checkProcedureSteps(input: {
  question: string;
  answer: ProcedureAnswer;
  sections: ProcedureSection[];
  check: ProcedureCheck;
}): Promise<ProcedureAnswer> {
  const claims = claimsFor(input.answer.steps);
  const batches: ProcedureClaim[][] = [];
  if (claims.length <= BATCH_UNDER) batches.push(claims);
  else {
    for (let index = 0; index < claims.length; index += BATCH_SIZE) batches.push(claims.slice(index, index + BATCH_SIZE));
  }
  const statusById = new Map<string, StepStatus>();
  let coverageChecked = false;
  for (let batch = 0; batch < batches.length; batch += 1) {
    const group = batches[batch];
    if (group.length === 0) continue;
    const cited = new Set(group.flatMap((claim) => claim.citations));
    const authorities = input.sections
      .filter((section) => cited.has(section.citation_label))
      .map((section) => ({
        citationLabel: section.citation_label,
        heading: section.heading,
        path: section.path,
        sectionContent: sectionText(section),
        documentTitle: "Standing Orders",
        documentCorpus: "standing_orders" as const,
        sourceUrl: null,
        sourceAnchor: null,
        rank: 1,
        sectionId: section.citation_label,
        sectionKey: section.citation_label,
        pathText: section.path.join(" > "),
        documentSlug: "standing-orders",
        sectionRank: 1,
        pathRank: 0,
        bodyRank: 0,
        chunkRank: null,
        clusterSupportCount: 1,
        matchSignals: {
          exactSectionKeyMatch: false,
          exactCitationMatch: false,
          exactHeadingMatch: false,
          headingPhraseMatch: false,
          bodyPhraseMatch: false,
          pathPhraseMatch: false,
        },
      }));
    const prompt = buildAnswerClaimValidationPrompt({
      claims: group,
      authorities,
      question: coverageChecked ? undefined : input.question,
      answerText: input.answer.bottomLine,
    });
    if (!coverageChecked) coverageChecked = true;
    try {
      const verdict = await input.check({
        systemInstruction: ANSWER_CLAIM_VALIDATOR_SYSTEM_PROMPT,
        prompt,
        claims: group,
        batch,
      });
      for (const claim of group) {
        const found = verdict.claims.find((item) => item.id === claim.id);
        statusById.set(claim.id, found?.supported === true ? "supported" : "partial");
      }
    } catch {
      for (const claim of group) statusById.set(claim.id, "not verified");
    }
  }
  let claimIndex = 0;
  const steps = input.answer.steps.map((step) => {
    if (!step.grounded) return step;
    claimIndex += 1;
    const id = `claim-${claimIndex}`;
    return { ...step, status: statusById.get(id) ?? "not verified" };
  });
  const bottomLine = procedureBottomLine(steps.map((step) => step.citationLabel), steps.map((step) => step.status));
  const text = render({ bottomLine, shown: steps, further: input.answer.further });
  return { ...input.answer, steps, bottomLine, text };
}

export function procedureStepsInOrder(steps: ProcedureStep[], answer: ProcedureAnswer): boolean {
  const labels = answer.steps.map((step) => step.citationLabel);
  const wanted = steps.filter((step) => step.role === "step" || step.role === "stage").map((step) => step.citationLabel);
  return wanted.slice(0, labels.length).every((label, index) => label === labels[index]);
}
