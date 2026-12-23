/**
 * Claim-support verifier. Pure and synchronous: no I/O and no model call. The governing-check
 * flags are read, and only to decide whether an already-enabled check may re-read an attestation.
 * OPEN_ORDER_SITE3_UNGUARDED_SPAN is read the same way, and only when it is exactly "1" and v2 is active.
 *
 * It reads the exact answer text about to be served and returns either "supported" or a list of reason codes.
 * It never edits, drops or adds text: the only outcomes are "serve the text unchanged" or "withhold through the
 * existing withhold render". The route runs it only when a caller injects it; the default is off.
 *
 * A served claim sentence, and every Bottom line sentence, must be supported by one contiguous verbatim span of
 * one unit that the sentence cites, inside the cited pinpoint. On that span the verifier checks, in code:
 * - quotes: verbatim after whitespace, quote-glyph, dash and invisible-character normalisation only (no case fold,
 *   no ellipsis, no bracket insertion, inside one lowest-level provision item);
 * - coverage: every content word of the claim (lemma) and every number is in the span; no synonyms;
 * - holder: the claim holder is the span grantee under the exact-office rule; an agentless passive, a clause
 *   whose grantee cannot be read and a unit that does not name the asked actor as holder all fail;
 * - qualification: every closed-list qualifier in the span sentence and its paragraph lead-in is carried; a named
 *   cross-reference must be cited and its own qualifiers carried (one hop); an open cross-reference fails;
 * - negation: the kinds of negation (prohibition, no duty, plain negative) must be the same;
 * - modality: permission, duty, prohibition, no duty, practice and plain statement must match; a permission
 *   never supports a duty claim or a duty question;
 * - Bottom line: it must exist; a yes or no Bottom line needs one span that confers the asked act on the asked
 *   actor with no condition or exception left open;
 * - corpus: a Standing Orders cite needs the stored edition checksum to equal the pinned one;
 * - text view: every producer of the text saw the full unit text.
 *
 * Accepted residual gaps (not checked here):
 * - the denylists named in the scoping record are not in the repository, so no denylist is applied;
 * - defined terms are not followed to the definitions unit;
 * - Speakers' Rulings have no pinned version in the repository, so the corpus check covers Standing Orders only;
 * - the label-keyed unit rule in the grantee parse is never used (the unit label is always passed as empty), so a
 *   unit that rule would serve may be withheld here.
 */
import { createHash } from "node:crypto";
import { CLOSED_CLASS } from "@/lib/closed-class.js";
import {
  citationTokenMatchesLabel,
  citationTokensInBrackets,
  GRANTEE_ACTOR_HEADS,
  granteeAskedActor,
  granteeClauseGrantees,
  granteeClauses,
  granteeFold,
  granteeGuard,
  granteeHeadMatches,
  granteeHolder,
  granteeWords,
  quoteAttestsActAndObject,
  suffixStem,
  type GranteeClause,
  type GranteeHead,
} from "@/lib/procedural-mechanisms.js";
import { citedSubitemText } from "@/lib/ai/claim-appeal";
import { parseQuestionAct } from "@/lib/ai/question-act";
import { attestedNamedMayClaimHonoured, governingCheckClearsHolder, governingCheckV2Enabled, governingCheckEnabled, site3UnguardedSpanEnabled, spanWithinAttestedGrant, unguardedNamedMaySourceClause, unguardedNamedMaySourceSpanClears, verifyV1AttestationForUnit, type GranteeAttestationBundle } from "@/lib/ai/governing-check";

export type VerifierUnit = {
  sectionId: string;
  citationLabel: string;
  documentCorpus: string;
  heading: string | null;
  path?: string[];
  sectionContent: string;
};
export type TextFingerprint = { length: number; sha256: string };
export type ProducerView = ReadonlyMap<string, TextFingerprint>;
export type VerifierInput = {
  question: string;
  /** The exact text about to be served. */
  answerText: string;
  /** The final code-admitted pack. */
  authorities: readonly VerifierUnit[];
  askedAct: { action?: string | null; verb?: string | null; object?: string | null } | null;
  /** editionOk is true only when the stored edition checksum equals the pinned checksum. */
  corpus: { editionOk: boolean };
  /** What each producer of the text saw, by unit: the drafter, and any accepted repair or rebuild. */
  producerViews: readonly ProducerView[];
  /** Exact lines or sentences the route itself wrote. Anything else is checked. */
  routeAuthoredLines: ReadonlySet<string>;
  /** Labels the route marked as not confirmed for the act or the forum. */
  unconfirmedLabels?: readonly string[];
  /** Explicit opt-in. Absent or false leaves the holder check unchanged. */
  governingCheck?: boolean;
  granteeAttestations?: ReadonlyMap<string, GranteeAttestationBundle>;
  forumSetting?: string;
};
export type VerifyCode =
  | "verify_uncited_sentence" | "verify_cite_unresolved" | "verify_cite_pin" | "verify_no_witness"
  | "verify_quote_not_verbatim" | "verify_quote_ellipsis" | "verify_quote_span" | "verify_quote_insert"
  | "verify_holder_other" | "verify_holder_null_parse" | "verify_holder_agentless" | "verify_holder_asked"
  | "verify_qual_dropped" | "verify_xref_unchecked" | "verify_negation" | "verify_modality"
  | "verify_modality_question" | "verify_bottom_line_missing" | "verify_bottom_line_composite"
  | "verify_bottom_line_open_condition" | "verify_regulating_only" | "verify_corpus_version"
  | "verify_text_view" | "verify_unparsed" | "verify_unverified_serve";
export type VerifierResult =
  | { ok: true; claims: number }
  | { ok: false; claims: number; failedClaims: number; codes: VerifyCode[] };
export type Modality = "permission" | "duty" | "prohibition" | "no_duty" | "declarative" | "practice" | "unknown";
export type ClaimSegment = {
  text: string;
  proposition: string;
  citations: string[];
  section: string | null;
  isBottomLine: boolean;
  isFirstBottomLine: boolean;
  answerPolarity: "yes" | "no" | null;
  quotes: string[];
};
export type WitnessSpan = {
  unit: VerifierUnit;
  citation: string;
  /** The contiguous span text. */
  text: string;
  /** The span text with the paragraph lead-ins above it: the scope read for qualifiers, negation and modality. */
  scope: string;
  kind: "sentence" | "item" | "paragraph";
  /** Items of a list paragraph span; every one must be carried. */
  listItems: string[];
};

// ---------------------------------------------------------------------------------------------------------------
// Normalisation and quotes

const INVISIBLE = /[\u00AD\u200B\u200C\u200D\u2060\uFEFF]/g;
const DOUBLE_QUOTES = /[\u201C\u201D\u201E\u201F\u00AB\u00BB\u2033\uFF02]/g;
const SINGLE_QUOTES = /[\u2018\u2019\u201A\u201B\u2032\uFF07\u02BC]/g;
const DASHES = /[\u2010\u2011\u2012\u2013\u2014\u2015\u2212]/g;

/** Strict normalisation: NFC, invisible characters removed, quote and dash glyphs folded, whitespace runs to one space. No case fold. */
export function normaliseQuoteStrict(text: string): string {
  return String(text ?? "")
    .normalize("NFC")
    .replace(INVISIBLE, "")
    .replace(DOUBLE_QUOTES, "\"")
    .replace(SINGLE_QUOTES, "'")
    .replace(DASHES, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/** A quote must sit verbatim inside one lowest-level item of the region. */
export function quoteOccursStrict(region: string, quote: string): { ok: true } | { ok: false; code: VerifyCode } {
  const raw = normaliseQuoteStrict(quote);
  if (/\.\.\.|\u2026|\[\s*\.+\s*\]/.test(raw)) return { ok: false, code: "verify_quote_ellipsis" };
  if (/\[[^\]]*\]/.test(raw)) return { ok: false, code: "verify_quote_insert" };
  const needle = raw.replace(/[.,;:]$/, "");
  if (!needle) return { ok: false, code: "verify_quote_not_verbatim" };
  const leaves = provisionLeaves(region).map((leaf) => normaliseQuoteStrict(leaf.text));
  if (leaves.some((leaf) => leaf.includes(needle))) return { ok: true };
  if (normaliseQuoteStrict(region).includes(needle)) return { ok: false, code: "verify_quote_span" };
  return { ok: false, code: "verify_quote_not_verbatim" };
}

// ---------------------------------------------------------------------------------------------------------------
// Provision structure

type Leaf = { text: string; level: number; ancestors: string[]; index: number };
const MARKER = /^\(([0-9]+[A-Z]*|[a-z]{1,2}|[ivxl]+)\)\s*/;

/** Lowest-level items of a provision text, in order, each with the lead-in lines above it. */
export function provisionLeaves(text: string): Leaf[] {
  const lines = String(text ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
  const leaves: Leaf[] = [];
  const stack: Array<{ level: number; text: string }> = [];
  let lastLetter = "";
  let previousLevel = 0;
  lines.forEach((line, index) => {
    const marker = line.match(MARKER)?.[1] ?? null;
    let level: number;
    if (marker === null) level = previousLevel;
    else if (/^[0-9]/.test(marker)) level = 1;
    else if (/^[ivxl]{2,}$/.test(marker)) level = 3;
    else if (marker === "i" && lastLetter !== "h") level = 3;
    else if (marker === "v" && lastLetter !== "u") level = 3;
    else if (marker === "x" && lastLetter !== "w") level = 3;
    else if (marker === "l" && lastLetter !== "k") level = 3;
    else level = 2;
    if (marker !== null && level === 2) lastLetter = marker;
    if (marker !== null && level === 1) lastLetter = "";
    while (stack.length > 0 && stack[stack.length - 1].level >= level && marker !== null) stack.pop();
    if (marker === null && stack.length > 0 && stack[stack.length - 1].level === level) stack.pop();
    leaves.push({ text: line, level, ancestors: stack.map((item) => item.text), index });
    stack.push({ level, text: line });
    previousLevel = level;
  });
  return leaves;
}

/** Sentences of one item; a sentence ends at . ; ? or ! followed by a space and a capital, bracket or quote. */
export function itemSentences(text: string): string[] {
  return String(text ?? "").split(/(?<=[.;?!])\s+(?=[A-Z(\["'\u201C\u2018])/).map((part) => part.trim()).filter(Boolean);
}

function stripMarker(text: string): string {
  return text.replace(MARKER, "");
}

/** Candidate spans of a cited region of a unit, in text order. Headings are never candidates. */
export function witnessCandidates(unit: VerifierUnit, citation: string): WitnessSpan[] | null {
  const content = String(unit.sectionContent ?? "");
  const region = citedSubitemText(content, citation);
  if (region === null) return null;
  const all = provisionLeaves(content);
  const regionLines = new Set(region.split("\n").map((line) => line.trim()).filter(Boolean));
  const inRegion = all.filter((leaf) => regionLines.has(leaf.text));
  const pinnedSingle = region.trim() !== content.trim() && inRegion.length === 1;
  const spans: WitnessSpan[] = [];
  const heading = normaliseQuoteStrict(unit.heading ?? "");
  for (const leaf of inRegion) {
    const children = all.filter((other) => other.index > leaf.index && other.ancestors.includes(leaf.text));
    for (const sentence of itemSentences(stripMarker(leaf.text))) {
      if (heading && normaliseQuoteStrict(sentence) === heading) continue;
      spans.push({ unit, citation, text: sentence, scope: [...leaf.ancestors, sentence].join(" "), kind: "sentence", listItems: [] });
    }
    const lead = leaf.ancestors[leaf.ancestors.length - 1];
    if (pinnedSingle && lead && /[-\u2014\u2013:,]\s*$/.test(lead)) {
      const text = `${stripMarker(lead)} ${stripMarker(leaf.text)}`;
      spans.push({ unit, citation, text, scope: [...leaf.ancestors.slice(0, -1), text].join(" "), kind: "item", listItems: [] });
    }
    if (children.length > 0) {
      const direct = children.filter((child) => child.ancestors[child.ancestors.length - 1] === leaf.text);
      const text = [stripMarker(leaf.text), ...children.map((child) => stripMarker(child.text))].join(" ");
      spans.push({ unit, citation, text, scope: [...leaf.ancestors, text].join(" "), kind: "paragraph",
        listItems: direct.map((child) => stripMarker(child.text)) });
    }
  }
  return spans;
}

function mayLeadLine(text: string): boolean {
  const body = stripMarker(text).trim();
  if (/\bmay\s*[—–-]\s*$/i.test(body)) return true;
  return /\bmay\s*,[^,—–-]+,\s*[—–-]\s*$/i.test(body);
}

function listItemBody(text: string): string {
  return stripMarker(text).trim().replace(/[;,]?\s+(?:or|and)$/i, "").replace(/[;,]+$/g, "").trim();
}

/** Chapeau above a may-lead, together with that lead and one chosen item. Offered only when the claim honours the chapeau. */
function chapeauLeadWitnesses(unit: VerifierUnit, citation: string, claim: string, question: string, active: boolean): WitnessSpan[] {
  if (!active) return [];
  const leaves = provisionLeaves(unit.sectionContent);
  const spans: WitnessSpan[] = [];
  const seen = new Set<string>();
  for (const leaf of leaves) {
    const lead = leaf.ancestors[leaf.ancestors.length - 1];
    if (!lead || !mayLeadLine(lead)) continue;
    const leadLeaf = leaves.find((item) => item.text === lead);
    if (!leadLeaf) continue;
    const chapeau = [...leaves].reverse().find((item) => item.index < leadLeaf.index && item.level === 1 && item.ancestors.length === 0);
    if (!chapeau || mayLeadLine(chapeau.text)) continue;
    const itemBody = listItemBody(leaf.text);
    if (!itemBody || !normaliseQuoteStrict(claim).toLowerCase().includes(itemBody.toLowerCase())) continue;
    const text = `${stripMarker(chapeau.text).trim()} ${stripMarker(lead).trim()} ${itemBody}`.replace(/\s+/g, " ").trim();
    if (seen.has(text)) continue;
    const clears = unguardedNamedMaySourceSpanClears({
      content: unit.sectionContent,
      question,
      label: unit.citationLabel,
      path: unit.path,
      heading: unit.heading,
      spanText: text,
      servedClaim: claim,
    });
    if (clears !== true) continue;
    seen.add(text);
    spans.push({ unit, citation, text, scope: text, kind: "sentence", listItems: [] });
  }
  return spans;
}

// ---------------------------------------------------------------------------------------------------------------
// Words

const NUMBER_WORDS = new Set([
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
  "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty", "thirty", "forty",
  "fifty", "sixty", "seventy", "eighty", "ninety", "hundred", "thousand", "first", "second", "third", "fourth",
  "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "half", "quarter", "once", "twice", "both", "all",
  "majority", "none", "single",
]);
const CONSONANT = /[bcdfghjkmnpqrtvwx]/;

/** Lemma of one word: the suffix stem with a closed set of derivational and spelling folds. Exact equality only. */
export function lemma(word: string): string {
  let value = String(word ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (value.length < 3) return value;
  if (/(?:er|or)s$/.test(value) && value.length > 5) value = value.slice(0, -1);
  const original = value;
  let stem = suffixStem(value);
  if (original.endsWith("tion") && !original.endsWith("ation") && original.length > 6 && stem === original.slice(0, -4)) {
    stem = original.slice(0, -3);
  }
  if (stem.length > 4 && stem.endsWith("e")) stem = stem.slice(0, -1);
  if (stem.length > 5 && stem.endsWith("at") && (original.endsWith("ate") || original.endsWith("ated") || original.endsWith("ation") || original.endsWith("ates") || original.endsWith("ating"))) {
    stem = stem.slice(0, -2);
  }
  if (stem.length > 3 && stem.at(-1) === stem.at(-2) && CONSONANT.test(stem.at(-1) ?? "")) stem = stem.slice(0, -1);
  if (stem.length > 3 && stem.endsWith("i")) stem = `${stem.slice(0, -1)}y`;
  return stem;
}

function words(text: string): string[] {
  return normaliseQuoteStrict(text).toLowerCase().replace(/'s\b/g, "").split(/[^a-z0-9]+/).filter(Boolean);
}

function isNumberToken(token: string): boolean {
  return /^[0-9]+[a-z]?$/.test(token) || NUMBER_WORDS.has(token);
}

/** Content lemmas of a text: closed-class words and numbers removed. */
export function contentLemmas(text: string): Set<string> {
  const out = new Set<string>();
  for (const token of words(text)) {
    if (isNumberToken(token) || CLOSED_CLASS.has(token)) continue;
    const value = lemma(token);
    if (value.length < 2 || CLOSED_CLASS.has(value)) continue;
    out.add(value);
  }
  return out;
}

function numberTokens(text: string): Set<string> {
  return new Set(words(text).filter(isNumberToken));
}

// Modal phrases that only state modality; modality is checked on its own, so these are not content.
const MODAL_PHRASES: readonly RegExp[] = [
  /\b(?:is|are|be|was|were)\s+(?:not\s+)?(?:entitled|permitted|allowed|required|obliged|bound|free|able)\s+to\b/gi,
  /\b(?:has|have|had)\s+(?:the\s+)?(?:power|right|discretion)\s+to\b/gi,
  /\bneed\s+not\b/gi,
  /\b(?:does|do|did)\s+not\s+(?:have|need)\s+to\b/gi,
  /\b(?:has|have)\s+to\b/gi,
  /\bcannot\b/gi,
];
// Opening frames that name the cited source in prose. The cited label itself is in the bracket.
const FRAME_OPENERS: readonly RegExp[] = [
  /^(?:under|according\s+to|per)\s+(?:standing\s+orders?|so|speakers['\u2019]?\s+rulings?|sr)\s+[0-9][0-9A-Za-z()/.]*\s*,\s*/i,
  /^(?:standing\s+orders?|so|speakers['\u2019]?\s+rulings?|sr)\s+[0-9][0-9A-Za-z()/.]*\s+(?:provides|states|says)\s+that\s+/i,
];

const ANSWER_POLARITY = /^(yes|no)(?:\s*[,.;:!]|\s+-|\s*\u2014|\s*$)\s*/i;
/** One confusable skeleton: code point to the single Latin letter it reads as. */
const CONFUSABLE_LATIN = "30o.31l.49l.6dm.7cl.a2c.a5y.aaa.bao.c0a.c1a.c2a.c3a.c4a.c5a.c7c.c8e.c9e.cae.cbe.cci.cdi.cei.cfi.d0d.d1n.d2o.d3o.d4o.d5o.d6o.d7x.d8o.d9u.dau.dbu.dcu.ddy.e0a.e1a.e2a.e3a.e4a.e5a.e7c.e8e.e9e.eae.ebe.eci.edi.eei.efi.f1n.f2o.f3o.f4o.f5o.f6o.f8o.f9u.fau.fbu.fcu.fdy.ffy.100a.101a.102a.103a.104a.105a.106c.107c.108c.109c.10ac.10bc.10cc.10dc.10ed.10fd.110d.111d.112e.113e.114e.115e.116e.117e.118e.119e.11ae.11be.11cg.11dg.11eg.11fg.120g.121g.122g.123g.124h.125h.126h.127h.128i.129i.12ai.12bi.12ci.12di.12ei.12fi.130i.131i.134j.135j.136k.137k.139l.13al.13bl.13cl.13dl.13el.13fl.140l.141l.142l.143n.144n.145n.146n.147n.148n.14co.14do.14eo.14fo.150o.151o.154r.155r.156r.157r.158r.159r.15as.15bs.15cs.15ds.15es.15fs.160s.161s.162t.163t.164t.165t.166t.167t.168u.169u.16au.16bu.16cu.16du.16eu.16fu.170u.171u.172u.173u.174w.175w.176y.177y.178y.179z.17az.17bz.17cz.17dz.17ez.17fs.180b.181b.182b.183b.184b.187c.188c.189d.18ad.18bd.18cd.18dg.191f.192f.193g.196l.197l.198k.199k.19al.19dn.19en.19fo.1a0o.1a1o.1a4p.1a5p.1a6r.1abt.1act.1adt.1aet.1afu.1b0u.1b2v.1b3y.1b4y.1b5z.1b6z.1bds.1c0l.1c5d.1c8l.1cbn.1cda.1cea.1cfi.1d0i.1d1o.1d2o.1d3u.1d4u.1d5u.1d6u.1d7u.1d8u.1d9u.1dau.1dbu.1dcu.1dea.1dfa.1e0a.1e1a.1e4g.1e5g.1e6g.1e7g.1e8k.1e9k.1eao.1ebo.1eco.1edo.1f0j.1f2d.1f4g.1f5g.1f8n.1f9n.1faa.1fba.1feo.1ffo.200a.201a.202a.203a.204e.205e.206e.207e.208i.209i.20ai.20bi.20co.20do.20eo.20fo.210r.211r.212r.213r.214u.215u.216u.217u.218s.219s.21at.21bt.21eh.21fh.220n.221d.224z.225z.226a.227a.228e.229e.22ao.22bo.22co.22do.22eo.22fo.230o.231o.232y.233y.234l.235n.236t.23aa.23bc.23cc.23dl.23et.23fs.240z.243b.244u.246e.247e.248j.249j.24bq.24cr.24dr.24ey.24fy.251a.253b.255c.256d.257d.260g.261g.262g.263y.266h.268i.269i.26ai.26bl.26cl.26dl.26fw.271m.272n.273n.274n.275o.27cr.27dr.27er.280r.282s.288t.28bu.28fy.290z.291z.299b.29ch.29dj.29fl.2a0q.2b0h.2b2j.2b3r.2b7w.2b8y.2dbi.2e1l.2e2s.2e3x.37ai.37fj.391a.392b.395e.396z.397h.398o.399l.39ak.39cm.39dn.39fo.3a1p.3a4t.3a5y.3a7x.3b1a.3b3y.3b5e.3b7n.3b8o.3b9i.3bak.3bdv.3bfo.3c1p.3c3o.3c4t.3c5u.3c7x.3d1o.3d2y.3dcf.3f1p.3f2c.3f3j.3f4o.3f9c.3fam.405s.406l.408j.410a.411b.412b.415e.41ak.41cm.41dh.41eo.420p.421c.422t.423y.425x.42cb.430a.432b.433r.435e.43ak.43cm.43dh.43eo.440p.441c.442t.443y.445x.454e.455s.456i.458j.45bh.461w.462b.463b.472o.473o.474v.475v.47dw.48cb.48db.493r.49ak.49ek.4a2h.4aac.4abc.4act.4aey.4afy.4b0y.4b1y.4b2x.4bbh.4bde.4bfe.4c0l.4c7h.4c9h.4cdm.4cfi.4e8o.4e9o.501d.50cg.51bq.51cw.51dw.54du.54fs.555o.561w.563q.566q.570h.578n.57cn.57du.581g.584f.585o.5c0l.5d5l.5d8v.5dfl.5e1o.625l.627l.647o.661l.665o.667v.673l.6beo.6c1o.6c2o.6d5o.6f1l.6f5o.6f7v.6ffo.7c0o.7cal.966o.9e6o.a66o.ae6o.b20o.b66o.be6o.c02o.c66o.c82o.ce6o.d02o.d20o.d66o.d82o.e50o.ed0o.1010o.101do.1040o.10e7y.10ffo.1200u.12d0o.13a0d.13a1r.13a2t.13a3o.13a4u.13a5i.13a6g.13a7k.13a8g.13a9y.13aaa.13abj.13ace.13adh.13aeh.13afh.13b0h.13b1h.13b2h.13b3w.13b4l.13b5l.13b6l.13b7m.13b8l.13b9m.13bam.13bbh.13bcm.13bdy.13beo.13c0g.13c1n.13c2h.13c3z.13c4n.13c5n.13c6q.13c7q.13c8q.13c9q.13caq.13cbq.13ccu.13ces.13cfb.13d0s.13d1s.13d2r.13d3d.13d4w.13d5s.13d6t.13d7d.13d8t.13d9v.13das.13dbd.13del.13dfc.13e2p.13e6k.13e7d.13e9w.13eaw.13ebo.13ecw.13edw.13eew.13efy.13f0y.13f1y.13f2h.13f3g.13f4b.13f5m.13f8y.13f9y.13fay.13fby.13fcy.13fdm.142fv.144cu.146dp.146fd.1472b.1473b.148dj.14aal.1541x.157ch.157dx.1587r.15afb.15b4f.15c5a.15ded.15ead.15f0m.15f7b.166dx.166ex.16b7x.16c1l.16d5k.16d6m.1d00a.1d04c.1d05d.1d07e.1d0aj.1d0bk.1d0dm.1d0fo.1d11o.1d18p.1d1bt.1d1cu.1d20v.1d21w.1d22z.1d26r.1d2ca.1d2eb.1d30d.1d31e.1d33g.1d34h.1d35i.1d36j.1d37k.1d38l.1d39m.1d3an.1d3co.1d3ep.1d3fr.1d40t.1d41u.1d42w.1d43a.1d47b.1d48d.1d49e.1d4dg.1d4fk.1d50m.1d52o.1d56p.1d57t.1d58u.1d5bv.1d62i.1d63r.1d64u.1d65v.1d6cb.1d6dd.1d6ef.1d6fm.1d70n.1d71p.1d72r.1d73r.1d74s.1d75t.1d76z.1d78h.1d7bi.1d7ci.1d7dp.1d7eu.1d80b.1d81d.1d82f.1d83g.1d84k.1d85l.1d86m.1d87n.1d88p.1d89r.1d8as.1d8cy.1d8dx.1d8ez.1d8fa.1d91d.1d92e.1d96i.1d99u.1d9cc.1da0f.1da2g.1dbbz.1e00a.1e01a.1e02b.1e03b.1e04b.1e05b.1e06b.1e07b.1e08c.1e09c.1e0ad.1e0bd.1e0cd.1e0dd.1e0ed.1e0fd.1e10d.1e11d.1e12d.1e13d.1e14e.1e15e.1e16e.1e17e.1e18e.1e19e.1e1ae.1e1be.1e1ce.1e1de.1e1ef.1e1ff.1e20g.1e21g.1e22h.1e23h.1e24h.1e25h.1e26h.1e27h.1e28h.1e29h.1e2ah.1e2bh.1e2ci.1e2di.1e2ei.1e2fi.1e30k.1e31k.1e32k.1e33k.1e34k.1e35k.1e36l.1e37l.1e38l.1e39l.1e3al.1e3bl.1e3cl.1e3dl.1e3em.1e3fm.1e40m.1e41m.1e42m.1e43m.1e44n.1e45n.1e46n.1e47n.1e48n.1e49n.1e4an.1e4bn.1e4co.1e4do.1e4eo.1e4fo.1e50o.1e51o.1e52o.1e53o.1e54p.1e55p.1e56p.1e57p.1e58r.1e59r.1e5ar.1e5br.1e5cr.1e5dr.1e5er.1e5fr.1e60s.1e61s.1e62s.1e63s.1e64s.1e65s.1e66s.1e67s.1e68s.1e69s.1e6at.1e6bt.1e6ct.1e6dt.1e6et.1e6ft.1e70t.1e71t.1e72u.1e73u.1e74u.1e75u.1e76u.1e77u.1e78u.1e79u.1e7au.1e7bu.1e7cv.1e7dv.1e7ev.1e7fv.1e80w.1e81w.1e82w.1e83w.1e84w.1e85w.1e86w.1e87w.1e88w.1e89w.1e8ax.1e8bx.1e8cx.1e8dx.1e8ey.1e8fy.1e90z.1e91z.1e92z.1e93z.1e94z.1e95z.1e96h.1e97t.1e98w.1e99y.1e9aa.1e9bs.1e9df.1ea0a.1ea1a.1ea2a.1ea3a.1ea4a.1ea5a.1ea6a.1ea7a.1ea8a.1ea9a.1eaaa.1eaba.1eaca.1eada.1eaea.1eafa.1eb0a.1eb1a.1eb2a.1eb3a.1eb4a.1eb5a.1eb6a.1eb7a.1eb8e.1eb9e.1ebae.1ebbe.1ebce.1ebde.1ebee.1ebfe.1ec0e.1ec1e.1ec2e.1ec3e.1ec4e.1ec5e.1ec6e.1ec7e.1ec8i.1ec9i.1ecai.1ecbi.1ecco.1ecdo.1eceo.1ecfo.1ed0o.1ed1o.1ed2o.1ed3o.1ed4o.1ed5o.1ed6o.1ed7o.1ed8o.1ed9o.1edao.1edbo.1edco.1eddo.1edeo.1edfo.1ee0o.1ee1o.1ee2o.1ee3o.1ee4u.1ee5u.1ee6u.1ee7u.1ee8u.1ee9u.1eeau.1eebu.1eecu.1eedu.1eeeu.1eefu.1ef0u.1ef1u.1ef2y.1ef3y.1ef4y.1ef5y.1ef6y.1ef7y.1ef8y.1ef9y.1efey.1effy.1fbei.2070o.2071i.207fn.2090a.2091e.2092o.2093x.2095h.2096k.2097l.2098m.2099n.209ap.209bs.209ct.20a1c.20a9w.20abd.20adk.20aet.2102c.210ag.210bh.210ch.210dh.210eh.210fh.2110i.2111i.2112l.2113l.2115n.2119p.211aq.211br.211cr.211dr.2124z.2128z.212ak.212ba.212cb.212dc.212ee.212fe.2130e.2131f.2133m.2134o.2139i.213dy.2145d.2146d.2147e.2148i.2149j.2160i.2164v.2169x.216cl.216dc.216ed.216fm.2170i.2174v.2179x.217cl.217dc.217ed.217fm.2223l.2228v.222au.2296o.229do.22a4t.22c1v.22c3u.22ffe.2361t.236co.2373i.2374p.2376a.2378i.237aa.23fdl.24b6a.24b7b.24b8c.24b9d.24bae.24bbf.24bcg.24bdh.24bei.24bfj.24c0k.24c1l.24c2m.24c3n.24c4o.24c5p.24c6q.24c7r.24c8s.24c9t.24cau.24cbv.24ccw.24cdx.24cey.24cfz.24d0a.24d1b.24d2c.24d3d.24d4e.24d5f.24d6g.24d7h.24d8i.24d9j.24dak.24dbl.24dcm.24ddn.24deo.24dfp.24e0q.24e1r.24e2s.24e3t.24e4u.24e5v.24e6w.24e7x.24e8y.24e9z.2573x.27d9t.292bx.292cx.2a2fx.2a30x.2c60l.2c61l.2c62l.2c63p.2c64r.2c65a.2c66t.2c67h.2c68h.2c69k.2c6ak.2c6bz.2c6cz.2c6em.2c71v.2c72w.2c73w.2c74v.2c78e.2c7ao.2c7cj.2c7dv.2c7es.2c7fz.2c80a.2c81a.2c82b.2c85r.2c88e.2c89e.2c8cz.2c8eh.2c92l.2c93i.2c94k.2c95k.2c98m.2c9an.2c9bn.2c9eo.2c9fo.2ca2p.2ca3p.2ca4c.2ca5c.2ca6t.2ca7t.2ca8y.2ca9u.2cacx.2cadx.2cd0l.2d31o.2d38v.2d39e.2d41o.2d4fl.2d54o.2d55q.2d5dx.3007o.a4d0b.a4d1p.a4d2d.a4d3d.a4d4t.a4d5t.a4d6g.a4d7k.a4d8k.a4d9j.a4dac.a4dcz.a4ddf.a4dfm.a4e0n.a4e1l.a4e2s.a4e3r.a4e6v.a4e7h.a4eaw.a4ebx.a4ecy.a4eea.a4f0e.a4f2l.a4f3o.a4f4u.a647i.a695h.a6dfv.a730f.a731s.a740k.a741k.a742k.a743k.a744k.a745k.a748l.a749l.a74ao.a74bo.a74co.a74do.a750p.a751p.a752p.a753p.a754p.a755p.a756q.a757q.a758q.a759q.a75ev.a75fv.a761w.a78el.a790n.a791n.a792c.a793c.a794c.a795h.a796b.a797b.a798f.a799f.a79fu.a7a0g.a7a1g.a7a2k.a7a3k.a7a4n.a7a5n.a7a6r.a7a7r.a7a8s.a7a9s.a7aah.a7adl.a7afq.a7b2j.a7b3x.a7b4b.a7b8u.a7b9u.a7c4c.a7c5s.a7c6z.a7c7d.a7c8d.a7c9s.a7cas.a7ccs.a7cds.a7f2c.a7f3f.a7f4q.ab32e.ab34e.ab35f.ab37l.ab38l.ab39l.ab3am.ab3bn.ab3do.ab3eo.ab47r.ab48r.ab49r.ab4eu.ab52u.ab56x.ab57x.ab58x.ab59x.ab5ay.ab70a.ab71e.ab72i.ab73o.ab74o.ab75i.ab76g.ab77k.ab78g.ab79g.ab7ag.ab7bg.ab7cg.ab7dh.ab7eh.ab7fh.ab80h.ab81r.ab82h.ab83w.ab84l.ab85l.ab86l.ab87l.ab88l.ab89m.ab8am.ab8bm.ab8cm.ab8dm.ab8eo.ab91n.ab92n.ab93z.ab94n.ab95n.ab96q.ab97q.ab98q.ab99q.ab9aq.ab9bq.ab9cu.ab9es.ab9fs.aba0s.aba1s.aba2s.aba3d.aba4t.aba5d.aba6t.aba7d.aba8t.aba9v.abaas.ababd.abafc.abb9w.abbaw.abbbo.abbcw.abbdw.abbew.abbfy.fba4o.fba5o.fba6o.fba7o.fba8o.fba9o.fbaao.fbabo.fbaco.fbado.fcd9o.fd3cl.fd3dl.fe81l.fe82l.fe87l.fe88l.fe8dl.fe8el.fee9o.feeao.feebo.feeco.ff21a.ff22b.ff23c.ff24d.ff25e.ff26f.ff27g.ff28h.ff29i.ff2aj.ff2bk.ff2cl.ff2dm.ff2en.ff2fo.ff30p.ff31q.ff32r.ff33s.ff34t.ff35u.ff36v.ff37w.ff38x.ff39y.ff3az.ff41a.ff42b.ff43c.ff44d.ff45e.ff46f.ff47g.ff48h.ff49i.ff4aj.ff4bk.ff4cl.ff4dm.ff4en.ff4fo.ff50p.ff51q.ff52r.ff53s.ff54t.ff55u.ff56v.ff57w.ff58x.ff59y.ff5az.ffe8l.1018en.10196x.10197v.10282b.10286e.10287f.1028al.10290x.10292o.10295p.10296s.10297t.102a0a.102a1b.102a2c.102a5f.102abo.102b0m.102b1t.102b2y.102b4x.102cfh.102f5z.10300a.10301b.10302c.10303d.10304e.10305v.10306z.10307h.10309l.1030ak.1030bl.1030cm.1030dn.1030fo.10310p.10311m.10314s.10315t.10316u.10317x.1031af.10320l.10322x.10330a.10331b.10332g.10333d.10334e.10335q.10337h.10339i.1033ak.1033bl.1033cm.1033dn.1033ej.1033fo.10342r.10343s.10344t.10345w.10346f.10349o.10404o.10415c.1041bl.10420s.1042co.1043dc.10448s.104b4r.104c2o.104ceu.104eao.104f6u.10513n.10516o.10518k.1051cc.1051dv.10525f.10526l.10527x.107a5q.114c5w.114d0o.11706v.1170aw.1170ew.1170fw.118a0v.118a2f.118a3l.118a4y.118a6e.118a9z.118aee.118b2l.118b5o.118b8u.118bct.118c0v.118c1s.118c2f.118c3i.118c4z.118c8o.118d7o.118d8u.118dcy.118e0o.118e5z.118e6w.118e9c.118ecx.118efw.118f2c.16f08v.16f0at.16f16l.16f28l.16f35r.16f3as.16f40a.16f42u.16f43y.1ccd6a.1ccd7b.1ccd8c.1ccd9d.1ccdae.1ccdbf.1ccdcg.1ccddh.1ccdel.1ccdfj.1cce0k.1cce1l.1cce2m.1cce3n.1cce4o.1cce5p.1cce6q.1cce7r.1cce8s.1cce9t.1cceau.1ccebv.1ccecw.1ccedx.1cceey.1ccefz.1ccf0o.1ccf1l.1d20dv.1d213f.1d216r.1d21ao.1d22al.1d400a.1d401b.1d402c.1d403d.1d404e.1d405f.1d406g.1d407h.1d408i.1d409j.1d40ak.1d40bl.1d40cm.1d40dn.1d40eo.1d40fp.1d410q.1d411r.1d412s.1d413t.1d414u.1d415v.1d416w.1d417x.1d418y.1d419z.1d41aa.1d41bb.1d41cc.1d41dd.1d41ee.1d41ff.1d420g.1d421h.1d422i.1d423j.1d424k.1d425l.1d426m.1d427n.1d428o.1d429p.1d42aq.1d42br.1d42cs.1d42dt.1d42eu.1d42fv.1d430w.1d431x.1d432y.1d433z.1d434a.1d435b.1d436c.1d437d.1d438e.1d439f.1d43ag.1d43bh.1d43ci.1d43dj.1d43ek.1d43fl.1d440m.1d441n.1d442o.1d443p.1d444q.1d445r.1d446s.1d447t.1d448u.1d449v.1d44aw.1d44bx.1d44cy.1d44dz.1d44ea.1d44fb.1d450c.1d451d.1d452e.1d453f.1d454g.1d456i.1d457j.1d458k.1d459l.1d45am.1d45bn.1d45co.1d45dp.1d45eq.1d45fr.1d460s.1d461t.1d462u.1d463v.1d464w.1d465x.1d466y.1d467z.1d468a.1d469b.1d46ac.1d46bd.1d46ce.1d46df.1d46eg.1d46fh.1d470i.1d471j.1d472k.1d473l.1d474m.1d475n.1d476o.1d477p.1d478q.1d479r.1d47as.1d47bt.1d47cu.1d47dv.1d47ew.1d47fx.1d480y.1d481z.1d482a.1d483b.1d484c.1d485d.1d486e.1d487f.1d488g.1d489h.1d48ai.1d48bj.1d48ck.1d48dl.1d48em.1d48fn.1d490o.1d491p.1d492q.1d493r.1d494s.1d495t.1d496u.1d497v.1d498w.1d499x.1d49ay.1d49bz.1d49ca.1d49ec.1d49fd.1d4a2g.1d4a5j.1d4a6k.1d4a9n.1d4aao.1d4abp.1d4acq.1d4aes.1d4aft.1d4b0u.1d4b1v.1d4b2w.1d4b3x.1d4b4y.1d4b5z.1d4b6a.1d4b7b.1d4b8c.1d4b9d.1d4bbf.1d4bdh.1d4bei.1d4bfj.1d4c0k.1d4c1l.1d4c2m.1d4c3n.1d4c5p.1d4c6q.1d4c7r.1d4c8s.1d4c9t.1d4cau.1d4cbv.1d4ccw.1d4cdx.1d4cey.1d4cfz.1d4d0a.1d4d1b.1d4d2c.1d4d3d.1d4d4e.1d4d5f.1d4d6g.1d4d7h.1d4d8i.1d4d9j.1d4dak.1d4dbl.1d4dcm.1d4ddn.1d4deo.1d4dfp.1d4e0q.1d4e1r.1d4e2s.1d4e3t.1d4e4u.1d4e5v.1d4e6w.1d4e7x.1d4e8y.1d4e9z.1d4eaa.1d4ebb.1d4ecc.1d4edd.1d4eee.1d4eff.1d4f0g.1d4f1h.1d4f2i.1d4f3j.1d4f4k.1d4f5l.1d4f6m.1d4f7n.1d4f8o.1d4f9p.1d4faq.1d4fbr.1d4fcs.1d4fdt.1d4feu.1d4ffv.1d500w.1d501x.1d502y.1d503z.1d504a.1d505b.1d507d.1d508e.1d509f.1d50ag.1d50dj.1d50ek.1d50fl.1d510m.1d511n.1d512o.1d513p.1d514q.1d516s.1d517t.1d518u.1d519v.1d51aw.1d51bx.1d51cy.1d51ea.1d51fb.1d520c.1d521d.1d522e.1d523f.1d524g.1d525h.1d526i.1d527j.1d528k.1d529l.1d52am.1d52bn.1d52co.1d52dp.1d52eq.1d52fr.1d530s.1d531t.1d532u.1d533v.1d534w.1d535x.1d536y.1d537z.1d538a.1d539b.1d53bd.1d53ce.1d53df.1d53eg.1d540i.1d541j.1d542k.1d543l.1d544m.1d546o.1d54as.1d54bt.1d54cu.1d54dv.1d54ew.1d54fx.1d550y.1d552a.1d553b.1d554c.1d555d.1d556e.1d557f.1d558g.1d559h.1d55ai.1d55bj.1d55ck.1d55dl.1d55em.1d55fn.1d560o.1d561p.1d562q.1d563r.1d564s.1d565t.1d566u.1d567v.1d568w.1d569x.1d56ay.1d56bz.1d56ca.1d56db.1d56ec.1d56fd.1d570e.1d571f.1d572g.1d573h.1d574i.1d575j.1d576k.1d577l.1d578m.1d579n.1d57ao.1d57bp.1d57cq.1d57dr.1d57es.1d57ft.1d580u.1d581v.1d582w.1d583x.1d584y.1d585z.1d586a.1d587b.1d588c.1d589d.1d58ae.1d58bf.1d58cg.1d58dh.1d58ei.1d58fj.1d590k.1d591l.1d592m.1d593n.1d594o.1d595p.1d596q.1d597r.1d598s.1d599t.1d59au.1d59bv.1d59cw.1d59dx.1d59ey.1d59fz.1d5a0a.1d5a1b.1d5a2c.1d5a3d.1d5a4e.1d5a5f.1d5a6g.1d5a7h.1d5a8i.1d5a9j.1d5aak.1d5abl.1d5acm.1d5adn.1d5aeo.1d5afp.1d5b0q.1d5b1r.1d5b2s.1d5b3t.1d5b4u.1d5b5v.1d5b6w.1d5b7x.1d5b8y.1d5b9z.1d5baa.1d5bbb.1d5bcc.1d5bdd.1d5bee.1d5bff.1d5c0g.1d5c1h.1d5c2i.1d5c3j.1d5c4k.1d5c5l.1d5c6m.1d5c7n.1d5c8o.1d5c9p.1d5caq.1d5cbr.1d5ccs.1d5cdt.1d5ceu.1d5cfv.1d5d0w.1d5d1x.1d5d2y.1d5d3z.1d5d4a.1d5d5b.1d5d6c.1d5d7d.1d5d8e.1d5d9f.1d5dag.1d5dbh.1d5dci.1d5ddj.1d5dek.1d5dfl.1d5e0m.1d5e1n.1d5e2o.1d5e3p.1d5e4q.1d5e5r.1d5e6s.1d5e7t.1d5e8u.1d5e9v.1d5eaw.1d5ebx.1d5ecy.1d5edz.1d5eea.1d5efb.1d5f0c.1d5f1d.1d5f2e.1d5f3f.1d5f4g.1d5f5h.1d5f6i.1d5f7j.1d5f8k.1d5f9l.1d5fam.1d5fbn.1d5fco.1d5fdp.1d5feq.1d5ffr.1d600s.1d601t.1d602u.1d603v.1d604w.1d605x.1d606y.1d607z.1d608a.1d609b.1d60ac.1d60bd.1d60ce.1d60df.1d60eg.1d60fh.1d610i.1d611j.1d612k.1d613l.1d614m.1d615n.1d616o.1d617p.1d618q.1d619r.1d61as.1d61bt.1d61cu.1d61dv.1d61ew.1d61fx.1d620y.1d621z.1d622a.1d623b.1d624c.1d625d.1d626e.1d627f.1d628g.1d629h.1d62ai.1d62bj.1d62ck.1d62dl.1d62em.1d62fn.1d630o.1d631p.1d632q.1d633r.1d634s.1d635t.1d636u.1d637v.1d638w.1d639x.1d63ay.1d63bz.1d63ca.1d63db.1d63ec.1d63fd.1d640e.1d641f.1d642g.1d643h.1d644i.1d645j.1d646k.1d647l.1d648m.1d649n.1d64ao.1d64bp.1d64cq.1d64dr.1d64es.1d64ft.1d650u.1d651v.1d652w.1d653x.1d654y.1d655z.1d656a.1d657b.1d658c.1d659d.1d65ae.1d65bf.1d65cg.1d65dh.1d65ei.1d65fj.1d660k.1d661l.1d662m.1d663n.1d664o.1d665p.1d666q.1d667r.1d668s.1d669t.1d66au.1d66bv.1d66cw.1d66dx.1d66ey.1d66fz.1d670a.1d671b.1d672c.1d673d.1d674e.1d675f.1d676g.1d677h.1d678i.1d679j.1d67ak.1d67bl.1d67cm.1d67dn.1d67eo.1d67fp.1d680q.1d681r.1d682s.1d683t.1d684u.1d685v.1d686w.1d687x.1d688y.1d689z.1d68aa.1d68bb.1d68cc.1d68dd.1d68ee.1d68ff.1d690g.1d691h.1d692i.1d693j.1d694k.1d695l.1d696m.1d697n.1d698o.1d699p.1d69aq.1d69br.1d69cs.1d69dt.1d69eu.1d69fv.1d6a0w.1d6a1x.1d6a2y.1d6a3z.1d6a4i.1d6a8a.1d6a9b.1d6ace.1d6adz.1d6aeh.1d6afo.1d6b0l.1d6b1k.1d6b3m.1d6b4n.1d6b6o.1d6b8p.1d6b9o.1d6bbt.1d6bcy.1d6bex.1d6c2a.1d6c4y.1d6c8n.1d6c9o.1d6cai.1d6cev.1d6d0o.1d6d2p.1d6d4o.1d6d6u.1d6ddo.1d6e0p.1d6e2a.1d6e3b.1d6e6e.1d6e7z.1d6e8h.1d6e9o.1d6eal.1d6ebk.1d6edm.1d6een.1d6f0o.1d6f2p.1d6f3o.1d6f5t.1d6f6y.1d6f8x.1d6fca.1d6fey.1d702n.1d703o.1d704i.1d708v.1d70ao.1d70cp.1d70eo.1d710u.1d717o.1d71ap.1d71ca.1d71db.1d720e.1d721z.1d722h.1d723o.1d724l.1d725k.1d727m.1d728n.1d72ao.1d72cp.1d72do.1d72ft.1d730y.1d732x.1d736a.1d738y.1d73cn.1d73do.1d73ei.1d742v.1d744o.1d746p.1d748o.1d74au.1d751o.1d754p.1d756a.1d757b.1d75ae.1d75bz.1d75ch.1d75do.1d75el.1d75fk.1d761m.1d762n.1d764o.1d766p.1d767o.1d769t.1d76ay.1d76cx.1d770a.1d772y.1d776n.1d777o.1d778i.1d77cv.1d77eo.1d780p.1d782o.1d784u.1d78bo.1d78ep.1d790a.1d791b.1d794e.1d795z.1d796h.1d797o.1d798l.1d799k.1d79bm.1d79cn.1d79eo.1d7a0p.1d7a1o.1d7a3t.1d7a4y.1d7a6x.1d7aaa.1d7acy.1d7b0n.1d7b1o.1d7b2i.1d7b6v.1d7b8o.1d7bap.1d7bco.1d7beu.1d7c5o.1d7c8p.1d7caf.1d7ceo.1d7cfl.1d7d8o.1d7d9l.1d7e2o.1d7e3l.1d7eco.1d7edl.1d7f6o.1d7f7l.1df09t.1df11l.1df13l.1df16r.1df1ai.1df1bo.1df1dc.1df1es.1df25d.1df26l.1df27n.1df28r.1df29s.1df2at.1e8c7l.1ee00l.1ee24o.1ee64o.1ee80l.1ee84o.1f12bc.1f12cr.1f130a.1f131b.1f132c.1f133d.1f134e.1f135f.1f136g.1f137h.1f138i.1f139j.1f13ak.1f13bl.1f13cm.1f13dn.1f13eo.1f13fp.1f140q.1f141r.1f142s.1f143t.1f144u.1f145v.1f146w.1f147x.1f148y.1f149z.1f16ec.1f708v.1f714o.1f74cc.1f768t.1fbf0o.1fbf1l";
const CONFUSABLE_TO_LATIN: ReadonlyMap<number, string> = new Map(
  CONFUSABLE_LATIN.split(".").map((item) => [Number.parseInt(item.slice(0, -1), 16), item.slice(-1)]),
);

function polarityFoldActive(): boolean {
  return governingCheckEnabled() && governingCheckV2Enabled() && site3UnguardedSpanEnabled();
}

/** Enclosed Latin letters, read off the block that wraps one letter. */
function enclosedLetter(cp: number): string | null {
  if (cp >= 0x1F1E6 && cp <= 0x1F1FF) return String.fromCharCode(0x61 + cp - 0x1F1E6);
  if (cp >= 0x249C && cp <= 0x24B5) return String.fromCharCode(0x61 + cp - 0x249C);
  if (cp >= 0x1F110 && cp <= 0x1F129) return String.fromCharCode(0x61 + cp - 0x1F110);
  if (cp >= 0x1F130 && cp <= 0x1F149) return String.fromCharCode(0x61 + cp - 0x1F130);
  if (cp >= 0x1F150 && cp <= 0x1F169) return String.fromCharCode(0x61 + cp - 0x1F150);
  if (cp >= 0x1F170 && cp <= 0x1F189) return String.fromCharCode(0x61 + cp - 0x1F170);
  if (cp >= 0x24B6 && cp <= 0x24CF) return String.fromCharCode(0x61 + cp - 0x24B6);
  if (cp >= 0x24D0 && cp <= 0x24E9) return String.fromCharCode(0x61 + cp - 0x24D0);
  return null;
}

/**
 * Compatibility decomposition, combining marks removed, emphasis and enclosure
 * wrappers removed, then one confusable mapping onto a Latin letter.
 * Used only while the unguarded-span selector is on.
 */
function foldAnswerPolarity(text: string): string {
  let out = "";
  for (const char of text.normalize("NFC")) {
    if (char === "_" || char === "*" || char === "`" || char === "\u00AD") continue;
    const format = char.codePointAt(0) ?? 0;
    if (/\p{Cf}/u.test(char) && (format < 0xE0000 || format > 0xE007F)) continue;
    const cp = char.codePointAt(0) ?? 0;
    const enclosed = enclosedLetter(cp);
    if (enclosed) { out += enclosed; continue; }
    const mapped = CONFUSABLE_TO_LATIN.get(cp);
    if (mapped) { out += mapped; continue; }
    out += char;
  }
  return out.normalize("NFKD").replace(/\p{M}/gu, "");
}

/** Drop the prefix of value whose polarity fold equals the polarity match. */
function stripFoldedPrefix(value: string, foldedPrefix: string): string {
  let consumed = "";
  for (const char of value) {
    consumed += char;
    if (foldAnswerPolarity(consumed) === foldedPrefix) return value.slice(consumed.length);
  }
  return value.slice(foldedPrefix.length);
}

const ANSWER_TERMINATOR = " \t\n.!,;:。｡．﹒—–-*_`\"'()[]";

/** The folded leading answer word. Terminators are removed; other non-letters stay. */
function foldedAnswerWord(token: string): string {
  let word = foldAnswerPolarity(token);
  while (word && ANSWER_TERMINATOR.includes(word.slice(-1))) word = word.slice(0, -1);
  while (word && ANSWER_TERMINATOR.includes(word.slice(0, 1))) word = word.slice(1);
  return word;
}

function propositionOf(text: string): { proposition: string; polarity: "yes" | "no" | null } {
  let value = normaliseQuoteStrict(text.replace(/\[[^\]]*\]/g, " "));
  let polarity: "yes" | "no" | null = null;
  const fold = polarityFoldActive();
  const source = fold ? foldAnswerPolarity(value) : value;
  const answer = source.match(ANSWER_POLARITY);
  if (answer) {
    polarity = answer[1].toLowerCase() === "yes" ? "yes" : "no";
    value = fold ? stripFoldedPrefix(value, answer[0]) : value.slice(answer[0].length);
  } else if (fold) {
    const token = value.match(/^\s*(\S+)/u)?.[1] ?? "";
    const word = token ? foldedAnswerWord(token) : "";
    const lowered = word.toLowerCase();
    if (lowered === "yes" || lowered === "no") polarity = lowered;
    else if (word && /[^A-Za-z]/u.test(word)) polarity = "no";
    else if ([...token].some((char) => /\p{L}/u.test(char) && !/[A-Za-z]/.test(char))) polarity = "no";
  }
  value = value.replace(/^(?:and|but|or|so)\b[\s,]*/i, "");
  for (const frame of FRAME_OPENERS) value = value.replace(frame, "");
  value = value.replace(/^-\s+/, "").replace(/\s+([.,;:])/g, "$1").trim();
  return { proposition: value, polarity };
}

// Negation frames: the negation they add is checked by the negation check, so their words are not content.
const NEGATION_FRAMES: readonly RegExp[] = [/\bit\s+is\s+not\s+(?:the\s+case|true)\s+that\b/gi];

function coverageText(proposition: string): string {
  let value = proposition.replace(/"/g, " ");
  for (const frame of NEGATION_FRAMES) value = value.replace(frame, " not ");
  for (const phrase of MODAL_PHRASES) value = value.replace(phrase, " ");
  return value;
}

/** Every content lemma and number of the claim is in the span. */
export function covers(claim: Pick<ClaimSegment, "proposition">, span: Pick<WitnessSpan, "text">): boolean {
  const have = contentLemmas(span.text);
  const need = contentLemmas(coverageText(claim.proposition));
  if (need.size === 0) return false;
  for (const item of need) if (!have.has(item)) return false;
  const haveNumbers = numberTokens(span.text);
  for (const item of numberTokens(claim.proposition)) if (!haveNumbers.has(item)) return false;
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// Negation and modality

const NEGATION_MASKS: readonly RegExp[] = [
  /\b(?:not|no)\s+(?:later|earlier|less|more|fewer|sooner)\s+than\b/gi,
  /\bwhether\s+or\s+not\b/gi,
];
const NO_DUTY = /\bneed\s+not\b|\bneedn't\b|\b(?:is|are|be|was|were)\s+not\s+(?:required|obliged|bound)\s+to\b|\b(?:does|do|did)\s+not\s+(?:have|need)\s+to\b|\bnot\s+required\b/gi;
const PROHIBITION = /\b(?:may|must|shall|can|could|should|will)\s+not\b|\bcannot\b|\bcan't\b|\bmustn't\b|\bshan't\b|\b(?:is|are|be|was|were)\s+not\s+(?:permitted|allowed|entitled|able)\b|\bprohibited\b|\bforbidden\b|\b(?:no|neither)\s+(?:[a-z]+\s+){0,3}(?:may|shall|must|can)\b/gi;
const PLAIN_NEGATIVE = /\bnot\b|n't\b|\bnever\b|\bnothing\b|\bnone\b|\bneither\b|\bnor\b|\bno\b/i;

/** The kinds of negation a text holds: prohibition, no_duty and negative. Empty for a positive text. */
export function polarityKinds(text: string): Set<"prohibition" | "no_duty" | "negative"> {
  let value = normaliseQuoteStrict(text).toLowerCase();
  for (const mask of NEGATION_MASKS) value = value.replace(mask, " ");
  const kinds = new Set<"prohibition" | "no_duty" | "negative">();
  if (NO_DUTY.test(value)) kinds.add("no_duty");
  value = value.replace(NO_DUTY, " ");
  if (PROHIBITION.test(value)) kinds.add("prohibition");
  value = value.replace(PROHIBITION, " ");
  if (PLAIN_NEGATIVE.test(value)) kinds.add("negative");
  NO_DUTY.lastIndex = 0;
  PROHIBITION.lastIndex = 0;
  return kinds;
}

const PRACTICE = /\b(?:has|have|had)\s+ruled\b|\bruled\s+that\b|\bheld\s+that\b|\bpractice\b|\bconvention\b/i;
const DUTY = /\b(?:must|shall)\b|\b(?:is|are|be)\s+(?:required|obliged|bound)\s+to\b|\b(?:has|have)\s+to\b|\b(?:is|are)\s+to\s+be\b/i;
const PERMISSION = /\b(?:may|can|could)\b|\b(?:is|are|be)\s+(?:entitled|permitted|allowed|free|able)\s+to\b|\b(?:has|have)\s+(?:the\s+)?(?:power|right|discretion)\s+to\b|\bat\s+(?:the|its|their|his|her)\s+discretion\b|\bthinks?\s+fit\b/i;

/** Modality of a claim or a span scope. Mixed duty and permission is unknown. */
export function claimModality(text: string): Modality {
  const kinds = polarityKinds(text);
  if (kinds.has("no_duty") && kinds.has("prohibition")) return "unknown";
  if (kinds.has("no_duty")) return "no_duty";
  if (kinds.has("prohibition")) return "prohibition";
  let value = normaliseQuoteStrict(text);
  for (const mask of NEGATION_MASKS) value = value.replace(mask, " ");
  if (PRACTICE.test(value)) return "practice";
  const duty = DUTY.test(value);
  const permission = PERMISSION.test(value);
  if (duty && permission) return "unknown";
  if (duty) return "duty";
  if (permission) return "permission";
  return "declarative";
}

/** Modality the question asks about. */
export function questionModality(question: string): "duty" | "permission" | "other" {
  const value = normaliseQuoteStrict(question).toLowerCase();
  if (/^(?:must|shall)\b/.test(value) || /^(?:is|are|was|were)\b[^?]*\b(?:required|obliged|bound)\s+to\b/.test(value) ||
      /^(?:do|does|did)\b[^?]*\b(?:have|need)\s+to\b/.test(value)) return "duty";
  if (/^(?:may|can|could)\b/.test(value) || /^(?:is|are|was|were)\b[^?]*\b(?:allowed|permitted|entitled|able)\s+to\b/.test(value) ||
      /^who\s+(?:may|can|could)\b/.test(value)) return "permission";
  return "other";
}

function modalityCompatible(claim: Modality, witness: Modality): boolean {
  if (claim === "unknown" || witness === "unknown") return false;
  if (claim === witness) return true;
  return claim === "declarative" && witness === "duty";
}

/** Same negation kinds in the claim and the span scope. */
export function checkPolarity(claim: Pick<ClaimSegment, "proposition">, span: Pick<WitnessSpan, "scope">): VerifyCode | null {
  const left = polarityKinds(claim.proposition);
  const right = polarityKinds(span.scope);
  if (left.size !== right.size) return "verify_negation";
  for (const kind of left) if (!right.has(kind)) return "verify_negation";
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Qualification

type MarkerClass = { name: string; members: string[] };
const QUALIFIER_CLASSES: readonly MarkerClass[] = [
  { name: "only_if", members: ["only if"] },
  { name: "condition", members: ["in the event that", "provided that", "whenever", "if", "where", "when"] },
  { name: "exception", members: ["except as", "except", "unless", "other than"] },
  { name: "only", members: ["only", "solely", "exclusively"] },
  { name: "without_leave", members: ["without leave"] },
  { name: "consent", members: ["with the leave of", "by leave", "with the agreement of", "with the consent of", "with the concurrence of", "with the approval of", "at the request of", "on the motion of", "on the recommendation of"] },
  { name: "not_later_than", members: ["not later than", "no later than"] },
  { name: "as_soon_as", members: ["as soon as"] },
  { name: "before", members: ["before"] },
  { name: "after", members: ["after"] },
  { name: "until", members: ["until"] },
  { name: "within", members: ["within"] },
  { name: "while", members: ["while"] },
  { name: "at_least", members: ["at least"] },
  { name: "not_less_than", members: ["not less than"] },
  { name: "not_more_than", members: ["not more than", "no more than"] },
  { name: "subject_to", members: ["subject to"] },
  { name: "despite", members: ["despite"] },
  { name: "notwithstanding", members: ["notwithstanding"] },
  { name: "joint", members: ["jointly", "together with"] },
  { name: "on_behalf_of", members: ["on behalf of"] },
  { name: "in_the_absence_of", members: ["in the absence of"] },
];
const ALL_MARKERS = QUALIFIER_CLASSES
  .flatMap((group) => group.members.map((member) => ({ member, group: group.name })))
  .sort((a, b) => b.member.length - a.member.length);
const MARKER_PATTERN = new RegExp(`\\b(?:${ALL_MARKERS.map((item) => item.member.replace(/ /g, "\\s+")).join("|")})\\b`, "gi");

/** Qualifier markers in a text, longest first, with the arm that follows each. */
export function qualifierMarkers(text: string): Array<{ group: string; member: string; arm: string }> {
  const value = normaliseQuoteStrict(text);
  const found: Array<{ group: string; member: string; arm: string; index: number; end: number }> = [];
  for (const match of value.matchAll(MARKER_PATTERN)) {
    const member = match[0].toLowerCase().replace(/\s+/g, " ");
    const group = ALL_MARKERS.find((item) => item.member === member)?.group ?? "";
    found.push({ group, member, arm: "", index: match.index ?? 0, end: (match.index ?? 0) + match[0].length });
  }
  found.forEach((item, position) => {
    const next = found[position + 1]?.index ?? value.length;
    const tail = value.slice(item.end, next);
    item.arm = tail.split(/[,;.:]|\s-\s|-$/)[0].trim();
  });
  return found.map(({ group, member, arm }) => ({ group, member, arm }));
}

function claimHasGroup(claimText: string, group: string): boolean {
  return qualifierMarkers(claimText).some((item) => item.group === group);
}

const NAMED_XREF = /\b(?:Standing\s+Orders?|SO)\s+([0-9]+[A-Z]?)((?:\([0-9A-Za-z]+\))*)|\bAppendix\s+([A-Z])\b|\bparagraph\s+\(([0-9A-Za-z]+)\)/g;
const OPEN_XREF = /\b(?:as\s+otherwise\s+provided|except\s+as\s+(?:otherwise\s+)?provided|as\s+provided\s+(?:in|by|under)\s+these\s+Standing\s+Orders|in\s+accordance\s+with\s+these\s+Standing\s+Orders|under\s+these\s+Standing\s+Orders|other\s+provisions?\s+of\s+these\s+Standing\s+Orders|any\s+other\s+Standing\s+Order)\b(?!\s+(?:in|by|under)?\s*(?:Standing\s+Order\s+[0-9]|SO\s+[0-9]|paragraph\s+\(|Appendix\s+[A-Z]))/i;

type QualContext = { answerCitations: readonly string[]; authorities: readonly VerifierUnit[]; hop: number };

function carried(claimText: string, marker: { group: string; arm: string }): boolean {
  if (!claimHasGroup(claimText, marker.group)) return false;
  const claimLemmas = contentLemmas(claimText);
  for (const item of contentLemmas(marker.arm)) if (!claimLemmas.has(item)) return false;
  const claimNumbers = numberTokens(claimText);
  for (const item of numberTokens(marker.arm)) if (!claimNumbers.has(item)) return false;
  return true;
}

function referencedRegion(match: RegExpMatchArray, span: WitnessSpan, context: QualContext): { unit: VerifierUnit; citation: string } | null {
  if (match[4] !== undefined) {
    const citation = `${span.unit.citationLabel}(${match[4]})`;
    const cited = context.answerCitations.some((token) => citationTokenMatchesLabel(token, span.unit.citationLabel) &&
      (token.replace(/\s+/g, "") === span.unit.citationLabel.replace(/\s+/g, "") || token.replace(/\s+/g, "").startsWith(citation.replace(/\s+/g, ""))));
    return cited ? { unit: span.unit, citation } : null;
  }
  const label = match[3] !== undefined ? `Appendix ${match[3]}` : `SO ${match[1]}`;
  const unit = context.authorities.find((item) => citationTokenMatchesLabel(label, item.citationLabel));
  if (!unit) return null;
  const cited = context.answerCitations.some((token) => citationTokenMatchesLabel(token, unit.citationLabel));
  if (!cited) return null;
  return { unit, citation: `${label}${match[2] ?? ""}` };
}

/** Every qualifier in the span scope is carried by the claim; named cross-references are checked one hop. */
export function checkQualifications(claim: Pick<ClaimSegment, "proposition">, span: WitnessSpan, context: QualContext): VerifyCode | null {
  const claimText = claim.proposition;
  if (OPEN_XREF.test(span.scope)) return "verify_xref_unchecked";
  for (const marker of qualifierMarkers(span.scope)) {
    if (!carried(claimText, marker)) return "verify_qual_dropped";
  }
  for (const item of span.listItems) {
    const claimLemmas = contentLemmas(claimText);
    for (const word of contentLemmas(item)) if (!claimLemmas.has(word)) return "verify_qual_dropped";
  }
  for (const match of span.scope.matchAll(NAMED_XREF)) {
    if (context.hop > 0) return "verify_xref_unchecked";
    const target = referencedRegion(match, span, context);
    if (!target) return "verify_xref_unchecked";
    const spans = witnessCandidates(target.unit, target.citation);
    if (!spans || spans.length === 0) return "verify_xref_unchecked";
    const need = contentLemmas(claimText);
    let best: WitnessSpan | null = null;
    let bestOverlap = -1;
    for (const candidate of spans.filter((item) => item.kind === "sentence")) {
      const have = contentLemmas(candidate.text);
      const overlap = [...need].filter((word) => have.has(word)).length;
      if (overlap > bestOverlap) { best = candidate; bestOverlap = overlap; }
    }
    if (!best) return "verify_xref_unchecked";
    const nested = checkQualifications(claim, best, { ...context, hop: context.hop + 1 });
    if (nested) return nested === "verify_qual_dropped" ? "verify_qual_dropped" : "verify_xref_unchecked";
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Holder

function actorMentions(text: string): GranteeHead[] {
  const list = granteeWords(text);
  const out: GranteeHead[] = [];
  list.forEach((word, index) => {
    const head = granteeFold(word);
    if (!GRANTEE_ACTOR_HEADS.has(head)) return;
    if (index + 1 < list.length && GRANTEE_ACTOR_HEADS.has(granteeFold(list[index + 1]))) return;
    const pre: string[] = [];
    for (let back = index - 1; back >= 0 && pre.length < 3; back--) {
      const value = list[back];
      if (CLOSED_CLASS.has(value) || ["no", "neither", "another", "other", "each", "every", "any"].includes(value)) break;
      pre.unshift(granteeFold(value));
    }
    out.push({ head, pre });
  });
  return out;
}

function sameActor(left: GranteeHead, right: GranteeHead): boolean {
  return granteeHeadMatches(left, right) && granteeHeadMatches(right, left);
}

type HolderRead = { kind: "named"; actors: GranteeHead[]; joint: boolean } | { kind: "agentless" } | { kind: "unparsed" } | { kind: "none" };

function modalClauses(text: string): GranteeClause[] {
  return granteeClauses(text).filter((clause) => !clause.copula && clause.verbStem);
}

function regionBeforeModal(clause: GranteeClause): string {
  const at = clause.sentence.indexOf(clause.after);
  const before = at >= 0 ? clause.sentence.slice(0, at) : clause.sentence;
  return before.replace(/\b(?:may|must|shall)\s*(?:not|never)?\s*$/i, "");
}

function readClauseHolder(clause: GranteeClause): HolderRead {
  if (clause.passive) {
    if (clause.byActors.length === 0) return { kind: "agentless" };
    return { kind: "named", actors: clause.byActors.flatMap((conjunct) => conjunct.heads), joint: false };
  }
  if (clause.universal) {
    const actors = actorMentions(regionBeforeModal(clause));
    return actors.length > 0 ? { kind: "named", actors: actors.slice(-1), joint: false } : { kind: "unparsed" };
  }
  const grantees = granteeClauseGrantees(clause);
  if (!grantees || grantees.length === 0) return { kind: "unparsed" };
  const subjectText = regionBeforeModal(clause).toLowerCase();
  const joint = grantees.length > 1 && /\band\b/.test(subjectText) && !/\bor\b/.test(subjectText);
  return { kind: "named", actors: grantees.flatMap((conjunct) => conjunct.heads), joint };
}

function clauseForVerb(clauses: GranteeClause[], verbLemmas: Set<string>): GranteeClause | null {
  return clauses.find((clause) => verbLemmas.has(lemma(clause.verb)) || verbLemmas.has(lemma(clause.verbStem))) ?? null;
}

function claimHolder(proposition: string): { read: HolderRead; verbs: Set<string>; clause: GranteeClause | null } {
  const clauses = modalClauses(proposition);
  if (clauses.length > 0) {
    const clause = clauses[0];
    return { read: readClauseHolder(clause), verbs: new Set([lemma(clause.verb), lemma(clause.verbStem)]), clause };
  }
  const actors = actorMentions(proposition);
  return { read: actors.length > 0 ? { kind: "named", actors: actors.slice(0, 1), joint: false } : { kind: "none" }, verbs: contentLemmas(proposition), clause: null };
}

function spanHolder(span: WitnessSpan, verbs: Set<string>): { read: HolderRead; clause: GranteeClause | null } {
  const clauses = modalClauses(span.text);
  if (clauses.length > 0) {
    const clause = clauseForVerb(clauses, verbs);
    if (!clause) return { read: { kind: "unparsed" }, clause: null };
    return { read: readClauseHolder(clause), clause };
  }
  const actors = actorMentions(span.text);
  return { read: actors.length > 0 ? { kind: "named", actors: actors.slice(0, 1), joint: false } : { kind: "none" }, clause: null };
}

type HolderClearance = {
  governingCheck?: boolean;
  /** Test override. Absent reads OPEN_ORDER_GOVERNING_CHECK_V2, and only when governingCheck is set. */
  governingCheckV2?: boolean;
  attestations?: ReadonlyMap<string, GranteeAttestationBundle>;
  setting?: string;
  servedClaim?: string;
};

const V2_DEFERRED_HOLDER_FORMS: ReadonlySet<string> = new Set([
  "NAMED_ACTOR_DUTY",
  "TIMING_DEFERRAL",
  "PASSIVE_MAY",
  "SUBJECTLESS_PROHIBITION",
]);

function v2HolderActive(clearance?: HolderClearance): boolean {
  if (clearance?.governingCheck !== true) return false;
  if (clearance.governingCheckV2 === false) return false;
  if (clearance.governingCheckV2 === true) return true;
  return governingCheckV2Enabled() && governingCheckEnabled();
}

/** Outside-span rejection for an unguarded named-may unit. Off unless v2 is active and the selector is exactly "1". */
function unguardedSpanActive(clearance?: HolderClearance): boolean {
  return v2HolderActive(clearance) && site3UnguardedSpanEnabled();
}

function deferredHolderBundle(
  span: WitnessSpan,
  clearance?: HolderClearance,
): GranteeAttestationBundle | null {
  if (!v2HolderActive(clearance)) return null;
  const bundle = clearance?.attestations?.get(span.unit.sectionId);
  if (!bundle || !V2_DEFERRED_HOLDER_FORMS.has(bundle.attestation.formEnum)) return null;
  return bundle;
}

function deferredHolderClears(
  claim: Pick<ClaimSegment, "proposition" | "isFirstBottomLine" | "text">,
  span: WitnessSpan,
  question: string,
  clearance: HolderClearance | undefined,
  bundle: GranteeAttestationBundle | null | undefined,
): boolean {
  return governingCheckClearsHolder({
    governingCheck: clearance?.governingCheck === true,
    bundle,
    unit: span.unit,
    question,
    setting: clearance?.setting ?? "",
    spanText: span.text,
    servedClaim: clearance?.servedClaim ?? claim.text ?? claim.proposition,
  });
}

/** The unit-level grantee guard, the same call Site 1 makes before an attestation can clear it. */
function baseGranteeGuardWithholds(span: WitnessSpan, question: string): boolean {
  return granteeGuard("", span.unit.sectionContent, {
    question,
    label: span.unit.citationLabel,
  }).fires;
}

/** The claim holder is the span grantee; the asked actor, when the question names one, must be the holder. */
export function checkHolder(
  claim: Pick<ClaimSegment, "proposition" | "isFirstBottomLine" | "text">,
  span: WitnessSpan,
  question: string,
  clearance?: HolderClearance,
): VerifyCode | null {
  const fromClaim = claimHolder(claim.proposition);
  const fromSpan = spanHolder(span, fromClaim.verbs);
  const asked = granteeAskedActor(question);
  const claimActors = fromClaim.read.kind === "named" ? fromClaim.read.actors : [];
  if (fromSpan.read.kind === "unparsed") return "verify_holder_null_parse";
  if (fromClaim.read.kind === "unparsed") return "verify_holder_null_parse";
  if (fromSpan.read.kind === "named") {
    if (claimActors.length === 0) return fromClaim.read.kind === "agentless" ? "verify_holder_agentless" : "verify_holder_other";
    const spanActors = fromSpan.read.actors;
    for (const actor of claimActors) if (!spanActors.some((other) => sameActor(actor, other))) return "verify_holder_other";
    if (fromSpan.read.joint) {
      for (const actor of spanActors) if (!claimActors.some((other) => sameActor(actor, other))) return "verify_holder_other";
    }
  } else if (claimActors.length > 0) {
    return fromSpan.read.kind === "agentless" ? "verify_holder_agentless" : "verify_holder_null_parse";
  }
  if (asked) {
    const askedHead = { head: asked.head, pre: asked.pre };
    const aboutAsked = claimActors.some((actor) => sameActor(actor, askedHead));
    if (claim.isFirstBottomLine || aboutAsked) {
      const servedClaim = clearance?.servedClaim ?? claim.text ?? claim.proposition;
      const composedClears = unguardedSpanActive(clearance)
        && !baseGranteeGuardWithholds(span, question)
        && unguardedNamedMaySourceSpanClears({
          content: span.unit.sectionContent,
          question,
          label: span.unit.citationLabel,
          path: span.unit.path,
          heading: span.unit.heading,
          spanText: span.text,
          servedClaim,
        }) === true;
      if (!composedClears && (fromSpan.read.kind !== "named" || !fromSpan.read.actors.some((actor) => sameActor(actor, askedHead)))) {
        const bundle = deferredHolderBundle(span, clearance);
        const form = bundle?.attestation.formEnum;
        if (bundle && (form === "TIMING_DEFERRAL" || form === "SUBJECTLESS_PROHIBITION")) {
          if (!deferredHolderClears(claim, span, question, clearance, bundle)) return "verify_holder_asked";
        } else {
          return "verify_holder_asked";
        }
      }
      const clause = fromSpan.clause;
      if (!composedClears && clause && clause.modal === "may" && !clause.negative && granteeHolder(span.text, question, "") !== "holder") {
        const cleared = governingCheckClearsHolder({
          governingCheck: clearance?.governingCheck === true,
          bundle: clearance?.attestations?.get(span.unit.sectionId),
          unit: span.unit,
          question,
          setting: clearance?.setting ?? "",
          spanText: span.text,
          servedClaim: clearance?.servedClaim ?? claim.text ?? claim.proposition,
        });
        if (!cleared) return "verify_holder_asked";
      } else if (
        v2HolderActive(clearance)
        && clause
        && clause.modal === "may"
        && !clause.negative
        && granteeHolder(span.text, question, "") === "holder"
        && baseGranteeGuardWithholds(span, question)
      ) {
        const bundle = clearance?.attestations?.get(span.unit.sectionId);
        if (!deferredHolderClears(claim, span, question, clearance, bundle)) return "verify_holder_asked";
      }
    }
  }
  const deferred = deferredHolderBundle(span, clearance);
  if (deferred && !deferredHolderClears(claim, span, question, clearance, deferred)) return "verify_holder_asked";
  // A unit admitted only because the guard was cleared still has to be rechecked on every span.
  // An earlier rejection is left as it is.
  if (v2HolderActive(clearance) && baseGranteeGuardWithholds(span, question)) {
    const bundle = clearance?.attestations?.get(span.unit.sectionId);
    if (!deferredHolderClears(claim, span, question, clearance, bundle)) return "verify_holder_asked";
  }
  // The recheck above does not run for an unguarded named-may unit. Close that acceptance here.
  if (unguardedSpanActive(clearance) && !baseGranteeGuardWithholds(span, question)) {
    const bundle = clearance?.attestations?.get(span.unit.sectionId);
    const servedClaim = clearance?.servedClaim ?? claim.text ?? claim.proposition;
    if (bundle?.attestation.formEnum === "NAMED_ACTOR_MAY") {
      const verified = verifyV1AttestationForUnit(bundle, span.unit, question, clearance?.setting ?? "");
      const within = verified && spanWithinAttestedGrant({
        content: span.unit.sectionContent,
        question,
        path: span.unit.path,
        heading: span.unit.heading,
        clauseText: bundle.clauseText,
        spanText: span.text,
        bundle,
      });
      const honoured = within && attestedNamedMayClaimHonoured({
        content: span.unit.sectionContent,
        question,
        path: span.unit.path,
        heading: span.unit.heading,
        clauseText: bundle.clauseText,
        servedClaim,
      });
      if (!verified || !within || !honoured) return "verify_holder_asked";
    } else if (bundle) {
      const derived = unguardedNamedMaySourceClause(span.unit.sectionContent, question, span.unit.citationLabel, span.unit.path, span.unit.heading);
      if (derived.status !== "not-named-may") return "verify_holder_asked";
    } else {
      const clears = unguardedNamedMaySourceSpanClears({
        content: span.unit.sectionContent,
        question,
        label: span.unit.citationLabel,
        path: span.unit.path,
        heading: span.unit.heading,
        spanText: span.text,
        servedClaim,
      });
      if (clears === false) return "verify_holder_asked";
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Segments

const SUBSTANTIVE = new Set(["Bottom line:", "What this means:", "Your options:", "Risks or constraints:"]);
const AUTHORITY_SECTIONS = new Set(["Best authorities to inspect or cite:", "Possibly relevant, not confirmed to apply:"]);
const OTHER_HEADINGS = new Set(["Evidence gap:"]);

function quotesIn(text: string): string[] {
  return [...normaliseQuoteStrict(text).matchAll(/"([^"]+)"/g)].map((match) => match[1]);
}

/** Sentences of a line; a bracket group right after a full stop belongs to the sentence before it. */
function splitOutsideQuotes(line: string): string[] {
  const parts: string[] = [];
  let inQuote = false;
  let start = 0;
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if (char === "\"") inQuote = !inQuote;
    else if (char === "\u201C") inQuote = true;
    else if (char === "\u201D") inQuote = false;
    else if (!inQuote && /[.!?]/.test(char) && /\s/.test(line[index + 1] ?? "") && /\S/.test(line.slice(index + 1))) {
      parts.push(line.slice(start, index + 1));
      start = index + 1;
    }
  }
  parts.push(line.slice(start));
  return parts.map((part) => part.trim()).filter(Boolean);
}

function lineSentences(line: string): string[] {
  const raw = splitOutsideQuotes(line);
  const out: string[] = [];
  for (const part of raw) {
    const lead = part.match(/^((?:\[[^\]]*\]\s*)+)(.*)$/);
    if (lead && out.length > 0) {
      out[out.length - 1] = `${out[out.length - 1]} ${lead[1].trim()}`;
      if (lead[2].trim()) out.push(lead[2].trim());
      continue;
    }
    out.push(part);
  }
  const merged: string[] = [];
  for (let index = 0; index < out.length; index++) {
    const answerWord = polarityFoldActive() ? foldAnswerPolarity(out[index]) : out[index];
    if (/^(?:yes|no)[.!,]?$/i.test(answerWord) && index + 1 < out.length) {
      merged.push(`${out[index]} ${out[index + 1]}`);
      index++;
    } else {
      merged.push(out[index]);
    }
  }
  return merged;
}

/** Pieces of a sentence, split after each bracket group that is followed by more words. */
function sentencePieces(sentence: string): string[] {
  const pieces: string[] = [];
  let rest = sentence;
  for (;;) {
    const match = rest.match(/^(.*?\[[^\]]*\](?:\s*\[[^\]]*\])*)(.*)$/);
    if (!match) break;
    const tail = match[2];
    const tailHasWord = polarityFoldActive()
      ? /[A-Za-z0-9]/.test(foldAnswerPolarity(tail)) || /[^\s.!,;:。｡［］\[\]]/u.test(tail.trim())
      : /[A-Za-z0-9]/.test(tail);
    if (!tailHasWord) { pieces.push(match[1] + tail); rest = ""; break; }
    pieces.push(match[1]);
    rest = tail.trim();
  }
  if (rest.trim()) pieces.push(rest.trim());
  return pieces;
}

/** Claim segments of an answer. Route-written lines and sentences in the exact set are not segments. */
export function claimSegments(answerText: string, routeAuthored: ReadonlySet<string>): { segments: ClaimSegment[]; uncited: string[]; ordered: Array<{ uncited?: string; segment?: ClaimSegment; section?: string | null }> } {
  const segments: ClaimSegment[] = [];
  const uncited: string[] = [];
  const ordered: Array<{ uncited?: string; segment?: ClaimSegment; section?: string | null }> = [];
  let section: string | null = null;
  let firstBottomLineSeen = false;
  const sentencesAuthored = [...routeAuthored].filter((item) => item.startsWith("["));
  for (const rawLine of String(answerText ?? "").split("\n")) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (SUBSTANTIVE.has(trimmed) || AUTHORITY_SECTIONS.has(trimmed) || OTHER_HEADINGS.has(trimmed)) { section = trimmed; continue; }
    if (routeAuthored.has(trimmed)) continue;
    let line = trimmed;
    for (const sentence of sentencesAuthored) {
      if (line.endsWith(` ${sentence}`)) line = line.slice(0, -sentence.length - 1).trim();
    }
    if (!line) continue;
    const body = line.replace(/^[-*\u2022]\s+/, "");
    for (const sentence of lineSentences(body)) {
      for (const piece of sentencePieces(sentence)) {
        const citations = citationTokensInBrackets(piece);
        const { proposition, polarity } = propositionOf(piece);
        if (!/[A-Za-z0-9]/.test(proposition) && citations.length === 0) {
          if (polarity === "no" && governingCheckEnabled() && governingCheckV2Enabled() && site3UnguardedSpanEnabled()) {
            const denied = {
              text: piece,
              proposition: piece,
              citations,
              section,
              isBottomLine: section === "Bottom line:",
              isFirstBottomLine: false,
              answerPolarity: polarity,
              quotes: [],
            };
            segments.push(denied);
            ordered.push({ segment: denied, section });
          }
          continue;
        }
        if (citations.length === 0) {
          uncited.push(piece);
          ordered.push({ uncited: piece, section });
          continue;
        }
        const isBottomLine = section === "Bottom line:";
        const isFirst = isBottomLine && !firstBottomLineSeen;
        if (isBottomLine) firstBottomLineSeen = true;
        const segment = { text: piece, proposition, citations, section, isBottomLine, isFirstBottomLine: isFirst,
          answerPolarity: polarity, quotes: quotesIn(proposition) };
        segments.push(segment);
        ordered.push({ segment });
      }
    }
  }
  return { segments, uncited, ordered };
}

// ---------------------------------------------------------------------------------------------------------------
// Fingerprints and the route-written set

export function textFingerprint(text: string): TextFingerprint {
  const value = String(text ?? "");
  return { length: value.length, sha256: createHash("sha256").update(value, "utf8").digest("hex") };
}

/** What a producer saw: the first `limit` units, each cut to `slice` characters when given. */
export function producerView(units: ReadonlyArray<{ sectionId: string; sectionContent?: string | null }>, options: { limit?: number; slice?: number } = {}): ProducerView {
  const view = new Map<string, TextFingerprint>();
  const picked = options.limit === undefined ? units : units.slice(0, options.limit);
  for (const unit of picked) {
    const text = String(unit.sectionContent ?? "");
    view.set(unit.sectionId, textFingerprint(options.slice === undefined ? text : text.slice(0, options.slice)));
  }
  return view;
}

/** The backstop: a served text must be byte-identical to the text the verifier passed. */
export function servedTextVerified(verified: string | null | undefined, served: string): boolean {
  return typeof verified === "string" && verified === served;
}

// ---------------------------------------------------------------------------------------------------------------
// Main entry

const STAGE_ORDER: readonly VerifyCode[] = [
  "verify_no_witness", "verify_holder_null_parse", "verify_holder_agentless", "verify_holder_other", "verify_holder_asked",
  "verify_qual_dropped", "verify_xref_unchecked", "verify_negation", "verify_modality",
];

function resolveUnit(token: string, authorities: readonly VerifierUnit[]): VerifierUnit | null {
  const matches = authorities.filter((unit) => citationTokenMatchesLabel(token, unit.citationLabel));
  return matches.length === 1 ? matches[0] : null;
}

function spanChecks(segment: ClaimSegment, span: WitnessSpan, input: VerifierInput, answerCitations: string[]): VerifyCode | null {
  if (!covers(segment, span)) return "verify_no_witness";
  if (segment.quotes.length > 0 && !segment.quotes.every((quote) => normaliseQuoteStrict(span.text).includes(normaliseQuoteStrict(quote).replace(/[.,;:]$/, "")))) {
    return "verify_no_witness";
  }
  const holder = checkHolder(segment, span, input.question, {
    governingCheck: input.governingCheck === true,
    attestations: input.granteeAttestations,
    setting: input.forumSetting ?? "",
    servedClaim: segment.text,
  });
  if (holder) return holder;
  const qualification = checkQualifications(segment, span, { answerCitations, authorities: input.authorities, hop: 0 });
  if (qualification) return qualification;
  const polarity = checkPolarity(segment, span);
  if (polarity) return polarity;
  const spanActive = input.governingCheck === true && governingCheckEnabled() && governingCheckV2Enabled() && site3UnguardedSpanEnabled();
  const soften = (text: string) => spanActive ? text.replace(/\bshall\s+(?:apply|govern|operate|bind|hold)\b/gi, "apply") : text;
  if (!modalityCompatible(claimModality(soften(segment.proposition)), claimModality(soften(span.scope)))) return "verify_modality";
  return null;
}

function bottomLineChecks(segment: ClaimSegment, span: WitnessSpan, input: VerifierInput): VerifyCode | null {
  if (segment.answerPolarity === null) return null;
  const unconfirmed = new Set(input.unconfirmedLabels ?? []);
  if (unconfirmed.has(span.unit.citationLabel)) return "verify_holder_asked";
  const askedModality = questionModality(input.question);
  const witnessModality = claimModality(span.scope);
  if (askedModality === "duty" && witnessModality !== "duty" && witnessModality !== "no_duty" && witnessModality !== "prohibition") {
    return "verify_modality_question";
  }
  if (askedModality === "permission" && witnessModality === "duty") return "verify_modality_question";
  let action = String(input.askedAct?.action ?? "").trim();
  let verb = String(input.askedAct?.verb ?? "").trim();
  let object = String(input.askedAct?.object ?? "").trim();
  if (!action && !verb && !object) {
    const parsed = parseQuestionAct(input.question);
    action = parsed.act;
    object = parsed.object;
    verb = parsed.act.split(/\s+/)[0] ?? "";
  }
  if (!action && !verb && !object) return "verify_unparsed";
  if (!quoteAttestsActAndObject(span.text, action || undefined, verb || undefined, object || undefined)) return "verify_bottom_line_composite";
  const kinds = polarityKinds(span.scope);
  if (segment.answerPolarity === "no" && !kinds.has("prohibition") && !kinds.has("no_duty")) return "verify_negation";
  if (qualifierMarkers(span.scope).some((marker) => ["only_if", "condition", "exception"].includes(marker.group))) {
    return "verify_bottom_line_open_condition";
  }
  return null;
}

function verifySegment(segment: ClaimSegment, input: VerifierInput, answerCitations: string[]): VerifyCode | null {
  for (const quote of segment.quotes) {
    let ok = false;
    let code: VerifyCode = "verify_quote_not_verbatim";
    for (const token of segment.citations) {
      const unit = resolveUnit(token, input.authorities);
      if (!unit) continue;
      const region = citedSubitemText(unit.sectionContent, token);
      if (region === null) continue;
      const result = quoteOccursStrict(region, quote);
      if (result.ok) { ok = true; break; }
      code = result.code;
    }
    if (!ok) return code;
  }
  let best: VerifyCode = "verify_no_witness";
  const supportBy = { standing: false, ruling: false };
  let bottomLineFailure: VerifyCode | null = null;
  for (const token of segment.citations) {
    const unit = resolveUnit(token, input.authorities);
    if (!unit) return "verify_cite_unresolved";
    const spans = witnessCandidates(unit, token);
    if (spans === null) return "verify_cite_pin";
    const spanActive = input.governingCheck === true && governingCheckEnabled() && governingCheckV2Enabled() && site3UnguardedSpanEnabled();
    const offered = [...spans, ...chapeauLeadWitnesses(unit, token, segment.text, input.question, spanActive)];
    for (const span of offered) {
      const code = spanChecks(segment, span, input, answerCitations);
      if (code === null) {
        if (segment.isFirstBottomLine) {
          const bottom = bottomLineChecks(segment, span, input);
          if (bottom) { bottomLineFailure ??= bottom; continue; }
        } else if (spanActive && segment.answerPolarity === "no") {
          const kinds = polarityKinds(span.scope);
          if (!kinds.has("prohibition") && !kinds.has("no_duty")) {
            bottomLineFailure ??= "verify_negation";
            continue;
          }
        }
        if (unit.documentCorpus === "speakers_rulings") supportBy.ruling = true;
        else supportBy.standing = true;
        continue;
      }
      if (STAGE_ORDER.indexOf(code) > STAGE_ORDER.indexOf(best)) best = code;
    }
  }
  if (supportBy.standing) return null;
  if (supportBy.ruling) {
    const modality = claimModality(segment.proposition);
    if (["permission", "duty", "prohibition", "no_duty"].includes(modality)) return "verify_regulating_only";
    return null;
  }
  return bottomLineFailure ?? best;
}

/** Withhold-only claim-support check of the exact text about to be served. */
export function verifyClaimSupport(input: VerifierInput): VerifierResult {
  try {
    return verifyUnsafe(input);
  } catch {
    return { ok: false, claims: 0, failedClaims: 0, codes: ["verify_unparsed"] };
  }
}

function joinChapeauLeadClaim(
  ordered: Array<{ uncited?: string; segment?: ClaimSegment; section?: string | null }>,
  input: VerifierInput,
): { segments: ClaimSegment[]; uncited: string[] } | null {
  const kept: Array<{ uncited?: string; segment?: ClaimSegment }> = [];
  let changed = false;
  for (let index = 0; index < ordered.length; index += 1) {
    const current = ordered[index];
    const next = ordered[index + 1]?.segment;
    const head = current?.uncited ?? current?.segment?.proposition ?? "";
    const currentSection = current?.segment?.section ?? current?.section ?? null;
    if (next && head && currentSection === next.section) {
      const raw = `${head} ${next.proposition}`.replace(/\s+/g, " ").trim();
      const parsed = propositionOf(raw);
      const citation = next.citations[0] ?? "";
      const unit = citation ? resolveUnit(citation, input.authorities) : null;
      if (unit && chapeauLeadWitnesses(unit, citation, parsed.proposition, input.question, true).length > 0) {
        const headPolarity = current?.segment?.answerPolarity ?? propositionOf(current?.uncited ?? "").polarity;
        const denied = headPolarity === "no" || next.answerPolarity === "no";
        kept.push({
          segment: {
            ...next,
            text: `${head} ${next.text}`.replace(/\s+/g, " ").trim(),
            proposition: parsed.proposition,
            answerPolarity: denied ? "no" : (parsed.polarity ?? next.answerPolarity),
            quotes: quotesIn(parsed.proposition),
          },
        });
        index += 1;
        changed = true;
        continue;
      }
    }
    if (current) kept.push(current);
  }
  if (!changed) return null;
  const segments: ClaimSegment[] = [];
  const uncited: string[] = [];
  for (const item of kept) {
    if (item.segment) segments.push(item.segment);
    else if (item.uncited) uncited.push(item.uncited);
  }
  return { segments, uncited };
}

function verifyUnsafe(input: VerifierInput): VerifierResult {
  const codes: VerifyCode[] = [];
  const add = (code: VerifyCode) => { if (!codes.includes(code)) codes.push(code); };
  const parsed = claimSegments(input.answerText, input.routeAuthoredLines);
  const spanActive = input.governingCheck === true && governingCheckEnabled() && governingCheckV2Enabled() && site3UnguardedSpanEnabled();
  const joined = spanActive ? joinChapeauLeadClaim(parsed.ordered, input) : null;
  const segments = joined?.segments ?? parsed.segments;
  const uncited = joined?.uncited ?? parsed.uncited;
  let failedClaims = uncited.length;
  if (uncited.length > 0) add("verify_uncited_sentence");
  if (!segments.some((segment) => segment.isBottomLine)) add("verify_bottom_line_missing");
  const answerCitations = segments.flatMap((segment) => segment.citations);
  const citedUnits = new Map<string, VerifierUnit>();
  for (const token of answerCitations) {
    const unit = resolveUnit(token, input.authorities);
    if (unit) citedUnits.set(unit.sectionId, unit);
  }
  if ([...citedUnits.values()].some((unit) => unit.documentCorpus === "standing_orders") && input.corpus?.editionOk !== true) {
    add("verify_corpus_version");
  }
  if (input.producerViews.length === 0 && citedUnits.size > 0) add("verify_text_view");
  for (const unit of citedUnits.values()) {
    const want = textFingerprint(unit.sectionContent);
    for (const view of input.producerViews) {
      const seen = view.get(unit.sectionId);
      if (!seen || seen.length !== want.length || seen.sha256 !== want.sha256) add("verify_text_view");
    }
  }
  for (const segment of segments) {
    const code = verifySegment(segment, input, answerCitations);
    if (code) { failedClaims += 1; add(code); }
  }
  if (codes.length === 0) return { ok: true, claims: segments.length };
  return { ok: false, claims: segments.length, failedClaims, codes };
}
