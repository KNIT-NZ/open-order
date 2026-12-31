// Invented units and stubbed transports for the decision pipeline tests.
import { corpusFromRows, type CorpusRow } from "../lib/v13/corpus";
import { selectedBackend } from "../lib/v13/backend";
import { bindBackend } from "../lib/v13/decision";
import type { Decide, DecisionBackend, DecisionQuestions, DraftRequest, EngineIo, EngineResult, EngineUnit } from "../lib/v13/types";

export const calibration = () => selectedBackend().calibration;
/** The selected backend's calibration over a stubbed decide. */
export const backendOf = (decide: Decide): DecisionBackend => bindBackend(selectedBackend(), decide);

export const QUESTION = "Can the warden light the harbour lamps?";
export const LAMPS = "(1) The warden may light the harbour lamps at dusk.\n\n(2) Despite paragraph (1), the warden must not light the harbour lamps during a gale warning.\n\n(3) The warden keeps a written log of lamp oil in the tower.";
export const ANSWER = "The warden is allowed to light the harbour lamps at dusk.";
export const DRAFT = { limits: [], sentences: [{ parts: ["L1"], text: ANSWER, answers: true, carries: [] }] };

export function row(label: string, content: string, i = 0, corpus = "standing_orders"): CorpusRow {
  return { section_id: "s" + i, section_key: "k" + i, section_type: "standing_order", citation_label: label, heading: "Lamps " + i, path: ["Chapter 9", "Lamps"], ordinal: i, content, metadata: { chapter: "9" }, source_url: null, source_anchor: null, document_slug: "invented", document_title: "Invented", document_corpus: corpus };
}
/** SO 3 is a quote-only label, so these ordinary units skip it. */
export const rows = (n = 3): CorpusRow[] => Array.from({ length: n }, (_, i) => row("SO " + (i < 2 ? i + 1 : i + 2), i === 0 ? LAMPS : "The ferry clerk records each crossing in the ledger kept at the north pier.", i));
export const corpus = (n = 3) => corpusFromRows(rows(n));
export const units = (n = 3) => new Map(corpus(n).units.map((u) => [u.label, u]));
export const list = (n = 3) => corpus(n).units.map((u) => ({ label: u.label, text: u.text }));

export type Stub = { scores?: Record<string, number>; claim?: (text: string) => number; responds?: number; relation?: string; fail?: (tag: string, n: number) => string | null };

export function answersFor(input: string, qs: DecisionQuestions, o: Stub = {}): Record<string, unknown> {
  const st = JSON.parse(input);
  const out: Record<string, unknown> = {};
  const scores = o.scores ?? { "SO 1": 0.99 };
  for (const [k, q] of Object.entries(qs)) {
    const m = /^(.*?)(\d+)$/.exec(k);
    if (st.candidates && m) {
      const label = st.candidates["C" + (Number(m[2]) + 1)].citation;
      if (m[1] === "g") out[k] = { type: "noul", noul: scores[label] ?? 0.02 };
      else { const top = o.relation ?? "permits"; out[k] = { type: "choice", choice: top, probabilities: Object.fromEntries(Object.keys(q.criteria as object).map((c) => [c, c === top ? 0.9 : 0.01])) }; }
    } else if (st.statements && q.type === "choice" && m) {
      const s = o.claim?.(st.statements["S" + (Number(m[2]) + 1)].text) ?? 0.02;
      out[k] = { type: "choice", probabilities: { faithful: 1 - s, compression: 0, misleading: s } };
    } else out[k] = { type: "noul", noul: st.statements ? 0.5 : (o.responds ?? 0.95) };
  }
  return out;
}

export const tagOf = (input: string, qs: DecisionQuestions) => {
  const st = JSON.parse(input); const k = Object.keys(qs)[0];
  return st.candidates ? (k.startsWith("g") ? "choice" : "relation") : st.statements ? (qs[k].type === "choice" ? "claims" : "aspects") : "responds";
};

export function stubDecide(o: Stub = {}) {
  const seen: Array<{ tag: string; labels: string[] }> = [];
  const decide: Decide = async (input, qs, tag) => {
    const st = JSON.parse(input);
    seen.push({ tag, labels: st.candidates ? Object.values(st.candidates as Record<string, { citation: string }>).map((c) => c.citation) : [] });
    const f = o.fail?.(tag, seen.length);
    if (f) return { ok: false, error: f, requests: 1, tokens: 0, status: f === "rate_limited" ? 429 : 500 };
    return { ok: true, answers: answersFor(input, qs, o), requests: 1, tokens: 100 };
  };
  return { decide, seen };
}

export function stubDraft(...replies: unknown[]) {
  const seen: DraftRequest[] = [];
  const draft = async (req: DraftRequest) => {
    seen.push(req);
    const r = replies.length ? replies[Math.min(seen.length - 1, replies.length - 1)] : DRAFT;
    if (r instanceof Error) throw r;
    return r;
  };
  return { draft, seen };
}

export function stubFetch(o: Stub & { status?: (tag: string) => number | null } = {}) {
  const seen: Array<{ url: string; body: { model: string; input: string; questions: DecisionQuestions }; headers: Headers }> = [];
  const f = (async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    seen.push({ url, body, headers: new Headers(init.headers) });
    const status = o.status?.(tagOf(body.input, body.questions));
    if (status) return new Response(JSON.stringify({ error: { code: status, status: "X", message: "stub" } }), { status });
    return new Response(JSON.stringify({ answers: answersFor(body.input, body.questions, o), usage: { total_input_tokens: 120 } }), { status: 200 });
  }) as unknown as typeof fetch;
  return { fetch: f, seen };
}

type ToyInput = { question: string; candidates: EngineUnit[] };
export const toyResult = (o: Partial<EngineResult> = {}): EngineResult => ({ served: false, state: "withheld", stage: "check", reason: "not_responsive", cls: "ANSWER", chosen: "SO 1", relation: "permits", p: 1, answer: "", calls: 1, bad: 0, decisions: 0, tokens: 0, decisionFailed: false, redrafted: 0, repaired: 0, dropped: 0, sentences: 1, codes: [], responds: null, trace: [], ...o });
export const toyServe = (answer: string, o: Partial<EngineResult> = {}) => toyResult({ served: true, state: "served", stage: "done", reason: "served", cls: undefined, answer, ...o });
/** Steps a hand-written engine takes. */
export const toy = (i: ToyInput, io: EngineIo) => ({
  choose: () => io.choose({ question: i.question, candidates: i.candidates }),
  draft: (prompt = "p") => io.draft({ task: "answer.generate", systemInstruction: "s", prompt }),
  check: (claims: string[], answer = claims.join(" "), label = "SO 1", more: object = {}) => io.check({ question: i.question, unit: i.candidates.find((c) => c.label === label), relation: "permits", claims: claims.map((text) => ({ text, limb: { text }, before: "" })), answer, ...more }),
});
