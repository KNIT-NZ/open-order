// Offline generator for sr2023-so-refs.json and sr2023-topic-review-queue.json.
// Both pdftotext inputs extract to the same JSON. The committed file is the pin.
// 5346ab85fa8fdcdbad0702bafabb773f443fa4a3acbcb3d55e5e682dc56032dc (this generator's poppler 24.02.0 text)
// d0c6df5a873a403202bdd7120be57903dc34db2e22036295d9945b88dde84d7b (reviewer copy; extracts identically)
//
// Reproduce the guarded rebuild from the official publication. Do not commit the PDF
// or the pdftotext. The pin is the sha256 of `pdftotext -layout` (poppler), not the PDF bytes.
// URL: https://www3.parliament.nz/media/10672/speakers-rulings-2023.pdf
// pdftotext sha256: 5346ab85fa8fdcdbad0702bafabb773f443fa4a3acbcb3d55e5e682dc56032dc
// status table sha256: 197772c25744e70a6ee8ca78193a5512d95965b55348188eedbe84e09830459a
// Command:
//   node scripts/fetch-sr2023-pdftext.mjs /tmp/sr2023.txt
//   node scripts/gen-sr2023-so-refs.mjs /tmp/sr2023.txt /tmp/sr2023-reviewer.txt data/reference/so-status-2026.json data/reference/sr2023-so-refs.json data/reference/sr2023-topic-review-queue.json
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

export const SR2023_SHA256 = "5346ab85fa8fdcdbad0702bafabb773f443fa4a3acbcb3d55e5e682dc56032dc";
export const SR2023_REVIEWER_SHA256 = "d0c6df5a873a403202bdd7120be57903dc34db2e22036295d9945b88dde84d7b";
export const SO_STATUS_2026_SHA256 = "197772c25744e70a6ee8ca78193a5512d95965b55348188eedbe84e09830459a";
export const SR2023_EXTRACT_SHA256 = "e9146e6f6abdb34dfb8c65692003cf9540868c0069ba3dbb4d3911b7cbf16c86";

export function extractionsMatch(left, right) {
  const body = (value) => JSON.stringify({
    headings: value?.headings ?? null,
    rulings: value?.rulings ?? null,
    queue: value?.queue ?? null,
  });
  return body(left) === body(right);
}
const SR2023_URL = "https://www3.parliament.nz/media/10672/speakers-rulings-2023.pdf";

export function assertSha256(bytes, expected, label) {
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (hash !== expected) throw new Error(`${label} sha256 ${hash} !== ${expected}`);
  return hash;
}

const REVOKED_NUMBERS = new Set(["135", "136", "150", "208", "265", "282", "283"]);
const rulingRe = /^(\d{1,3}\/\d{1,2})\s+\S/;
const headingRe = /^([A-Z][A-Z0-9 ,’'’:.\-]+)\s+\((SOs?\s+[^)]+)\)\s*$/;
const pageHead = /^\s*(?:SOs?\s+\d+[A-Z]*\s*[–—-]\s*\d+[A-Z]*\s+\d+|\d+\s+SOs?\s+\d+)/;

function isHeader(line) {
  return pageHead.test(line) || /^\s*CHAPTER\s+\d+\s*$/i.test(line) || /^\s*\d+\s*$/.test(line);
}

function expandNumeric(start, end) {
  const out = [];
  if (!/^\d+$/.test(start) || !/^\d+$/.test(end)) return [start, end];
  const from = Number(start);
  const to = Number(end);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from || to - from > 80) return [start, end];
  for (let n = from; n <= to; n += 1) out.push(String(n));
  return out;
}

export function expandNumberList(expr) {
  const parts = expr.trim().split(/\s*(?:,|and|or)\s*/i);
  const out = [];
  for (const part of parts) {
    const range = part.trim().split(/\s*(?:to|[–—-])\s*/);
    if (range.length === 2 && /^\d+$/.test(range[0]) && /^\d+$/.test(range[1])) {
      for (const n of expandNumeric(range[0], range[1])) out.push({ n, fromRange: true });
    } else if (part.trim()) {
      out.push({ n: part.trim(), fromRange: false });
    }
  }
  return out;
}

function bodyLines(rulingLines) {
  const out = [];
  let seeAlso = false;
  for (let i = 0; i < rulingLines.length; i += 1) {
    let line = rulingLines[i].replace(/\f/g, "");
    if (i === 0) line = line.replace(/^\d{1,3}\/\d{1,2}\s+/, "");
    if (isHeader(line)) {
      seeAlso = false;
      continue;
    }
    if (/^\s*See also\b/i.test(line)) {
      seeAlso = true;
      continue;
    }
    if (seeAlso) {
      if (/^\s*$/.test(line) || /^\s*\(SOs?\b/i.test(line) || /^\s*[A-Z][A-Z ,’'’\-]+\s*$/.test(line)) continue;
      seeAlso = false;
    }
    if (/^\s{6,}(\d{4},|Report of|Ibid\b|Question of)/.test(line)) continue;
    if (/^\s*$/.test(line)) continue;
    out.push(line.trim());
  }
  return out.join(" ");
}

function headingNumbers(spec) {
  const match = spec.match(/(\d+[A-Z]*)\s*[–—-]\s*(\d+[A-Z]*)/);
  if (!match) return [];
  return expandNumeric(match[1], match[2]);
}

function resolveLabel(label, entries) {
  if (entries[label]) return label;
  const standing = label.match(/^(SO \d+[A-Z]*)/);
  if (standing && entries[standing[1]]) return standing[1];
  const appendix = label.match(/^(Appendix [A-F] cl \d+)/);
  if (appendix && entries[appendix[1]]) return appendix[1];
  return null;
}

export function extractRulings(text, statusEntries) {
  const lines = text.split("\n");
  const rulings = [];
  const topics = [];
  const headings = {};
  let current = null;
  let topic = null;
  let topicSpec = null;
  let topicLine = null;
  const stop = lines.findIndex((line) => /^\s*INDEX\s*$/.test(line.replace(/\f/g, "")));
  const last = stop === -1 ? lines.length : stop;
  for (let i = 0; i < last; i += 1) {
    const line = lines[i].replace(/\f/g, "");
    const heading = line.match(headingRe);
    if (heading) {
      if (current) rulings.push(current);
      current = null;
      topic = `${heading[1].trim()} (${heading[2].trim()})`;
      topicSpec = heading[2].trim();
      topicLine = i + 1;
      topics.push({ heading: topic, headingLine: topicLine, spec: topicSpec, rulings: [] });
      continue;
    }
    const ruling = line.match(rulingRe);
    if (ruling) {
      if (current) rulings.push(current);
      current = { label: ruling[1], topic, topicSpec, lines: [line] };
      if (topics.length > 0) topics[topics.length - 1].rulings.push(ruling[1]);
      continue;
    }
    if (current) current.lines.push(line);
  }
  if (current) rulings.push(current);

  const out = {};
  for (const ruling of rulings) {
    const body = bodyLines(ruling.lines);
    const soRefs = [];
    const listRe = /\[(\s*(?:Standing\s+Orders?|SOs)\s+((?:\d+[A-Z]*(?:\([^)]+\))*\s*(?:,|and|or|to|[–—-])\s*)*\d+[A-Z]*(?:\([^)]+\))*))\s*\]|(?:(?<!\w)(?:Standing\s+Orders?|SOs)\s+((?:\d+[A-Z]*(?:\([^)]+\))*\s*(?:,|and|or|to|[–—-])\s*)*\d+[A-Z]*(?:\([^)]+\))*))/gi;
    for (const match of body.matchAll(listRe)) {
      const editorial = Boolean(match[1]);
      const expr = (match[2] || match[3] || "").trim();
      const raw = editorial ? `[${match[1].trim()}]` : match[0].trim();
      for (const item of expandNumberList(expr)) {
        const label = `SO ${item.n}`;
        const resolved = statusEntries ? resolveLabel(label, statusEntries) : label;
        if (statusEntries && !resolved) {
          throw new Error(`${ruling.label} ref ${label} is not in the status table`);
        }
        if (statusEntries && statusEntries[resolved]?.status === "new_2026") {
          throw new Error(`2023 ruling cites 2026-new ${label}`);
        }
        soRefs.push({ label, raw, editorial, fromRange: item.fromRange });
      }
    }
    const appRe = /\[?\s*(?:clause\s+(\d+)(?:\([^)]*\))*\s+of\s+Appendix\s+([A-F])|Appendix\s+([A-F]),\s+clause\s+(\d+))/gi;
    const appRefs = [];
    for (const match of body.matchAll(appRe)) {
      const letter = match[2] || match[3];
      const clause = match[1] || match[4];
      const label = `Appendix ${letter} cl ${clause}`;
      const resolved = statusEntries ? resolveLabel(label, statusEntries) : label;
      if (statusEntries && !resolved) throw new Error(`${ruling.label} ref ${label} is not in the status table`);
      appRefs.push({ label, raw: match[0].trim(), editorial: match[0].includes("["), fromRange: false });
    }
    const headingSos = ruling.topicSpec ? headingNumbers(ruling.topicSpec) : [];
    if (ruling.topic && !Object.prototype.hasOwnProperty.call(headings, ruling.topic)) {
      headings[ruling.topic] = headingSos;
    }
    const linkage = soRefs.length > 0 || appRefs.length > 0 ? "explicit" : headingSos.length > 0 ? "heading" : "topic_only";
    const record = {};
    if (soRefs.length > 0) record.soRefs = soRefs;
    if (appRefs.length > 0) record.appendixRefs = appRefs;
    if (ruling.topic) record.heading = ruling.topic;
    record.linkage = linkage;
    out[ruling.label] = record;
  }
  const queue = {
    reason: "topic heading SO range includes an SO revoked in 2026; not a user-facing flag",
    topics: topics.flatMap((topic) => {
      const numbers = headingNumbers(topic.spec);
      const revokedInRange = numbers.filter((n) => REVOKED_NUMBERS.has(n)).map((n) => `SO ${n}`);
      if (revokedInRange.length === 0) return [];
      return [{
        heading: topic.heading,
        headingLine: topic.headingLine,
        revokedInRange,
        rulings: topic.rulings,
      }];
    }),
  };
  return { rulings: out, headings, queue };
}

export function extractsMatchAcrossCopies(textA, textB, statusEntries) {
  return extractionsMatch(extractRulings(textA, statusEntries), extractRulings(textB, statusEntries));
}

/** Writes only when the two extracts match. Returns 0, or 1 when nothing is written. */
export function serialiseRefs(left, identical, payload) {
  return {
    generatedFrom: {
      sr2023: payload.generatedFrom.sr2023,
      reviewerCopy: payload.generatedFrom.reviewerCopy,
      extractIdentically: identical,
      soStatus2026: payload.generatedFrom.soStatus2026,
    },
    collection: payload.collection,
    appliedEdition: {
      edition: payload.appliedEdition.edition,
      inForce: payload.appliedEdition.inForce,
      basis: payload.appliedEdition.basis,
      evidence: payload.appliedEdition.evidence,
    },
    headings: left.headings,
    rulings: left.rulings,
  };
}

export function writeIdenticalExtract(left, right, refsOut, queueOut, payload) {
  const identical = extractionsMatch(left, right);
  if (!identical) return 1;
  writeFileSync(refsOut, `${JSON.stringify(serialiseRefs(left, identical, payload), null, 2)}\n`);
  writeFileSync(queueOut, `${JSON.stringify(left.queue, null, 2)}\n`);
  return 0;
}

function main() {
  const [copyA, copyB, statusPath, refsOut, queueOut] = process.argv.slice(2);
  if (!copyA || !copyB || !statusPath || !refsOut || !queueOut) {
    console.error("usage: gen-sr2023-so-refs.mjs <sr-copy-a.txt> <sr-copy-b.txt> <so-status-2026.json> <refs.json> <queue.json>");
    process.exit(1);
  }
  const bytesA = readFileSync(copyA);
  const bytesB = readFileSync(copyB);
  const hashA = createHash("sha256").update(bytesA).digest("hex");
  const hashB = createHash("sha256").update(bytesB).digest("hex");
  const pair = new Set([hashA, hashB]);
  if (pair.size !== 2 || !pair.has(SR2023_SHA256) || !pair.has(SR2023_REVIEWER_SHA256)) {
    console.error(`the two input copies must be ${SR2023_SHA256} and ${SR2023_REVIEWER_SHA256} (source ${SR2023_URL})`);
    process.exit(1);
  }
  const statusBytes = readFileSync(statusPath);
  try {
    assertSha256(statusBytes, SO_STATUS_2026_SHA256, "so-status-2026");
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  const status = JSON.parse(statusBytes.toString("utf8"));
  let left;
  let right;
  try {
    left = extractRulings(bytesA.toString("utf8"), status.entries);
    right = extractRulings(bytesB.toString("utf8"), status.entries);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  const code = writeIdenticalExtract(left, right, refsOut, queueOut, {
    generatedFrom: {
      sr2023: SR2023_SHA256,
      reviewerCopy: SR2023_REVIEWER_SHA256,
      soStatus2026: SO_STATUS_2026_SHA256,
    },
    collection: "Speakers' Rulings 2023",
    appliedEdition: {
      edition: "2023",
      inForce: "2023-09-09",
      basis: "collection_statement",
      evidence: "sr2023.txt:19-20",
    },
  });
  if (code !== 0) {
    console.error("extracts of the two input copies do not match");
    process.exit(code);
  }
}

if (process.argv[1]?.endsWith("gen-sr2023-so-refs.mjs")) main();
