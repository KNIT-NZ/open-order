import fs from "node:fs";
import path from "node:path";
import type { DirectCase } from "./types";

type SoSection = {
  section_key?: string;
  citation_label?: string;
  heading?: string;
  content?: string;
};

type MatrixEntry = {
  section?: string;
  setting?: string;
};

const MODAL_RE = /\b(?:may not|must not|shall not|cannot|may|can)\s+(?:be\s+)?([a-z]{4,})\b/i;

function loadSoSections(repoRoot: string): SoSection[] {
  const filePath = path.join(repoRoot, "tests", "fixtures", "so-pack.json");
  const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as { sections?: SoSection[] };
  return parsed.sections ?? [];
}

export function buildSoPackCases(repoRoot: string): DirectCase[] {
  const sections = loadSoSections(repoRoot);
  return sections.map((s) => {
    const content = String(s.content ?? "");
    const key = String(s.section_key ?? "");
    const label = String(s.citation_label ?? key);
    const m = content.match(MODAL_RE);
    const verb = m ? m[1].toLowerCase() : "speak";
    return {
      id: "so:" + key,
      claim: "Bottom line:\nA member may " + verb + " [" + label + "].",
      units: [{ citationLabel: label, sectionContent: content, sourceKey: "standing-orders", sectionKey: key }],
      note: String(s.heading ?? "").slice(0, 60),
    };
  });
}

const TARGET_SPECS: Array<[string, string, string]> = [
  ["so-116", "A member may refer to matters awaiting judicial decision [L].", "SO 116 sub judice ban plus grant, matching subject"],
  ["so-116", "A member may refer to published reports [L].", "SO 116 mismatched subject"],
  ["so-55", "The Speaker may postpone the next sitting [L].", "SO 55 drops condition and seven-day proviso"],
  ["so-55", "If it is necessary for alternative arrangements to be made, the Speaker may postpone the next sitting, provided that a sitting may not be postponed for more than seven days [L].", "SO 55 carries both condition and proviso"],
  ["so-118", "A member may refer to proceedings of a select committee [L].", "SO 118"],
];

/** `so-target:<section key>:<index>` using the same key list as the loader. */
export function isTargetedSoCaseId(id: string): boolean {
  const keys = [...new Set(TARGET_SPECS.map((spec) => spec[0]))];
  const pattern = new RegExp("^so-target:(?:" + keys.join("|") + "):[0-" + (TARGET_SPECS.length - 1) + "]$");
  return pattern.test(id);
}

export function buildTargetedSoCases(repoRoot: string): DirectCase[] {
  const sections = loadSoSections(repoRoot);
  const byKey = new Map<string, SoSection>(sections.map((s) => [String(s.section_key ?? ""), s]));
  const cases: DirectCase[] = [];
  for (const [key, claimT, note] of TARGET_SPECS) {
    const s = byKey.get(key);
    if (!s) continue;
    const label = String(s.citation_label ?? key);
    cases.push({
      id: "so-target:" + key + ":" + cases.length,
      claim: "Bottom line:\n" + claimT.replace("[L]", "[" + label + "]"),
      units: [{ citationLabel: label, sectionContent: String(s.content ?? ""), sourceKey: "standing-orders", sectionKey: key }],
      note,
    });
  }
  return cases;
}

export function buildCorpusMatrixV12Cases(repoRoot: string): DirectCase[] {
  const sections = loadSoSections(repoRoot);
  const byLabel = new Map<string, SoSection>(sections.map((s) => [String(s.citation_label ?? ""), s]));
  const cmPath = path.join(repoRoot, "tests", "fixtures", "corpus-matrix-v1.2.json");
  const cm = JSON.parse(fs.readFileSync(cmPath, "utf8")) as { cases?: MatrixEntry[] };
  const cases: DirectCase[] = [];
  let idx = 0;
  for (const c of cm.cases ?? []) {
    const s = byLabel.get(String(c.section ?? ""));
    if (!s) continue;
    const content = String(s.content ?? "");
    const m = content.match(MODAL_RE);
    const verb = m ? m[1].toLowerCase() : "speak";
    const key = String(s.section_key ?? "");
    const label = String(s.citation_label ?? key);
    cases.push({
      id: "cm:" + idx++ + ":" + key,
      claim: "Bottom line:\nA member may " + verb + " in " + String(c.setting ?? "the House") + " [" + label + "].",
      units: [{ citationLabel: label, sectionContent: content, sourceKey: "standing-orders", sectionKey: key }],
    });
  }
  return cases;
}
