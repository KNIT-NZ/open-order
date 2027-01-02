// The one place that knows the decision model's prompts, request shape, scores and thresholds.
// decide(input, questions, tag) -> { ok, answers, tokens, requests } or { ok: false, error, requests, tokens }.
import crypto from "node:crypto";
import { RELATIONS, NAMINGS } from "./engine/challenger.mjs";

const digest = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const CORPUS = { standing_orders: "Standing Orders", speakers_rulings: "Speakers' Rulings" };
const prob = (v) => typeof v === "number" && v >= 0 && v <= 1;
const clone = (o) => JSON.parse(JSON.stringify(o));
const fill = (t, kw) => { const q = clone(t); for (const [k, v] of Object.entries(kw)) q.instructions = q.instructions.split("{" + k + "}").join(v); return q; };
const pathText = (u) => (Array.isArray(u.path) ? u.path.join(" > ") : u.path || "");
const src = (u, text = u.text) => ({ citation: u.label, corpus: CORPUS[u.corpus] ?? u.corpus ?? "", heading: u.heading || "", path: pathText(u), text });
const cut = (s, n) => { if (!n || s.length <= n) return s; return Array.from(s).slice(0, n).join(""); };

export function validate(cfg) {
  const need = (c, m) => { if (!c) throw new Error("decision config: " + m); };
  const { choice: c, claim: k, responds: r } = cfg;
  need(c && k && r && cfg.version && cfg.status, "missing section");
  need(prob(c.choose_if_governs_at_least) && c.choose_if_governs_at_least > 0, "choice threshold");
  need(c.governs && c.relation && c.relation_map, "choice questions");
  for (const o of Object.keys(c.relation.criteria ?? {})) {
    need(Object.hasOwn(c.relation_map, o), "unmapped relation " + o);
    const m = c.relation_map[o]; need(m === null || (Object.hasOwn(RELATIONS, m) && m !== "does_not_decide"), "bad mapping for " + o);
  }
  need(["unit", "unit_with_limb", "limb"].includes(k.view), "claim view");
  need(prob(k.accept_below) && prob(k.reject_from) && k.accept_below > 0 && k.accept_below <= k.reject_from, "band edges");
  need(k.single_threshold === undefined || (prob(k.single_threshold) && k.single_threshold > 0), "single threshold");
  need(["max", "mean", "min", "logit_mean"].includes(k.score?.combine) && k.score.terms?.length, "claim score");
  for (const t of [...k.score.terms, ...Object.values(k.aspects ?? {})]) need(k.questions[t.q], "unknown claim question " + t.q);
  need(r.question && prob(r.accept_if_at_least) && r.accept_if_at_least > 0, "responds");
  return cfg;
}

/** One number from one answer. term: { q, invert, sum: [options] for choice or score, scale: top level for score }. */
export function term(t, a) {
  if (!a || typeof a !== "object") return null;
  let v;
  if (t.sum) { if (!a.probabilities || !t.sum.every((o) => prob(a.probabilities[o]))) return null; v = Math.min(1, t.sum.reduce((s, o) => s + a.probabilities[o], 0)); }
  else if (t.scale) { if (typeof a.score !== "number") return null; v = a.score / t.scale; }
  else v = a.noul;
  if (!prob(v)) return null;
  return t.invert ? 1 - v : v;
}
export function claimScore(cfg, get) {
  const vs = cfg.claim.score.terms.map((t) => term(t, get(t.q)));
  if (vs.includes(null)) return null;
  const m = cfg.claim.score.combine;
  if (m === "logit_mean") { const lg = (p) => { p = Math.min(Math.max(p, 1e-4), 1 - 1e-4); return Math.log(p / (1 - p)); }; return 1 / (1 + Math.exp(-vs.reduce((a, b) => a + lg(b), 0) / vs.length)); }
  return m === "max" ? Math.max(...vs) : m === "min" ? Math.min(...vs) : vs.reduce((a, b) => a + b, 0) / vs.length;
}
export const band = (cfg, s) => (cfg.variant?.redraft === false ? (s < cfg.claim.single_threshold ? "accept" : "reject") : s < cfg.claim.accept_below ? "accept" : s < cfg.claim.reject_from ? "redraft" : "reject");
/** Aspects to name in a redraft, worst first relative to each aspect's own edge. */
export function aspects(cfg, get, table = cfg.claim.aspects) {
  const out = [];
  for (const [name, t] of Object.entries(table ?? {})) {
    const v = term(t, get(t.q)); if (v === null) return null;
    if (v >= t.at_least) out.push([name, (v - t.at_least) / Math.max(1e-6, 1 - t.at_least)]);
  }
  return out.sort((a, b) => b[1] - a[1]).slice(0, 2).map((x) => x[0]);
}

// ---------- request builders ----------
export function sourceRequest(cfg, question, cands, { governs = true, relation = true } = {}) {
  const c = cfg.choice;
  const state = { task: c.context, question, candidates: Object.fromEntries(cands.map((u, i) => ["C" + (i + 1), src(u, u.excerpt ?? cut(u.text, c.max_chars))])) };
  const qs = {};
  cands.forEach((_, i) => {
    if (governs) qs["g" + i] = fill(c.governs, { c: "C" + (i + 1) });
    if (relation) qs["r" + i] = fill(c.relation, { c: "C" + (i + 1) });
  });
  return { input: JSON.stringify(state), questions: qs };
}
const limbText = (l) => [l.text, ...(l.exceptions ?? []).filter((e) => !l.text.includes(e)).map((e) => "Exception: " + e), ...(l.conditions ?? []).filter((e) => !l.text.includes(e)).map((e) => "Condition: " + e), l.context ? "Context: " + l.context : ""].filter(Boolean).join("\n");

export function claimRequest(cfg, { question, unit, claims, answer }) {
  const k = cfg.claim, r = cfg.responds;
  const sources = k.view === "limb" ? {} : { U1: src(unit) };
  const st = {}, qs = {};
  claims.forEach((c, i) => {
    let ref = "U1";
    if (k.view === "limb") { ref = "U" + (i + 1); sources[ref] = src(unit, limbText(c.limb)); }
    const d = {};
    if (k.preceding_text) { const b = typeof c.before === "string" ? c.before : claims.slice(0, i).map((x) => x.text).join(" "); if (b) d.preceding_text = b; }
    d.text = c.text; d.cites = [ref];
    if (k.view === "unit_with_limb") d[k.limb_field || "bound_passage"] = (c.limb.paragraph ? c.limb.paragraph + " " : "") + c.limb.text;
    st["S" + (i + 1)] = d;
    for (const [n, q] of Object.entries(k.questions)) qs[n + i] = fill(q, { s: "S" + (i + 1) });
  });
  const state = { task: k.context, question, sources, statements: st };
  if (r.with_claims) { state[r.field] = answer; qs.responds = clone(r.question); }
  return { input: JSON.stringify(state), questions: qs };
}
const rkey = (cfg) => cfg.responds.key ?? "responds";
export const respondsRequest = (cfg, { question, answer }) => ({ input: JSON.stringify({ task: cfg.responds.context, question, [cfg.responds.field]: answer }), questions: { [rkey(cfg)]: clone(cfg.responds.question) } });
/** Aspect questions, asked only of sentences sent to redraft. */
export function diagnoseRequest(cfg, { question, unit, claims }) {
  const D = cfg.variant.diagnose, st = {}, qs = {};
  claims.forEach((c, i) => { st["S" + (i + 1)] = { text: c.text, cites: ["U1"] }; for (const [n, q] of Object.entries(D.questions)) qs[n + i] = fill(q, { s: "S" + (i + 1) }); });
  return { input: JSON.stringify({ task: D.context, question, sources: { U1: src(unit) }, statements: st }), questions: qs };
}

const KNOWN = new Set(["note", "redraft", "redraft_rejected_answer", "naming", "recheck_whole", "naming_help", "relation_among", "alone40_threshold", "diagnose", "alone40_relation_top_k"]);
/** Lay the variant's switches over a design. opts: { redraft, redraft_rejected_answer, naming, recheck_whole, lists }. */
export function withVariant(cfg, v, opts = {}) {
  const o = { redraft: v.redraft, redraft_rejected_answer: v.redraft_rejected_answer, naming: v.naming, recheck_whole: v.recheck_whole ?? true, relation_among: v.relation_among ?? null, diagnose: v.diagnose };
  for (const k of ["redraft", "redraft_rejected_answer", "naming", "recheck_whole"]) if (opts[k] !== undefined) o[k] = opts[k];
  if (typeof o.redraft !== "boolean" || typeof o.redraft_rejected_answer !== "boolean" || typeof o.recheck_whole !== "boolean" || !NAMINGS.includes(o.naming)) throw new Error("variant switches: bad value");
  if (!o.redraft && !prob(cfg.claim.single_threshold)) throw new Error("decision config: no single_threshold for running without redraft");
  // Keys a later engine adds to the variant file reach it unchanged.
  const extra = Object.fromEntries(Object.entries(v).filter(([k]) => !KNOWN.has(k)));
  if (Object.keys(extra).length) o.extra = clone(extra);
  const out = clone(cfg); out.variant = o;
  if (opts.lists === "alone40") {
    if (v.alone40_relation_top_k > 0) out.choice.relation_top_k = v.alone40_relation_top_k;
    const t = v.alone40_threshold ?? aloneThreshold(cfg);
    if (t != null) { if (!prob(t) || t <= 0) throw new Error("bad alone40 threshold"); out.choice.choose_if_governs_at_least = t; out.variant.alone40_threshold = t; }
  }
  return out;
}
/** A separate threshold for standalone lists, if the design carries one under a key naming alone40. */
export function aloneThreshold(cfg) {
  const find = (o) => { for (const [k, x] of Object.entries(o ?? {})) { if (/alone/i.test(k)) { if (prob(x)) return x; if (x && typeof x === "object") for (const [k2, y] of Object.entries(x)) if (/governs|threshold/i.test(k2) && prob(y)) return y; } } return null; };
  return find(cfg.choice) ?? find(cfg.thresholds_source);
}
export const policyOf = (cfg) => ({ context: !!cfg.claim.preceding_text, redraft: cfg.variant?.redraft ?? true, redraftRejected: cfg.variant?.redraft_rejected_answer ?? true, naming: cfg.variant?.naming ?? "doubts", recheckWhole: cfg.variant?.recheck_whole ?? false, ...(cfg.variant?.extra ? { variant: clone(cfg.variant.extra) } : {}) });


const EPS = 1e-9;
export function validateStaged(p) {
  const ok = p && Number.isInteger(p.first_n) && Number.isInteger(p.max_n) && p.first_n >= 1 && p.first_n <= p.max_n
    && prob(p.stop_score) && prob(p.final_threshold) && p.final_threshold > 0 && p.stop_score >= p.final_threshold
    && prob(p.min_margin) && (p.tie_break ?? "earlier_rank") === "earlier_rank";
  if (!ok) throw new Error("staged policy: bad value");
  return p;
}
const byRank = (xs) => [...xs].sort((x, y) => y.p - x.p || x.j - y.j);
/** Whether the first stage settles the choice. scores in rank order. */
export function stagedStops(scores, p) {
  const r = byRank(scores.map((s, j) => ({ p: s, j })));
  if (!r.length) return false;
  const second = r.length > 1 ? r[1].p : 0;
  return r[0].p >= p.stop_score && r[0].p - second >= (p.min_margin ?? 0) - EPS;
}

// ---------- adapter ----------
/** hooks may replace sourceRequest, claimRequest, respondsRequest, choose or check, for a design the config cannot express. */
/**
 * opts.staged: a staged policy, or absent for the full list. opts.observe(info): in-process record of the scores.
 * opts.onFallback(): called once, before the full list is scored after a first stage that did not settle the choice.
 */
export function makeAdapter(cfg, decide, hooks = {}, opts = {}) {
  const staged = opts.staged ? validateStaged(opts.staged) : null;
  const observe = typeof opts.observe === "function" ? opts.observe : null;
  const onFallback = typeof opts.onFallback === "function" ? opts.onFallback : null;
  const shuffle = (question, list) => (cfg.choice.shuffle ? list.map((u) => [digest(question + "|" + u.label), u]).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map((x) => x[1]) : list);
  const B = { sourceRequest, claimRequest, respondsRequest, ...hooks };
  const meter = () => {
    const m = { requests: 0, tokens: 0 };
    m.ask = async (req, tag) => {
      let r;
      try { r = await decide(req.input, req.questions, tag); }
      catch (e) { if (e?.pending || e?.halt) throw e; r = { ok: false, error: "error" }; }
      m.requests += Number.isInteger(r?.requests) ? r.requests : 1; m.tokens += Number.isFinite(r?.tokens) ? r.tokens : 0;
      if (!r?.ok || !r.answers) throw { failed: r?.error || "failed" };
      if (Object.keys(req.questions).some((q) => !r.answers[q])) throw { failed: "missing" };
      return r.answers;
    };
    m.done = (o) => ({ ...o, requests: m.requests, tokens: m.tokens });
    return m;
  };
  const guard = (f) => async (arg) => {
    const m = meter();
    try { return m.done(await f(arg, m)); }
    catch (e) { if (e?.pending || e?.halt) throw e; return m.done({ failed: String(e?.failed ?? "error") }); }
  };
  const val = (v) => { if (v === null || v === undefined) throw { failed: "missing" }; return v; };
  const relOf = (a) => {
    const pr = a?.probabilities; const opts = Object.keys(cfg.choice.relation_map);
    if (!pr || !Object.keys(pr).length || !Object.entries(pr).every(([o, p]) => opts.includes(o) && prob(p))) throw { failed: "missing" };
    const among = cfg.variant?.relation_among ?? opts;
    const have = opts.filter((o) => o in pr && among.includes(o));
    if (!have.length) throw { failed: "missing" };
    return have.reduce((b, o) => (pr[o] > pr[b] ? o : b));
  };

  // Score the first stage. Null when it does not settle the choice: its scores are then dropped. A failure here is a failed choice.
  const firstStage = async ({ question, candidates }, m) => {
    const c = cfg.choice, later = c.relation_top_k > 0;
    const part = candidates.slice(0, staged.first_n);
    const rank = new Map(part.map((u, j) => [u, j]));
    const scored = [];
    const list = shuffle(question, part);
    const a = await m.ask(B.sourceRequest(cfg, question, list, { governs: true, relation: !later }), "choice");
    list.forEach((u, j) => scored.push({ u, p: val(term(c.governs_score ?? {}, a["g" + j])), rel: later ? null : relOf(a["r" + j]), j: rank.get(u) }));
    const ranked = byRank(scored), top = ranked[0], floor = staged.final_threshold;
    if (!stagedStops(ranked.map((x) => x.p), staged)) return null;
    observe?.({ mode: "staged", stoppedEarly: true, scores: [...scored].sort((x, y) => x.j - y.j).map((x) => ({ label: x.u.label, p: x.p })) });
    const contest = { reached: ranked.filter((x) => x.p >= floor).length, runnerUp: ranked[1] ? { label: ranked[1].u.label, p: ranked[1].p } : null };
    if (top.p < floor) return { label: null, p: top.p, contest };
    if (later) {
      const few = ranked.slice(0, c.relation_top_k);
      const a = await m.ask(B.sourceRequest(cfg, question, few.map((x) => x.u), { governs: false, relation: true }), "relation");
      top.rel = relOf(a.r0);
    }
    const relation = c.relation_map[top.rel];
    if (relation === null) return { label: null, p: top.p, why: "relation_refused", modelRelation: top.rel, contest };
    return { label: top.u.label, relation, modelRelation: top.rel, p: top.p, contest };
  };

  const choose = guard(async ({ question, candidates }, m) => {
    // A short list goes straight to the full choice, and so does one the first stage did not settle.
    if (staged && candidates.length > staged.first_n) {
      const settled = await firstStage({ question, candidates }, m);
      if (settled) return settled;
      onFallback?.();
    }
    const c = cfg.choice;
    let list = candidates;
    if (c.shuffle) list = candidates.map((u) => [digest(question + "|" + u.label), u]).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map((x) => x[1]);
    const size = c.chunk || list.length; const n = Math.ceil(list.length / size); const per = Math.ceil(list.length / n);
    const later = c.relation_top_k > 0;
    const scored = [];
    for (let i = 0; i < list.length; i += per) {
      const part = list.slice(i, i + per);
      const a = await m.ask(B.sourceRequest(cfg, question, part, { governs: true, relation: !later }), "choice");
      part.forEach((u, j) => scored.push({ u, p: val(term(c.governs_score ?? {}, a["g" + j])), rel: later ? null : relOf(a["r" + j]), j: scored.length }));
    }
    scored.sort((x, y) => y.p - x.p || x.j - y.j);
    observe?.({ mode: staged ? "staged" : "full", stoppedEarly: false, scores: scored.map((x) => ({ label: x.u.label, p: x.p })) });
    const top = scored[0];
    // Recorded only: how many candidates reached the threshold, and the one ranked second.
    const contest = { reached: scored.filter((x) => x.p >= c.choose_if_governs_at_least).length, runnerUp: scored[1] ? { label: scored[1].u.label, p: scored[1].p } : null };
    if (top.p < c.choose_if_governs_at_least) return { label: null, p: top.p, contest };
    if (later) {
      const few = scored.slice(0, c.relation_top_k);
      const a = await m.ask(B.sourceRequest(cfg, question, few.map((x) => x.u), { governs: false, relation: true }), "relation");
      top.rel = relOf(a.r0);
    }
    const relation = c.relation_map[top.rel];
    if (relation === null) return { label: null, p: top.p, why: "relation_refused", modelRelation: top.rel, contest };
    return { label: top.u.label, relation, modelRelation: top.rel, p: top.p, contest };
  });

  const check = guard(async (arg, m) => {
    const r = cfg.responds; let claims = [], ra;
    if (arg.claims.length) {
      const a = await m.ask(B.claimRequest(cfg, arg), "claims");
      claims = arg.claims.map((_, i) => {
        const get = (q) => a[q + i];
        const score = val(claimScore(cfg, get)); const b = band(cfg, score); const asp = val(aspects(cfg, get));
        return { score, band: b, aspects: b === "accept" ? [] : asp };
      });
      if (r.with_claims) ra = a.responds;
    }
    if (arg.noResponds) return { claims, responds: { p: null, ok: true } };
    if (!ra) { const a = await m.ask(B.respondsRequest(cfg, arg), "responds"); ra = a[rkey(cfg)] ?? (Object.keys(a).length === 1 ? Object.values(a)[0] : undefined); }
    const p = val(term(r.score ?? {}, ra));
    return { claims, responds: { p, ok: p >= r.accept_if_at_least } };
  });
  const diagnose = guard(async (arg, m) => {
    const a = await m.ask(diagnoseRequest(cfg, arg), "aspects");
    return { aspects: arg.claims.map((_, i) => val(aspects(cfg, (q) => a[q + i], cfg.variant.diagnose.aspects))) };
  });
  // A design that names its own aspects needs no extra request.
  const own = Object.keys(cfg.claim.aspects ?? {}).length > 0;
  const policy = policyOf(cfg);
  if (own && policy.naming !== "off") policy.naming = "doubts";
  return { policy, ...(cfg.variant?.diagnose && !own ? { diagnose } : {}),
    choose: hooks.choose ? guard((a, m) => hooks.choose(a, m, cfg)) : choose, check: hooks.check ? guard((a, m) => hooks.check(a, m, cfg)) : check };
}
