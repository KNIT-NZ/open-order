import fs from "node:fs";
import path from "node:path";
import type { DirectCase } from "./types";

type OldPackRow = { citation_label?: string; content?: string };

const BLIND_ORDERS = [21, 48, 99, 102, 104, 126, 146, 152, 160, 169, 300, 367, 390, 396, 397] as const;
const stripPrefix = (s: string) => s.replace(/^\s*(?:\([a-z0-9]+\)\s*)+/i, "").replace(/\s+/g, " ").trim();

export function buildBlindSoCases(repoRoot: string): DirectCase[] {
  const filePath = path.join(repoRoot, "data", "sources", "standing-orders-2026-old-pack-sections.json");
  const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as OldPackRow[] | { sections: OldPackRow[] };
  const rows: OldPackRow[] = Array.isArray(parsed) ? parsed : parsed.sections;
  const cases: DirectCase[] = [];

  for (const n of BLIND_ORDERS) {
    const label = "SO " + n;
    const r = rows.find((x) => x.citation_label === label);
    if (!r) continue;
    const text = String(r.content ?? "");
    const unit = { citationLabel: label, sectionContent: text };
    let count = 0;
    for (const s of text.split(/(?<=[.;])\s+|\n+/).map(stripPrefix)) {
      const m = /^(.*?)\b(must not|may not|shall not|cannot)\b\s+(.*?)(?:\s+(unless|except|without leave)\b.*)?$/i.exec(
        s.replace(/[.;]$/, ""),
      );
      let claim = "";
      let kind = "";
      if (m && m[3].length < 120) {
        claim = (m[1].trim() || "A member") + " may " + m[3].trim();
        kind = "pos-nocond";
      } else {
        const m2 = /^(.*?)\bno ([a-z ]{1,30}?) may ([^,.;]{3,100})/i.exec(s);
        if (m2) {
          claim = "A " + m2[2] + " may " + m2[3];
          kind = "no-noun-pos";
        }
      }
      if (!claim) continue;
      cases.push({
        id: "blind:" + label.replace(/\s+/g, "") + ":" + count,
        claim: "Bottom line:\n" + claim + " [" + label + "].",
        units: [unit],
        note: kind,
      });
      count += 1;
      if (count >= 3) break;
    }
  }
  return cases;
}
