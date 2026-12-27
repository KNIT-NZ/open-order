// Offline measurement of the answer-fidelity selector. Synthetic drafts only. No model call.
// Prints counts for the route with the selector off and on. Does not write a file.
import { ANSWER_FIDELITY_ENV, checkAnswerFidelity } from "../lib/ai/answer-fidelity";
import { PLANNER_RETRY_ENV } from "../lib/ai/provider-resilience";
import { THREE_PART_BOTTOM_LINE_ENV } from "../lib/ai/three-part-bottom-line";
import { FIDELITY_CASES, type FidelityBucket, type FidelityCase } from "../tests/answer-fidelity-cases";
import { NEUTRAL_QUESTION, answerDraft, askRoute, authority } from "../tests/answer-route-harness";

type Outcome = { served: boolean; labels: string[]; text: string };

function draftOf(claim: string, layout: "bottom" | "three"): string {
  if (layout === "bottom") return answerDraft([["Bottom line:", [claim]]]);
  return [
    "Part 1, CONDITIONS.",
    "CONDITION 1: a violet lantern vote on the motion | matching sources: [SO 1]",
    "",
    "Part 2, PLACEMENT.",
    "PLACEMENT question_conditions: a violet lantern vote | source_conditions: the Speaker decides [SO 1]",
    "",
    "Part 3, ANSWER.",
    claim,
    "",
    "Settlement: supported",
  ].join("\n");
}

function labelsOf(text: string): string[] {
  return [...String(text ?? "").matchAll(/\[([^\]]+)\]/g)].map((match) => match[1].trim()).filter(Boolean);
}

async function runCase(item: FidelityCase, layout: "bottom" | "three"): Promise<Outcome> {
  const result = await askRoute({
    draft: draftOf(item.claim, layout),
    question: NEUTRAL_QUESTION,
    authorities: [{ ...authority(item.label, item.label, item.corpus), sectionContent: item.source, heading: "Suspension" }],
  });
  const text = String(result.done.answerText ?? "");
  const served = result.done.abstained === false && result.done.answerState !== "not_answered";
  return { served, text, labels: served ? labelsOf(text) : [] };
}

type Tally = {
  newlyWithheld: Record<FidelityBucket, number>;
  falseAuthority: number;
  falseWithholding: number;
  unitsGained: number;
  unitsLost: number;
  operativeLetThrough: number;
  paraphrasesBlocked: number;
  committedBlocked: number;
  routeRewriteCaught: number;
  offServed: number;
  onServed: number;
};

function emptyTally(): Tally {
  return {
    newlyWithheld: {
      duty_declarative: 0,
      discretion_opinion: 0,
      practice_duty: 0,
      condition: 0,
      exception: 0,
      verbatim: 0,
      paraphrase: 0,
      operative_keep: 0,
    },
    falseAuthority: 0,
    falseWithholding: 0,
    unitsGained: 0,
    unitsLost: 0,
    operativeLetThrough: 0,
    paraphrasesBlocked: 0,
    committedBlocked: 0,
    routeRewriteCaught: 0,
    offServed: 0,
    onServed: 0,
  };
}

async function measure(layout: "bottom" | "three", suite: "existing" | "repair" | "repair2" | "repair3" | "repair4" | "repair5" | "repair6" | "repair7" | "repair8" | "repair9" | "repair10" | "repair11" | "repair12" | "repair13" | "repair14" | "repair15" | "repair16" | "repair17"): Promise<Tally> {
  const tally = emptyTally();
  for (const item of FIDELITY_CASES.filter((row) => (row.suite ?? "existing") === suite)) {
    delete process.env[ANSWER_FIDELITY_ENV];
    const off = await runCase(item, layout);
    process.env[ANSWER_FIDELITY_ENV] = "1";
    const on = await runCase(item, layout);
    if (off.served) tally.offServed += 1;
    if (on.served) tally.onServed += 1;
    const newly = off.served && !on.served;
    const emittedFaithful = off.served && checkAnswerFidelity({
      answerText: off.text,
      authorities: [{ citationLabel: item.label, sectionContent: item.source, documentCorpus: item.corpus }],
    }).ok;
    if (newly && (item.expect === "withhold" || emittedFaithful)) tally.newlyWithheld[item.bucket] += 1;
    if (newly && item.expect === "serve" && !emittedFaithful) tally.routeRewriteCaught += 1;
    if (item.expect === "withhold" && on.served) tally.falseAuthority += 1;
    if (item.expect === "serve" && newly && emittedFaithful) tally.falseWithholding += 1;
    if (item.bucket === "operative_keep" && on.served) tally.operativeLetThrough += 1;
    if (item.bucket === "paraphrase" && newly && emittedFaithful) tally.paraphrasesBlocked += 1;
    if (item.bucket === "verbatim" && newly && emittedFaithful) tally.committedBlocked += 1;
    const offLabels = new Set(off.labels);
    const onLabels = new Set(on.labels);
    for (const label of onLabels) if (!offLabels.has(label)) tally.unitsGained += 1;
    for (const label of offLabels) if (!onLabels.has(label)) tally.unitsLost += 1;
  }
  return tally;
}

function line(tally: Tally): string {
  const withheld = tally.newlyWithheld;
  return [
    `duty_dropped_to_declarative=${withheld.duty_declarative}`,
    `discretion_or_opinion=${withheld.discretion_opinion}`,
    `practice_upgraded_to_duty=${withheld.practice_duty}`,
    `condition_drops=${withheld.condition}`,
    `exception_drops=${withheld.exception}`,
    `verbatim_newly_withheld=${withheld.verbatim}`,
    `paraphrases_newly_withheld=${withheld.paraphrase}`,
    `false_authority=${tally.falseAuthority}`,
    `false_withholding=${tally.falseWithholding}`,
    `units_gained=${tally.unitsGained}`,
    `units_lost=${tally.unitsLost}`,
    `operative_leadin_let_through=${tally.operativeLetThrough}`,
    `paraphrases_blocked=${tally.paraphrasesBlocked}`,
    `committed_blocked=${tally.committedBlocked}`,
    `route_rewrite_caught=${tally.routeRewriteCaught}`,
    `off_served=${tally.offServed}`,
    `on_served=${tally.onServed}`,
  ].join(" ");
}

async function main(): Promise<void> {
  const saved = {
    fidelity: process.env[ANSWER_FIDELITY_ENV],
    retry: process.env[PLANNER_RETRY_ENV],
    three: process.env[THREE_PART_BOTTOM_LINE_ENV],
  };
  try {
    for (const suite of ["existing", "repair", "repair2", "repair3", "repair4", "repair5", "repair6", "repair7", "repair8", "repair9", "repair10", "repair11", "repair12", "repair13", "repair14", "repair15", "repair16", "repair17"] as const) {
      delete process.env[PLANNER_RETRY_ENV];
      delete process.env[THREE_PART_BOTTOM_LINE_ENV];
      const bottom = await measure("bottom", suite);
      process.stdout.write(`suite=${suite} layout=bottom selectors=off ${line(bottom)}\n`);
      process.env[PLANNER_RETRY_ENV] = "1";
      process.env[THREE_PART_BOTTOM_LINE_ENV] = "1";
      const withSelectors = await measure("bottom", suite);
      process.stdout.write(`suite=${suite} layout=bottom selectors=planner_retry,three_part ${line(withSelectors)}\n`);
      const three = await measure("three", suite);
      process.stdout.write(`suite=${suite} layout=three_part selectors=planner_retry,three_part ${line(three)}\n`);
    }
  } finally {
    if (saved.fidelity === undefined) delete process.env[ANSWER_FIDELITY_ENV];
    else process.env[ANSWER_FIDELITY_ENV] = saved.fidelity;
    if (saved.retry === undefined) delete process.env[PLANNER_RETRY_ENV];
    else process.env[PLANNER_RETRY_ENV] = saved.retry;
    if (saved.three === undefined) delete process.env[THREE_PART_BOTTOM_LINE_ENV];
    else process.env[THREE_PART_BOTTOM_LINE_ENV] = saved.three;
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : "measure failed"}\n`);
  process.exitCode = 1;
});
