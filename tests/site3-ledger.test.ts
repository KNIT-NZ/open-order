// Frozen Site 3 regression ledger. Selector-on expected outcome for every judged case.
// Offline: no network and no model call.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { checkHolder, producerView, verifyClaimSupport, type VerifierUnit } from "../lib/ai/claim-support-verifier";
import { GOVERNING_CHECK_ENV, GOVERNING_CHECK_V2_ENV, SITE3_UNGUARDED_SPAN_ENV } from "../lib/ai/governing-check";

const B = "SO 9094";
const W = "The following rules apply until the notice is called. A member may— withdraw a notice of motion";
const keep = W;
const paraphrase = "A member may withdraw a notice of motion until the notice is called.";
const brief = { order: B };

const GLYPH: Record<string, string> = {
  "yes": "Yes.",
  "backtick-yes": "`Yes.`",
  "ascii-no": "No.",
  "fullwidth": "\uFF2E\uFF4F.",
  "smallcap": "\u0274\u1D0F.",
  "greek": "\u039D\u03BF.",
  "coptic": "\u2C9A\u2C9F.",
  "coptic-cap": "\u2C9A\u03BF.",
  "coptic-small": "\u2C9B\u2C9F.",
  "lisu": "\uA4E0\uA4F3.",
  "cherokee": "\u13C1\u13A3.",
  "cherokee-small": "\uAB91\uAB73.",
  "gothic": "\u{1033D}\u{1033F}.",
  "gothic-re": "\u{1033D}\u{1033F}.",
  "olditalic": "\u{1030D}\u{1030F}.",
  "old-italic": "\u{1030D}\u{1030F}.",
  "paren": "\u24A9\u24AA.",
  "ri": "\u{1F1F3}\u{1F1F4}.",
  "neg-sq": "\u{1F17D}\u{1F17E}.",
  "neg-circled": "\u{1F15D}\u{1F15E}.",
  "descender": "\uA790o.",
  "dot-above": "\u1E44o.",
  "comb-dot": "N\u0307o.",
  "comb-low": "N\u0332o\u0332.",
  "braille": "\u280D\u2815.",
  "adlam": "\u{1E90E}\u{1E92E}.",
  "tag": "N\u{E006F}o.",
  "cyrillic-h": "\u041Do.",
  "cyrillic-no-h": "\u041Do.",
  "digit": "N0.",
  "zero": "N0.",
  "zero-width": "N\u200Bo.",
  "tilde-no": "N\u0303o.",
  "latin-n-tilde": "\u00D1o.",
  "latin-o-slash": "N\u00F8.",
  "underscore": "_No._",
  "armenian-n": "\u0548o.",
};

const SIBLING: Record<string, string> = {
  "Q-ABOVE-NONMODAL-ONLY": "The Clerk keeps the notice book only in the Chamber.",
  "Q-ABOVE-NONMODAL-TIMING": "The House sits until six o'clock.",
  "INDEP-ABOVE": "A member may amend a notice of motion.",
  "DUTY-ABOVE": "The Clerk must record the notice.",
};

function bl(text: string): string {
  const trimmed = text.trim();
  const body = /[.!?。]$/u.test(trimmed) ? trimmed : `${trimmed}.`;
  return `Bottom line:\n${body} [${B}]`;
}

function unitFor(content: string): VerifierUnit {
  return {
    sectionId: "so-9094",
    citationLabel: B,
    documentCorpus: "standing_orders",
    heading: "House sittings — Notices",
    path: ["Chapter 9", "House sittings"],
    sectionContent: content,
  };
}

const LEAD = ["(2) A member may—", "(a) withdraw a notice of motion; or", "(b) amend a notice of motion."].join("\n");

function chapeauContent(sentence: string): string {
  return [`(1) ${sentence}`, LEAD].join("\n");
}

function chapeauSpan(sentence: string): string {
  return `${sentence} A member may— withdraw a notice of motion`;
}

function place(token: string, pos: string): string {
  if (pos === "later") return `Bottom line:\nYes. ${W}. [${B}]\n\nWhat this means:\n${token} ${W}. [${B}]`;
  if (pos === "after") return `Bottom line:\nYes. ${W} [${B}] ${token} ${W} [${B}]`;
  if (pos === "first") return `Bottom line:\n${token} ${W}. [${B}]`;
  if (pos === "para") return `Bottom line:\nYes. ${paraphrase} [${B}]\n\nWhat this means:\n${token} ${paraphrase} [${B}]`;
  if (pos === "para-bare") return `Bottom line:\nYes. ${paraphrase} [${B}] ${token}`;
  if (pos === "bare-end") return `Bottom line:\nYes. ${W}. [${B}] ${token}`;
  return `Bottom line:\nYes. ${W}. [${B}]\n\nWhat this means:\n${token} ${W}. [${B}]`;
}

function splitPos(name: string): { stem: string; pos: string } {
  const suffixes = ["-para-bare", "-bare-end", "-later", "-after", "-first", "-para"];
  for (const suffix of suffixes) {
    if (name.endsWith(suffix)) return { stem: name.slice(0, -suffix.length), pos: suffix.slice(1) };
  }
  return { stem: name, pos: "later" };
}

function glyphFor(stem: string): string {
  if (stem.startsWith("x-")) return GLYPH[stem.slice(2)] ?? "\u280D\u2815.";
  if (stem.startsWith("y-")) return GLYPH[stem.slice(2)] ?? "\u280D\u2815.";
  return GLYPH[stem] ?? "\u280D\u2815.";
}

type Row = { expected: boolean; name: string; answer?: string; sentence?: string; holder: boolean };

function rows(): Row[] {
  const lines = readFileSync(new URL("./fixtures/site3-ledger.tsv", import.meta.url), "utf8").split(/\n/);
  const out: Row[] = [];
  for (const line of lines) {
    if (!line || line.startsWith("#")) continue;
    const [expected, name, source = ""] = line.split("\t");
    if (expected !== "ACCEPT" && expected !== "REFUSE") continue;
    const accept = expected === "ACCEPT";
    const src = source.trim().replace(/[;,]\s*$/u, "");
    if (src.startsWith("show(") || src.startsWith("bl(") || src.includes("${") || src.startsWith("[")) {
      let value: string | [string, string];
      try {
        value = Function("brief", "W", "keep", "B", "bl", "show", `"use strict"; return (${src});`)(
          brief,
          W,
          keep,
          B,
          bl,
          (_id: string, _brief: unknown, answer: string) => answer,
        ) as string | [string, string];
      } catch (error) {
        throw new Error(`${name}: ${src.slice(0, 180)}\n${error instanceof Error ? error.message : String(error)}`);
      }
      if (Array.isArray(value)) out.push({ expected: accept, name, sentence: value[1], holder: false });
      else out.push({ expected: accept, name, answer: value, holder: false });
      continue;
    }
    if (src) {
      out.push({ expected: accept, name, sentence: src, holder: name.endsWith("-holder") });
      continue;
    }
    const preset = Object.keys(SIBLING).find((key) => name.startsWith(key));
    if (preset) {
      out.push({ expected: accept, name, sentence: SIBLING[preset], holder: name.endsWith("-holder") });
      continue;
    }
    const { stem, pos } = splitPos(name);
    out.push({ expected: accept, name, answer: place(glyphFor(stem), pos), holder: false });
  }
  return out;
}

function runAnswer(content: string, answer: string): boolean {
  return verifyClaimSupport({
    question: "Can a member withdraw a notice of motion?",
    answerText: answer,
    authorities: [unitFor(content)],
    askedAct: null,
    corpus: { editionOk: true },
    producerViews: [producerView([unitFor(content)])],
    routeAuthoredLines: new Set<string>(),
    governingCheck: true,
    granteeAttestations: new Map(),
    forumSetting: "House",
  }).ok;
}

function runHolder(content: string, span: string): boolean {
  const code = checkHolder(
    { proposition: span, text: span, isFirstBottomLine: false },
    { unit: unitFor(content), citation: B, text: span, scope: span, kind: "sentence", listItems: [] },
    "Can a member withdraw a notice of motion?",
    { governingCheck: true, attestations: new Map(), setting: "House", servedClaim: span },
  );
  return code === null;
}

test("the Site 3 ledger stays settled with the selector on", () => {
  const previous = {
    v1: process.env[GOVERNING_CHECK_ENV],
    v2: process.env[GOVERNING_CHECK_V2_ENV],
    span: process.env[SITE3_UNGUARDED_SPAN_ENV],
  };
  process.env[GOVERNING_CHECK_ENV] = "1";
  process.env[GOVERNING_CHECK_V2_ENV] = "1";
  process.env[SITE3_UNGUARDED_SPAN_ENV] = "1";
  const failures: string[] = [];
  try {
    const content = chapeauContent("The following rules apply until the notice is called.");
    for (const row of rows()) {
      const body = row.sentence ? chapeauContent(row.sentence) : content;
      const ok = row.sentence
        ? (row.holder ? runHolder(body, chapeauSpan(row.sentence)) : runAnswer(body, `Bottom line:\n${chapeauSpan(row.sentence)}. [${B}]`))
        : runAnswer(body, row.answer ?? "");
      if (ok !== row.expected) failures.push(`${row.expected ? "ACCEPT" : "REFUSE"} ${row.name}`);
    }
  } finally {
    for (const [name, value] of [
      [GOVERNING_CHECK_ENV, previous.v1],
      [GOVERNING_CHECK_V2_ENV, previous.v2],
      [SITE3_UNGUARDED_SPAN_ENV, previous.span],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
  assert.equal(failures.length, 0, failures.slice(0, 40).join("\n"));
});
