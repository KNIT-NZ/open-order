// Offline generator for data/reference/so-status-2026.json.
// Refuses any input whose sha256 is not the pin below. Does not edit official text.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const PACK_SHA256 = "34b592454f44b03c69159aff140868c6c3c8b0b05faa91266676c21333533a80";
const SO2023_SHA256 = "131fa3edf4118b2fd9c950e43c7148f96227fef06b44a71a1161bcd17c8ba5e1";

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function refuse(label, actual, expected) {
  console.error(`${label} sha256 ${actual} !== ${expected}`);
  process.exit(1);
}

export function so2023Numbers(text) {
  const nums = new Set();
  for (const line of text.split("\n")) {
    const match = line.match(/^(\d+[A-Z]*)\s+\S/);
    if (!match) continue;
    if (/\s{2,}\d+\s*$/.test(line)) continue;
    const title = line.slice(match[1].length).trim();
    if (!/^[A-Z[(]/.test(title)) continue;
    if (/^\d{4}$/.test(match[1]) && Number(match[1]) > 500) continue;
    nums.add(match[1]);
  }
  return nums;
}

function parsePointer(content, label) {
  const match = content.match(/see\s+(Standing Order\s+.+?|Clause\s+.+?)(?:\]|$)/i);
  if (!match) return { pointer: [], pointerDisplay: null };
  const raw = match[1].trim();
  const standing = raw.match(/^Standing Order\s+(\d+[A-Z]*)(.*)$/i);
  if (standing) {
    const base = standing[1];
    const rest = standing[2].trim();
    if (!rest) return { pointer: [`SO ${base}`], pointerDisplay: `SO ${base}` };
    const parts = rest.split(/\s+and\s+/i).map((part) => part.trim());
    const pointer = parts.map((part) => `SO ${base}${part.startsWith("(") ? part : ` ${part}`}`);
    return { pointer, pointerDisplay: `SO ${base}${rest.startsWith("(") ? rest : ` ${rest}`}` };
  }
  const clause = raw.match(/^Clause\s+(\d+[A-Z]*(?:\([^)]+\))*)/i);
  const appendix = label.match(/^Appendix ([A-F])/);
  if (clause && appendix) {
    const display = `Appendix ${appendix[1]} cl ${clause[1]}`;
    return { pointer: [display], pointerDisplay: display };
  }
  return { pointer: [], pointerDisplay: null };
}

export function buildStatusTable(pack, so2023Text) {
  const prior = so2023Numbers(so2023Text);
  const entries = {};
  for (const section of pack.sections) {
    if (section.section_type !== "standing_order" && section.section_type !== "appendix_clause") continue;
    const label = section.citation_label;
    const content = String(section.content ?? "");
    if (section.section_type === "standing_order" && content.startsWith("[Revoked")) {
      const parsed = parsePointer(content, label);
      entries[label] = {
        status: "revoked",
        ...(content !== "[Revoked]" ? { printed: content.split("\n")[0] } : { printed: content }),
        pointer: parsed.pointer,
        pointerDisplay: parsed.pointerDisplay,
      };
      continue;
    }
    if (section.section_type === "standing_order") {
      const number = label.replace(/^SO /, "");
      entries[label] = prior.has(number)
        ? { status: "carried", textChanged: null }
        : { status: "new_2026" };
      for (const line of content.split("\n")) {
        const revoked = line.match(/^\((\d+[A-Z]*)\)\s+(\[Revoked[^\]]*\])/);
        if (!revoked) continue;
        const sub = `${label}(${revoked[1]})`;
        const parsed = parsePointer(revoked[2], label);
        entries[sub] = {
          status: "revoked",
          printed: revoked[2],
          pointer: parsed.pointer,
          pointerDisplay: parsed.pointerDisplay,
        };
      }
      continue;
    }
    if (content.startsWith("[Revoked")) {
      const parsed = parsePointer(content, label);
      entries[label] = {
        status: "revoked",
        printed: content.split("\n")[0],
        pointer: parsed.pointer,
        pointerDisplay: parsed.pointerDisplay,
      };
    } else {
      entries[label] = { status: "carried", textChanged: null };
    }
  }
  return {
    generatedFrom: { pack: PACK_SHA256, so2023: SO2023_SHA256 },
    edition: "2026",
    inForce: "2026-10-02",
    priorEdition: "2023",
    priorInForce: "2023-09-09",
    entries,
  };
}

function main() {
  const [packPath, so2023Path, outPath] = process.argv.slice(2);
  if (!packPath || !so2023Path || !outPath) {
    console.error("usage: gen-so-status-2026.mjs <so-pack.json> <so2023.txt> <out.json>");
    process.exit(1);
  }
  const packBytes = readFileSync(packPath);
  const soBytes = readFileSync(so2023Path);
  const packHash = sha256(packBytes);
  const soHash = sha256(soBytes);
  if (packHash !== PACK_SHA256) refuse("so-pack", packHash, PACK_SHA256);
  if (soHash !== SO2023_SHA256) refuse("so2023", soHash, SO2023_SHA256);
  const table = buildStatusTable(JSON.parse(packBytes.toString("utf8")), soBytes.toString("utf8"));
  writeFileSync(outPath, `${JSON.stringify(table, null, 2)}\n`);
}

if (process.argv[1]?.endsWith("gen-so-status-2026.mjs")) main();
