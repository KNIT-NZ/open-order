/**
 * A procedure question asks how a run of standing orders is carried out.
 * This gatherer is off unless a caller opts in, and it never runs in production.
 * The answer route does not call it.
 */

export type ProcedureSection = {
  citation_label: string;
  heading: string;
  path: string[];
  ordinal: number;
  content: string;
  section_type?: string;
};

export type ProcedureStep = {
  citationLabel: string;
  heading: string;
  role: "step" | "sequel" | "stage" | "cross-reference" | "ruling";
};

export type ProcedureRun = {
  detected: true;
  shape: "chapter" | "stages";
  topic: string;
  anchor: string;
  steps: ProcedureStep[];
};

const STOP = new Set(["how", "is", "are", "does", "do", "a", "an", "the", "of", "to", "in", "for", "what", "when", "and", "or"]);

export function procedureRunEnabled(enabled: boolean): boolean {
  return enabled === true && process.env.NODE_ENV !== "production";
}

export function detectProcedureQuestion(question: string): { run: boolean; shape: "chapter" | "stages" | null; topic: string } {
  const text = question.replace(/\s+/g, " ").trim();
  const staged = /\b(?:progress|process|stages?)\b/i.test(text) && /\bbills?\b/i.test(text);
  const how = /\bhow\b(?:\s+\w+){0,6}\s+(?:is|are|does|do)\b/i.test(text)
    || /\bwhat (?:is|are) the (?:steps|process|procedure)\b/i.test(text);
  if (!staged && !how) return { run: false, shape: null, topic: "" };
  const topic = text.toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter((word) => word && !STOP.has(word)).join(" ");
  return { run: true, shape: staged ? "stages" : "chapter", topic };
}

function words(text: string): Set<string> {
  return new Set(text.toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter((word) => word.length > 2 && !STOP.has(word)));
}

function sameWord(left: string, right: string): boolean {
  if (left === right) return true;
  const stem = Math.min(5, left.length, right.length);
  return stem >= 4 && left.slice(0, stem) === right.slice(0, stem);
}

function overlap(left: Set<string>, right: Set<string>): number {
  let hit = 0;
  for (const word of left) {
    if ([...right].some((other) => sameWord(word, other))) hit += 1;
  }
  return hit;
}

function groupOf(section: ProcedureSection): string {
  const path = section.path ?? [];
  const at = path.findIndex((part) => /^SO\s+\d/i.test(part));
  return at > 0 ? path[at - 1] : path[path.length - 1] ?? "";
}

function orders(sections: ProcedureSection[]): ProcedureSection[] {
  return sections.filter((section) => !section.section_type || section.section_type === "standing_order");
}

function byOrdinal(sections: ProcedureSection[]): ProcedureSection[] {
  return [...sections].sort((left, right) => left.ordinal - right.ordinal || (left.citation_label < right.citation_label ? -1 : left.citation_label > right.citation_label ? 1 : 0));
}

const STAGE_GROUPS = ["FIRST READING", "SELECT COMMITTEE CONSIDERATION", "SECOND READING", "COMMITTEE STAGE", "THIRD READING AND PASSING"];
const CAP = 16;

function citedOrders(text: string): string[] {
  return [...text.matchAll(/\bstanding orders?\s+(\d+[a-z]?)/gi)].map((match) => `SO ${match[1].toUpperCase()}`);
}

export function gatherProcedureRun(input: {
  question: string;
  sections: ProcedureSection[];
  rulings?: ProcedureSection[];
  enabled: boolean;
}): ProcedureRun | null {
  if (!procedureRunEnabled(input.enabled)) return null;
  const detected = detectProcedureQuestion(input.question);
  if (!detected.run || !detected.shape) return null;
  const corpus = byOrdinal(orders(input.sections));
  const topic = words(detected.topic);
  let anchorLabel = "";
  const steps: ProcedureStep[] = [];
  const seen = new Set<string>();
  const push = (section: ProcedureSection, role: ProcedureStep["role"]) => {
    if (seen.has(section.citation_label) || steps.length >= CAP) return;
    seen.add(section.citation_label);
    steps.push({ citationLabel: section.citation_label, heading: section.heading, role });
  };

  if (detected.shape === "chapter") {
    const scores = new Map<string, number>();
    for (const section of corpus) {
      const group = groupOf(section);
      const score = overlap(topic, words(`${group} ${section.heading}`));
      scores.set(group, (scores.get(group) ?? 0) + score);
    }
    const group = [...scores.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))[0];
    if (!group || group[1] === 0) return null;
    const run = corpus.filter((section) => groupOf(section) === group[0]);
    const anchor = run.reduce((best, section) => overlap(topic, words(section.heading)) > overlap(topic, words(best.heading)) ? section : best, run[0]);
    let after = false;
    for (const section of run) {
      if (after) push(section, "sequel");
      else push(section, "step");
      if (section.citation_label === anchor.citation_label) {
      anchorLabel = anchor.citation_label;
      after = true;
    }
    }
  } else {
    const named = corpus.filter((section) => /members?\s+bills?/i.test(`${section.heading} ${(section.path ?? []).join(" ")}`.toLowerCase().replace(/['’]/g, "")));
    for (const section of named) push(section, "step");
    for (const stage of STAGE_GROUPS) {
      const anchor = corpus.find((section) => (section.path ?? []).some((part) => part.toUpperCase() === stage));
      if (anchor) push(anchor, "stage");
    }
  }

  for (const section of corpus) {
    if (!seen.has(section.citation_label)) continue;
    for (const label of citedOrders(section.content)) {
      const target = corpus.find((item) => item.citation_label === label);
      if (target) push(target, "cross-reference");
    }
  }
  for (const ruling of input.rulings ?? []) {
    if (steps.some((step) => step.heading.toLowerCase() === ruling.heading.toLowerCase())) {
      push(ruling, "ruling");
    }
  }
  const ordinalOf = new Map<string, number>();
  for (const section of corpus) ordinalOf.set(section.citation_label, section.ordinal);
  for (const ruling of input.rulings ?? []) ordinalOf.set(ruling.citation_label, 100000 + ruling.ordinal);
  steps.sort((left, right) => (ordinalOf.get(left.citationLabel) ?? 0) - (ordinalOf.get(right.citationLabel) ?? 0));
  if (steps.length < 2) return null;
  return {
    detected: true,
    shape: detected.shape,
    topic: detected.topic,
    anchor: anchorLabel || steps[0].citationLabel,
    steps,
  };
}
