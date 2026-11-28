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
const recordPath = resolve(here, "SR-PACK-RECORD.json");
const manifestPath = resolve(here, "SR-PACK-MANIFEST.sha256");

const PDF_URL = "https://www3.parliament.nz/media/10672/speakers-rulings-2023.pdf";

const rulingStart = /^(\d{1,3}\/\d{1,2})\s+(\S.*)$/;
const chapterLine = /^CHAPTER\s+(\d+)$/;

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function cleanLine(input) {
  return input.replace(/\s+/g, " ").trim();
}

function normKey(value) {
  return value.replace(/[’‘]/g, "'").replace(/[–—]/g, "-").replace(/\s+/g, " ").trim().toLowerCase();
}

function isCitationStart(text) {
  const head = text.slice(0, 80);
  return /\d{4},\s*Vol\./.test(head)
    || /^(?:\(\d+\)\s+)?(?:Report of |Question of privilege |Final report |Ibid\b|Special report |Standing Orders Committee\b|Petitions Committee\b|Ruling of Speaker |Review of Standing Orders\b)/.test(text);
}

/** A running header is the chapter number and title on one line, in either order. */
function isRunningHeader(raw) {
  const collapsed = cleanLine(raw.replace(/\f/g, ""));
  if (/^CHAPTER\s+\d+\s+\S/.test(collapsed)) return true;
  return /\bCHAPTER\s+\d+$/.test(collapsed) && collapsed.length > "CHAPTER 10".length;
}

function isPageNumber(line) {
  const indent = line.length - line.trimStart().length;
  const text = line.trim();
  return indent >= 20 && (/^\d+$/.test(text) || /^[ivxlcdm]+$/i.test(text));
}

function isFurniture(line) {
  const stripped = line.replace(/\f/g, "");
  const body = stripped.trimStart();
  if (!body.trim()) return true;
  if (isRunningHeader(stripped)) return true;
  if (isPageNumber(stripped)) return true;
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

function tocLevel(indent) {
  if (indent <= 0) return 0;
  if (indent <= 6) return 1;
  return 2;
}

function stripTocText(raw) {
  return cleanLine(raw).replace(/\.{2,}\s*\d*\s*$/g, "").replace(/\.+\s*$/g, "").trim();
}

function parseToc(lines, bodyStart) {
  const tocStart = lines.findIndex((line) => line.replace(/\f/g, "").trim() === "CONTENTS");
  const flat = [];
  let chapter = null;
  const stack = [];
  for (let i = tocStart + 1; i < bodyStart; i += 1) {
    let raw = lines[i].replace(/\f/g, "");
    const trimmed = raw.trim();
    if (!trimmed || trimmed === "CONTENTS" || /^SPEAKERS['’] RULINGS$/.test(trimmed)) continue;
    if (/^[ivxlcdm]+$/i.test(trimmed)) continue;
    if (/^INDEX\b/.test(trimmed)) break;
    const indent = raw.length - raw.trimStart().length;
    if (!/\.{3,}/.test(raw)) {
      let j = i + 1;
      while (j < bodyStart && !lines[j].replace(/\f/g, "").trim()) j += 1;
      if (j < bodyStart) {
        const next = lines[j].replace(/\f/g, "");
        const nextTrim = next.trim();
        if (nextTrim && !/^CHAPTER\s+\d+:/i.test(nextTrim) && !/^INDEX\b/.test(nextTrim)) {
          raw = `${raw.trimEnd()} ${nextTrim}`;
          i = j;
        }
      }
    }
    const text = stripTocText(raw);
    if (!text || /^INDEX\b/.test(text)) continue;
    const chapterMatch = text.match(/^CHAPTER\s+(\d+):\s*(.+)$/i);
    if (chapterMatch) {
      chapter = chapterMatch[1];
      stack.length = 0;
      continue;
    }
    if (!chapter) continue;
    const level = tocLevel(indent);
    while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
    const node = {
      chapter,
      level,
      text,
      bodyText: null,
      parent: stack[stack.length - 1] ?? null,
    };
    stack.push(node);
    flat.push(node);
  }
  return flat;
}

function ancestorChain(node) {
  const nodes = [];
  let current = node;
  while (current) {
    nodes.unshift(current);
    current = current.parent;
  }
  return nodes;
}

function isSoTopic(text) {
  return /\(SOs?\s/i.test(text);
}

function parenBalance(text) {
  return (text.match(/\(/g) ?? []).length - (text.match(/\)/g) ?? []).length;
}

function findForward(nodes, cursor, text) {
  const key = normKey(text);
  for (let i = cursor + 1; i < nodes.length; i += 1) {
    if (normKey(nodes[i].text) === key) return i;
  }
  return -1;
}

function splitHeadingBlock(rawLines, chapterNodes, cursor) {
  const texts = rawLines.map((line) => line.trim()).filter(Boolean);
  const matched = [];
  let note = null;
  let i = 0;
  let searchFrom = cursor;
  while (i < texts.length) {
    // A '(SOs …)' line is the heading's standing-order spec, not an editorial note.
    if (texts[i].startsWith("(") && !/^\(SOs?\s/i.test(texts[i])) {
      const parts = [texts[i]];
      i += 1;
      while (i < texts.length && parenBalance(parts.join(" ")) > 0) {
        parts.push(texts[i]);
        i += 1;
      }
      note = cleanLine(parts.join(" "));
      continue;
    }
    let chosen = null;
    const maxN = Math.min(3, texts.length - i);
    for (let n = maxN; n >= 1; n -= 1) {
      const slice = texts.slice(i, i + n);
      if (slice.some((part) => part.startsWith("("))) continue;
      const joined = cleanLine(slice.join(" "));
      const found = findForward(chapterNodes, searchFrom, joined);
      if (found >= 0) {
        chosen = { n, joined, index: found };
        break;
      }
    }
    if (chosen) {
      chapterNodes[chosen.index].bodyText = chosen.joined;
      matched.push(chosen);
      searchFrom = chosen.index;
      i += chosen.n;
      continue;
    }
    matched.push({ n: 1, joined: texts[i], index: -1 });
    i += 1;
  }
  return { matched, note, cursor: searchFrom };
}

function extractRulings(text) {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.replace(/\f/g, "").trim() === "CHAPTER 1");
  const indexAt = lines.findIndex((line, index) => index > start && line.replace(/\f/g, "").trim() === "INDEX");
  if (start < 0 || indexAt < 0) throw new Error("Could not find the rulings body");
  const toc = parseToc(lines, start);

  const rulings = [];
  const hyphenBreaks = [];
  const emDashBreaks = [];
  let chapter = null;
  let chapterTitle = null;
  let collectingTitle = false;
  let chapterNodes = [];
  let tocCursor = -1;
  let leaf = null;
  let editorialNote = null;
  let current = null;

  function activateChapter(number) {
    chapter = number;
    chapterTitle = "";
    collectingTitle = true;
    chapterNodes = toc.filter((node) => node.chapter === number);
    tocCursor = -1;
    leaf = null;
    editorialNote = null;
  }

  function applyHeadingBlock(rawLines) {
    const split = splitHeadingBlock(rawLines, chapterNodes, tocCursor);
    tocCursor = split.cursor;
    if (split.matched.length) {
      const last = split.matched[split.matched.length - 1];
      if (last.index >= 0) leaf = chapterNodes[last.index];
      else leaf = { text: last.joined, bodyText: last.joined, parent: leaf };
      editorialNote = split.note;
    } else if (split.note) {
      editorialNote = split.note;
    }
  }

  function headingState() {
    const nodes = leaf ? ancestorChain(leaf) : [];
    const displays = nodes.map((node) => node.bodyText || node.text);
    const topicNode = [...nodes].reverse().find((node) => isSoTopic(node.bodyText || node.text));
    const topic = topicNode ? (topicNode.bodyText || topicNode.text) : null;
    const topicSpec = topic?.match(/\(SOs?\s+[^)]+\)/i)?.[0]?.slice(1, -1) ?? null;
    const plainNodes = nodes.filter((node) => !isSoTopic(node.bodyText || node.text));
    const plainHeadings = plainNodes.map((node) => node.bodyText || node.text);
    return {
      topic,
      topicSpec,
      plainHeadings,
      heading: plainHeadings[plainHeadings.length - 1] ?? topic ?? chapterTitle,
      displays,
    };
  }

  function flush() {
    if (!current) return;
    const assembled = assemble(current.lines, current.label, hyphenBreaks, emDashBreaks);
    const label = `SR ${current.label}`;
    const state = headingState();
    rulings.push({
      label,
      number: current.label,
      chapter,
      chapterTitle,
      topic: state.topic,
      topicSpec: state.topicSpec,
      plainHeadings: state.plainHeadings,
      heading: state.heading,
      editorialNote,
      path: dedupe([
        chapter ? `Chapter ${chapter}` : null,
        chapterTitle,
        ...state.displays,
        label,
      ]),
      ...assembled,
    });
    current = null;
  }

  let headingBuffer = [];
  function flushHeadings() {
    if (!headingBuffer.length) return;
    applyHeadingBlock(headingBuffer);
    headingBuffer = [];
  }

  for (let index = start; index < indexAt; index += 1) {
    const line = lines[index].replace(/\f/g, "");
    const trimmed = line.trim();
    if (!trimmed) {
      if (collectingTitle) collectingTitle = false;
      flushHeadings();
      continue;
    }
    if (trimmed === "INDEX") break;
    if (isFurniture(line)) continue;

    const chapterMatch = trimmed.match(chapterLine);
    if (chapterMatch) {
      flush();
      flushHeadings();
      activateChapter(chapterMatch[1]);
      continue;
    }
    if (collectingTitle) {
      chapterTitle = cleanLine(`${chapterTitle} ${trimmed}`);
      continue;
    }
    if (chapterTitle && trimmed === chapterTitle) continue;

    const rulingMatch = line.match(rulingStart);
    if (rulingMatch) {
      flushHeadings();
      flush();
      current = { label: rulingMatch[1], lines: [rulingMatch[2]] };
      continue;
    }

    if (current && /^\S/.test(line)) {
      flush();
      headingBuffer.push(line);
      continue;
    }
    if (current) {
      current.lines.push(line);
      continue;
    }
    if (/^\S/.test(line)) headingBuffer.push(line);
  }
  flushHeadings();
  flush();
  return { rulings, hyphenBreaks, emDashBreaks };
}

function assemble(rawLines, label, hyphenBreaks, emDashBreaks) {
  const body = [];
  const notes = [];
  let mode = "body";
  let noteIndent = 0;

  function pushNote(kind, text) {
    notes.push({ kind, text });
    mode = kind;
  }

  function joinBodyPiece(text) {
    if (body.length > 0 && /[A-Za-z]-$/.test(body[body.length - 1])) {
      const broken = body[body.length - 1];
      body[body.length - 1] = `${broken}${text}`;
      hyphenBreaks.push({ ruling: `SR ${label}`, join: `${broken.slice(-24)} / ${text.slice(0, 24)}` });
      return;
    }
    if (body.length > 0 && /—$/.test(body[body.length - 1])) {
      const broken = body[body.length - 1];
      body[body.length - 1] = `${broken}${text}`;
      emDashBreaks.push({ ruling: `SR ${label}`, join: `${broken.slice(-24)} / ${text.slice(0, 24)}` });
      return;
    }
    body.push(text);
  }

  for (const raw of rawLines) {
    const indent = raw.length - raw.trimStart().length;
    const text = cleanLine(raw);
    if (!text || text === "INDEX") continue;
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
    joinBodyPiece(text);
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
  const { rulings, hyphenBreaks, emDashBreaks } = extractRulings(text);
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
        ...(ruling.editorialNote ? { editorialNote: ruling.editorialNote } : {}),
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
        detail: "Running headers, page numbers, and the index are not ruling text and are omitted. A running header is recognised by the strings CHAPTER n plus the chapter title, in either order, including the chapter-10 header whose gap is only eight spaces. The index stop is the first line whose trimmed text is INDEX, including an indented first index page.",
      },
      {
        kind: "line_break_hyphen_retained",
        detail: "A hyphen at a PDF line break is kept and the next line is joined with no added space. Soft hyphens therefore remain visible; they are not corrected to a dictionary form.",
        joins: hyphenBreaks,
      },
      {
        kind: "em_dash_line_break_closed",
        detail: "An em dash at the end of a PDF line is joined to the next line with no added space, so the print reads publisher—especially rather than publisher— especially.",
        joins: emDashBreaks,
      },
      {
        kind: "editorial_note",
        detail: "The column-0 note under Examples, “(Until 1979 the Speaker was required to determine whether a prima facie breach of privilege had been made out.)”, is metadata.editorialNote. Examples stays the heading. The note is not ruling text. A column-0 “(SOs …)” line, including chapter 9 “(SOs Appendix B)”, is a heading standing-order spec, not an editorial note.",
      },
      {
        kind: "pdftotext_pin",
        detail: "The vendored text sha is the pdftotext -layout output of poppler 24.02.0. That pin is the one recorded by the extractor on branch v1-blocker-b2 (scripts/gen-sr2023-so-refs.mjs), not on main. poppler 25.03.0 differs in the CONTENTS dot leaders only (about lines 68–411). The ruling body and the index are byte-identical between those versions.",
      },
    ],
    sections,
  };
}

function serialise(pack) {
  return `${JSON.stringify(pack, null, 2)}\n`;
}

function recordBody(pack) {
  const pin = pack.knownIssues.find((issue) => issue.kind === "pdftotext_pin");
  return `${JSON.stringify({
    edition: pack.edition,
    rulingCount: pack.rulingCount,
    chunkCount: pack.chunkCount,
    sourceUrl: pack.sourceUrl,
    sourceSha256: pack.sourceSha256,
    textSha256: pack.textSha256,
    fetchedAt: pack.fetchedAt,
    pdftotext: pack.textTool,
    poppler: pack.poppler,
    textPin: pin?.detail ?? "",
  }, null, 2)}\n`;
}

function manifestBody(packBytes, recordBytes) {
  const files = [
    ["tests/fixtures/sr-source/SOURCE.json", readFileSync(sourceRecordPath)],
    ["tests/fixtures/sr-source/speakers-rulings-2023.pdf", readFileSync(pdfPath)],
    ["tests/fixtures/sr-source/speakers-rulings-2023.txt", readFileSync(textPath)],
    ["tests/fixtures/build-sr-pack.mjs", readFileSync(fileURLToPath(import.meta.url))],
    ["tests/fixtures/sr-pack.json", packBytes],
    ["tests/fixtures/SR-PACK-RECORD.json", recordBytes],
  ];
  return `${files.map(([name, bytes]) => `${sha256(bytes)}  ${name}`).join("\n")}\n`;
}

function main() {
  const check = process.argv.includes("--check");
  const packObject = buildPack();
  const pack = serialise(packObject);
  const record = recordBody(packObject);
  const manifest = manifestBody(Buffer.from(pack, "utf8"), Buffer.from(record, "utf8"));
  if (check) {
    const existingPack = readFileSync(packPath, "utf8");
    const existingRecord = readFileSync(recordPath, "utf8");
    const existingManifest = readFileSync(manifestPath, "utf8");
    if (existingPack !== pack) {
      process.stderr.write("sr-pack.json is not a byte-identical rebuild\n");
      process.exit(1);
    }
    if (existingRecord !== record) {
      process.stderr.write("SR-PACK-RECORD.json is not a byte-identical rebuild\n");
      process.exit(1);
    }
    if (existingManifest !== manifest) {
      process.stderr.write("SR-PACK-MANIFEST.sha256 is not a byte-identical rebuild\n");
      process.exit(1);
    }
    return;
  }
  writeFileSync(packPath, pack);
  writeFileSync(recordPath, record);
  writeFileSync(manifestPath, manifest);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

export { buildPack, serialise };
