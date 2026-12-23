/**
 * Witness-citation guards.
 *
 * Emitter-side checks only. The parser in grammar.ts stays liberal: anything it accepts but
 * the emission grammar (EG) rejects is an emitter failure, never a parser change.
 * The guard functions (checkWitnessCite, checkWitnessRendering, srEmitLabel) are not wired
 * into the answer route, so they change no text an MP sees. citeParentLabels is used: it feeds
 * the claim-appeal prompt source list (lib/ai/prompts.ts).
 * Every guard name below is the fixture guard id it implements.
 */
import { A4_QUALIFIERS, ACT_QUALIFICATION, citationLabelToCpk, isRevokedCitation } from "@/lib/citations/grammar";

export type WitnessType = "duty" | "practice" | "permission" | "limitation";

/**
 * Emission switches that change what an emitter may show. Each is a decision on user-visible
 * citation shape, so each is switched on only in the visible-shape commit.
 */
export const EMISSION_SHAPE_SWITCHES: Readonly<Record<
  "srCue" | "paragraphPin" | "perItemList" | "noYear" | "noAmpersand" | "clauseLevelAppendix",
  boolean
>> = Object.freeze({
  srCue: true, // G-SR-CUE, a Speaker's ruling is emitted as [SR n/m]
  paragraphPin: true, // G-W-PIN, paragraph level where the unit has numbered paragraphs
  perItemList: true, // G-LIST-PER-ITEM, one list item per bracket
  noYear: true, // G-NO-YEAR-EMIT, no edition year inside a witness cite
  noAmpersand: true, // G-NO-AMP, "and" not "&" in emission ("&" stays parser-valid)
  clauseLevelAppendix: true, // G-APP-WHOLE, appendix witness cites at clause level
});

export type WitnessUnit = {
  /** Unit CPK, e.g. "SO 104", "APP D cl 1", "APP A note". */
  cpk: string;
  /** Pack section_key, verbatim: "so-104", "appendix-d-cl-1", "appendix-a-table-1-row-1". */
  key: string;
  /** Structural nodes from buildProvisionTree, e.g. "SO 104(1)". */
  nodes: readonly string[];
  heading: string | null;
  content: string;
};

export type WitnessCorpus = {
  unit(cpk: string): WitnessUnit | null;
  /** Exact pack section_key lookup. Keys are never case-folded or otherwise normalised. */
  unitByKey(key: string): WitnessUnit | null;
  /** cpk "R n/m". */
  srExists(cpk: string): boolean;
};

export type WitnessCiteUnit = { label: string; cpk: string; key: string; rangeEnd?: boolean };

/**
 * Grounding options. groundKey replaces the derived key at grounding only (the fixture
 * runner passes a row key_under_test here); the emitted unit keys are unchanged.
 */
export type WitnessGroundOptions = {
  groundKey?: string | null;
  /** Quantity-fraction and open-tail labels. Off unless the caller passes exactly true. */
  extendedCitationChecks?: boolean;
};

/**
 * The one key derivation: the key of a canonical unit CPK, or null when the
 * CPK has no pack key form. Appendix A and E rows take the pack key verbatim
 * ("appendix-a-table-N-row-R", "appendix-e-part-N-row-R"); there is no "app-" alias.
 */
export function witnessUnitKey(unitCpk: string): string | null {
  let match: RegExpExecArray | null;
  if ((match = /^SO ([1-9]\d*[A-Z]{0,2})$/.exec(unitCpk))) return `so-${match[1].toLowerCase()}`;
  if ((match = /^R ([1-9]\d*\/[1-9]\d*)$/.exec(unitCpk))) return match[1];
  if ((match = /^APP ([A-F]) cl ([1-9]\d*[A-Z]{0,2})$/.exec(unitCpk))) return `appendix-${match[1].toLowerCase()}-cl-${match[2].toLowerCase()}`;
  if (unitCpk === "APP A note") return "appendix-a-note";
  if ((match = /^APP (A table|E part) ([1-9]\d*) row ([1-9]\d*)$/.exec(unitCpk))) {
    const [letter, kind] = match[1].split(" ");
    return `appendix-${letter.toLowerCase()}-${kind}-${match[2]}-row-${match[3]}`;
  }
  return null;
}

export type WitnessCiteParse = {
  kind: "so" | "sr" | "app" | null;
  unitCpk: string | null;
  units: WitnessCiteUnit[];
  join: "single" | "list" | "range";
  guards: string[];
};

const NUMBER_WORDS = /\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)(?:-[a-z]+)?\b/i;
const LONG_PREFIX = /\bS\.\s*O\.|\bstanding\s+orders?\b|\bspeakers?['\u2019]?\s*rulings?\b|\bspeaker['\u2019]s\s+rulings?\b/i;
const PIN_SOURCE = String.raw`\((?:[1-9]\d{0,2}[A-Za-z]?|[A-Za-z]{1,2}|[ivxl]{1,5})\)`;
const PIN_SEQ = new RegExp(`^(?:${PIN_SOURCE})+`);

function uniq(values: string[]): string[] {
  return [...new Set(values)];
}

function readPins(text: string): { pins: string[]; length: number } | null {
  const match = PIN_SEQ.exec(text);
  if (!match) return null;
  return { pins: [...match[0].matchAll(/\(([^)]+)\)/g)].map((pin) => pin[1]), length: match[0].length };
}

function pinCaseFault(pins: string[]): boolean {
  return pins.some((pin) => /^[A-Z]{1,2}$/.test(pin) && !/^[IVXL]+$/.test(pin));
}

type PinTail = { seqs: string[][]; join: "single" | "list" | "range"; guards: string[] };

function parsePinTail(rest: string): PinTail {
  const guards: string[] = [];
  if (rest === "") return { seqs: [[]], join: "single", guards };
  let text = rest;
  if (/^\s+\(/.test(text)) {
    guards.push("G-SPACE");
    text = text.trimStart();
  }
  const first = readPins(text);
  if (!first) return { seqs: [[]], join: "single", guards: [...guards, "G-UNPARSED"] };
  if (pinCaseFault(first.pins)) guards.push("G-CASE");
  text = text.slice(first.length);
  if (text === "") return { seqs: [first.pins], join: "single", guards };
  const range = /^(\s*)(\u2013|-|\s+to\s+|\u2014)(\s*)/.exec(text);
  if (range) {
    if (range[2] !== "\u2013") guards.push("G-RANGE-CANON");
    else if (range[1] || range[3]) guards.push("G-SPACE");
    const end = readPins(text.slice(range[0].length));
    if (!end) return { seqs: [first.pins], join: "range", guards: [...guards, "G-UNPARSED"] };
    if (end.pins.length !== 1) guards.push("G-RANGE-ONE-END");
    if (text.slice(range[0].length + end.length) !== "") guards.push("G-UNPARSED");
    return { seqs: [first.pins, end.pins], join: "range", guards };
  }
  const seqs = [first.pins];
  let sawAnd = false;
  while (text !== "") {
    const sep = /^(\s*)(,|and)(\s*)/.exec(text);
    if (!sep) return { seqs, join: "list", guards: [...guards, "G-UNPARSED"] };
    if (sep[2] === "," && (sep[1] !== "" || sep[3] !== " ")) guards.push("G-SPACE");
    if (sep[2] === "and" && (sep[1] !== " " || sep[3] !== " ")) guards.push("G-SPACE");
    // ", and" (Oxford comma) is not EG either.
    const afterSep = text.slice(sep[0].length);
    if (sep[2] === "," && /^and\s/.test(afterSep)) guards.push("G-LIST-JOIN-CANON");
    if (sep[2] === "and") {
      if (sawAnd) guards.push("G-LIST-JOIN-CANON");
      sawAnd = true;
    } else if (sawAnd) guards.push("G-LIST-JOIN-CANON");
    const next = readPins(afterSep.replace(/^and\s+/, ""));
    if (!next) return { seqs, join: "list", guards: [...guards, "G-UNPARSED"] };
    if (pinCaseFault(next.pins)) guards.push("G-CASE");
    seqs.push(next.pins);
    text = afterSep.replace(/^and\s+/, "").slice(next.length);
  }
  if (!sawAnd) guards.push("G-LIST-JOIN-CANON");
  return { seqs, join: "list", guards: uniq(guards) };
}

/** Same-level replacement: "(1) and (2)" after "39A(1)" names 39A(2). */
function expandSeqs(head: string, tail: PinTail): Array<{ pins: string[]; rangeEnd?: boolean }> {
  const base = tail.seqs[0];
  if (tail.join === "single") return [{ pins: base }];
  const out: Array<{ pins: string[]; rangeEnd?: boolean }> = [{ pins: base }];
  for (const seq of tail.seqs.slice(1)) {
    const keep = base.slice(0, Math.max(0, base.length - seq.length));
    out.push({ pins: [...keep, ...seq], ...(tail.join === "range" ? { rangeEnd: true } : {}) });
  }
  void head;
  return out;
}

const pinText = (pins: string[]) => pins.map((pin) => `(${pin})`).join("");

/**
 * A pin follows the structure of its source: the exact node must be in the unit tree. There is
 * no suffix match and no level skipping, so SO 47(a) does not ground where (a) exists only
 * as SO 47(2)(a).
 */
function pinExists(unit: WitnessUnit, cpk: string): boolean {
  return unit.nodes.includes(cpk);
}

const VULGAR_FRACTION = /[\u00BC\u00BD\u00BE\u2153\u2154]/;
const EXTENDED_FRACTION = new RegExp(String.raw`(?:\d+\s*/\s*\d+|${VULGAR_FRACTION.source})\s*(?:of\b|members?\b|votes?\b|majority\b)`, "i");
const EXTENDED_OPEN_TAIL = /(?:^|[^A-Za-z])(?:et\s+seqq?\.?|f\.f\.|ff\.?|f\.)\s*$/i;

/** A slash or vulgar fraction used as a quantity, including inside a trailing gloss. */
function extendedQuantityFraction(source: string): boolean {
  return EXTENDED_FRACTION.test(source);
}

/** An open-ended tail after a unit citation: et seq, ff, f., f.f., with or without a space. */
function extendedOpenTail(source: string): boolean {
  return EXTENDED_OPEN_TAIL.test(source);
}

/** Parse one bracket's contents against the emission grammar. */
export function parseWitnessCite(raw: string, corpus?: WitnessCorpus | null, options?: WitnessGroundOptions): WitnessCiteParse {
  const out: WitnessCiteParse = { kind: null, unitCpk: null, units: [], join: "single", guards: [] };
  const fail = (...guards: string[]) => {
    out.guards = uniq([...out.guards, ...guards]);
    return out;
  };
  const source = raw.replace(/\u00a0/g, " ");
  if (source.trim() === "") return fail("G-NONEMPTY");
  if (/^\s*\d+(?:st|nd|rd|th)\b/i.test(source)) return fail("G-NO-ORDINAL");
  const lexical: string[] = [];
  if (NUMBER_WORDS.test(source) && !/\d/.test(source)) lexical.push("G-NO-SPELLED");
  if (LONG_PREFIX.test(source)) lexical.push("G-PREFIX-CANON");
  if (lexical.length > 0) return fail(...lexical);
  if (options?.extendedCitationChecks === true) {
    if (extendedQuantityFraction(source)) return fail("G-NO-QTY");
    if (extendedOpenTail(source)) return fail("G-NO-OPEN");
  }
  if (/\bet\s+seq\b|\dff\b|\)ff\b/i.test(source)) return fail("G-NO-OPEN");
  if (/\bpara(?:graph)?s?\b/i.test(source)) return fail("G-NO-PARA");
  if (/^\s*\(/.test(source)) return fail("G-NO-BARE-PIN");
  if (/^\s*\d+\s+[A-Za-z]/.test(source) || /\s\(\s*\d+\s+[A-Za-z][^)]*\)\s*$/.test(source)) return fail("G-NO-QTY");
  if (/;/.test(source) || (source.match(/\b(?:SO|SR|Appendix|App\.?)(?=\s|\d|$)/gi) ?? []).length > 1) return fail("G-ONE-UNIT-PER-BRACKET");
  let body = source.trim();
  const year = /\s*\((?:1[89]|20)\d{2}\)$/.exec(body);
  if (year) {
    if (EMISSION_SHAPE_SWITCHES.noYear) return fail("G-NO-YEAR-EMIT");
    body = body.slice(0, year.index).trimEnd();
  }
  if (body.includes("&")) {
    if (EMISSION_SHAPE_SWITCHES.noAmpersand) out.guards.push("G-NO-AMP");
    body = body.replace(/\s*&\s*/g, " and ");
  }

  let headLabel = "";
  let headCpk = "";
  let key = "";
  let rest = "";
  let match: RegExpExecArray | null;
  if ((match = /^(App\.?|Appendix)(\s*,)?\s*([A-Za-z])(?![A-Za-z])(\s*,)?\s*(.*)$/i.exec(body))) {
    out.kind = "app";
    const [, word, comma1, letterRaw, comma2, restRaw] = match;
    if (word !== "Appendix" || comma1 || comma2) out.guards.push("G-APP-CANON");
    const letter = letterRaw.toUpperCase();
    if (letterRaw !== letter) out.guards.push("G-CASE");
    if (!/^[A-F]$/.test(letter)) return fail("G-APP-LETTER");
    const tail = restRaw.trim();
    if (tail === "") {
      if (EMISSION_SHAPE_SWITCHES.clauseLevelAppendix) return fail("G-APP-WHOLE");
      out.unitCpk = `APP ${letter}`;
      out.units = [{ label: `Appendix ${letter}`, cpk: `APP ${letter}`, key: `appendix-${letter.toLowerCase()}` }];
      return fail();
    }
    if (/^note$/i.test(tail)) {
      if (letter !== "A") return fail("G-APP-NOTE");
      out.unitCpk = "APP A note";
      out.units = [{ label: "Appendix A note", cpk: "APP A note", key: "appendix-a-note" }];
    } else if ((match = /^(table|part)(\s+)([1-9]\d*)(?:(\s+)(row)(\s+)([1-9]\d*))?$/i.exec(tail))) {
      // Appendices A and E have no clauses, so the
      // stored row form is emitted for them only ("Appendix A table N row R", "Appendix E part
      // N row R"). A table or part cite without its row, or a row form on any other appendix,
      // stays rejected. Order: case, then spacing, then scope, so a fault in both case and
      // scope reports both guards. Emitted text is never normalised (loose case and spacing are
      // tolerated when reading only): any run of more than one space is G-SPACE. A capital
      // Table or Part is G-CASE; a capital Row after a lower-case table or part is not the
      // canonical row word (G-APP-CANON), as the gate fixtures expect.
      const [, kindRaw, gap1, table, gap2, rowWord, gap3, row] = match;
      const kind = kindRaw.toLowerCase();
      if (kindRaw !== kind) out.guards.push("G-CASE");
      else if (rowWord !== undefined && rowWord !== "row") out.guards.push("G-APP-CANON");
      // A comma form is already G-APP-CANON; otherwise the word, letter and tail are one space apart.
      const headGaps = comma1 || comma2 ? [] : (/^(?:Appendix|App\.?)(\s*)[A-Za-z](?![A-Za-z])(\s*)/i.exec(body)?.slice(1) ?? []);
      if ([...headGaps, gap1, ...(row ? [gap2, gap3] : [])].some((gap) => gap !== " ")) out.guards.push("G-SPACE");
      if (EMISSION_SHAPE_SWITCHES.clauseLevelAppendix) {
        const storedRow = Boolean(row) && ((letter === "A" && kind === "table") || (letter === "E" && kind === "part"));
        if (!storedRow) return fail("G-APP-WHOLE");
      }
      const cpk = `APP ${letter} ${kind} ${table}${row ? ` row ${row}` : ""}`;
      out.unitCpk = cpk;
      out.units = [{ label: `Appendix ${letter} ${kind} ${table}${row ? ` row ${row}` : ""}`, cpk, key: witnessUnitKey(cpk) ?? "" }];
    } else if ((match = /^(cl\.?|clause)(\s*)(\d+)([A-Za-z]{0,2})(.*)$/i.exec(tail))) {
      if (match[1] !== "cl") out.guards.push("G-APP-CANON");
      if (match[2] !== " ") out.guards.push("G-SPACE");
      if (/^0/.test(match[3])) out.guards.push("G-LEADING-ZERO");
      if (match[4] !== match[4].toUpperCase()) out.guards.push("G-CASE");
      const num = `${match[3]}${match[4].toUpperCase()}`;
      headLabel = `Appendix ${letter} cl ${num}`;
      headCpk = `APP ${letter} cl ${num}`;
      key = `appendix-${letter.toLowerCase()}-cl-${num.toLowerCase()}`;
      rest = match[5];
    } else return fail("G-UNPARSED");
  } else if ((match = /^(SR|sr|Sr|sR)(\s*)(\d+)(\s*)\/(\s*)(\d+)(.*)$/.exec(body))) {
    out.kind = "sr";
    if (match[1] !== "SR") out.guards.push("G-CASE");
    if (match[2] !== " " || match[4] !== "" || match[5] !== "") out.guards.push("G-SPACE");
    if (/^0/.test(match[3]) || /^0/.test(match[6])) out.guards.push("G-LEADING-ZERO");
    if (match[7].trim() !== "") return fail(/^\s*\(/.test(match[7]) ? "G-NO-SR-PIN" : "G-UNPARSED");
    headLabel = `SR ${match[3]}/${match[6]}`;
    headCpk = `R ${match[3]}/${match[6]}`;
    key = `${match[3]}/${match[6]}`;
  } else if ((match = /^(\d+)(\s*)\/(\s*)(\d+)(.*)$/.exec(body))) {
    out.kind = "sr";
    if (EMISSION_SHAPE_SWITCHES.srCue) out.guards.push("G-SR-CUE");
    if (match[2] !== "" || match[3] !== "") out.guards.push("G-SPACE");
    if (match[5].trim() !== "") return fail(/^\s*\(/.test(match[5]) ? "G-NO-SR-PIN" : "G-UNPARSED");
    headLabel = `SR ${match[1]}/${match[4]}`;
    headCpk = `R ${match[1]}/${match[4]}`;
    key = `${match[1]}/${match[4]}`;
  } else if ((match = /^(SO|so|So|sO)(\s*)(\d+)([A-Za-z]{0,2})(.*)$/.exec(body))) {
    out.kind = "so";
    if (/^\s*\//.test(match[5])) return fail("G-NO-SO-SLASH");
    if (match[1] !== "SO") out.guards.push("G-CASE");
    if (match[2] !== " ") out.guards.push("G-SPACE");
    if (/^0/.test(match[3])) out.guards.push("G-LEADING-ZERO");
    if (match[4] !== match[4].toUpperCase()) out.guards.push("G-CASE");
    if (/^\s*[\u2013\u2014-]\s*\d/.test(match[5]) || /^\s+to\s+\d/.test(match[5])) return fail("G-NO-SO-RANGE");
    const num = `${match[3]}${match[4].toUpperCase()}`;
    headLabel = `SO ${num}`;
    headCpk = `SO ${num}`;
    key = `so-${num.toLowerCase()}`;
    rest = match[5];
  } else return fail("G-UNPARSED");

  if (out.kind === "app" && !headCpk) {
    // note, table and part units carry no pins.
    return finishExistence(out, corpus, options);
  }
  out.unitCpk = headCpk;
  const tail = parsePinTail(rest);
  out.guards.push(...tail.guards);
  out.join = tail.join;
  out.units = expandSeqs(headCpk, tail).map(({ pins, rangeEnd }) => ({
    label: `${headLabel}${pinText(pins)}`,
    cpk: `${headCpk}${pinText(pins)}`,
    key,
    ...(rangeEnd ? { rangeEnd } : {}),
  }));
  return finishExistence(out, corpus, options);
}

/**
 * Grounding. SO and appendix units ground by exact pack key: the derived key, or
 * options.groundKey when given. A key that is not a pack key is G-UNIT-EXIST. A pack key that
 * names a different unit from the cited label is G-KEY-LABEL: a key never grounds another
 * label. Pins are checked against the unit tree by exact node.
 */
function finishExistence(out: WitnessCiteParse, corpus?: WitnessCorpus | null, options?: WitnessGroundOptions): WitnessCiteParse {
  out.guards = uniq(out.guards);
  if (out.guards.length > 0 || !corpus || !out.unitCpk) return out;
  const found: string[] = [];
  for (const unit of out.units) {
    if (isRevokedCitation(unit.cpk)) {
      found.push("G-REVOKED");
      continue;
    }
    if (out.kind === "sr") {
      if (!corpus.srExists(unit.cpk)) found.push("G-UNIT-EXIST");
      continue;
    }
    const key: string | null = options?.groundKey ?? witnessUnitKey(out.unitCpk);
    const known: WitnessUnit | null = key ? corpus.unitByKey(key) : null;
    if (!known) {
      found.push("G-UNIT-EXIST");
      continue;
    }
    if (known.cpk !== out.unitCpk) {
      found.push("G-KEY-LABEL");
      continue;
    }
    if (unit.cpk !== out.unitCpk && !pinExists(known, unit.cpk)) found.push("G-PIN-EXIST");
  }
  out.guards = uniq(found);
  return out;
}

export type WitnessBracket = { start: number; end: number; inner: string };

/** Brackets in a rendering; nested or unclosed brackets are reported, never repaired. */
export function findWitnessBrackets(text: string): { brackets: WitnessBracket[]; balanced: boolean } {
  const brackets: WitnessBracket[] = [];
  let balanced = true;
  let open = -1;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "[") {
      if (open >= 0) balanced = false;
      open = index;
    } else if (char === "]") {
      if (open < 0) {
        balanced = false;
        continue;
      }
      brackets.push({ start: open, end: index + 1, inner: text.slice(open + 1, index) });
      open = -1;
    }
  }
  if (open >= 0) balanced = false;
  return { brackets, balanced };
}

/** Validate a cite-only input (one or more brackets, nothing else that matters). */
export function checkWitnessCite(text: string, corpus?: WitnessCorpus | null, options?: WitnessGroundOptions): { guards: string[]; units: WitnessCiteUnit[] } {
  const { brackets, balanced } = findWitnessBrackets(text);
  if (!balanced) return { guards: ["G-BRACKET-BALANCE"], units: [] };
  const guards: string[] = [];
  const units: WitnessCiteUnit[] = [];
  for (const bracket of brackets) {
    const parsed = parseWitnessCite(bracket.inner, corpus, options);
    guards.push(...parsed.guards);
    units.push(...parsed.units);
  }
  if (brackets.length === 0) guards.push("G-NONEMPTY");
  return { guards: uniq(guards), units };
}

// ---------------------------------------------------------------------------
// Witness typing

/**
 * Typing rungs, first match wins. A negated declarative ("cannot", "No ... is required")
 * is a limitation, not a duty. So is a scope exemption ("does not apply", "do not apply"): it
 * removes a case from a rule and imposes nothing. The SO 388 / SO 132 modal-passive lists ("may be put",
 * "may be interrupted") take rung 3 like any other "may" clause, so they type as permission.
 * The type never licenses wording; see G-DECL-NO-MAY and G-DECL-NO-MUST.
 */
export function witnessTypeOf(form: string, clause: string): WitnessType {
  if (form === "WF-SR-QP") return "practice"; // rung 5: SR text, any modal
  const text = clause.replace(/\s+/g, " ").toLowerCase();
  if (/\b(?:cannot|may not|shall not|must not|does not apply|do not apply)\b/.test(text) || /\bno\b[^.;]*\bis required\b/.test(text)) return "limitation"; // rung 1
  if (/\b(?:must|shall)\b|\b(?:is|are) required to\b/.test(text)) return "duty"; // rung 2
  if (/\bmay\b|\bthinks fit\b|\bat the discretion of\b/.test(text)) return "permission"; // rung 3
  if (/\bit is the practice\b|\bconvention\b/.test(text)) return "practice"; // rung 5 wording
  return "duty"; // rung 4, including agentless procedural passives
}

// ---------------------------------------------------------------------------
// Rendering guards

export type WitnessRendering = {
  text: string;
  form: string;
  status?: string | null;
  witnessType?: WitnessType | null;
  witnessQuote?: string | null;
  /** The served unit, e.g. "SO 306" or "SR 183/6". */
  unit?: string | null;
  conditions?: string[] | null;
  negations?: string[] | null;
  listItems?: Array<{ cite: string; text: string }> | null;
  leadIn?: string | null;
  actor?: string | null;
  xrefCites?: string[] | null;
  actQualification?: string[] | null;
  noActor?: boolean | null;
};

const DECL_FORMS = new Set(["WF-GOV-DECL", "WF-LIM-DECL", "WF-PP-A", "WF-PP-B"]);
const PERMISSION_WORDS = /\b(?:may|can|could|might)\b|\bis (?:entitled|permitted|free) to\b/i;
const MUST_WORDS = /\b(?:must|shall)\b|\b(?:is|are) required to\b|\b(?:has|have) to\b/gi;
/**
 * G-NO-IMPLIED-BAR: words that turn a granted field into an exclusive one. Counted, so
 * a bar the source itself states (SO 56(2) "only") is carried, and only an added one fails.
 */
export const IMPLIED_BAR_WORDS: readonly string[] = Object.freeze([
  "only", "no other", "nothing else", "cannot", "may not", "must not", "solely", "exclusively", "except",
]);
const PAST_NARRATION = /\b(?:was|were)\s+(?:\w+ly\s+)?\w+ed\b/i;
const ACTOR_NOUN = String.raw`(?:the|a|an|any|each)\s+(?:Deputy Speaker|Speaker|Minister|member|Clerk|House|Business Committee|select committee|committee|chairperson|Government)s?`;
/** An actor in AGENT position (subject of an active verb), not the actor word itself. */
const AGENT_POSITION = new RegExp(
  String.raw`(?:^|[.;:]\s*|,\s+)${ACTOR_NOUN}\s+(?:(?:may|must|shall|can|will|should|cannot)\s+(?:not\s+)?(?!be\b)[a-z]+|(?!is\b|are\b|was\b|were\b|has\b|have\b)[a-z]+s\b)`,
  "i",
);

const normalise = (text: string) =>
  text.replace(/[\u201c\u201d]/g, "\"").replace(/[\u2018\u2019]/g, "'").replace(/[\u2014]/g, " ").replace(/\s+/g, " ").trim();
const lower = (text: string) => normalise(text).toLowerCase();
const containsText = (haystack: string, needle: string) => lower(haystack).includes(lower(needle));
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function countPhrase(text: string, phrase: string): number {
  return (lower(text).match(new RegExp(`\\b${escapeRe(phrase.toLowerCase())}\\b`, "g")) ?? []).length;
}

/** Numbered paragraph ("(1)", "(2A)") of a unit's content that holds the text, if any. */
function paragraphHolding(content: string, text: string): string | null {
  for (const block of content.split(/\n\s*\n/)) {
    const number = /^\s*\((\d+[A-Z]?)\)/.exec(block);
    if (number && containsText(block, text)) return number[1];
  }
  return null;
}

function paragraphText(content: string, paragraph: string): string | null {
  for (const block of content.split(/\n\s*\n/)) {
    const number = /^\s*\((\d+[A-Z]?)\)/.exec(block);
    if (number && number[1] === paragraph) {
      // A paragraph runs until the next numbered block.
      const start = content.indexOf(block);
      const after = content.slice(start + block.length);
      const next = /\n\s*\n\s*\(\d+[A-Z]?\)/.exec(after);
      return block + (next ? after.slice(0, next.index) : after);
    }
  }
  return null;
}

/** The source text a rendering may draw words from: the cited paragraphs, else the unit. */
function sourceScope(unit: WitnessUnit | null, unitCpk: string | null, cites: WitnessCiteUnit[], quote: string): string {
  if (!unit || !unitCpk) return quote;
  const paragraphs = new Set<string>();
  let unitLevel = false;
  for (const cite of cites) {
    if (cite.cpk === unitCpk) unitLevel = true;
    const pin = new RegExp(`^${escapeRe(unitCpk)}\\((\\d+[A-Z]?)\\)`).exec(cite.cpk);
    if (pin) paragraphs.add(pin[1]);
  }
  if (unitLevel || paragraphs.size === 0) return unit.content;
  const texts = [...paragraphs].map((paragraph) => paragraphText(unit.content, paragraph)).filter((text): text is string => Boolean(text));
  return texts.length > 0 ? texts.join("\n\n") : unit.content;
}

function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+(?=[A-Z])|\n/).filter((sentence) => sentence.trim() !== "");
}

export function checkWitnessRendering(input: WitnessRendering, corpus?: WitnessCorpus | null): { guards: string[]; units: WitnessCiteUnit[] } {
  const guards: string[] = [];
  const text = input.text;
  const { brackets, balanced } = findWitnessBrackets(text);
  if (!balanced) return { guards: ["G-BRACKET-BALANCE"], units: [] };
  if (input.form === "WF-DECLINE-NOCITE") {
    return { guards: brackets.length > 0 ? ["G-DECLINE-NOCITE"] : [], units: [] };
  }
  const parsed = brackets.map((bracket) => ({ bracket, cite: parseWitnessCite(bracket.inner, corpus) }));
  const units = parsed.flatMap(({ cite }) => cite.units);
  for (const { cite } of parsed) guards.push(...cite.guards);

  const claim = text.split("\n").filter((line) => !line.includes(`] ${ACT_QUALIFICATION}`)).join("\n");
  const unitCpk = input.unit ? citationLabelToCpk(input.unit) : null;
  const isSr = unitCpk?.startsWith("R ") ?? false;
  const unit = unitCpk && !isSr && corpus ? corpus.unit(unitCpk) : null;
  const unitCites = unitCpk ? units.filter((cite) => cite.cpk === unitCpk || cite.cpk.startsWith(`${unitCpk}(`)) : [];
  const quote = input.witnessQuote ?? "";

  // A heading is never a witness (G-HEADING); G-BODY-QUOTE covers other non-body text.
  const isHeading = Boolean(quote && unit?.heading && lower(quote) === lower(unit.heading));
  if (isHeading) guards.push("G-HEADING");
  else if (quote) {
    if (unit && !containsText(unit.content, quote)) guards.push("G-BODY-QUOTE");
    if (isSr && PAST_NARRATION.test(quote)) guards.push("G-BODY-QUOTE");
  }

  // G-COND-CARRY: each condition verbatim in the claim, and every A4 qualifier in the
  // witness clause is carried with the word it governs, wherever it sits.
  for (const condition of input.conditions ?? []) {
    if (!containsText(claim, condition)) guards.push("G-COND-CARRY");
  }
  if (quote && !isHeading) {
    for (const qualifier of A4_QUALIFIERS) {
      const re = new RegExp(`\\b${escapeRe(qualifier)}\\b(\\s+[a-z]+)?`, "gi");
      for (const match of lower(quote).matchAll(re)) {
        if (!containsText(claim, match[0])) guards.push("G-COND-CARRY");
      }
    }
  }

  // G-COND-IN-CITED-PIN: the condition's own paragraph is the one cited.
  if (unit && unitCpk) {
    const pinned = unitCites.filter((cite) => cite.cpk !== unitCpk);
    const unitLevel = unitCites.some((cite) => cite.cpk === unitCpk);
    for (const condition of input.conditions ?? []) {
      const paragraph = paragraphHolding(unit.content, condition);
      if (!paragraph || unitLevel || pinned.length === 0) continue;
      if (!pinned.some((cite) => cite.cpk.startsWith(`${unitCpk}(${paragraph})`))) guards.push("G-COND-IN-CITED-PIN");
    }
  }

  // G-W-PIN: paragraph level where the unit has numbered paragraphs. A cross-referenced
  // unit is cited as the source refers to it and is checked by G-XREF-SCOPE instead.
  const xrefs = new Set((input.xrefCites ?? []).map((label) => citationLabelToCpk(label) ?? label));
  if (EMISSION_SHAPE_SWITCHES.paragraphPin && corpus) {
    for (const { cite } of parsed) {
      if (cite.guards.length > 0 || !cite.unitCpk || cite.kind === "sr") continue;
      for (const named of cite.units) {
        if (named.cpk !== cite.unitCpk || xrefs.has(named.cpk)) continue;
        const known = corpus.unit(named.cpk);
        const numbered = new RegExp(`^${escapeRe(named.cpk)}\\(\\d`);
        if (known?.nodes.some((node) => numbered.test(node))) guards.push("G-W-PIN");
      }
    }
  }

  // G-XREF-CITED / G-XREF-SCOPE: the cross-referenced unit is cited, and a unit-level
  // cite of it sits only in a sentence carrying "Subject to Standing Order n".
  for (const xref of xrefs) {
    const tokenRe = new RegExp(`\\b${escapeRe(xref)}(?![0-9A-Za-z])`);
    if (!brackets.some((bracket) => tokenRe.test(bracket.inner))) guards.push("G-XREF-CITED");
    const number = /^SO (\S+)$/.exec(xref)?.[1];
    for (const sentence of sentences(text)) {
      for (const bracket of findWitnessBrackets(sentence).brackets) {
        const cite = parseWitnessCite(bracket.inner, null);
        if (cite.guards.length > 0 || !cite.units.some((named) => named.cpk === xref)) continue;
        if (!number || !containsText(sentence, `Subject to Standing Order ${number}`)) guards.push("G-XREF-SCOPE");
      }
    }
  }

  // G-DECL-NO-MAY: a declarative or PP witness is never rendered as a permission.
  if (DECL_FORMS.has(input.form) && PERMISSION_WORDS.test(claim)) guards.push("G-DECL-NO-MAY");

  // G-DECL-NO-MUST: no "must" (or must-paraphrase) the source does not itself say.
  const scope = sourceScope(unit, unitCpk, unitCites, quote);
  const mustIn = (value: string) => (normalise(value).match(MUST_WORDS) ?? []).length;
  if (mustIn(claim) > mustIn(scope)) guards.push("G-DECL-NO-MUST");

  // G-NEG-KEPT: the negation as written.
  for (const negation of input.negations ?? []) {
    if (!containsText(claim, negation)) guards.push("G-NEG-KEPT");
  }

  // G-DECL-TYPE (strict): stored type equals the witness type of the source clause. Headings
  // are not witnesses and are not typed.
  if (input.witnessType && quote && !isHeading && witnessTypeOf(input.form, quote) !== input.witnessType) guards.push("G-DECL-TYPE");

  // G-SRQP-STATUS: an SR-only witness is qualified_partial and shares no rendering with an SO.
  if (input.form === "WF-SR-QP" && (input.status !== "qualified_partial" || units.some((named) => !named.cpk.startsWith("R ")))) {
    guards.push("G-SRQP-STATUS");
  }

  // Lists: lead-in kept, every item kept and pinned, per-item brackets, no added bar.
  if (input.listItems && input.listItems.length > 0) {
    if (input.leadIn && !containsText(claim, input.leadIn)) guards.push("G-LIST-LEADIN");
    const clean = parsed.filter(({ cite }) => cite.guards.length === 0 && cite.join !== "range");
    for (const item of input.listItems) {
      const named = clean.some(({ cite }) => cite.units.some((unitCite) => unitCite.cpk === item.cite));
      if (!named || !containsText(claim, item.text)) guards.push("G-LIST-ITEM-CITES");
    }
    if (EMISSION_SHAPE_SWITCHES.perItemList) {
      const itemCites = new Set(input.listItems.map((item) => item.cite));
      if (clean.some(({ cite }) => cite.units.filter((unitCite) => itemCites.has(unitCite.cpk)).length > 1)) guards.push("G-LIST-PER-ITEM");
    }
    for (const word of IMPLIED_BAR_WORDS) {
      if (countPhrase(claim, word) > countPhrase(scope, word)) guards.push("G-NO-IMPLIED-BAR");
    }
  }

  // G-NO-ACTOR: on an actor-neutral witness no actor is put in agent position. An actor
  // named as addressee ("put to a Minister") is the source's own wording and is kept.
  if (input.noActor && AGENT_POSITION.test(claim)) guards.push("G-NO-ACTOR");
  if (input.actor && !containsText(claim, input.actor)) guards.push("G-ACTOR-KEPT");

  // G-ACTQ-KEPT: a carried condition never stands in for ACT_QUALIFICATION.
  for (const label of input.actQualification ?? []) {
    if (!text.includes(`[${label}] ${ACT_QUALIFICATION}`)) guards.push("G-ACTQ-KEPT");
  }
  return { guards: uniq(guards), units };
}

// ---------------------------------------------------------------------------
// Claim-appeal source lookup, and the SR label at emit time

/**
 * The stored citationLabel(s) a cited span belongs to, so the claim-appeal prompt receives
 * the source for every EG-valid cite: "SR 198/2" -> "198/2"; "SO 388(a) and (b)" -> "SO 388";
 * "SO 39A(1) and (2)" -> "SO 39A"; "SO 35(2)(c)(ii)" -> "SO 35". An unrecognised cite maps
 * to itself, as before. An SO-number range names no single parent and maps to itself.
 */
export function citeParentLabels(cite: string): string[] {
  const flat = cite.replace(/\s+/g, " ").trim();
  if (/^(?:SO|S\.?\s?O\.?|standing orders?)\s*\d+[A-Za-z]{0,2}\s*[\u2013\u2014-]\s*\d/i.test(flat)) return [flat];
  const so = /^(?:SO|S\.?\s?O\.?|standing orders?)\s*(\d+)([A-Za-z]{0,2})(?=$|[\s(])/i.exec(flat);
  if (so) return [`SO ${so[1]}${so[2].toUpperCase()}`];
  const app = /^Appendix\s+([A-F])\s*,?\s*(?:cl\.?|clause)\s*(\d+)([A-Za-z]{0,2})(?=$|[\s(])/i.exec(flat);
  if (app) return [`Appendix ${app[1].toUpperCase()} cl ${app[2]}${app[3].toUpperCase()}`];
  // The long form and the internal "R n/m" also find the stored "n/m".
  const sr = /^(?:(?:SR|R|Speakers?['\u2019]?s?['\u2019]?\s+rulings?)\s*)?(\d+)\s*\/\s*(\d+)(?![\d/])/i.exec(flat);
  if (sr) return [`${sr[1]}/${sr[2]}`, `SR ${sr[1]}/${sr[2]}`];
  return [flat];
}

/**
 * Test-side parity helper. The stored key and section label stay the bare "n/m"; this maps a
 * stored "n/m" or "SR n/m" to "SR n/m" and passes anything else through unchanged. Product
 * emitters do not call it: they use emissionLabel in lib/citations/grammar.ts, which also maps
 * "R n/m", the long ruling forms and the appendix CPK forms. A parity test keeps the two in
 * agreement on every stored label form.
 */
export function srEmitLabel(storedLabel: string): string {
  const bare = /^(?:SR\s+)?(\d+\/\d+)$/.exec(storedLabel.trim());
  return bare ? `SR ${bare[1]}` : storedLabel;
}
