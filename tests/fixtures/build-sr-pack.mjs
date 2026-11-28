// Offline build of tests/fixtures/sr-pack.json from the vendored Speakers' Rulings 2023 PDF.
// The PDF is fetched once. This script does not use the network.
// Ruling boundaries follow the pdftotext -layout line shape: a ruling starts at
// column 0 with N/N, topic headings are the printed "(SOs …)" lines, and page
// furniture is dropped. Text is the printed wording, with wrapped lines joined.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const sourceRecordPath = resolve(here, "sr-source/SOURCE.json");
const pdfPath = resolve(here, "sr-source/speakers-rulings-2023.pdf");
const textPath = resolve(here, "sr-source/speakers-rulings-2023.txt");
const packPath = resolve(here, "sr-pack.json");
const manifestPath = resolve(here, "SR-PACK-MANIFEST.sha256");

const PDF_URL = "https://www3.parliament.nz/media/10672/speakers-rulings-2023.pdf";

const rulingStart = /^(\d{1,3}\/\d{1,2})\s+(\S.*)$/;
const topicHeading = /^([A-Z][A-Z0-9 ,’'’:.\-–—]+)\s+\((SOs?\s+[^)]+)\)\s*$/;
const chapterLine = /^CHAPTER\s+(\d+)$/;

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function cleanLine(input) {
  return input.replace(/\s+/g, " ").trim();
}

function isCitationStart(text) {
  const head = text.slice(0, 48);
  return /\d{4},\s*Vol\./.test(head)
    || /^(?:\(\d+\)\s+)?(?:Report of |Question of privilege |Final report |Ibid\b)/.test(text);
}

function isPageNumber(line) {
  const indent = line.length - line.trimStart().length;
  const text = line.trim();
  return indent >= 20 && (/^\d+$/.test(text) || /^[ivxlcdm]+$/i.test(text));
}

function isFurniture(line) {
  const body = line.trimStart();
  if (!body.trim()) return true;
  if (isPageNumber(line)) return true;
  return /\s{10,}/.test(body);
}

function loadPinnedSources() {
  const recordBytes = readFileSync(sourceRecordPath);
  const record = JSON.parse(recordBytes.toString("utf8"));
  const pdf = readFileSync(pdfPath);
  const textBytes = readFileSync(textPath);
  const pdfSha = sha256(pdf);
  const textSha = sha256(textBytes);
  if (record.url !== PDF_URL) throw new Error("Source record URL is not the official PDF");
  if (record.pdfSha256 !== pdfSha) throw new Error(`PDF sha256 ${pdfSha} does not match SOURCE.json`);
  if (record.textSha256 !== textSha) throw new Error(`Text sha256 ${textSha} does not match SOURCE.json`);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(record.fetchedAt)) {
    throw new Error("fetchedAt is not a pinned UTC timestamp");
  }
  return { record, text: textBytes.toString("utf8"), pdfSha, textSha };
}

function extractRulings(text) {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.replace(/\f/g, "").trim() === "CHAPTER 1");
  const indexAt = lines.findIndex((line, index) => index > start && line.replace(/\f/g, "") === "INDEX");
  if (start < 0 || indexAt < 0) throw new Error("Could not find the rulings body");

  const rulings = [];
  const hyphenBreaks = [];
  let chapter = null;
  let chapterTitle = null;
  let collectingTitle = false;
  let topic = null;
  let topicSpec = null;
  let plainHeading = null;
  let current = null;

  function pathFor(label) {
    return dedupe([
      chapter ? `Chapter ${chapter}` : null,
      chapterTitle,
      topic,
      plainHeading,
      label,
    ]);
  }

  function flush() {
    if (!current) return;
    const assembled = assemble(current.lines, current.label, hyphenBreaks);
    const label = `SR ${current.label}`;
    const path = pathFor(label);
    rulings.push({
      label,
      number: current.label,
      chapter,
      chapterTitle,
      topic,
      topicSpec,
      plainHeadings: plainHeading ? [plainHeading] : [],
      heading: plainHeading ?? topic ?? chapterTitle,
      path,
      ...assembled,
    });
    current = null;
  }

  for (let index = start; index < indexAt; index += 1) {
    const line = lines[index].replace(/\f/g, "");
    const trimmed = line.trim();
    if (!trimmed) {
      if (collectingTitle) collectingTitle = false;
      continue;
    }
    if (isFurniture(line)) continue;

    const chapterMatch = trimmed.match(chapterLine);
    if (chapterMatch) {
      flush();
      chapter = chapterMatch[1];
      chapterTitle = "";
      collectingTitle = true;
      topic = null;
      topicSpec = null;
      plainHeading = null;
      continue;
    }
    if (collectingTitle) {
      chapterTitle = cleanLine(`${chapterTitle} ${trimmed}`);
      continue;
    }
    if (chapterTitle && trimmed === chapterTitle) continue;

    const topicMatch = trimmed.match(topicHeading);
    if (topicMatch) {
      flush();
      topic = trimmed;
      topicSpec = topicMatch[2];
      plainHeading = null;
      continue;
    }

    const rulingMatch = line.match(rulingStart);
    if (rulingMatch) {
      flush();
      current = { label: rulingMatch[1], lines: [rulingMatch[2]] };
      continue;
    }

    // Body lines are indented. A column-0 line is the next heading.
    if (current && /^\S/.test(line)) flush();

    if (current) {
      current.lines.push(line);
      continue;
    }

    plainHeading = trimmed;
  }
  flush();
  return { rulings, hyphenBreaks };
}

function assemble(rawLines, label, hyphenBreaks) {
  const body = [];
  const notes = [];
  let mode = "body";
  let noteIndent = 0;

  function pushNote(kind, text) {
    notes.push({ kind, text });
    mode = kind;
  }

  for (const raw of rawLines) {
    const indent = raw.length - raw.trimStart().length;
    const text = cleanLine(raw);
    if (!text) continue;
    if (/^See also\b/.test(text)) {
      noteIndent = indent;
      pushNote("see", text);
      continue;
    }
    if (isCitationStart(text)) {
      noteIndent = indent;
      pushNote("precedent", text);
      continue;
    }
    if ((mode === "precedent" || mode === "see") && indent + 2 >= noteIndent && indent >= 14) {
      const note = notes[notes.length - 1];
      note.text = `${note.text} ${text}`;
      continue;
    }
    mode = "body";
    if (body.length > 0 && /[A-Za-z]-$/.test(body[body.length - 1])) {
      const broken = body[body.length - 1];
      body[body.length - 1] = `${broken}${text}`;
      hyphenBreaks.push({ ruling: `SR ${label}`, join: `${broken.slice(-24)} / ${text.slice(0, 24)}` });
      continue;
    }
    body.push(text);
  }

  const precedents = notes.filter((note) => note.kind === "precedent").map((note) => note.text);
  const seeAlso = notes.filter((note) => note.kind === "see").map((note) => note.text);
  const parts = [];
  if (body.length) parts.push(body.join(" "));
  if (notes.length) parts.push(notes.map((note) => note.text).join("\n"));
  return { content: parts.join("\n\n"), precedents, seeAlso };
}

function dedupe(parts) {
  const output = [];
  for (const part of parts) {
    const cleaned = cleanLine(part ?? "");
    if (!cleaned) continue;
    if (output[output.length - 1] === cleaned) continue;
    output.push(cleaned);
  }
  return output;
}

function isCitationLine(line) {
  const text = cleanLine(line);
  return /^\(?\d+\)?\s{0,4}\d{4},\s*Vol\./.test(text)
    || /^\d{4},\s*Vol\./.test(text)
    || /^Report of /.test(text)
    || /^Question of privilege /.test(text)
    || /^Final report of /.test(text);
}

function isRulingStart(line) {
  return /^\d+\/\d+\b/.test(cleanLine(line));
}

function isStandingOrderStart(line) {
  return /^\d+[A-Z]*\s+\S/.test(cleanLine(line));
}

function looksLikePlainHeading(input) {
  const text = cleanLine(input);
  if (!text || isCitationLine(text) || isRulingStart(text) || isStandingOrderStart(text)) return false;
  if (text.length > 100) return false;
  return /^[A-Z][A-Za-z’'()[\]\-,:;&/ ]+$/.test(text);
}

function looksLikeAllCapsHeading(input) {
  const text = cleanLine(input);
  if (!text || isCitationLine(text) || isRulingStart(text) || isStandingOrderStart(text)) return false;
  if (text.length > 120) return false;
  return /^[A-Z][A-Z0-9 '"’()\-,:;&/]+$/.test(text);
}

function startsSemanticUnit(line) {
  if (!line) return false;
  return isRulingStart(line)
    || isStandingOrderStart(line)
    || /^\(\d+[A-Z]?\)\s+\S/.test(line)
    || /^\([a-z]\)\s+\S/.test(line)
    || /^\(([ivxlcdm]+)\)\s+\S/i.test(line)
    || /^•\s+\S/.test(line)
    || looksLikeAllCapsHeading(line)
    || looksLikePlainHeading(line);
}

function chunkSectionText(text) {
  const targetChars = 1200;
  const maxChars = 1800;
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (!normalized) return [];
  const blocks = [];
  let currentLines = [];
  const pushBlock = () => {
    const block = currentLines.map(cleanLine).filter(Boolean).join(" ");
    if (block) blocks.push(block);
    currentLines = [];
  };
  for (const rawLine of normalized.split("\n")) {
    const line = cleanLine(rawLine);
    if (!line) {
      if (currentLines.length) pushBlock();
      continue;
    }
    if (currentLines.length && startsSemanticUnit(line)) pushBlock();
    currentLines.push(line);
  }
  if (currentLines.length) pushBlock();

  const findCut = (value) => {
    const semantic = /\s(?=(\(\d+[A-Z]?\)|\([a-z]\)|\([ivxlcdm]+\)|•))/gi;
    let match;
    let bestSemantic = -1;
    while ((match = semantic.exec(value)) !== null) {
      if (match.index <= maxChars) bestSemantic = match.index;
      else break;
    }
    if (bestSemantic >= Math.floor(maxChars * 0.55)) return bestSemantic;
    const punctuation = [". ", "; ", ": "].map((mark) => value.lastIndexOf(mark, maxChars)).filter((index) => index >= 0);
    if (punctuation.length) {
      const best = Math.max(...punctuation) + 1;
      if (best >= Math.floor(maxChars * 0.55)) return best;
    }
    const lastSpace = value.lastIndexOf(" ", maxChars);
    if (lastSpace >= Math.floor(maxChars * 0.55)) return lastSpace;
    return maxChars;
  };
  const splitOversized = (block) => {
    const parts = [];
    let remaining = cleanLine(block);
    while (remaining.length > maxChars) {
      const cut = findCut(remaining);
      const part = cleanLine(remaining.slice(0, cut));
      if (part) parts.push(part);
      remaining = cleanLine(remaining.slice(cut));
    }
    if (remaining) parts.push(remaining);
    return parts;
  };
  const normalizedBlocks = blocks.flatMap((block) => (block.length <= maxChars ? [block] : splitOversized(block)));
  const chunks = [];
  let current = "";
  const flush = () => {
    const content = cleanLine(current);
    if (!content) return;
    chunks.push({ chunkIndex: chunks.length, content, tokenCountEst: Math.ceil(content.length / 4) });
    current = "";
  };
  for (const block of normalizedBlocks) {
    const candidate = current ? `${current}\n\n${block}` : block;
    if (candidate.length <= targetChars) {
      current = candidate;
      continue;
    }
    if (current) flush();
    current = block;
  }
  if (current) flush();
  return chunks;
}

function buildPack() {
  const { record, text, pdfSha, textSha } = loadPinnedSources();
  const { rulings, hyphenBreaks } = extractRulings(text);
  if (rulings.length < 1000) throw new Error(`Only ${rulings.length} rulings were parsed`);
  const seen = new Set();
  for (const ruling of rulings) {
    if (seen.has(ruling.number)) throw new Error(`Duplicate ruling ${ruling.number}`);
    seen.add(ruling.number);
    if (!ruling.content.trim()) throw new Error(`Empty ruling ${ruling.label}`);
  }

  const sections = rulings.map((ruling, index) => {
    const draftChunks = chunkSectionText(ruling.content);
    const contentSha256 = sha256(Buffer.from(ruling.content, "utf8"));
    return {
      section_key: `sr-${ruling.number.replace("/", "-")}`,
      section_type: "ruling",
      citation_label: ruling.label,
      ordinal: index + 1,
      path: ruling.path,
      source_locator: ruling.path.join(" / "),
      source_url: PDF_URL,
      source_anchor: ruling.number,
      heading: ruling.heading,
      content: ruling.content,
      content_markdown: ruling.content,
      metadata: {
        edition: "2023",
        rulingNumber: ruling.number,
        chapter: ruling.chapter,
        chapterTitle: ruling.chapterTitle,
        topicHeading: ruling.topic,
        headingSoSpec: ruling.topicSpec,
        plainHeadings: ruling.plainHeadings,
        precedents: ruling.precedents,
        seeAlso: ruling.seeAlso,
        contentSha256,
        sourcePdfSha256: pdfSha,
        textSource: "pdftotext-layout",
      },
      draftChunks,
    };
  });

  const chunkCount = sections.reduce((sum, section) => sum + section.draftChunks.length, 0);
  return {
    status: "FIXTURE_ONLY",
    edition: "2023",
    officialEffectiveDate: "2023-09-09",
    sourceUrl: PDF_URL,
    sourceSha256: pdfSha,
    textSha256: textSha,
    fetchedAt: record.fetchedAt,
    textTool: record.textTool,
    poppler: record.poppler,
    sourceManifest: [
      {
        id: "speakers-rulings-2023-pdf",
        url: PDF_URL,
        contentSha256: pdfSha,
        fetchedAt: record.fetchedAt,
      },
    ],
    rulingCount: sections.length,
    chunkCount,
    knownIssues: [
      {
        kind: "page_furniture_omitted",
        detail: "Running headers, page numbers, and the index are not ruling text and are omitted. The omission is recorded here and the wording is not rewritten.",
      },
      {
        kind: "line_break_hyphen_retained",
        detail: "A hyphen at a PDF line break is kept and the next line is joined with no added space. Soft hyphens therefore remain visible; they are not corrected to a dictionary form.",
        joins: hyphenBreaks,
      },
    ],
    sections,
  };
}

function serialise(pack) {
  return `${JSON.stringify(pack, null, 2)}\n`;
}

function manifestBody(packBytes) {
  const files = [
    ["tests/fixtures/sr-source/SOURCE.json", readFileSync(sourceRecordPath)],
    ["tests/fixtures/sr-source/speakers-rulings-2023.pdf", readFileSync(pdfPath)],
    ["tests/fixtures/sr-source/speakers-rulings-2023.txt", readFileSync(textPath)],
    ["tests/fixtures/build-sr-pack.mjs", readFileSync(fileURLToPath(import.meta.url))],
    ["tests/fixtures/sr-pack.json", packBytes],
  ];
  return `${files.map(([name, bytes]) => `${sha256(bytes)}  ${name}`).join("\n")}\n`;
}

function main() {
  const check = process.argv.includes("--check");
  const pack = serialise(buildPack());
  const manifest = manifestBody(Buffer.from(pack, "utf8"));
  if (check) {
    const existingPack = readFileSync(packPath, "utf8");
    const existingManifest = readFileSync(manifestPath, "utf8");
    if (existingPack !== pack) {
      process.stderr.write("sr-pack.json is not a byte-identical rebuild\n");
      process.exit(1);
    }
    if (existingManifest !== manifest) {
      process.stderr.write("SR-PACK-MANIFEST.sha256 is not a byte-identical rebuild\n");
      process.exit(1);
    }
    return;
  }
  writeFileSync(packPath, pack);
  writeFileSync(manifestPath, manifest);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

export { buildPack, serialise };
