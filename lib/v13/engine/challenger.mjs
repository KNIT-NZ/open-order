// Drafting engine of the decision pipeline. A decision model chooses and checks; a drafting model writes.
// Decision prompts and thresholds live in ../config and ../adapter.mjs; this engine sees only their verdicts.
// Pure in-memory code. At most two draft calls a question on the plain path, and one more for the last resort.
import crypto from "node:crypto";
import { runVariant as runClose } from "./close.mjs";

export const digest = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v) => (typeof v === "string" ? v : "");
const fault = (kind) => Object.assign(new Error(kind), { kind });

// ---------- text ----------
export function norm(s) {
  return String(s ?? "").normalize("NFKC").replace(/\p{Cf}/gu, "")
    .replace(/[‘’ʼ]/g, "'").replace(/[“”]/g, '"').replace(/[–]/g, "-").replace(/\s+/g, " ").trim();
}
const low = (s) => norm(s).toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");

// Closed classes only: determiners, pronouns, prepositions, conjunctions, auxiliaries, modals.
const FUNC = new Set(("a an the this that these those such any all each every some no none either neither both other another same own " +
  "i me my we us our you your he him his she her it its they them their one ones who whom whose which what whatever whoever " +
  "there here where when whenever wherever whether if unless until till while whilst because since though although as than then so " +
  "and or nor but yet also too only even just not never very more most less least much many few several " +
  "of in on at by for from to into onto with within without about above below under over after before between among through during " +
  "against upon per via out up down off again further once " +
  "is are was were be been being am do does did done doing have has had having " +
  "must shall may might can cannot could will would should ought need needs " +
  "however therefore thus hence otherwise provided except despite notwithstanding subject " +
  "it's that's there's").split(" "));
const PRON = new Set("it they he she them this that these those such one i we you".split(" "));
const DET = new Set("a an the this that these those such any all each every some no either neither both another".split(" "));
const PREP = new Set("of in on at by for from to into with within without about under over after before between among through during against upon".split(" "));
const AUX = new Set("is are was were be been am do does did has have had must shall may might can cannot could will would should".split(" "));

export function stem(w) {
  w = w.replace(/'s$|s'$/, (m) => (m === "s'" ? "s" : "")).replace(/'/g, "");
  if (w.length <= 3 || /\d/.test(w)) return w;
  let s = w;
  if (/ies$/.test(s) && s.length > 4) s = s.slice(0, -3) + "y";
  else if (/(ss|x|ch|sh|z)es$/.test(s)) s = s.slice(0, -2);
  else if (/[^sui]s$/.test(s)) s = s.slice(0, -1);
  if (s.length > 5) s = s.replace(/(ations?|ments?|ings?|edly|ed|ly)$/, "");
  else if (s.length > 4) s = s.replace(/(ed|ing)$/, "");
  s = s.replace(/([b-df-hj-np-tv-z])\1$/, "$1").replace(/e$/, "");
  return s.length >= 3 ? s : w;
}
export const tokens = (s) => low(s).match(/[a-z0-9]+(?:'[a-z]+)?/g) ?? [];
export function content(s) {
  const out = new Set();
  for (const t of tokens(s)) if (!FUNC.has(t) && t.length > 1 && !/^\d+$/.test(t) && !(t in NUMW)) out.add(stem(t));
  return out;
}
const inter = (a, b) => { let n = 0; for (const x of a) if (b.has(x)) n += 1; return n; };
const share = (a, b) => (a.size ? inter(a, b) / a.size : 0);
const union = (...xs) => { const o = new Set(); for (const x of xs) for (const y of x) o.add(y); return o; };

// ---------- numbers ----------
const NUMW = { zero: 0, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40,
  fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, thousand: 1000, half: 0.5, twice: 2 };
const ORDW = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10 };
const REF = /\b(?:standing orders?|sos?|speakers'? rulings?|rulings?|sub-?paragraphs?|paragraphs?|paras?\.?|sub-?clauses?|clauses?|cl|sections?|s|schedules?|sch|parts?|chapters?|appendix [a-z](?: (?:cl|clause|part|table|row))?|tables?|rows?|regulations?|articles?|items?)\s*\(?\d+[a-z]{0,2}(?![a-z])\)?(?:\(\w+\))*(?:(?:\s*(?:,|and|or|to|-)\s*)\(?\d+[a-z]*\)?(?:\(\w+\))*)*/gi;
const stripRefs = (s) => norm(s).replace(REF, " REF ").replace(/\b\d+\/\d+\b/g, " REF ").replace(/\(\d+[a-z]?\)|\([a-z]{1,4}\)/gi, " ").replace(/\b[A-Z][a-z]+ Act \d{4}\b/g, "Act");

/** Quantities in a text, citations and list markers excluded. */
export function numbers(s) {
  let t = stripRefs(s).toLowerCase();
  const out = [];
  t = t.replace(/(\d),(\d{3})\b/g, "$1$2");
  t = t.replace(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/g, (_, h, m, ap) => { out.push("t" + ((+h % 12) + (ap[0] === "p" ? 12 : 0)) + ":" + (m ?? "00")); return " "; });
  t = t.replace(/\b(\d+)\s*\/\s*(\d+)\b/g, (_, a, b) => { out.push(String(+(a / b).toFixed(3))); return " "; });
  t = t.replace(/\b(one|two|three)[- ](thirds?|quarters?|fourths?|fifths?|half)\b/g, (_, a, b) => {
    const n = a === "one" ? 1 : NUMW[a], d = b.startsWith("third") ? 3 : b.startsWith("fifth") ? 5 : b === "half" ? 2 : 4;
    out.push(String(+(n / d).toFixed(3))); return " "; });
  for (const m of t.matchAll(/\b(\d+(?:\.\d+)?)(?:st|nd|rd|th)?\b/g)) out.push(String(+m[1]));
  const ws = t.match(/[a-z]+/g) ?? [];
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i];
    if (w === "one") {
      // "one" is a quantity only before a noun-like word and not as a pronoun.
      const nx = ws[i + 1], pv = ws[i - 1];
      if (nx && !FUNC.has(nx) && !["no", "any", "every", "the", "which", "each", "this", "that"].includes(pv) && !["another"].includes(nx)) out.push("1");
      continue;
    }
    if (w in NUMW) {
      let v = NUMW[w];
      if (v >= 20 && v < 100 && v % 10 === 0) { const nx = ws[i + 1]; const u = nx === "one" ? 1 : NUMW[nx]; if (u && u < 10 && u >= 1) { v += u; i++; } }
      if (ws[i + 1] === "hundred" || ws[i + 1] === "thousand") { v *= NUMW[ws[i + 1]]; i++; }
      out.push(String(v));
    }
  }
  return out;
}
const ordinals = (s) => new Set((low(s).match(/[a-z]+/g) ?? []).filter((w) => w in ORDW).map((w) => ORDW[w]));
const MEASURE = /\b(?:before|after|until|till|within|during|immediately|forthwith|when|whenever|once|while|following|prior|later|earlier|same day|next|previous|preceding|subsequent|annual(?:ly)?|daily|weekly|monthly|noon|midnight|morning|afternoon|evening|(?:mon|tues|wednes|thurs|fri|satur|sun)day|january|february|march|april|june|july|august|september|october|november|december|majority|unanimous(?:ly)?)\b/i;
export const hasMeasure = (s) => numbers(s).length > 0 || MEASURE.test(norm(s)) || /\b(?:minutes?|hours?|days?|weeks?|months?|years?)\b/i.test(s);

// ---------- force ----------
// Closed list of deontics, taken from the condition-data schema.
export const DEONTICS = ["must", "must_not", "may", "may_not", "nothing_requires", "is", "is_not"];
const NEGW = /\b(?:not|never|cannot|no|neither|nor|none|nothing|nobody)\b|n't\b/i;
const FORCE = [
  ["nothing_requires", /\b(?:need not|needn't|(?:is|are|was|were) not (?:required|obliged|bound|necessary)|(?:does|do|did) not (?:need|have) to|(?:isn't|aren't) required|(?:doesn't|don't) (?:need|have) to|no (?:need|requirement|obligation)|not (?:required|necessary) to|nothing (?:in [^,]{0,60} )?requires)\b/i],
  ["must_not", /\b(?:must not|mustn't|shall not|should not|shouldn't|ought not|(?:is|are) not to|(?:is|are) (?:prohibited|forbidden)|(?:is|are) required not to)\b/i],
  ["may_not", /\b(?:may not|cannot|can not|can't|could not|couldn't|(?:is|are) not (?:allowed|permitted|entitled|able)|(?:isn't|aren't) (?:allowed|permitted|entitled|able)|not (?:allowed|permitted|entitled) to|(?:has|have) no (?:power|right|authority)|(?:is|are) unable to)\b/i],
  ["must", /\b(?:must|shall|should(?! be (?:able|allowed|permitted|entitled|free) to)|ought to|(?:is|are) (?:required|obliged|bound) to|(?:has|have) to|needs? to|(?:is|are) to be|(?:it is|is) necessary (?:to|for|that))\b/i],
  ["may", /\b(?:should be (?:able|allowed|permitted|entitled|free) to|may|can|could|(?:is|are) (?:allowed|permitted|entitled|able|free) to|(?:has|have) the (?:power|right) to)\b/i],
];
const unneg = (s) => s.replace(/\b(?:not (?:more|less|fewer|later|earlier|exceeding)|no (?:more|less|fewer|later|earlier)|whether or not|or not|if not|not only|may or may not|not inconsistent)\b/gi, " ");
export const negated = (s) => NEGW.test(unneg(norm(s)));
export const isNeg = (d) => d === "must_not" || d === "may_not" || d === "is_not" || d === "nothing_requires";
const fam = (d) => (d === "must" ? "duty" : d === "may" ? "perm" : d === "must_not" || d === "may_not" ? "ban" : d === "nothing_requires" ? "free" : d === "is_not" ? "neg" : "fact");

/** The first modal in a clause, with its position. */
const RELMODAL = /\b(?:that|which|who|whose \w+)\s+(?:may|might|must|can|cannot|could|should|will|would)\b(?:\s+not)?(?:\s+[\w'-]+){0,8}?(?=\s+(?:must|shall|may|can|cannot|should)\b)/gi;
export function force(clause) {
  const c = norm(clause).replace(RELMODAL, (m) => "#".repeat(m.length));
  let best = null;
  for (const [d, re] of FORCE) {
    const m = re.exec(c);
    if (m && (!best || m.index < best.at || (m.index === best.at && m[0].length > best.len))) best = { d, at: m.index, len: m[0].length };
  }
  if (!best) return { d: negated(c) ? "is_not" : "is", at: -1, len: 0 };
  let d = best.d;
  const subj = c.slice(0, best.at);
  // Negative subject: "No member may ...", "Neither ... may".
  if (/(?:^|,\s*)(?:(?:and|but|or|that|then)\s+)?(?:no|neither|none|nothing|nobody)\b[^,]*$/i.test(subj.trim()) || /\b(?:neither|nor)\b/i.test(subj)) {
    if (d === "may") d = "may_not"; else if (d === "must") d = "must_not";
  }
  return { d, at: best.at, len: best.len };
}
const PERIOD = /\b(?:minutes?|hours?|days?|weeks?|months?|years?|immediately|forthwith|promptly|as soon as|same day|next sitting|following sitting|annual(?:ly)?|daily|weekly|monthly|unlimited|indefinitely|(?:mon|tues|wednes|thurs|fri|satur|sun)day|noon|midnight)\b/i;
const QUANT = /\b(?:majority|unanimous(?:ly)?|all|each|every|no|none|unlimited|half|twice|once|single|sole)\b/i;
export const hasQuantity = (s, form) => numbers(s).length > 0 || (form === "count" ? QUANT : PERIOD).test(norm(s));

// ---------- splitting ----------
const ABBR = /(?:\b(?:p|pp|vol|para|paras|cl|s|ss|no|nos|mr|mrs|ms|dr|hon|st|rt|e\.g|i\.e|cf|viz|etc|reg|sch)|\b[A-Z])\.$/i;
export function sentences(text) {
  const t = norm(text); const out = []; let start = 0, depth = 0, q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    else if (ch === '"') q = !q;
    if (depth || q) continue;
    if (".!?".includes(ch) || (ch === ")" && t[i - 1] === ".")) {
      let j = i + 1;
      if (t[j] !== " ") continue;
      const rest = t.slice(j + 1);
      if (!/^(?:["(\[]?[A-Z0-9]|\()/.test(rest)) continue;
      if (ch === "." && ABBR.test(t.slice(Math.max(0, i - 6), i + 1))) continue;
      if (ch === "." && /(?:^|\s)\d{1,2}$/.test(t.slice(start, i))) continue;
      out.push(t.slice(start, j).trim()); start = j + 1;
    }
  }
  const tail = t.slice(start).trim(); if (tail) out.push(tail);
  // An unbalanced quote or bracket must not swallow the paragraph.
  if (out.length === 1 && (depth || q)) return t.split(/(?<=[a-z0-9)\]]{2}[.!?])\s+(?=[A-Z])/).map((x) => x.trim()).filter(Boolean);
  return out;
}

const MARK = /^(?:\((\d{1,3}[A-Z]{0,2}|[a-z]{1,4})\)|(\d{1,2})\.|•)\s*/;
const ROMAN = /^(?:i{1,3}|iv|vi{0,3}|ix|x)$/;
const isRevoked = (t) => /^\[?revoked\b[^\]]*\]?\.?$/i.test(norm(t));
const CITE_LINE = /^(?:\(\d+\)[, ]*)*(?:(?:18|19|20)\d\d,\s*(?:Vol\.?\s*)?\d+|.{0,200}\(I\.\d+[A-Z]*\))/;
const CITE_ANY = /(?:18|19|20)\d\d,\s*(?:Vol\.?\s*)?\d+,\s*pp?\./;

function bodyLines(unit) {
  let lines = String(unit.text ?? "").split(/\n+/).map((l) => l.trim()).filter(Boolean);
  if (unit.corpus === "speakers_rulings") {
    const k = lines.findIndex((l, i) => i > 0 && (CITE_LINE.test(l) || (CITE_ANY.test(l) && /^\(\d+\)/.test(l))));
    if (k > 0) lines = lines.slice(0, k);
    // Inline numbered points of a ruling.
    lines = lines.flatMap((l) => (/^\(1\)\s/.test(l) || /[;:.]\s*(?:and |or )?\(2\)\s/.test(l) ? l.split(/(?<=[;:.](?:\s(?:and|or))?)\s+(?=\(\d{1,2}\)\s)/) : [l]));
  }
  return lines;
}

/** Parse lines into a tree of marked nodes. */
function tree(lines) {
  const root = { mark: "", level: 0, text: "", kids: [], close: "", items: [] };
  const stack = [root];
  const levelOf = (m, bullet) => {
    if (bullet) return 3;
    if (/^\d/.test(m)) return 1;
    if (ROMAN.test(m)) {
      const top = stack[stack.length - 1];
      const prevLetter = [...stack].reverse().find((n) => n.level === 2);
      if (stack.some((n) => n.level === 3) && m !== "i") return 3;
      if (m === "i") return prevLetter && prevLetter.mark === "h" && !/[—:]$/.test(top.text) ? 2 : prevLetter ? 3 : 2;
      if (prevLetter && prevLetter.mark.charCodeAt(0) === m.charCodeAt(0) - 1) return 2;
      return 3;
    }
    return 2;
  };
  for (const l of lines) {
    const m = MARK.exec(l);
    if (m && (m[1] || m[2] || l[0] === "•")) {
      const mark = m[1] ?? m[2] ?? "•";
      const level = m[2] ? 3 : levelOf(mark, l[0] === "•");
      while (stack.length > 1 && stack[stack.length - 1].level >= level) stack.pop();
      const node = { mark, level, text: l.slice(m[0].length).trim(), kids: [], close: "" };
      stack[stack.length - 1].kids.push(node); stack.push(node);
    } else if (stack.length > 1 && (/^[a-z]/.test(l) || /—$/.test(stack[stack.length - 1].text)) && /—$/.test(stack[stack.length - 1].text)) {
      // Closing words after a list.
      let host = stack.length - 2; while (host > 0 && stack[host].kids.length === 0) host--;
      stack[host].close = (stack[host].close + " " + l).trim();
      stack.length = host + 1;
    } else if (stack.length > 1 && stack[stack.length - 1].level === 1 && !/^(?:and|or)\b/.test(l) && !/—$/.test(l)) {
      stack[1].text += "\n" + l; stack.length = 2;
    } else if (stack.length > 1 && stack[1].level === 0.5 && (/[—:]$/.test(stack[1].text) || stack[1].kids.length && /^[a-z]/.test(l) || stack[1].kids.length && /^[^:]{3,80}:\s/.test(l)) && !/[—:]$/.test(l) || stack.length > 1 && stack[1].level === 0.5 && stack[1].kids.length && stack[1].kids[0].mark === "•" && /^[^:]{3,80}:\s/.test(l)) {
      stack.length = 2;
      stack[1].kids.push({ mark: "•", level: 3, text: l, kids: [], close: "" });
    } else {
      stack.length = 1;
      root.kids.push({ mark: "", level: 0.5, text: l, kids: [], close: "" });
      stack.push(root.kids[root.kids.length - 1]);
    }
  }
  return root;
}
const flatNode = (n) => [n.text, ...n.kids.map((k) => (k.mark === "•" ? "" : "(" + k.mark + ") ") + flatNode(k)), n.close].filter(Boolean).join(" ");
const trimEnd = (s) => s.replace(/[\s,;:—-]*(?:\b(?:and|or|and\/or))?[\s,;:—]*$/, "").trim();

// ---------- qualifiers ----------
const QMARK = [
  ["exception", /\b(?:unless|except(?: (?:that|where|when|if|as|for|in|by|with|to|on|under))?|save (?:that|where|as|for)|other than|excluding)\b/i],
  ["override", /\b(?:despite|notwithstanding|regardless of|irrespective of|whether or not)\b/i],
  ["condition", /\b(?:only (?:if|when|where|after|once|with|by|on|in|for|to|upon)|provided(?: always)? that|provided(?= (?:the|a|an|it|they|he|she|such|no|there)\b)|providing that|on (?:the )?condition that|(?:so|as) long as|insofar as|in so far as|to the extent that|subject to|in the (?:event|absence|case) (?:of|that)|if|whenever|wherever|where|when|once|until|with the (?:leave|agreement|consent|approval|permission|concurrence|authority) of|by leave|with leave)\b/i],
];
const QALL = new RegExp(QMARK.map(([, r]) => r.source).join("|"), "gi");
function qkind(m) { for (const [k, r] of QMARK) if (new RegExp("^(?:" + r.source + ")$", "i").test(m)) return k; return "condition"; }

/** Split a clause into its main part and the qualifiers attached to it. */
export function qualify(text) {
  const t = norm(text); const qs = []; let main = "";
  const re = new RegExp(QALL.source, "gi");
  let pos = 0, m;
  while ((m = re.exec(t))) {
    const at = m.index, word = m[0].toLowerCase();
    const before = t.slice(0, at);
    // Relative or interrogative "where"/"when", and "if" meaning whether.
    if (/^(?:where|when|if|once)$/.test(word)) {
      if (/\b(?:as|even|decide[sd]?|deciding|determine[sd]?|determining|consider(?:s|ing)?|ask(?:s|ed|ing)?|know[s]?|see|case|cases|time|times|point|place|circumstances?|occasion|day|stage|situation|matter|question|doubt|to|in|at|on|from|by|of|and|or|is|was|be|that|the|a|an)\s+$/i.test(before) && !/(?:^|,)\s*(?:and|or)\s+$/i.test(before) && !/\b(?:only|even)\s+$/i.test(before)) continue;
      if (word === "once" && !/^(?:\s|$)/.test(t.slice(at + 4, at + 5))) continue;
      if (word === "once" && (/^(?:\s+(?:more|again|only|in|a|per|every|each|during)\b)/i.test(t.slice(at + 4)) || /\b(?:at|than|only|least|most)\s+$/i.test(before) || /^\s*(?:[.,;]|$)/.test(t.slice(at + 4)))) continue;
      if (word === "once" && at > 0 && !/[,;]\s*$/.test(before) && !/^(?: the| a| an| it| they| that| this| such)\b/i.test(t.slice(at + 4))) continue;
    }
    if (word === "if" && /^\s+(?:any|anything|necessary|so|applicable|possible|required|practicable|appropriate)\s*[,).;]/i.test(t.slice(at + 2))) continue;
    if (/\([^)]*$/.test(before) && /^\s*\w+\)/.test(t.slice(at + m[0].length))) continue;
    if (word === "other than" && !/,\s*$/.test(before) && !/\b(?:any|no|all|every)\b[^,]*$/i.test(before)) continue;
    const lead = t.slice(pos, at).replace(/^[\s,;]*(?:(?:and|but|or|that|then|however|therefore|\w+ly)\b[\s,]*)?/i, "").trim() === "" || (pos === 0 && /^(?:in|on|at|for|under|as|generally|usually)\b[^,]{0,40},\s*$/i.test(before) && force(before).at < 0);
    let end = t.length;
    const rest = t.slice(at + m[0].length);
    if (lead) {
      // Leading qualifier ends at the comma that opens the main clause.
      let d = 0, cut = -1;
      for (let i = 0; i < rest.length; i++) {
        if (rest[i] === "(") d++; else if (rest[i] === ")") d--;
        else if ((rest[i] === "," || rest[i] === "—") && d <= 0) {
          const nx = rest.slice(i + 1).trim();
          if (/^(?:or|and|nor|including|whether|which|who|being|other than)\b/i.test(nx) && nx.includes(",")) continue;
          if (nx.split(" ").length < 3) continue;
          if (rest.slice(0, i).trim().split(/\s+/).filter(Boolean).length < 2) { const c3 = rest.indexOf(",", i + 1); if (c3 > 0) { i = c3; } continue; }
          cut = i; break;
        }
      }
      if (cut < 0) {
        if (/^(?:by leave|with leave)$/.test(word)) cut = 0;
        else {
          // No comma: end before the subject of the first modal outside the qualifier's own verb.
          const mm = /\s((?:it|they|he|she|there|we|I)\s(?:must|may|shall|cannot|can|should|will|would|is|are|has|have|do|does)\b|(?:the|a|an|any|no|each|every|[A-Z][a-z]+)\s(?:[\w'-]+\s){1,3}?(?:must|may|shall|cannot|can|should|will|is|are)\b)/.exec(rest.slice(8));
          if (mm && /^(?:if|when|where|unless|whenever|once)$/.test(word)) {
            const inner = rest.slice(0, 8 + mm.index);
            if (inner.trim().split(" ").length >= 3 && !/\b(?:that|which|who|and|or|of|to|by|for|in|on|with)\s*$/i.test(inner)) cut = 8 + mm.index;
          }
          if (cut < 0) continue;
        }
      }
      end = at + m[0].length + cut;
    } else {
      const stop = /;|,\s*(?:but|and(?= (?:the|a|an|it|they|must|may|is|are|shall)\b))\b/.exec(rest);
      if (stop) end = at + m[0].length + stop.index;
      // A parenthetical qualifier inside commas.
      if (/,\s*$/.test(before)) {
        const c2 = rest.indexOf(",");
        if (c2 > 0 && at + m[0].length + c2 < end) {
          const after = t.slice(at + m[0].length + c2 + 1).trim();
          if (/^(?:must|may|shall|is|are|can|cannot|will|should|has|have|does|do)\b/.test(after) || (force(t.slice(pos, at)).at < 0 && force(after).at >= 0 && !/^(?:or|and)\b/.test(after))) end = at + m[0].length + c2;
        }
      }
      if (/^(?:by leave|with leave)$/.test(word)) end = at + m[0].length;
    }
    const span = t.slice(at, end).replace(/[\s,;.]+$/, "");
    const kind = qkind(m[0]);
    main += t.slice(pos, at);
    qs.push({ kind, marker: word, text: span, placement: lead ? "lead" : "inline",
      polarity: /^only/.test(word) ? "only_if" : /^(?:once|until)/.test(word) ? "once" : /^where/.test(word) ? "where" : "if" });
    pos = end; re.lastIndex = Math.max(end, at + m[0].length);
    if (t[pos] === "," || t[pos] === "—") pos++;
    main += " ";
  }
  main += t.slice(pos);
  return { main: main.replace(/\s+/g, " ").replace(/^[\s,]+/, "").replace(/\s+([,.;])/g, "$1").trim(), qs };
}

/** Clauses of a main part, each with its own predicate. */
export function clauses(text) {
  const t = norm(text).replace(/[.;]+$/, "");
  const parts = t.split(/;\s*|,?\s+but\s+|,\s*(?=(?:is|are|does|do|has|have)\s)|,\s*and\s+(?=(?:the|a|an|any|no|each|every|it|they|he|she|there|such|[A-Z])\b)|\s+and\s+(?=(?:must|may|shall|cannot|can|should|will|is|are|does|do)\b)|\s+and\s+(?=(?:the|a|an|any|no|it|they)\s(?:[\w'-]+\s){0,3}(?:must|may|shall|cannot|can|should|will|is|are|does|do)\b)|,\s*(?=(?:must|may|shall|cannot)\b)/);
  return parts.map((p) => p.trim()).filter((p) => p.split(" ").length >= 1 && p);
}

// ---------- holder ----------
function npHead(np) {
  // Head of a noun phrase: last content word before a preposition or relative.
  const ws = tokens(np.replace(/\([^)]*\)/g, " "));
  const core = [];
  for (const w of ws) {
    if (core.length && (PREP.has(w) || ["who", "whom", "whose", "which", "that", "having", "seeking", "wishing"].includes(w))) break;
    if (w === "or" || w === "and") { core.push("|"); continue; }
    if (!FUNC.has(w)) core.push(w);
  }
  const groups = core.join(" ").split("|").map((g) => g.trim().split(" ").filter(Boolean)).filter((g) => g.length);
  return groups.map((g) => stem(g[g.length - 1]));
}
const passiveAfter = (s) => /^(?:\s*(?:not|only|also|then|still|otherwise|always|never|\w+ly))*\s+(?:(?:be|been|being)\s+)?(?:(?:not|only|also|\w+ly)\s+)?(?:\w{2,}ed|(?:tak|giv|writ|chos|spok|brok|hidd|ris|driv|forgott|forbidd|beat|eat|fall|got|bitten|seen|been)en|made|put|held|set|read|sent|kept|left|laid|paid|said|told|brought|heard|done|found|lost|met|dealt|meant|built|sought|thought|struck|bound|withdrawn|shown|known|drawn|thrown|overridden|understood|withheld|upheld)\b/i;

/** Who holds the act in a clause: the subject, or the agent of a passive. */
export function holderOf(clause) {
  let c = norm(clause).replace(/^(?:(?:and|but|or|so|then|therefore|however|thus|accordingly|also)\b[\s,]*)+/i, "");
  c = c.replace(/^(?:in|on|at|for|after|before|during|under|within|following|upon|as|from|by|with|without|until|prior)\b[^,]{2,120},\s*/i, "");
  // Blank out a relative clause so its verb is not taken for the main one.
  const masked = c.replace(/\b(?:that|which|who)\s+(?:is|are|was|were|has|have|had|does|do|did|may|must|can|cannot|will|would|should)\b(?:\s+\w+){0,6}?(?=\s+(?:is|are|was|were|has|have|does|do|must|may|shall|can|cannot|will|should)\b)/i, (m) => "#".repeat(m.length));
  const f = force(masked);
  let at = f.at, len = f.len;
  const m = /\b(?:is|are|was|were|am|has|have|had|does|do|did|will|would|isn't|aren't|doesn't|don't)\b/i.exec(masked);
  if (m && (at < 0 || m.index < at)) { at = m.index; len = m[0].length; }
  // An auxiliary far into the clause probably sits in a later or embedded clause.
  if (at > 0 && (/\b(?:that|which|who|and)\b/i.test(masked.slice(0, at)) && tokens(masked.slice(0, at)).length > 6 || tokens(masked.slice(0, at)).length > 12) && !/,/.test(masked.slice(0, at))) at = -1;
  let subj, after, guessed = false;
  if (at >= 0) { subj = c.slice(0, at).trim(); after = c.slice(at + len); }
  else {
    // No auxiliary: take the opening noun phrase.
    const ws = c.split(" "); let i = 0;
    while (i < ws.length && (DET.has(ws[i].toLowerCase()) || /^(?:no)$/i.test(ws[i]))) i++;
    if (i < ws.length && (PREP.has(ws[i].toLowerCase()) || /^(?:following|regarding|concerning)$/i.test(ws[i]))) return { text: "", heads: [], passive: false, guessed: true, known: false };
    const start = i;
    while (i < ws.length && i - start < 4) {
      const w = ws[i].toLowerCase().replace(/[,;]$/, "");
      if (i > start && (FUNC.has(w) || /,$/.test(ws[i - 1]))) break;
      i++;
      if (i - start >= 1 && i < ws.length && /^[a-z]+(?:s|ed)$/.test(ws[i]) && !/ss$/.test(ws[i]) && (/^[A-Z]/.test(ws[i - 1]) || i - start >= 1) && !/^(?:of)$/.test(ws[i + 1] ?? "")) {
        if (/^[A-Z]/.test(ws[i - 1]) || /s$/.test(ws[i]) && !/s$/.test(ws[i - 1]) || /ed$/.test(ws[i])) break;
      }
    }
    subj = ws.slice(0, i).join(" "); after = " " + ws.slice(i).join(" "); guessed = true;
  }
  // Drop a fronted phrase: "On the second reading, the member may".
  if (subj.includes(",")) { const seg = subj.split(",").map((x) => x.trim()).filter(Boolean); if (seg.length && !/^(?:and|or|who|which)\b/i.test(seg[seg.length - 1])) subj = seg[seg.length - 1]; }
  subj = subj.replace(/\s+(?:also|then|still|only|generally|usually|normally|\w+ly)$/i, "").trim();
  const first = tokens(subj)[0] ?? "";
  const verbish = c.slice(at < 0 ? 0 : at);
  const rest2 = after.replace(/^\s*(?:not|never)\b/i, "");
  const passive = at >= 0 && (/^(?:\s+\w+ly|\s+only|\s+also|\s+then)*\s+(?:have\s+)?(?:be|been|being)\s/i.test(rest2) || /^(?:is|are|was|were|isn't|aren't)\b/i.test(verbish) && !/\bto$/i.test(c.slice(at, at + len))) && passiveAfter(" " + rest2.trim().replace(/^have\s+/i, ""));
  if (passive) {
    const by = /^[^,;]{0,60}?\bby\s+((?:the|a|an|any|another|that|each)?\s*[^,;.]{2,60}?)(?=\s+(?:to|for|in|on|at|before|after|within|under|if|when|unless|that|as|from|with|without|during|until)\b|[,;.]|$)/i.exec(after);
    const agent = by ? by[1].trim() : "";
    return { text: agent, heads: agent ? npHead(agent) : [], passive: true, guessed, known: !!agent && npHead(agent).length > 0, subject: subj, subjectHeads: npHead(subj) };
  }
  if (!subj || ["there", "it"].includes(first) && tokens(subj).length === 1 || PRON.has(first) && tokens(subj).length === 1 || PREP.has(first) || /^(?:what|whether|how|to)$/.test(first))
    return { text: subj, heads: [], passive: false, guessed, known: false, pronoun: PRON.has(first) };
  const heads = npHead(subj);
  return { text: subj, heads: guessed ? [...content(subj)] : heads, passive: false, guessed, known: heads.length > 0 && tokens(subj).length <= 14 };
}

// A following sentence that limits the one before it.
const FOLLOW_EXC = /^(?:(?:but|however|nevertheless|nonetheless|yet)\b|(?:the |an |one |the only |the sole )?exceptions?\b|(?:this|that|these|those|it|the (?:rule|above|foregoing|restriction|prohibition|requirement|provision|paragraph|subclause)|(?:sub)?(?:paragraph|clause) \(\w+\)|paragraph \(\w+\))(?: (?:rule|restriction|prohibition|requirement|provision|paragraph|limit|limitation))? (?:does not|do not|shall not|will not|is not to|need not|doesn't|don't) (?:apply|extend|prevent|limit|affect|preclude|prohibit|restrict)|^nothing in (?:this|that|the (?:preceding|previous)|(?:sub)?(?:paragraph|clause)|\(\w+\)))/i;
const FOLLOW_CON = /^(?:(?:provided|providing)(?: always)? that|unless|except|subject to (?:this|that)|(?:this|that|these|it|the (?:rule|above|foregoing)|(?:sub)?(?:paragraph|clause) \(\w+\))(?: (?:rule|provision|paragraph))? (?:applies|apply|is|are|operates?) (?:only|subject)|only (?:if|when|where))\b/i;
const FOLLOW_ANY = (s) => (FOLLOW_EXC.test(s) || /^nothing in (?:this|that|the (?:preceding|previous)|(?:sub)?(?:paragraph|clause)|\(\w+\))/i.test(s) ? "exception" : FOLLOW_CON.test(s) ? "condition" : null);
const INNER_REF = /\b(?:sub)?(?:paragraphs?|clauses?)\s*\((\w+)\)((?:\(\w+\))*)((?:(?:,| and| or| to|-)\s*\(\w+\)(?:\(\w+\))*)*)/gi;
function innerPaths(s) {
  const out = [];
  for (const m of s.matchAll(INNER_REF)) {
    if (/(?:standing order|section|clause|order) \d+\w*,?\s*$/i.test(s.slice(Math.max(0, m.index - 25), m.index))) continue;
    out.push("(" + m[1] + ")" + (m[2] ?? ""));
    for (const x of (m[3] ?? "").matchAll(/(?:,|and|or|to|-)\s*((?:\(\w+\))+)/g)) out.push(/^\(\d/.test(x[1]) ? x[1] : "(" + m[1] + ")" + x[1]);
  }
  return out;
}
function innerRefs(s) {
  const out = [];
  for (const m of s.matchAll(INNER_REF)) {
    if (/(?:standing order|section|clause|order) \d+\w*,?\s*$/i.test(s.slice(Math.max(0, m.index - 25), m.index))) continue;
    out.push(m[1]);
    for (const x of (m[3] ?? "").matchAll(/(?:,|and|or|to|-)\s*\((\w+)\)/g)) out.push(x[1]);
  }
  return out;
}
const GATE_END = /\b(if|unless|except(?: (?:that|where|when|if|for|in|as))?|where|when|whenever|provided that|only if|only where|only when|subject to|until|whether|so that|in order that|because)\s*(?:either|any of the following|all of the following|one or more of the following|the following)?\s*[,:—-]*\s*$/i;

function connective(kids) {
  for (const k of kids.slice(0, -1)) {
    const e = trimTail(flatNode(k));
    if (/\bor$/.test(e)) return "any";
    if (/\band$/.test(e)) return "all";
  }
  return kids.length > 1 ? "all" : "single";
}
const trimTail = (s) => s.replace(/[\s,;:—]+$/, "");

function mkLimb(o) {
  return { id: "", path: o.path ?? "", top: o.top ?? "", lead: o.lead ?? "", body: o.body, close: o.close ?? "", context: o.context ?? "",
    quals: o.quals ?? [], kind: o.kind ?? "rule", group: o.group ?? null, connective: o.connective ?? "single" };
}

/** Split one provision into numbered limbs. */
export function splitLimbs(unit) {
  const raw = norm(unit.text);
  if (!raw || isRevoked(raw) || isRevoked(unit.heading ?? "")) return { limbs: [], status: "revoked_or_empty" };
  const lines = bodyLines(unit);
  const limbs = []; let groups = 0;
  const isRow = /\brow \d+$/.test(unit.label ?? "");
  if (isRow) {
    let ctx = [];
    const FIELD = /^[^:]{2,80}:\s*\S/; const fields = lines.filter((l) => FIELD.test(l));
    if (fields.length) {
      for (const l of lines) {
        if (FIELD.test(l)) limbs.push(mkLimb({ body: l, context: ctx.join(" "), kind: "row" }));
        else ctx.push(l.replace(/—$/, ""));
      }
      return finish(limbs, unit);
    }
  }
  const root = tree(lines);
  const addSentences = (text, base) => {
    const ss = text.split("\n").flatMap((p) => sentences(p));
    let prev = null;
    for (const s of ss) {
      const body = trimEnd(s) || s;
      if (isRevoked(body)) continue;
      const k = FOLLOW_ANY(body);
      if (k && prev && !innerRefs(body.slice(0, 60)).some((r) => r !== base.top)) {
        prev.quals.push({ kind: k, marker: "next_sentence", text: body, placement: "neighbour", polarity: "if", soft: /^(?:but|however|nevertheless|nonetheless|yet)\b/i.test(body) });
        // The limiting sentence can also be stated on its own, carrying what it limits as context.
        const own = mkLimb({ ...base, body, context: [base.context, prev.body].filter(Boolean).join(" "), kind: "limit" });
        own.limits = prev; limbs.push(own);
        continue;
      }
      if (/^\(.*\)$/.test(body)) {
        // A ruling's parenthetical note often states the outcome, so it is usable text of its own.
        const inner = body.slice(1, -1).trim();
        const note = unit.corpus === "speakers_rulings" && tokens(inner).length >= 5 && !/^(?:see|cf|compare)\b/i.test(inner);
        if (prev) prev.context = [prev.context, body].filter(Boolean).join(" ");
        if (note) { for (const x of sentences(inner)) limbs.push(mkLimb({ ...base, body: x, kind: "note" })); continue; }
        if (prev) continue;
      }
      prev = mkLimb({ ...base, body }); limbs.push(prev);
    }
    return prev;
  };
  const walk = (node, base) => {
    const path = base.path + (node.mark && node.mark !== "•" ? "(" + node.mark + ")" : "");
    const top = base.top || (node.level === 1 ? node.mark : "");
    const b = { ...base, path, top };
    if (isRevoked(node.text)) return;
    if (!node.kids.length) { if (node.text) addSentences(node.text, b); return; }
    const ss = sentences(node.text.replace(/\n/g, " "));
    const leadText = ss.length ? ss[ss.length - 1] : "";
    if (ss.length > 1) addSentences(ss.slice(0, -1).join(" "), b);
    const lead = [b.lead, leadText].filter(Boolean).join(" ");
    const close = [node.close, b.close].filter(Boolean).join(" ");
    const gate = GATE_END.exec(leadText);
    const conn = connective(node.kids);
    const leadForce = force(qualify(leadText).main);
    const whole = trimEnd(flatNode({ ...node, text: leadText }));
    if (gate || (conn === "all" && node.kids.every((k) => /^(?:if|whether|that|when|where)\b/i.test(k.text)))) {
      // The list states the conditions or exceptions of the lead-in: one limb.
      const l = mkLimb({ ...b, body: whole, connective: conn });
      const kind = gate && /^(?:unless|except)/i.test(gate[1]) ? "exception" : "condition";
      const isGate = gate ? !/^(?:whether|so that|in order that|because)$/i.test(gate[1]) : true;
      if (isGate) {
        l.gate = { main: gate ? leadText.slice(0, gate.index).trim() : leadText, close: node.close };
        for (const k of node.kids) l.quals.push({ kind, marker: gate ? gate[1].toLowerCase() : "if", text: trimEnd(flatNode(k)), placement: "list", polarity: gate && /^only/i.test(gate[1]) ? "only_if" : "if", connective: conn });
      } else l.gate = { main: leadText, close: node.close };
      limbs.push(l); return;
    }
    const g = "g" + ++groups;
    const startAt = limbs.length;
    for (const k of node.kids) {
      if (k.kids.length) { walk(k, { ...b, lead, close }); continue; }
      if (isRevoked(k.text)) continue;
      const kp = path + (k.mark !== "•" ? "(" + k.mark + ")" : "");
      limbs.push(mkLimb({ ...b, path: kp, lead, close, body: trimEnd(norm(k.text)), group: g, connective: conn, leadForce: leadForce.at >= 0 ? leadForce.d : null }));
    }
    // A long list may also be stated together.
    if (limbs.length - startAt >= 2) limbs.push(mkLimb({ ...b, body: whole, kind: "list", group: g, connective: conn, gate: { main: leadText, close: node.close } }));
  };
  for (const k of root.kids) walk(k, { path: "", top: "", lead: "", close: "", context: "" });
  return finish(limbs, unit);
}

const REF_LIMIT = /\b(?:(?:may|must|shall|can|will|does|do|is|are) not|cannot|no (?:\w+ ){1,4}(?:may|shall|can)|(?:may|must|can|shall) only|only (?:\w+ ){1,4}(?:may|can))\b(?:(?!\b(?:if|unless|when|where)\b)[^;]){0,70}?\b(?:under|in terms of|pursuant to|by|for the purposes? of|in accordance with)\s+(?:sub)?(?:paragraph|clause)s?\s*\(\w+\)(?:\(\w+\))*(?:(?:,| and| or| to|-)\s*\(\w+\)(?:\(\w+\))*)*/gi;

function finish(limbs, unit) {
  limbs.forEach((l, i) => { l.id = "L" + (i + 1); });
  for (const l of limbs) {
    const lead = l.lead ? qualify(l.lead.replace(/[\s:—,-]+$/, "")) : { main: "", qs: [] };
    const body = qualify(l.gate ? l.gate.main : l.body);
    const close = l.close ? qualify(l.close) : { main: "", qs: [] };
    l.quals = [...lead.qs.map((q) => ({ ...q, placement: "lead_in" })), ...body.qs, ...close.qs.map((q) => ({ ...q, placement: "close" })), ...l.quals];
    // A contrast inside the sentence limits what precedes it.
    const main = [lead.main, body.main, close.main].filter(Boolean).join(" ");
    const but = /^(.{12,}?)[,;]?\s+but\s+(.{8,})$/i.exec(main);
    if (but && l.kind === "rule") l.quals.push({ kind: "exception", marker: "but", text: but[2], placement: "inline", polarity: "if", soft: true });
    l.main = main || l.body;
    l.text = norm([l.lead, l.body, l.close].filter(Boolean).join(" "));
    let f = force(clauses(l.main)[0] ?? l.main);
    if (l.lead && f.at < 0) f = force(lead.main || l.lead);
    l.deontic = f.d;
    l.holder = l.kind === "row" ? { text: "", heads: [], passive: false, guessed: true, known: false } : holderOf(clauses(l.main)[0] ?? l.main);
  }
  // Cross-paragraph limits inside the same provision.
  const tops = new Map();
  for (const l of limbs) if (l.top) { if (!tops.has(l.top)) tops.set(l.top, []); tops.get(l.top).push(l); }
  const topText = (t) => { const ls = tops.get(t) ?? []; const whole = ls.filter((l) => !l.group || l.kind === "list"); return (whole.length ? whole : ls).map((l) => l.text).join(" "); };
  for (const l of limbs) {
    l.refs = [...new Set(innerRefs(l.text))].filter((r) => tops.has(r) && r !== l.top).map(topText).join(" ");
    for (const q of l.quals) {
      const refs = innerRefs(q.text).filter((r) => tops.has(r) && r !== l.top);
      if (refs.length) q.target = refs.map(topText).join(" ");
      if (q.kind === "override" && l.top) {
        const ps = innerPaths(q.text);
        for (const r of refs) for (const t of tops.get(r)) {
          if (!ps.some((p) => t.path.startsWith(p) || p.startsWith(t.path))) continue;
          if (!t.quals.some((x) => x.from === l.top)) t.quals.push({ kind: "exception", marker: "despite", text: topText(l.top), placement: "cross_ref", polarity: "if", from: l.top });
        }
      }
    }
    const m = /^(?:nothing in )?(?:sub)?(?:paragraph|clause)s? \((\w+)\)[^.]{0,40}?\b(?:does not|do not|shall not|applies|apply|is subject|are subject|prevails?)/i.exec(l.text) || /^nothing in (?:sub)?(?:paragraph|clause) \((\w+)\)/i.exec(l.text);
    if (m && tops.has(m[1]) && m[1] !== l.top && l.top) for (const t of tops.get(m[1])) {
      if (!t.quals.some((x) => x.from === l.top)) t.quals.push({ kind: /subject to|only/i.test(m[0]) ? "condition" : "exception", marker: "cross_ref", text: topText(l.top), placement: "cross_ref", polarity: "if", from: l.top });
    }
  }
  // A later paragraph that forbids or confines what an earlier one allows, naming it by reference.
  const order = [...tops.keys()];
  for (const l of limbs) {
    if (!l.top || l.kind === "list") continue;
    const main = norm(l.gate ? l.gate.main : [l.lead, l.body].filter(Boolean).join(" "));
    for (const m of main.matchAll(REF_LIMIT)) {
      const seg = m[0];
      if (/^(?:if|when|where|unless|whether)\b/i.test(main.slice(0, m.index).split(/[,;—]/).pop().trim())) continue;
      const refAt = seg.search(/(?:sub)?(?:paragraph|clause)s?\s*\(/i);
      for (const p of innerPaths(seg.slice(refAt))) {
        const r = /^\((\w+)\)/.exec(p)[1];
        if (!tops.has(r) || order.indexOf(r) >= order.indexOf(l.top)) continue;
        for (const t of tops.get(r)) {
          if (!(t.path.startsWith(p) || p.startsWith(t.path))) continue;
          if (!t.quals.some((x) => x.from === l.top)) t.quals.push({ kind: "exception", marker: "ref_limit", text: topText(l.top), placement: "cross_ref", polarity: "if", from: l.top });
        }
      }
    }
  }
  for (const l of limbs) {
    l.quals.forEach((q, i) => { q.id = l.id + "." + (i + 1); q.effect = q.kind === "exception" ? (q.soft ? "limits" : "disapplies") : q.kind; });
    if (l.limits) l.limits = l.limits.id;
    l.numbers = numbers(l.text);
  }
  return { limbs, status: limbs.length ? "split" : "no_limbs" };
}

// ---------- checking one sentence against its bound limb ----------
export const LIMITS = { fit: 0.5, fitMin: 0.34, carry: 0.4, dup: 0.8, maxSentences: 10, maxChars: 700, longLimb: 25, perLimb: 3 };

const flat = (s) => low(s).replace(/[^a-z0-9]+/g, " ").trim();
const within = (hay, needle) => { const n = flat(needle); return !!n && (" " + flat(hay) + " ").includes(" " + n + " "); };

/** Words that carry a modal or frame a plain restatement; they are operators, not content. */
const OPER = new Set("required require requires allowed allow permitted permit entitled able obliged bound necessary prohibited forbidden unable free power right authority need".split(" ").map(stem));
const substance = (s) => new Set([...content(s)].filter((w) => !OPER.has(w)));

function limbScope(l) {
  const extra = l.quals.filter((q) => q.placement === "neighbour" || q.placement === "cross_ref").map((q) => q.text);
  const targets = l.quals.map((q) => q.target ?? "");
  return [l.text, ...extra, ...targets, l.context, l.refs ?? ""].join(" ");
}

function analyse(text) {
  const { main, qs } = qualify(text);
  let prevH = null;
  const cs = clauses(main || text).map((c) => {
    let f = force(c);
    let h = holderOf(c);
    if (f.at === 0 || /^(?:must|may|shall|cannot|can|should|will|is|are|does|do)\b/i.test(c)) h = prevH ?? h;
    if (h.known) prevH = h;
    return { text: c, d: f.d, modal: f.at >= 0, h, w: substance(c), neg: negated(c), only: /\bonly\b/i.test(c) };
  });
  return { main, qs, cs };
}
function sourceClauses(l) {
  if (l._cs) return l._cs;
  const a = analyse(l.gate ? l.main : l.text);
  let cs = a.cs;
  if (l.lead) {
    const leadA = analyse(l.lead.replace(/[\s:—,-]+$/, ""));
    const lc = leadA.cs[leadA.cs.length - 1];
    if (lc) for (const c of cs) { if (!c.modal && lc.modal) { c.d = lc.d; c.modal = true; } if (!c.h.known && lc.h.known) c.h = lc.h; }
  }
  if (l.gate) {
    for (const part of l.body.split(/\((?:[a-z]{1,4}|\d{1,2})\)\s*/).slice(1)) {
      const f = force(part);
      cs.push({ text: part, d: f.at >= 0 ? f.d : l.deontic, modal: f.at >= 0, h: f.at >= 0 ? holderOf(part) : l.holder, w: substance(part), neg: negated(part), only: /\bonly\b/i.test(part), item: true });
    }
  }
  for (const q of l.quals) if (q.placement === "neighbour" || q.placement === "cross_ref" || q.target) {
    for (const c of analyse(q.target ?? q.text).cs) cs.push({ ...c, side: true });
  }
  Object.defineProperty(l, "_cs", { value: cs, enumerable: false });
  return cs;
}

/** Is a draft force compatible with the source force? Returns null or a failure code. */
export function forceConflict(src, dft, o = {}) {
  const s = fam(src), d = fam(dft);
  if (s === d) return null;
  const sNeg = s === "ban" || s === "neg", dNeg = d === "ban" || d === "neg";
  if (sNeg && dNeg) return null;
  if (s === "free") return d === "perm" || d === "fact" ? null : "force";
  if (d === "free") return s === "perm" ? null : s === "duty" ? "force" : "polarity";
  if (sNeg !== dNeg) return o.onlyShift ? null : "polarity";
  if (s === "duty" && d === "perm") return "force";
  if (s === "perm" && d === "duty") return "force";
  if (s === "fact" && d === "perm") return o.fixed ? "force" : null;
  if (s === "fact" && d === "duty") return null;
  return null; // duty or permission restated as a plain statement is left to the verifier
}

const negCount = (s) => (unneg(norm(s)).match(/\b(?:not|never|cannot|no|neither|nor|none|nothing|nobody)\b|n't\b/gi) ?? []).length;
function sameHolder(a, b) {
  if (a.heads.some((h) => b.heads.includes(h))) return true;
  const A = content(a.text), B = content(b.text);
  return a.heads.some((h) => B.has(h)) && b.heads.some((h) => A.has(h));
}

function names(s) {
  // Capitalised words that do not open the sentence.
  const out = [];
  const ws = norm(s).split(" ");
  for (let i = 1; i < ws.length; i++) {
    const w = ws[i].replace(/^[("'[]+|[)"'\],.;:]+$/g, "").replace(/'s$/, "");
    if (/^[A-Z][a-z]{2,}/.test(w) && !/[.:;!?]["')]?$/.test(ws[i - 1]) && !/^["(]/.test(ws[i])) out.push(w);
  }
  return out;
}
const CITE_PHRASE = /\b(?:Standing Orders?|Speakers?'?s?'? [Rr]ulings?|Appendix [A-Z])\b/g;

function carried(q, dW, dText, mainW) {
  let qw = substance(stripRefs(q.text));
  const own = new Set([...qw].filter((w) => !mainW.has(w)));
  const refs = (norm(q.text).match(REF) ?? []).map(flat);
  if (refs.length && refs.some((r) => within(dText, r) || within(dText, r.replace(/^(?:sub)?(?:paragraphs?|clauses?) /, "")))) {
    if (own.size < 3 || refs.some((r) => within(dText, r))) return true;
  }
  const need = own.size ? own : qw;
  if (need.size === 0) {
    if (q.target) { const tw = substance(stripRefs(q.target)); return share(tw, dW) >= 0.25 || inter(tw, dW) >= 3; }
    const n = numbers(q.text); return n.length ? n.every((x) => numbers(dText).includes(x)) : true;
  }
  const hit = inter(need, dW);
  if (need.size <= 2) return hit >= 1 || (q.target ? inter(substance(q.target), dW) >= 2 : false);
  if (hit / need.size >= LIMITS.carry) return true;
  // A paraphrased condition that keeps its conditional form.
  if (q.kind === "condition" && hit >= 2 && hit / need.size >= 0.25 && qualify(dText).qs.some((d) => d.kind === "condition" && inter(content(d.text), need) >= 2)) return true;
  if ((q.placement === "cross_ref" || q.placement === "neighbour") && hit >= 4) return true;
  return false;
}

/** Check one sentence against one limb. Returns a list of failure codes. */
export function checkSentence(text, l, ctx = {}) {
  const fails = new Set();
  const t = norm(text);
  const unit = ctx.unit ?? {};
  const scope = limbScope(l);
  const sW = content(scope), dW = substance(t);
  const headW = content([unit.heading ?? "", ...(unit.path ?? [])].join(" "));
  const qW = content(ctx.question ?? "");
  const exact = within(l.text, t) && flat(t).length >= 0.9 * flat(l.text).length;

  // Fit.
  const known = union(sW, headW);
  const inLimb = inter(dW, sW);
  const fit = dW.size ? inter(dW, known) / dW.size : 0;
  const fitQ = dW.size ? inter(dW, union(known, qW)) / dW.size : 0;
  const bodyW = substance(l.gate || !l.lead ? l.text : l.body);
  if (!exact) {
    if (dW.size === 0 || inLimb < Math.min(2, bodyW.size || 1)) fails.add("fit");
    else if (fit < LIMITS.fit && !(fit >= LIMITS.fitMin && fitQ >= 0.7)) fails.add("fit");
    else if (bodyW.size && inter(bodyW, dW) === 0) fails.add("fit");
  }

  // Numbers.
  const sn = new Set([...numbers(scope), ...numbers(unit.heading ?? "")]);
  const dn = numbers(t);
  const so = ordinals(scope);
  for (const n of dn) {
    if (sn.has(n)) continue;
    if (n === "1") continue; // "one" is too often a pronoun or article
    if (so.has(+n)) continue;
    fails.add("number");
  }
  if (l.kind !== "list") {
    const mn = numbers(l.main).filter((n) => n !== "1");
    // Dropping the limb's quantity changes the rule.
    if (mn.length && !exact) {
      const lost = mn.filter((n) => !dn.includes(n) && !ordinals(t).has(+n));
      if (lost.length && (dn.length > 0 || lost.length === mn.length)) fails.add("number_missing");
    }
  }
  const bound = (s) => { const x = low(s); return /\b(?:at least|not less than|no (?:less|fewer) than|minimum|or more)\b/.test(x) ? "min" : /\b(?:at most|not more than|no more than|up to|maximum|not exceed(?:ing)?|or (?:less|fewer)|within)\b/.test(x) ? "max" : ""; };
  if (dn.length && sn.size) { const a = bound(l.text), b = bound(t); if (a && b && a !== b) fails.add("number"); }

  // Force, polarity and holder, clause by clause.
  const src = sourceClauses(l);
  const dft = analyse(t);
  const fixed = unit.corpus === "standing_orders" && l.kind !== "row";
  const srcOnly = /\bonly\b|\bunless\b|\bexcept\b/i.test(scope), dftOnly = /\bonly\b|\bunless\b|\bexcept\b/i.test(t);
  const onlyShift = srcOnly !== dftOnly && (srcOnly || dftOnly) && (/\bonly\b/i.test(scope) || /\bonly\b/i.test(t));
  if (!exact && l.kind !== "row") {
    for (const c of dft.cs) {
      if (c.w.size === 0) continue;
      let best = null, bs = 0;
      for (const s of src) {
        const k = inter(c.w, s.w); const sc = k + k / Math.max(1, Math.min(c.w.size, s.w.size)) - (s.side ? 0.5 : 0) - (s.item ? 0.25 : 0);
        if (k > 0 && sc > bs) { bs = sc; best = s; }
      }
      if (!best) continue;
      const opts = { fixed, onlyShift };
      let fc = forceConflict(best.d, c.d, opts);
      if (fc) {
        // Accept when another well-aligned source clause agrees, or the negation merely moved.
        const kb = inter(c.w, best.w);
        const alt = src.some((s) => s !== best && inter(c.w, s.w) >= Math.max(2, 0.8 * kb) && !forceConflict(s.d, c.d, opts));
        // The same negation, split differently into clauses.
        const moved = fc === "polarity" && negCount(t) === negCount(l.text) && negCount(t) > 0 && !(c.modal && best.modal) && (dft.cs.length !== src.filter((s) => !s.side).length || kb < 0.6 * c.w.size);
        const weak = inter(c.w, best.w) < 2 && dft.cs.length > 1;
        if (!alt && !moved && !weak) fails.add(fc);
      }
      // Holder.
      const sh = best.h, dh = c.h;
      // A specific named holder widened to every member of its class.
      if (sh.known && dh.known && !sh.guessed && !dh.guessed && /^(?:all|any|every|each)\b/i.test(dh.text) && !/^(?:all|any|every|each)\b/i.test(sh.text)) {
        const spec = [...content(sh.text)].filter((w) => !sh.heads.includes(w) && names(" " + sh.text).some((n) => content(n).has(w)));
        if (spec.length && !spec.some((w) => dW.has(w))) fails.add("holder");
      }
      if (sh.known && dh.known && !sameHolder(sh, dh)) {
        const others = src.filter((s) => s.h.known && sameHolder(s.h, dh));
        const swapped = others.length && !others.some((s) => inter(c.w, s.w) >= Math.max(2, 0.6 * inter(c.w, best.w)));
        const dhW = content(dh.text);
        const absent = inter(dhW, sW) === 0;
        const objAsSubj = !dh.passive && sh.passive && (sh.subjectHeads ?? []).some((h) => dh.heads.includes(h));
        const subjAsObj = dh.passive && !sh.passive && dh.heads.every((h) => best.w.has(h)) && (dh.subjectHeads ?? []).some((h) => sh.heads.includes(h));
        if (objAsSubj || subjAsObj) { /* voice change */ }
        else if (swapped) fails.add("holder");
        else if (absent && !others.length) {
          const inHead = dh.heads.some((h) => headW.has(h));
          const named = /\b[A-Z][a-z]+/.test(dh.text.replace(/^(?:The|A|An|Any|Each|Every|No|All)\b/, "")) || /\b[A-Z][a-z]+/.test(sh.text.replace(/^(?:The|A|An|Any|Each|Every|No|All)\b/, ""));
          const elsewhere = ctx.limbs?.some((o) => o !== l && o.holder.known && sameHolder(o.holder, dh));
          if (!inHead && (named || elsewhere) && !(dh.guessed && sh.guessed && inter(content(sh.text), c.w) > 0)) fails.add("holder");
          else if (!inHead && !dh.guessed && !sh.guessed && !sh.passive && !dh.passive && inter(content(sh.text), c.w) === 0 && c.modal && best.modal && inter(dhW, qW) > 0) fails.add("holder");
        } else if (!others.length && !sh.guessed && !dh.guessed && !sh.passive && !dh.passive && c.modal && best.modal && inter(content(sh.text), c.w) === 0) fails.add("holder");
        else if (!others.length && !sh.guessed && !dh.guessed && sh.passive !== dh.passive && inter(content(sh.text), c.w) === 0 && !(sh.subjectHeads ?? []).some((h) => dh.heads.includes(h))) fails.add("holder");
      } else if (!sh.known && sh.passive && dh.known && !dh.passive && !dh.guessed) {
        // An agent supplied for an agentless passive.
        const dhW = content(dh.text);
        const isObj = (sh.subjectHeads ?? []).some((h) => dh.heads.includes(h));
        // A named agent is refused; a generic one is left to the verifier.
        if (!isObj && inter(dhW, known) === 0 && /\b[A-Z][a-z]+/.test(dh.text.replace(/^(?:The|A|An|Any|Each|Every|No)\b/, "")) && !src.some((s) => s.h.known && sameHolder(s.h, dh))) fails.add("holder");
      }
    }
    // A name found nowhere in the limb or its heading.
    for (const n of names(t.replace(CITE_PHRASE, "the rules"))) {
      const w = [...content(n)][0];
      if (!w || known.has(w)) continue;
      // The question's own name may appear only as the subject of a denial.
      if (qW.has(w) && dft.cs.some((c) => isNeg(c.d) && content(c.h.text || c.h.subject || "").has(w))) continue;
      fails.add("holder");
    }
  } else if (!exact && l.kind === "row") {
    if (negated(t) && !negated(scope)) fails.add("polarity");
  }

  // Conditions and exceptions.
  if (!exact || l.quals.some((q) => q.placement === "neighbour" || q.placement === "cross_ref")) {
    const allW = content(t);
    const mainW = substance(l.main);
    const groups = new Map();
    for (const q of l.quals) {
      if (q.kind === "override") continue;
      if (exact && q.placement !== "neighbour" && q.placement !== "cross_ref") continue;
      // A contrastive "but" is required after a permission.
      if (!required(l, q)) continue;
      if (q.soft && q.placement === "inline") {
        const bw = substance(q.text);
        if (share(bw, allW) < LIMITS.carry) fails.add("exception");
        continue;
      }
      const ok = carried(q, allW, t, mainW) || (ctx.beside && (q.placement === "neighbour" || q.placement === "cross_ref") && ctx.beside(q));
      if (q.placement === "list" && q.connective === "any") { groups.set("any", (groups.get("any") ?? false) || ok); continue; }
      if (!ok) fails.add(q.kind === "exception" ? "exception" : "condition");
    }
    if (groups.get("any") === false) fails.add(l.quals.find((q) => q.placement === "list").kind);
  }
  // A whole list stated with most of its items missing has been cut down.
  if (!exact && l.kind === "list") {
    const its = src.filter((s) => s.item && s.w.size);
    const leadW = substance(l.main);
    const got = its.filter((s) => { const own = new Set([...s.w].filter((w) => !leadW.has(w))); return !own.size || inter(own, dW) > 0; }).length;
    if (its.length >= 2 && got < its.length / 2) fails.add("fit");
  }
  // An override the limb does not have.
  if (!exact && dft.qs.some((q) => q.kind === "override" && /^(?:despite|notwithstanding)/.test(q.marker)) && !/\b(?:despite|notwithstanding|regardless|irrespective|even if|although|though)\b/i.test(scope)) fails.add("override");
  // A new universal over a restricted rule.
  if (!exact && /\b(?:in all (?:cases|circumstances)|in any (?:case|circumstances?)|under any circumstances|whatever|regardless|without exception|at any time|always)\b/i.test(t)) {
    const u = /\b(?:in all (?:cases|circumstances)|in any (?:case|circumstances?)|under any circumstances|whatever|regardless|without exception|at any time|always)\b/i.exec(t)[0];
    if (!within(scope, u) && l.quals.some((q) => q.kind !== "override")) fails.add("widened");
  }
  return [...fails];
}

export const RELATIONS = {
  permits: "the provision allows the asked act, or allows the asked person or body to do it",
  requires: "the provision requires the asked act or makes it a fixed step",
  forbids: "the provision forbids or discourages the asked act",
  other_holder: "the provision gives this same act, in the same setting, to a different person or body from the one asked about",
  condition_or_consequence: "the provision states the conditions for what was asked, or what follows from it",
  identifies: "the provision names who or which body does what was asked",
  states_measure: "the provision gives the time, period, number or amount asked for",
  states_rule: "the provision states the manner, process or rule that answers the question",
  does_not_decide: "no candidate settles what was asked",
};
const FORCE_WORDS = { must: "a duty or requirement", must_not: "a prohibition", may: "a permission or discretion", may_not: "a prohibition (not allowed)", nothing_requires: "no requirement", is: "a fixed step or statement of fact", is_not: "a negative statement" };

const pathText = (u) => (Array.isArray(u.path) ? u.path.join(" > ") : str(u.path));
const corpusName = (u) => (u.corpus === "speakers_rulings" ? "Speaker's ruling" : "Standing Orders");

/** Coarse form of the question, from its interrogative words only. */
export function askForm(q) {
  const s = norm(q).split(/(?<=[.?!])\s+/).filter((x) => x.endsWith("?")).pop() ?? norm(q);
  const t = s.toLowerCase().replace(/^(?:[^,]{0,120},\s*)(?=(?:who|whom|when|how|what|which|can|may|must|is|are|does|do|should|will|could)\b)/, "");
  if (/^(?:how (?:long|many|much|often|soon|quickly|far in advance)|by when)\b/.test(t)) return /^how many/.test(t) ? "count" : "measure";
  if (/^(?:who|whom|whose)\b/.test(t)) return "who";
  if (/^(?:can|could|may|might|must|is|are|does|do|should|shall|will|would|has|have|am|was|were)\b/.test(t)) return "whether";
  return "other";
}

const required = (l, q) => q.kind !== "override" && !(q.soft && !(fam(l.deontic) === "perm" || (q.placement === "neighbour" && isNeg(force(q.text).d) && !isNeg(l.deontic) && fam(l.deontic) !== "duty")));
function limbView(l) {
  const v = { id: l.id, text: l.text, force: FORCE_WORDS[l.deontic] };
  if (l.kind === "list") v.whole_list = true;
  if (l.context) v.context = l.context;
  const qs = l.quals.filter((q) => required(l, q));
  const c = qs.filter((q) => q.kind === "condition").map((q) => q.text + (q.target ? " [" + q.target + "]" : ""));
  const e = qs.filter((q) => q.kind === "exception").map((q) => (q.from ? "paragraph (" + q.from + "): " : "") + q.text);
  if (c.length) v.conditions = c;
  if (e.length) v.exceptions = e;
  if (l.quals.some((q) => q.placement === "list")) v.conditions_combine = l.connective === "any" ? "any one suffices" : "all are needed";
  return v;
}

/** One structural screen for anything that is not prose: ids, field syntax, markup, citations. */
export function leaks(text, source) {
  const t = norm(text), src = norm(source);
  const odd = (re) => [...t.matchAll(re)].some((m) => !src.includes(m[0]));
  if (odd(/[{}<>[\]|`_#*=\\]/g)) return true;
  if (odd(/\b[A-Z]{1,2}\d+(?:\.\d+)?\b/g)) return true;
  if (odd(/\b\w+"?\s*:\s*["{[]/g)) return true;
  if (odd(/\b(?:SO|SOs|Standing Orders?|Standing Order|rulings?|Rulings?)\s+\d+\w*|\[\d+\/\d+\]|\(\d+\/\d+\)/g)) return true;
  return false;
}

const covers = (a, b) => a.kind === "list" && a !== b && (a.group === b.group || (!!a.path && b.path.startsWith(a.path)));
const related = (a, b) => a === b || covers(a, b) || covers(b, a);

export const MAX_LIMBS = 40;

// ==================== Plain drafting ====================
export const PLAIN = { maxSentences: 8, maxLimits: 8, maxLimitChars: 300, restate: 0.75, carry: 0.3 };

const askText = (q) => {
  const s = norm(q).split(/(?<=[.?!])\s+/).filter((x) => x.endsWith("?")).pop() ?? norm(q);
  return low(s).replace(/[?.!]+$/, "").replace(/^(?:[^,]{0,120},\s*)(?=(?:who|whom|when|how|what|which|in what|by what)\b)/, "");
};
/** A question about a whole provision rather than one point. Structural patterns only. */
export function isBroad(q) {
  const t = askText(q);
  return /^(?:what (?:is|are) (?:the )?(?:[\w'-]+ ){0,2}(?:rules?|procedures?|process|position|law|practice|requirements?|provisions?)\b|what (?:does|do) .{1,80} (?:say|provide|cover)\b|(?:please )?(?:tell me about|explain|describe|outline|summari[sz]e)\b)/.test(t);
}
/** A general question about how something is done. Measure questions ("how long") are not. */
export function isHow(q) {
  const t = askText(q);
  if (/^how (?:long|many|much|often|soon|quickly|far|early|late|old|large|big|frequently)\b/.test(t)) return false;
  return /^(?:how (?:is|are|was|were|do|does|did|can|could|may|might|should|would|will|must|to)\b|(?:in|by) (?:what|which) (?:ways?|means|manner)\b|what (?:is|are) the (?:ways?|means|methods?|options?|routes?|steps)\b|what ways\b)/.test(t);
}

/** Parts shown to the drafter: the limbs without the duplicate whole-list entries. */
export function partsOf(ch, question) {
  const ls = ch.limbs.filter((l) => l.kind !== "list");
  return shownLimbs(ls.length ? ls : ch.limbs, question);
}
/** Without a quote there is no anchor. On a very long provision show the limbs nearest the question, in source order. */
export function shownLimbs(limbs, question) {
  if (limbs.length <= MAX_LIMBS) return limbs;
  const q = content(question);
  const keep = new Set(limbs.map((l, i) => [i, inter(q, content(l.text))]).sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, MAX_LIMBS).map((x) => x[0]));
  return limbs.filter((_, i) => keep.has(i));
}

/** Pointers in a text to other paragraphs of the same provision: [{ text, paths }]. */
export function pointers(text, limbs) {
  const s = norm(text), out = [];
  const have = limbs.filter((l) => l.path);
  for (const m of s.matchAll(INNER_REF)) {
    const before = s.slice(Math.max(0, m.index - 25), m.index), after = s.slice(m.index + m[0].length, m.index + m[0].length + 40);
    if (/(?:standing order|section|clause|order|regulation) \d+\w*(?:\(\w+\))*,?\s*$/i.test(before)) continue;
    if (/^\s*(?:of|in)\s+(?:(?:the|that|another|any)\s+)?(?:Standing Order|section|clause \d|Appendix|Schedule|Part|regulation|rule|[A-Z])/i.test(after) && !/^\s*of this\b/i.test(after)) continue;
    const paths = innerPaths(m[0]).filter((p) => have.some((l) => l.path === p || l.path.startsWith(p + "(") || l.path.startsWith(p)));
    if (paths.length) out.push({ text: m[0], paths });
  }
  return out;
}
const under = (l, p) => l.path === p || l.path.startsWith(p);
/** Limbs in other paragraphs or neighbouring sentences that the parser found limiting this limb. */
function limitersOf(l, parts) {
  const out = [];
  for (const o of parts) {
    if (o === l) continue;
    if (o.limits === l.id || l.quals.some((q) => q.from && o.top === q.from && (q.marker !== "ref_limit" || pointers(o.text, [l]).length))) out.push(o);
  }
  return out;
}
function partView(l, parts) {
  const v = { id: l.id };
  if (l.path) v.paragraph = l.path;
  v.text = l.text;
  if (l.kind === "note") v.editors_note = true;
  if (l.context && l.kind !== "limit") v.context = l.context;
  const to = [...new Set(pointers(l.text, parts).flatMap((p) => parts.filter((o) => o !== l && p.paths.some((x) => under(o, x))).map((o) => o.id)))];
  if (to.length) v.refers_to = to;
  const lim = limitersOf(l, parts).map((o) => o.id);
  if (lim.length) v.may_be_limited_by = lim;
  return v;
}

const STYLE = [
  "How to write:",
  "- Answer the question that was asked, directly, in the first sentence. For a yes-or-no question, make the answer clear at the start, inside a full sentence.",
  "- Explain the rule in clear, ordinary English, the way you would tell it to someone who is not a specialist. Use the asker's own terms where they fit. Put the actor and the main point first, break up long or tangled legal sentences, and replace stiff, formal or archaic phrasing with everyday wording. Where a short phrase in the source is already plain, keep it rather than hunting for synonyms.",
  "- Keep the meaning exact. Keep the same person or body, and do not name one where the source names none. Keep the same scope and every number and period unchanged. Keep proper names and fixed terms of procedure as the source writes them.",
  "- Keep the same force. A duty stays a duty, 'should' stays 'should', a permission stays a permission ('may' or 'can'), a prohibition stays a prohibition, and hedges such as 'generally' or 'usually' stay in. Do not add 'only', 'always', 'never' or 'automatically' unless the source says so.",
  "- Add nothing from outside the source: no reasons, examples, advice, background or expanded titles. Do not join two points with 'because' or 'so' unless the source itself gives one as the reason for the other.",
  "- Keep each condition or exception attached to exactly the people and cases the source attaches it to. Do not turn a reason, an assumption or a description into a condition.",
  "- Each sentence is checked on its own, so each must be true and complete by itself. Put a condition or exception in the same sentence as the rule it qualifies, not in a later sentence. Name who and what is meant instead of opening with 'it', 'this' or 'they'.",
  "- Never point to another paragraph of this provision by number or letter. Say what that paragraph provides instead. A reference to a different Standing Order or Act may be kept as the source gives it.",
  "- State each point once. No introduction, no restating the question, no closing summary.",
  "- Plain prose only: no citations of this provision, no part ids, no brackets, no lists or markup, no bare 'Yes.' or 'No.'. Do not count things up (avoid phrases like 'in two ways'). Citations are added for you.",
];
export const DRAFT_SYSTEM = [
  "You answer a question about New Zealand parliamentary procedure for a general reader, using only the parts of one provision given to you.",
  "Return only JSON in this form: {\"limits\": [{\"id\": \"Q1\", \"part\": \"<part id>\", \"limit\": \"<the limit in a few plain words>\"}, {\"id\": \"Q2\", \"part\": \"<part id>\", \"limit\": \"<another limit>\"}], \"sentences\": [{\"parts\": [\"<part id>\"], \"text\": \"<one sentence>\", \"answers\": <true or false>, \"carries\": [\"Q1\", \"Q2\"]}]}.",
  "First, decide what the direct answer is, then find its limits:",
  "- A limit is something extra that narrows or qualifies what your answer says: a condition that must be met, an exception, a restriction on who or what it covers, a deadline, a step required first, or a later statement that cuts back the rule. Look through every part, including later sentences and other paragraphs. List every limit whose absence would give the reader a wider or different understanding of the answer to this question. Give each separate limit its own entry.",
  "- Do not list the direct answer itself as a limit. Do not list the other main rules, separate powers, alternative ways of doing something, consequences, or the reasons behind a rule. If there are no limits, return \"limits\": []. Never invent one to fill the list.",
  "- \"may_be_limited_by\" marks other parts that may restrict a part. Check each one. Leave out limits that plainly cannot apply to the situation asked about.",
  "- \"part\" is where the limit comes from. Number them Q1, Q2 and so on.",
  "Then write the answer:",
  "- State every listed limit in exactly one sentence and put its id in that sentence's \"carries\" only. Normally that is the sentence stating the rule it qualifies. If a limit from another part is too long to fit, give it its own sentence that also says which rule it limits.",
  "- \"parts\" lists only the parts that sentence actually draws on. One sentence may combine parts when they belong together, such as a rule and its exception or the items of one list. Give separate rules separate sentences.",
  "- Set \"answers\" to true on exactly one sentence, normally the first, and false on the rest.",
  "- If coverage is \"whole\", the question asks generally about the subject: cover each main rule of the provision.",
  "- If coverage is \"routes\", or the question asks generally how something is done, give every main way it can be done, or the main steps in order.",
  "- Otherwise give the direct answer with its limits, and then any closely connected point that completes it: what follows next, or, if the answer is no, another way the provision gives to reach the same end. Leave out unrelated rules. Usually one to four sentences. Never more than " + PLAIN.maxSentences + ".",
  ...STYLE,
  "- \"relation\" is only a hint. The parts govern. A part marked editors_note is background on the case behind a ruling.",
  "- If the parts do not answer the question, return {\"limits\": [], \"sentences\": []}.",
].join("\n");

export const ASPECT_WORDS = {
  force: "it may change the force or direction of the rule",
  holder: "it may give the act to the wrong person or body",
  reach: "it may drop or loosen a condition, exception or limit, or widen the scope",
  faithful: "something in it may not be supported by the source, or a limit may be missing from it",
  number: "it contains a number the provision does not contain",
  not_prose: "it contains markup, an id or a citation",
  fragment: "it is not a full sentence",
  unknown_limb: "it names a part that does not exist",
  repeat: "it repeats another sentence",
  pointer: "it points to another paragraph by number instead of saying what that paragraph provides",
  missing_limit: "this limit was named but no sentence states it, so write one sentence that states it",
};
export const REDRAFT_SYSTEM = [
  "You repair sentences in an answer to a question about New Zealand parliamentary procedure. Each listed sentence has a problem.",
  "Return only JSON: {\"sentences\": [{\"id\": \"<id of the sentence repaired>\", \"parts\": [\"<part id>\"], \"text\": \"<one sentence>\"}]}.",
  "- Rewrite each listed sentence so that it is fully faithful to the provision and fixes the stated problem. Check the actor, the force, the scope and every condition against the source. Remove anything the source does not say, and keep closer to the source's own terms and modal verbs than the old sentence did, while still answering the question directly.",
  "- The replacement must state every limit listed under \"must_carry\", inside that one sentence.",
  "- Do not repeat anything already said in \"accepted\". The replacement takes the place of the old sentence.",
  "- Leave out any sentence that cannot be repaired.",
  ...STYLE,
].join("\n");
export const PROMPT_DIGEST = digest([DRAFT_SYSTEM, REDRAFT_SYSTEM, JSON.stringify(ASPECT_WORDS), JSON.stringify(PLAIN)].join("\0"));

const head = (question, ch) => ({ question, provision: pathText(ch.unit) || ch.unit.heading || "", source: corpusName(ch.unit), relation: ch.relation, relation_meaning: RELATIONS[ch.relation] });
export const coverage = (q) => (isBroad(q) ? "whole" : isHow(q) ? "routes" : "point");
export function draftRequest(question, ch) {
  const ps = partsOf(ch, question);
  return { task: "answer.generate", systemInstruction: DRAFT_SYSTEM, prompt: JSON.stringify({ ...head(question, ch), coverage: coverage(question), parts: ps.map((l) => partView(l, ps)) }) };
}
export function redraftRequest(question, ch, fix, kept) {
  const ps = partsOf(ch, question);
  return { task: "answer.generate", systemInstruction: REDRAFT_SYSTEM, prompt: JSON.stringify({ ...head(question, ch),
    repair: fix.map((f) => ({ id: f.id, parts: f.parts, text: f.text, answers_the_question: f.core, problem: f.aspects.map((a) => ASPECT_WORDS[a] ?? ASPECT_WORDS.faithful).join("; "), must_carry: f.limits })),
    accepted: kept, parts: ps.map((l) => partView(l, ps)) }) };
}
const listOf = (v) => (Array.isArray(v) ? v : typeof v === "string" && v.trim() ? v.split(/\s*,\s*/) : []);
const refsOf = (s) => [...new Set(listOf(s.parts ?? s.part ?? s.limbs ?? s.limb).filter((x) => typeof x === "string").map((x) => x.trim()).filter(Boolean))];
function bind(refs, ids) { const ls = refs.map((r) => ids.get(r)).filter(Boolean); return { refs, limbs: ls, limb: ls[0] ?? null }; }

/** Does a sentence visibly state a limit? Lexical, so lenient: used only where the drafter gave no mark. */
function states(limit, text) {
  const w = substance(limit.text), d = content(text);
  const n = numbers(limit.text);
  if (n.length && !n.every((x) => x === "1" || numbers(text).includes(x))) return false;
  if (!w.size) return n.length > 0;
  return share(w, d) >= 0.5 || (inter(w, d) >= 3 && share(w, d) >= PLAIN.carry);
}

export function readDraft(raw, ch, question) {
  if (!isObj(raw) || !Array.isArray(raw.sentences)) return { bad: "malformed" };
  if (raw.sentences.length > PLAIN.maxSentences) return { bad: "too_many_sentences" };
  const ids = new Map(partsOf(ch, question).map((l) => [l.id, l]));
  const codes = [];
  if (raw.limits === undefined && raw.sentences.length) codes.push("no_limits_field");
  const limits = [], alias = new Map();
  for (const q of Array.isArray(raw.limits) ? raw.limits : []) {
    const text = norm(typeof q === "string" ? q : isObj(q) ? str(q.limit ?? q.text) : "").slice(0, PLAIN.maxLimitChars);
    if (!text) { codes.push("limit_unreadable"); continue; }
    if (limits.length >= PLAIN.maxLimits) { codes.push("limits_over_cap"); break; }
    const ref = isObj(q) ? refsOf(q)[0] ?? "" : "";
    const id = "Q" + (limits.length + 1);
    const given = isObj(q) && (typeof q.id === "string" || typeof q.id === "number") ? String(q.id).trim() : id;
    if (!alias.has(given)) alias.set(given, id);
    limits.push({ id, part: ids.has(ref) ? ref : "", text });
  }
  const out = [];
  for (const s of raw.sentences) {
    if (!isObj(s) || typeof s.text !== "string" || !s.text.trim()) return { bad: "malformed" };
    const refs = refsOf(s);
    if (!refs.length) return { bad: "malformed" };
    const carries = [...new Set((Array.isArray(s.carries) ? s.carries : listOf(s.carries)).map((c) => alias.get(String(c).trim())).filter(Boolean))];
    out.push({ ...bind(refs, ids), text: norm(s.text), mark: s.answers === true || s.answers === "true", carries });
  }
  let k = out.findIndex((s) => s.mark);
  if (out.length && k < 0) { k = 0; codes.push("no_answer_mark"); }
  const rows = out.map(({ mark, ...s }, i) => ({ i, ...s, core: i === k }));
  // A named limit nobody marked: attach it to a sentence that visibly states it.
  for (const q of limits) {
    if (rows.some((r) => r.carries.includes(q.id))) continue;
    const c = rows.filter((r) => states(q, r.text)).sort((a, b) => (b.refs.includes(q.part) - a.refs.includes(q.part)) || share(substance(q.text), content(b.text)) - share(substance(q.text), content(a.text)))[0];
    if (c) { c.carries.push(q.id); codes.push("limit_attached"); }
  }
  // A limit marked on several sentences stays only with those that visibly state it, when at least one does.
  for (const q of limits) {
    const cs = rows.filter((r) => r.carries.includes(q.id));
    if (cs.length < 2) continue;
    const fit = (r) => share(substance(q.text), content(r.text));
    const best = Math.max(...cs.map(fit));
    if (best < 0.5) continue;
    for (const r of cs) if (fit(r) < best / 2) { r.carries = r.carries.filter((c) => c !== q.id); codes.push("limit_mark_trimmed"); }
  }
  for (const r of rows) r.unseen = r.carries.filter((id) => !states(limits.find((q) => q.id === id), r.text));
  return { sentences: rows, limits, codes: [...new Set(codes)] };
}
export function readRedraft(raw, ch, question, fix) {
  if (!isObj(raw) || !Array.isArray(raw.sentences)) return { bad: "malformed" };
  const ids = new Map(partsOf(ch, question).map((l) => [l.id, l]));
  const want = new Map(fix.map((f) => [f.id, f])); const got = new Map();
  for (const s of raw.sentences) {
    if (!isObj(s) || typeof s.id !== "string" || typeof s.text !== "string" || !s.text.trim() || !want.has(s.id)) return { bad: "malformed" };
    const refs = refsOf(s); const one = { ...bind(refs.length ? refs : want.get(s.id).parts, ids), text: norm(s.text) };
    const had = got.get(s.id);
    if (!had) { got.set(s.id, one); continue; }
    if (had.joined) return { bad: "malformed" };
    got.set(s.id, { ...bind([...new Set([...had.refs, ...one.refs])], ids), text: prose([had, one]), joined: true });
  }
  return { got };
}

// ---------- code checks ----------
function unitNumbers(unit) {
  const all = [unit.text ?? "", unit.heading ?? "", pathText(unit)].join(" ");
  const s = new Set(numbers(all));
  for (const o of ordinals(all)) s.add(String(o));
  for (const m of norm(all).replace(/(\d),(\d{3})\b/g, "$1$2").matchAll(/\d+(?:\.\d+)?/g)) s.add(String(+m[0]));
  return s;
}
/** Hard refusals for one sentence. */
export function hardCheck(text, l, unit) {
  if (!l) return ["unknown_limb"];
  const f = []; const t = norm(text);
  if (leaks(t, limbScope(l) + " " + (unit.text ?? ""))) f.push("not_prose");
  if (tokens(t).length < 4) f.push("fragment");
  const have = unitNumbers(unit);
  if (numbers(t).some((n) => n !== "1" && !have.has(n))) f.push("number");
  return f;
}

/** Hard refusals, plus a pointer left unresolved. */
export function plainCheck(text, l, ch) {
  const f = hardCheck(text, l, ch.unit);
  if (l && pointers(text, ch.limbs).length) f.push("pointer");
  return f;
}
/** Does text largely restate other? */
export function restates(text, other) {
  if (flat(text) === flat(other)) return true;
  const a = substance(text), b = substance(other);
  if (!a.size || !b.size) return false;
  const na = numbers(text), nb = numbers(other);
  if (na.some((n) => !nb.includes(n))) return false;
  return share(a, b) >= PLAIN.restate && negated(text) === negated(other);
}
const prose = (rows) => rows.map((r) => r.text.replace(/([^.!?"])$/, "$1.")).join(" ");
export const cite = (kept, unit) => prose(kept) + " [" + (/^\d+\/\d+$/.test(unit.label) ? "SR " : "") + unit.label + "]";
export const joinProse = (texts) => prose(texts.map((text) => ({ text })));
export function claimView(l) { const v = limbView(l); delete v.id; delete v.force; if (l.path) v.paragraph = l.path; return v; }
const claimOf = (r, over) => ({ text: r.text, limb: claimView(r.limb), before: prose(over.slice(0, over.indexOf(r))) });
const LEANS = /^(?:it|they|this|that|these|those|he|she|such|then|otherwise|in that case|however|but|also)\b/i;

/** Drop failing side sentences. Returns { kept } or { why } when the answer cannot stand. */
export function resolve(rows, limits) {
  const core = rows.find((r) => r.core);
  if (!core || core.fails.length) return { why: core ? core.fails[0] : "empty" };
  const kept = []; let droppedPrev = false;
  for (const r of rows) {
    let drop = r.fails.length > 0;
    if (!drop && droppedPrev && LEANS.test(r.text)) { if (r.core) return { why: "dependency" }; drop = true; r.fails.push("leans_on_dropped"); }
    if (drop) { if (!r.fails.includes("repeat")) droppedPrev = true; continue; }
    droppedPrev = false; kept.push(r);
  }
  // No named limit may be lost.
  if (limits.some((q) => !kept.some((r) => r.carries.includes(q.id)))) return { why: "limit_lost" };
  // Nor a limiting part the parser found, which the draft used and which has now gone.
  const gone = rows.filter((r) => !kept.includes(r) && !r.fails.includes("repeat"));
  const keptLimbs = kept.flatMap((r) => r.limbs), all = prose(kept);
  for (const g of gone) for (const l of g.limbs) {
    if (keptLimbs.includes(l)) continue;
    for (const k of keptLimbs) for (const q of k.quals) {
      if (!required(k, q) || !(q.placement === "neighbour" || q.placement === "cross_ref")) continue;
      if (!(q.from ? l.top === q.from : l.limits === k.id)) continue;
      if (q.from && keptLimbs.some((o) => o.top === q.from)) continue;
      if (!carried(q, content(all), all, substance(k.main))) return { why: "dependency" };
    }
  }
  return { kept };
}

const codeOf = (s) => String(s).toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 40);
const BANDS = ["accept", "redraft", "reject"];
const DOUBT_ASPECT = { force: "force", polarity: "force", holder: "holder", condition: "reach", exception: "reach", override: "reach", widened: "reach" };

/** context: sentences are judged with the text before them. naming: where the problem named in a redraft comes from. */
export const POLICY = { context: false, redraft: true, redraftRejected: true, naming: "doubts" };
export const NAMINGS = ["off", "doubts", "after", "beside", "before", "asked"];
export const asksAspects = (naming) => ["after", "beside", "before", "asked"].includes(naming);

/** At most two aspects. after: doubts then asked. before: asked then doubts. beside: one of each in turn, asked first. */
export function nameProblem(naming, doubts, asked) {
  const d = [...new Set((doubts ?? []).map((x) => DOUBT_ASPECT[x]).filter(Boolean))];
  const a = [...new Set((asked ?? []).filter((x) => Object.hasOwn(ASPECT_WORDS, x) && x !== "faithful"))];
  let out = [];
  if (naming === "doubts") out = d;
  else if (naming === "after") out = [...d, ...a];
  else if (naming === "before") out = [...a, ...d];
  else if (naming === "asked") out = a;
  else if (naming === "beside") { const rest = d.filter((x) => x !== a[0]); out = a.length ? [a[0], ...rest, ...a.slice(1)] : d; }
  out = [...new Set(out)].slice(0, 2);
  return out.length ? out : ["faithful"];
}

export const usable = (candidates) => {
  const seen = new Set();
  return (candidates ?? []).filter((u) => u && typeof u.text === "string" && !seen.has(u.label) && seen.add(u.label) && splitLimbs(u).limbs.length);
};


// ==================== v13 redraft ====================
// One call rebuilds the whole answer from the source. No diagnosis request: code points at concrete places to compare,
// and the redrafter names the fault itself. The first draft, the checker and its bands are untouched.
export const V13 = { maxSentences: 10, maxLimits: 10, maxHints: 5, longWords: 40, maxSource: 9000, hintChars: 320, withholdUnplaced: true };

export const V13_SYSTEM = [
  "You rebuild an answer to a question about New Zealand parliamentary procedure, using only the one source given. A checker refused one or more sentences of an earlier draft. The checker is usually right, and it judges every sentence on its own: another sentence, or a fact given only in the question, does not make up for what a sentence leaves out.",
  "Return only JSON in this form: {\"faults\": [{\"sentence\": \"<id of the refused sentence>\", \"fault\": \"<what is wrong, in a few words>\", \"source_words\": \"<the exact words of the source that settle it>\"}], \"limits\": [{\"id\": \"Q1\", \"part\": \"<part id>\", \"limit\": \"<the limit in the source's words>\"}], \"sentences\": [{\"parts\": [\"<part id>\"], \"text\": \"<one sentence>\", \"answers\": <true or false>, \"carries\": [\"Q1\"]}]}.",
  "Step 1. Find the fault.",
  "- Read \"full_text\" from start to end, with its heading path in \"provision\". Then compare each refused sentence with it, word by word. \"look_at\" lists places a simple comparison noticed; they are hints and may be beside the point.",
  "- Check in this order: a condition, exception, time, place or restriction left out, including one in brackets, at the end of the sentence, after a list, in a following sentence or in another paragraph; a limit moved so that it now attaches to the wrong words; 'and' turned into 'or' or the reverse; a separate rule, consequence or reason turned into a condition, or two points joined by a link the source does not make; a person, body, number or detail taken from the question or supplied by guesswork; a changed modal verb or a dropped hedge; a reference to another paragraph left unresolved or resolved wrongly.",
  "- Record each fault in \"faults\" with the source's exact words. If you can find nothing wrong, write \"no clear fault\" and still rewrite the sentence closer to the source.",
  "Step 2. Decide the limits afresh.",
  "- \"earlier_notes\" are the limits the earlier drafter noted. They may be wrong, incomplete, or not limits at all. Make your own list from the source.",
  "- A limit is a condition, exception, caveat or restriction on what your answer says, including who, when or in what setting it applies, a step required first, a deadline, a definition that narrows a term, or a later statement that cuts the rule back. List every limit whose absence would give the reader a wider or different understanding. Separate rules, other powers, consequences, reasons and examples are not limits. If there are none, return \"limits\": [].",
  "Step 3. Write the whole answer again.",
  "- Return the complete answer in \"sentences\", one sentence in each item. You may split, join, reorder or drop sentences. Copy an accepted sentence word for word when it still fits; fold it into another sentence or leave it out when that gives a cleaner answer.",
  "- Build each replacement from the source, not by patching the refused sentence. Never return a refused sentence unchanged.",
  "- One rule in each sentence, normally one paragraph or one source sentence. Do not compress several rules into one long sentence. Combine parts only where they belong together: a rule with its limit, or the items of one list.",
  "- Put each limit in the same sentence as the rule it qualifies, in the same position as in the source: a limit that opens the source's rule opens yours, and a limit inside the rule stays beside the same words. Never move a time or scope limit to the end, and never put another clause between a rule and its exception.",
  "- Join each limit with the source's own connecting word ('if', 'when', 'unless', 'except', 'other than', 'after'). Where the source simply links two points with 'and' or 'and then', keep 'and'. Do not introduce 'provided', 'provided that' or 'unless' where the source has no such word.",
  "- If the limit is too long to fit, give it its own sentence that names the rule it limits, and make the sentence stating the rule say that the rule has an exception. Mark the limit in \"carries\" on the sentence that states it.",
  "- If a later sentence relies on the same limit or setting, state it there too. Every sentence must name who and what it is about, so that it is true and complete when read alone. Do not open with 'it', 'this', 'they', 'in each case' or 'otherwise'.",
  "- Check the heading path in \"provision\". A Speaker's ruling often leaves its setting unstated in the text because the headings above it supply it. If a heading names the procedure, occasion or kind of business the ruling belongs to, and your sentence does not otherwise make that clear, name that setting in the sentence (for example 'In a ... ,' or 'When ..., '). \"setting\" lists the nearest headings for this purpose. Ignore a heading that only repeats the topic of the text or is a general label.",
  "- Where a part depends on another paragraph, or says 'this paragraph applies', find the paragraph that sets when it applies and state that condition itself.",
  "- Read lists in \"full_text\". Items joined by 'and' under 'if' or 'unless' are all needed; items joined by 'or' are alternatives. Words after a list govern every item.",
  "- Keep the effect of each limit as the source states it. A discretion stays a discretion and a usual practice stays usual; do not rewrite either as a flat exception.",
  "- Use the source's own terms for the people, bodies, things and quantities involved, not the particular people, examples or numbers in the question. Use no number that the source does not contain, even to deny it. Address the reader in the third person.",
  "- Do not name an actor the source leaves unnamed, and do not state as fact something the source only implies. Where the source is passive, stay passive.",
  "- Use the source's modal verbs. 'Must' stays 'must', 'should' stays 'should', 'may' stays 'may' or 'can', 'it is for X to' stays 'it is for X to', and hedges such as 'generally' stay in. Do not add 'only', 'always', 'never', 'immediately' or 'automatically' unless the source says so.",
  "- Do not join points with 'because', 'so', 'since' or 'provided that' unless the source makes that link. Add no reasons, examples, advice or background.",
  "- The first sentence answers the question directly. Stating the rule that settles the question is a direct answer. Set \"answers\" to true on exactly that one sentence.",
  "- If coverage is \"whole\", cover each main rule. If coverage is \"routes\", give every main way or the main steps. Otherwise give the direct answer with its limits and at most a closely connected point. Fewer, safer sentences are better. Never more than " + V13.maxSentences + ".",
  "- \"parts\" lists the parts each sentence draws on, the main one first.",
  "- Keep the source's terms, modal verbs and structure for the limits and for whatever went wrong. Elsewhere write clear, ordinary English and lighten stiff or archaic phrasing where that cannot change the meaning.",
  "- Never point to another paragraph of this source by number or letter; say what it provides. A reference to a different Standing Order or Act may stay as written. Replace 'this Appendix', 'this Standing Order' or 'this clause' with the name of what is meant. Turn words in brackets into ordinary wording.",
  "- Plain prose only: no citations of this source, no part ids, no brackets, no lists or markup, no bare 'Yes.' or 'No.', and nothing about the earlier draft or the checker.",
  "- Only if the source cannot answer the question, return {\"faults\": [], \"limits\": [], \"sentences\": []}.",
].join("\n");
export const V13_DIGEST = digest([V13_SYSTEM, JSON.stringify(V13)].join("\0"));

const clip = (s) => { const t = norm(s); return t.length > V13.hintChars ? t.slice(0, V13.hintChars).replace(/\s+\S*$/, "") + " ..." : t; };
const surface = (text, keep) => { const out = []; for (const w of norm(text).match(/[\p{L}][\p{L}'-]*/gu) ?? []) { const c = [...content(w)][0]; if (c && keep(c) && !out.includes(w.toLowerCase())) out.push(w.toLowerCase()); } return out; };

/** Runs of source words in a part that the sentence leaves out. */
export function gaps(source, text) {
  const dW = content(text), dN = new Set([...numbers(text), ...[...ordinals(text)].map(String)]);
  const ws = norm(stripRefs(source)).split(" "), out = []; let run = [], k = 0;
  const end = () => { while (run.length && !substance(run.at(-1)).size && !/\d/.test(run.at(-1)) && !ordinals(run.at(-1)).size) run.pop(); if (k >= 2) out.push({ k, text: run.join(" ").replace(/^[\s,;:()—-]+|[\s,;:.()—-]+$/g, "") }); run = []; k = 0; };
  for (const w of ws) {
    const c = [...substance(w)], n = [...numbers(w), ...[...ordinals(w)].map(String)].filter((x) => x !== "1" || /first/i.test(w));
    const hit = c.some((x) => dW.has(x)) || n.some((x) => dN.has(x));
    if (hit) { end(); continue; }
    if (w === "REF") continue;
    if (c.length || n.length) k++;
    if (run.length || c.length || n.length || /^(?:in|on|at|for|of|with|without|other|except|unless|if|when|where|after|before|during|until|only|not|no)$/i.test(w.replace(/^\(/, ""))) run.push(w);
  }
  end();
  return out.sort((a, b) => b.k - a.k);
}
/** How the items of a list are joined in the source's own layout, for a part inside a list. */
function listJoin(l, ch) {
  if (!l.group || !l.lead) return null;
  const whole = ch.limbs.find((o) => o.kind === "list" && o.group === l.group);
  if (!whole || !/\b(?:if|unless|where|when|provided that|except)\b(?:,[^,]{1,60},)?[^—:,]{0,30}[—:,]\s*$/i.test(norm(l.lead))) return null;
  return /\bor\s*\(\w+\)/.test(whole.text) && !/\band\s*\(\w+\)/.test(whole.text) ? "or" : /\band\s*\(\w+\)/.test(whole.text) ? "and" : null;
}

/** Concrete places to compare for one refused sentence. Structural and lexical only. */
export function v13Hints(r, ch, question, limits, parts) {
  const u = ch.unit, out = [];
  const srcAll = [u.text, u.heading ?? "", pathText(u)].join(" ");
  const have = unitNumbers(u), qn = numbers(question);
  const odd = [...new Set(numbers(r.text).filter((n) => n !== "1" && !have.has(n)))];
  if (odd.length) out.push({ code: "number", text: "The number " + odd.map((n) => n.replace(/^t/, "")).join(", ") + " is not in the source" + (odd.some((n) => qn.includes(n)) ? " and comes from the question" : "") + ". Leave it out and use the source's wording." });
  for (const h of r.hard) if (h !== "number" && h !== "missing_limit" && ASPECT_WORDS[h]) out.push({ code: h, text: "Refused because " + ASPECT_WORDS[h] + "." });
  if (r.added) out.push({ code: "missing_limit", text: "The earlier drafter noted this as a limit but no sentence stated it. Decide whether it is a real limit." });
  for (const id of r.unseen ?? []) { const q = limits.find((x) => x.id === id); if (q) out.push({ code: "limit_unseen", text: "The earlier drafter meant this sentence to carry \"" + clip(q.text) + "\" but it may not state it." }); }
  const dW = content(r.text), said = new Set();
  for (const l of r.limbs) {
    const j = listJoin(l, ch);
    if (j && !said.has(l.group)) { said.add(l.group); out.push({ code: "gate", text: "In the source the listed items around " + l.id + " are joined by '" + j + "'." }); }
  }
  for (const l of r.limbs) {
    const mainW = substance(l.main);
    for (const q of l.quals) {
      if (!required(l, q) || carried(q, dW, r.text, mainW) || said.has(flat(q.text))) continue;
      said.add(flat(q.text));
      const where = q.from ? " in paragraph (" + q.from + ")" : q.placement === "neighbour" ? " in the next sentence" : "";
      out.push({ code: "qual_" + q.kind, text: "Possible " + q.kind + " on " + l.id + where + " that the sentence may not carry: \"" + clip(q.target && substance(stripRefs(q.text)).size < 3 ? q.target : q.text) + "\"" });
    }
    if (l.quals.some((q) => q.placement === "list")) out.push({ code: "gate", text: "The listed conditions in " + l.id + (l.connective === "any" ? " are joined by 'or'." : " are joined by 'and'.") });
    if (/\b(?:this|that) (?:sub)?(?:paragraph|clause)\b/i.test(l.text)) {
      const from = parts.filter((o) => o.top !== l.top && pointers(o.text, [l]).length);
      for (const o of from.slice(0, 1)) out.push({ code: "backref", text: l.id + " depends on when it applies, which " + o.id + " sets out: \"" + clip(o.text) + "\"" });
    }
  }
  for (const l of r.limbs) for (const m of norm(l.text).matchAll(/\(([^()]{8,200})\)/g)) {
    const w = substance(stripRefs(m[1]));
    if (w.size && share(w, dW) <= 0.5 && !said.has(flat(m[1]))) { said.add(flat(m[1])); out.push({ code: "aside", text: "Bracketed words in " + l.id + " that the sentence may leave out: \"" + clip(m[1]) + "\"" }); }
  }
  if (!r.added && !out.some((x) => x.code.startsWith("qual_") || x.code === "aside")) {
    const g = r.limbs.flatMap((l) => gaps(l.lead && r.limbs.length > 1 ? l.body + " " + l.close : l.text, r.text).map((x) => ({ ...x, id: l.id }))).sort((a, b) => b.k - a.k).slice(0, 2);
    for (const x of g) out.push({ code: "gap", text: "Words of " + x.id + " not found in the sentence: \"" + clip(x.text) + "\"" });
  }
  const tops = new Set(r.limbs.map((l) => l.top || l.group || l.id));
  if (tops.size > 1) out.push({ code: "joined", text: "This sentence joins " + tops.size + " separate rules or source sentences. Split them unless one limits the other." });
  else if (tokens(r.text).length > V13.longWords) out.push({ code: "long", text: "This sentence is long. Check that nothing was blurred." });
  const sW = content(srcAll), qW = content(question);
  const borrowed = surface(r.text, (c) => qW.has(c) && !sW.has(c) && !OPER.has(c));
  if (borrowed.length > 1) out.push({ code: "borrowed", text: "Words taken from the question that the source does not use: " + borrowed.slice(0, 8).join(", ") + ". Check that they do not change the rule." });
  if (r.limbs.length === 1 && !r.hard.length) {
    const d = checkSentence(r.text, r.limbs[0], { unit: Array.isArray(u.path) ? u : { ...u, path: [pathText(u)] }, question });
    if ((d.includes("force") || d.includes("polarity")) && !["is", "is_not"].includes(r.limbs[0].deontic)) out.push({ code: "force", text: "The source's force here reads as " + (FORCE_WORDS[r.limbs[0].deontic] ?? "different") + ". Check the modal verb and direction." });
    if (d.includes("number_missing")) out.push({ code: "number_missing", text: "The source gives a number here that the sentence leaves out." });
  }
  const seen = new Set();
  return out.filter((h) => !seen.has(h.text) && seen.add(h.text)).slice(0, V13.maxHints);
}

/** For a ruling, the headings below its chapter section, which often carry its setting. */
export function settingOf(u) {
  if (u.corpus !== "speakers_rulings") return [];
  const p = (Array.isArray(u.path) ? u.path : pathText(u).split(" > ")).map(norm).filter(Boolean);
  let i = -1; p.forEach((s, k) => { if (/\(SOs? \d/.test(s) || (s === s.toUpperCase() && /[A-Z]{3}/.test(s))) i = k; });
  return p.slice(i >= 0 ? i + 1 : Math.max(0, p.length - 2)).slice(-3);
}

export function v13Request(question, ch, rows, targets, limits) {
  const ps = partsOf(ch, question);
  const full = String(ch.unit.text ?? "");
  const draft = rows.filter((r) => targets.includes(r) || !r.fails.length).map((r, i) => {
    const o = { id: "S" + (i + 1), status: targets.includes(r) ? "refused" : "accepted", parts: r.limbs.map((l) => l.id), text: r.text, answers_the_question: r.core };
    if (targets.includes(r)) { const h = v13Hints(r, ch, question, limits, ps); r.named = h.map((x) => x.code); if (h.length) o.look_at = h.map((x) => x.text); }
    return o;
  });
  return { task: "answer.generate", systemInstruction: V13_SYSTEM, prompt: JSON.stringify({ ...head(question, ch), coverage: coverage(question),
    ...(settingOf(ch.unit).length ? { setting: settingOf(ch.unit) } : {}), ...(full.length <= V13.maxSource ? { full_text: full } : {}), earlier_draft: draft,
    earlier_notes: limits.map((q) => ({ part: q.part, limit: q.text })), parts: ps.map((l) => partView(l, ps)) }) };
}

/** The part nearest a sentence, for a reply that names none. */
export function nearestPart(parts, text) {
  const w = content(text); let best = parts[0], bs = -1;
  for (const l of parts) { const lw = content(l.text), k = inter(w, lw), sc = k / Math.max(1, w.size) + 0.3 * k / Math.max(1, lw.size); if (sc > bs) { bs = sc; best = l; } }
  return best;
}

export function readV13(raw, ch, question) {
  if (!isObj(raw) || !Array.isArray(raw.sentences)) return { bad: "malformed" };
  if (raw.sentences.length > V13.maxSentences) return { bad: "too_many_sentences" };
  const ps = partsOf(ch, question), ids = new Map(ps.map((l) => [l.id, l]));
  const limits = [], alias = new Map();
  for (const q of Array.isArray(raw.limits) ? raw.limits : []) {
    const text = norm(typeof q === "string" ? q : isObj(q) ? str(q.limit ?? q.text) : "").slice(0, PLAIN.maxLimitChars);
    if (!text) continue;
    if (limits.length >= V13.maxLimits) break;
    const ref = isObj(q) ? refsOf(q)[0] ?? "" : "", id = "Q" + (limits.length + 1);
    const given = isObj(q) && (typeof q.id === "string" || typeof q.id === "number") ? String(q.id).trim() : id;
    if (!alias.has(given)) alias.set(given, id);
    limits.push({ id, part: ids.has(ref) ? ref : "", text });
  }
  const out = [];
  for (const s of raw.sentences) {
    const o = typeof s === "string" ? { text: s } : s;
    if (!isObj(o) || typeof o.text !== "string" || !o.text.trim()) return { bad: "malformed" };
    const text = norm(o.text);
    let refs = refsOf(o).filter((x) => ids.has(x));
    if (!refs.length) refs = [nearestPart(ps, text).id];
    const carries = [...new Set((Array.isArray(o.carries) ? o.carries : listOf(o.carries)).map((c) => alias.get(String(c).trim())).filter(Boolean))];
    out.push({ ...bind(refs, ids), text, mark: o.answers === true || o.answers === "true", carries });
  }
  let k = out.findIndex((s) => s.mark); if (k < 0) k = 0;
  const rows = out.map(({ mark, ...s }, i) => ({ i, ...s, core: i === k }));
  for (const q of limits) {
    if (rows.some((r) => r.carries.includes(q.id))) continue;
    const c = rows.filter((r) => states(q, r.text)).sort((a, b) => (b.refs.includes(q.part) - a.refs.includes(q.part)))[0];
    if (c) c.carries.push(q.id);
  }
  return { sentences: rows, limits, faults: Array.isArray(raw.faults) ? raw.faults.length : 0 };
}

/** Does a limiting part used by an earlier sentence vanish from the rebuilt answer? */
function v13Lost(old, kept) {
  const keptLimbs = kept.flatMap((r) => r.limbs), all = prose(kept);
  for (const g of old) for (const l of g.limbs) {
    if (keptLimbs.includes(l)) continue;
    for (const k of keptLimbs) for (const q of k.quals) {
      if (!required(k, q) || !(q.placement === "neighbour" || q.placement === "cross_ref")) continue;
      if (!(q.from ? l.top === q.from : l.limits === k.id)) continue;
      if (q.from && keptLimbs.some((o) => o.top === q.from)) continue;
      if (!carried(q, content(all), all, substance(k.main))) return true;
    }
  }
  return false;
}

async function runPlain({ question, candidates }, io) {
  const pol = { ...POLICY, ...(io.policy ?? {}) };
  const res = { served: false, state: "withheld", stage: "choice", reason: "", chosen: null, relation: null, p: null, answer: "",
    calls: 0, bad: 0, decisions: 0, tokens: 0, decisionFailed: false, redrafted: 0, repaired: 0, dropped: 0, sentences: 0, codes: [], responds: null, trace: [],
    repairs: {}, rechecked: 0, recheckDropped: 0, limits: 0, coverage: coverage(question) };
  const stop = (stage, reason, cls) => Object.assign(res, { stage, reason, cls });
  const ask = async (req) => {
    res.calls++;
    try { return await io.draft({ ...req, temperature: 0 }); }
    catch (e) { if (e?.kind === "parse") return undefined; throw e; }
  };
  const decide = async (f, arg) => {
    let v;
    try { v = await f(arg); } catch (e) { if (e?.pending || e?.halt || e?.fatal) throw e; v = { failed: "error", requests: e?.requests ?? 1, tokens: e?.tokens ?? 0 }; }
    if (!isObj(v)) v = { failed: "missing" };
    res.decisions += Number.isInteger(v.requests) ? v.requests : 1; res.tokens += Number.isFinite(v.tokens) ? v.tokens : 0;
    return v;
  };
  const noDecision = (stage, why) => { res.decisionFailed = true; return stop(stage, "decision_" + codeOf(why), "INTEGRATION"); };
  // Always shows the whole answer; only the verdicts of "take" are used.
  const check = async (over, take, judge = true) => {
    const shown = judge ? over : [];
    const v = await decide(io.check, { question, unit: ch.unit, relation: ch.relation, claims: shown.map((r) => claimOf(r, over)), answer: prose(over) });
    if (v.failed) return { failed: v.failed };
    if (!Array.isArray(v.claims) || v.claims.length !== shown.length || !v.claims.every((c) => isObj(c) && BANDS.includes(c.band) && Number.isFinite(c.score))) return { failed: "missing" };
    if (!isObj(v.responds) || typeof v.responds.ok !== "boolean") return { failed: "missing" };
    shown.forEach((r, i) => {
      if (take.includes(r)) r.v = v.claims[i];
      else res.trace.push({ round: 2, limb: r.refs.join(","), core: r.core, hard: [], doubts: [], score: v.claims[i].score, band: v.claims[i].band, aspects: [], shadow: true, kept: r.v?.score ?? null });
    });
    res.responds = v.responds.p ?? null;
    return { ok: v.responds.ok, text: prose(over) };
  };

  const cands = usable(candidates);
  if (!norm(question) || !cands.length) return stop("search", "no_candidates", "INTEGRATION");
  const dec = await decide(io.choose, { question, candidates: cands });
  if (dec.failed) return noDecision("choice", dec.failed);
  if (Number.isFinite(dec.p)) res.p = dec.p;
  if (dec.modelRelation) res.modelRelation = dec.modelRelation;
  if (isObj(dec.contest)) res.contest = dec.contest;
  if (dec.label === null) return stop("choice", dec.why ? codeOf(dec.why) : "none_chosen", "ANSWER");
  const unit = cands.find((u) => u.label === dec.label);
  if (!unit) return noDecision("choice", "unknown_candidate");
  if (!Object.hasOwn(RELATIONS, dec.relation) || dec.relation === "does_not_decide") return noDecision("choice", "unknown_relation");
  res.chosen = unit.label; res.relation = dec.relation;
  const ch = { unit, relation: dec.relation, limbs: splitLimbs(unit).limbs };
  const parts = partsOf(ch, question);

  const d = readDraft(await ask(draftRequest(question, ch)), ch, question);
  if (d.bad) { res.bad++; return stop("draft", "bad_" + d.bad, "MODEL"); }
  if (!d.sentences.length) return stop("draft", "empty_draft", "ANSWER");
  const rows = d.sentences, limits = d.limits;
  res.sentences = rows.length; res.limits = limits.length; res.codes.push(...d.codes);
  const lim = (id) => limits.find((q) => q.id === id);
  const seen = [];
  for (const r of [...rows.filter((r) => r.core), ...rows.filter((r) => !r.core)]) {
    r.hard = plainCheck(r.text, r.limb, ch); r.doubts = r.unseen.length ? ["limit_unseen"] : [];
    const twin = seen.find((e) => flat(e.text) === flat(r.text));
    if (twin && !r.hard.length) { r.hard.push("repeat"); for (const c of r.carries) if (!twin.carries.includes(c)) twin.carries.push(c); }
    if (!r.hard.length) seen.push(r);
  }
  const note = (r, round, x = {}) => res.trace.push({ round, limb: r.refs.join(","), core: r.core, carries: r.carries.length, hard: r.hard, doubts: r.doubts, score: r.v?.score ?? null, band: r.v?.band ?? null, aspects: r.v?.aspects ?? [], ...x });
  const live = rows.filter((r) => !r.hard.length);
  let verdict = null;
  if (live.length) { verdict = await check(live, live); if (verdict.failed) return noDecision("check", verdict.failed); }
  for (const r of rows) { note(r, 1); r.fails = r.hard.length ? [...r.hard] : r.v.band === "accept" ? [] : ["claim_" + r.v.band]; }
  res.codes.push(...new Set(rows.flatMap((r) => r.hard)));

  // One redraft, only for the answering sentence and for a limit no accepted sentence carries.
  const passed = rows.filter((r) => !r.fails.length);
  const open = new Set(limits.map((q) => q.id).filter((id) => !passed.some((r) => r.carries.includes(id))));
  const targets = [];
  const core = rows.find((r) => r.core);
  if (pol.redraft) {
    if (core.fails.length && (core.v?.band === "redraft" || pol.redraftRejected)) { targets.push(core); core.carries.forEach((c) => open.delete(c)); }
    if (!core.fails.length || targets.length) {
      for (const r of rows) {
        if (r.core || !r.fails.length || !r.carries.some((c) => open.has(c))) continue;
        targets.push(r); r.carries.forEach((c) => open.delete(c));
      }
      for (const id of open) {
        const q = lim(id);
        let l = parts.find((x) => x.id === q.part);
        if (!l) l = [...parts].sort((a, b) => inter(content(q.text), content(b.text)) - inter(content(q.text), content(a.text)))[0];
        const r = { i: rows.length, refs: [l.id], limbs: [l], limb: l, text: q.text, core: false, carries: [id], hard: ["missing_limit"], doubts: [], fails: ["missing_limit"], added: true };
        rows.push(r); targets.push(r); res.codes.push("limit_missing");
      }
    }
  } else if (open.size) res.codes.push("limit_missing");
  const tally = (o) => (res.repairs[o] ??= { tried: 0, repaired: 0, served: 0 });
  if (targets.length && pol.redraftMode === "v13") {
    res.redrafted = targets.length;
    for (const r of targets) { r.from = r.added ? "missing" : r.hard.length ? "hard" : r.v.band; tally(r.from).tried++; }
    const lead = targets[0];
    let raw;
    try { raw = await ask(v13Request(question, ch, rows, targets, limits)); }
    catch (e) { if (e?.kind === "cut") { res.calls--; return stop("redraft", "redraft_cut", "INTEGRATION"); } throw e; }
    const rd = readV13(raw, ch, question);
    res.v13 = { hints: [...new Set(targets.flatMap((r) => r.named ?? []))], faults: rd.faults ?? 0, limits: rd.limits?.length ?? 0, sentences: rd.sentences?.length ?? 0, reused: 0 };
    if (rd.bad) { res.bad++; return stop("recheck", "redraft_bad", "MODEL"); }
    if (!rd.sentences.length) return stop("recheck", "redraft_omitted", "ANSWER");
    const next = rd.sentences;
    const ncore = next.find((r) => r.core);
    const from = lead.from, named = res.v13.hints;
    // Parts the earlier drafter treated as limiting, other than the part of the answering sentence itself.
    const guard = new Set([...limits.map((q) => q.part), ...targets.filter((r) => !r.core).flatMap((r) => r.limbs.map((l) => l.id))].filter((id) => id && !core.limbs.some((l) => l.id === id)));
    const kept0 = [];
    for (const r of [ncore, ...next.filter((r) => !r.core)]) {
      r.fails = []; r.doubts = []; r.v = null; r.again = true;
      r.hard = plainCheck(r.text, r.limb, ch);
      const twin = kept0.find((o) => flat(o.text) === flat(r.text));
      if (twin && !r.hard.length) { r.hard.push("repeat"); for (const c of r.carries) if (!twin.carries.includes(c)) twin.carries.push(c); }
      if (!r.hard.length && targets.some((t) => !t.added && flat(t.text) === flat(r.text))) r.hard.push("unchanged");
      if (r.hard.length) { r.fails = [...r.hard]; note(r, 2, { from, named }); continue; }
      kept0.push(r);
      const same = passed.find((o) => flat(o.text) === flat(r.text));
      if (same && !pol.context) { r.v = same.v; r.again = false; res.v13.reused++; }
    }
    // A failing side sentence may go only if nothing suggests it limits the rest.
    const vital = (r) => r.carries.some((c) => !next.some((o) => o !== r && !o.fails.length && o.carries.includes(c))) || r.limbs.some((l) => guard.has(l.id) && !next.some((o) => o !== r && !o.fails.length && o.limbs.includes(l)));
    const settle = () => {
      if (ncore.fails.length) return ncore.fails[0];
      if (next.some((r) => r.fails.length && !r.fails.includes("repeat") && vital(r))) return "limit_lost";
      return null;
    };
    let why = settle();
    if (why) return stop("recheck", codeOf(why), "ANSWER");
    const fresh = next.filter((r) => !r.fails.length && r.again);
    let over = next.filter((r) => !r.fails.length);
    let v2 = null;
    if (fresh.length) {
      v2 = await check(over, fresh);
      if (v2.failed) return noDecision("recheck", v2.failed);
      for (const r of fresh) { note(r, 2, { from, named }); if (r.v.band !== "accept") r.fails = ["reclaim_" + r.v.band]; }
    }
    why = settle();
    if (why) return stop("recheck", codeOf(why), "ANSWER");
    const done = resolve(next, rd.limits.filter((q) => next.some((r) => r.carries.includes(q.id))));
    if (!done.kept) return stop("recheck", codeOf(done.why), "ANSWER");
    if (rd.limits.some((q) => !next.some((r) => r.carries.includes(q.id)))) { res.codes.push("v13_limit_unplaced"); if (V13.withholdUnplaced) return stop("recheck", "limit_unplaced", "ANSWER"); }
    if (v13Lost([...targets, ...passed], done.kept)) return stop("recheck", "dependency", "ANSWER");
    // An earlier side sentence that carried a limit, whose part and wording are both gone from the rebuild.
    const keptText = prose(done.kept), keptParts = new Set(done.kept.flatMap((r) => r.limbs));
    if ([...targets, ...passed].some((o) => !o.core && o.carries.length && !o.limbs.some((l) => keptParts.has(l)) && !o.carries.some((c) => states(lim(c), keptText)))) res.codes.push("v13_side_limit_dropped");
    res.repaired = targets.length; for (const r of targets) tally(r.from).repaired++;
    if (!v2 || v2.text !== prose(done.kept)) {
      v2 = await check(done.kept, [], false);
      if (v2.failed) return noDecision("check", v2.failed);
    }
    if (!v2.ok) return stop("check", "not_responsive", "ANSWER");
    res.dropped = next.filter((r) => !done.kept.includes(r) && !r.fails.includes("repeat")).length;
    for (const r of targets) tally(r.from).served++;
    return Object.assign(res, { served: true, state: res.dropped ? "partial" : "served", stage: "done", reason: "served", answer: cite(done.kept, unit) });
  }
  if (targets.length) {
    res.redrafted = targets.length;
    for (const r of targets) { r.from = r.added ? "missing" : r.hard.length ? "hard" : r.v.band; tally(r.from).tried++; }
    const judged = targets.filter((r) => !r.hard.length);
    if (judged.length && io.diagnose && asksAspects(pol.naming)) {
      const v = await decide(io.diagnose, { question, unit: ch.unit, claims: judged.map((r) => claimOf(r, live)) });
      if (v.failed) return noDecision("diagnose", v.failed);
      if (!Array.isArray(v.aspects) || v.aspects.length !== judged.length || !v.aspects.every(Array.isArray)) return noDecision("diagnose", "missing");
      judged.forEach((r, i) => { r.asked = v.aspects[i]; });
    }
    const fix = targets.map((r, i) => {
      r.named = r.hard.length ? r.hard : nameProblem(pol.naming, [], r.asked ?? r.v.aspects);
      return { id: "R" + (i + 1), parts: r.limbs.map((l) => l.id), text: r.text, core: r.core, aspects: r.named, limits: r.carries.map((c) => lim(c).text) };
    });
    let raw;
    try { raw = await ask(redraftRequest(question, ch, fix, passed.map((r) => r.text))); }
    catch (e) { if (e?.kind === "cut") { res.calls--; return stop("redraft", "redraft_cut", "INTEGRATION"); } throw e; }
    const rd = readRedraft(raw, ch, question, fix);
    if (rd.bad) res.bad++;
    const fresh = [];
    const order = targets.map((r, i) => [r, i]).sort((a, b) => b[0].core - a[0].core);
    for (const [r, i] of order) {
      const g = rd.got?.get(fix[i].id);
      if (!g) { r.fails = [rd.bad ? "redraft_bad" : "redraft_omitted"]; continue; }
      Object.assign(r, g, { v: null, fails: [], again: true, doubts: [] });
      r.hard = plainCheck(r.text, r.limb, ch);
      if (!r.hard.length) {
        const others = [...passed, ...fresh];
        const twin = others.find((o) => (r.core ? flat(o.text) === flat(r.text) : restates(r.text, o.text)));
        if (twin && r.core) { twin.fails = ["repeat"]; for (const c of twin.carries) if (!r.carries.includes(c)) r.carries.push(c); }
        else if (twin) {
          r.hard.push("repeat");
          // The limits move to the twin only if it visibly states them; otherwise they are lost and the answer is withheld.
          for (const c of r.carries) if (states(lim(c), twin.text) && !twin.carries.includes(c)) twin.carries.push(c);
        }
      }
      if (r.hard.length) { r.fails = [...r.hard]; note(r, 2, { from: r.from, named: r.named }); continue; }
      fresh.push(r);
    }
    if (fresh.length && !core.fails.length) {
      const over = rows.filter((r) => !r.fails.length);
      verdict = await check(over, fresh);
      if (verdict.failed) return noDecision("recheck", verdict.failed);
      for (const r of fresh) {
        r.judged = true; note(r, 2, { from: r.from, named: r.named });
        if (r.v.band === "accept") { res.repaired++; tally(r.from).repaired++; } else r.fails = ["reclaim_" + r.v.band];
      }
    }
    for (const r of fresh) if (!r.judged) note(r, 2, { from: r.from, named: r.named });
  }

  const { kept, why } = resolve(rows, limits);
  if (!kept) return stop(targets.length ? "recheck" : "check", codeOf(why), "ANSWER");
  if (!verdict || verdict.text !== prose(kept)) {
    verdict = await check(kept, [], false);
    if (verdict.failed) return noDecision("check", verdict.failed);
  }
  if (!verdict.ok) return stop("check", "not_responsive", "ANSWER");
  res.dropped = rows.filter((r) => !kept.includes(r) && !r.fails.includes("repeat")).length;
  for (const r of kept) if (r.again) tally(r.from).served++;
  return Object.assign(res, { served: true, state: res.dropped ? "partial" : "served", stage: "done", reason: "served", answer: cite(kept, unit) });
}


// ==================== entry: redraft mode and last resort ====================
export const REDRAFT_MODES = ["current", "v13"], LAST_RESORTS = ["off", "shadow", "on"];
export const MAX_DRAFTS = 3;

/** The plain path withheld after producing a draft, for a reason a close-to-source draft might mend. */
export const lastResortDue = (r) => !r.served && !r.decisionFailed && !!r.chosen && r.calls > 0 && r.calls < MAX_DRAFTS && r.cls !== "INTEGRATION" && r.reason !== "empty_draft" && r.reason !== "redraft_cut";

export async function runVariant(input, io) {
  const mode = io.policy?.redraftMode ?? "current", lr = io.policy?.lastResort ?? "off";
  if (!REDRAFT_MODES.includes(mode)) throw fault("bad_redraft_mode");
  if (!LAST_RESORTS.includes(lr)) throw fault("bad_last_resort");
  let pick = null;
  const res = await runPlain(input, lr === "off" ? io : { ...io, choose: async (a) => (pick = await io.choose(a)) });
  res.style = res.served ? "plain" : null;
  if (lr === "off") return res;
  res.lastResort = { tried: false, passed: false, reason: res.served ? "not_needed" : "not_eligible", answer: "", calls: 0 };
  if (!lastResortDue(res)) return res;
  // The close-to-source drafter and checks, on the same pick, with no redraft. The bands stay those of io.check.
  const { redraftMode, lastResort, ...base } = io.policy ?? {};
  let c;
  try {
    c = await runClose({ question: input.question, candidates: input.candidates.filter((u) => u && u.label === res.chosen) }, {
      choose: async () => ({ ...pick, requests: 0, tokens: 0 }), check: io.check, policy: { ...base, redraft: false },
      draft: async (req) => { try { return await io.draft(req); } catch (e) { if (e?.kind === "cut") throw Object.assign(new Error("cut"), { lrCut: true }); throw e; } },
    });
  } catch (e) { if (e?.lrCut) { res.lastResort.reason = "cut"; return res; } throw e; }
  res.lastResort = { tried: true, passed: c.served, reason: c.reason, answer: c.served ? c.answer : "", calls: c.calls, decisions: c.decisions, tokens: c.tokens, state: c.state, after: res.reason };
  res.calls += c.calls; res.decisions += c.decisions; res.tokens += c.tokens;
  if (lr === "on") {
    if (c.served) { delete res.cls; Object.assign(res, { served: true, state: c.state, stage: "done", reason: "served", answer: c.answer, style: "close", responds: c.responds }); }
    else if (c.decisionFailed) Object.assign(res, { decisionFailed: true, stage: "last_resort", reason: c.reason, cls: "INTEGRATION" });
  }
  return res;
}
