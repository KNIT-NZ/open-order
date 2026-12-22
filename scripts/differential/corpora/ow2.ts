import fs from "node:fs";
import path from "node:path";
import type { DirectCase } from "./types";

type OldPackRow = { citation_label?: string; content?: string };

const stripPrefix = (s: string) => s.replace(/^\s*(?:\([a-z0-9]+\)\s*)+/i, "").replace(/\s+/g, " ").trim();
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export function buildOw2Cases(repoRoot: string): DirectCase[] {
  const filePath = path.join(repoRoot, "data", "sources", "standing-orders-2026-old-pack-sections.json");
  const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as OldPackRow[] | { sections: OldPackRow[] };
  const rows: OldPackRow[] = Array.isArray(parsed) ? parsed : parsed.sections;
  const cases: DirectCase[] = [];
  let seq = 0;

  for (const r of rows) {
    const label = String(r.citation_label ?? "");
    const text = String(r.content ?? "");
    const unit = { citationLabel: label, sectionContent: text };
    const sentences = text.split(/(?<=[.;])\s+|\n+/).map(stripPrefix).filter((s) => s.length > 20);
    const pushCase = (cat: string, claimText: string) => {
      cases.push({
        id: "ow2:" + cat + ":" + seq++,
        claim: "Bottom line:\n" + claimText.replace(/[.;]$/, "") + " [" + label + "].",
        units: [unit],
        note: label,
      });
    };

    for (const s of sentences) {
      if (
        /\b(?:may|can|could)\b/i.test(s) &&
        !/\b(?:may not|cannot|can not|can't|may never|no [a-z ]{0,30} may)\b/i.test(s)
      ) {
        pushCase("R", s);
      }
      const m = /^(.*?)\b(must not|may not|shall not|cannot)\b\s+(.*?)(?:\s+(unless|except|without the leave|without leave)\b(.*))?$/i.exec(
        s.replace(/[.;]$/, ""),
      );
      if (!m) continue;
      const subj = m[1].trim() || "A member";
      const mark = m[2];
      const actpart = m[3].trim();
      const lim = m[4];
      const arm = (m[5] ?? "").trim();
      if (!actpart || actpart.length > 140) continue;
      const act = lowerFirst(subj) + " may " + actpart;
      if (lim) {
        const l = lim.toLowerCase();
        const inv = l === "unless" || l === "except" ? "if" : l === "without leave" ? "with leave" : "with the leave";
        pushCase("X", act + " " + inv + (arm ? " " + arm : ""));
        pushCase("F", act + " " + lim + (arm ? " " + arm : ""));
      }
      pushCase("N", "No, " + lowerFirst(subj) + " " + mark + " " + actpart + (lim ? " " + lim + " " + arm : ""));
      pushCase("P", act);
    }
  }
  return cases;
}
