// Head D identity capture. Imports only APIs that exist at base 7fcf6a7f, so
// the same file produces the base manifest and the head comparison.
// Offline: mocked search, models, edition facts and a fake pg pool.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../../lib/ai/types";
import type { EditionFacts } from "../../lib/edition-facts";
import { mockSearch, recordingSearch, tokens, type CallTuple, type SearchArgs } from "./identity-mock";

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgresql://localhost/open_order_identity_test?sslmode=disable";
}

const EF_OK: EditionFacts = { ok: true, edition: "2026", inForce: "2 Oct 2026", asAt: "29 Nov 2026", corpusId: "34b59245" };

export function sha(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** Canonical bytes: key insertion order and array order kept; Map, Set, undefined, NaN, Infinity and -0 explicit. */
export function canonical(value: unknown): string {
  const encode = (input: unknown): unknown => {
    if (input === undefined) return { $undefined: true };
    if (typeof input === "number") {
      if (Number.isNaN(input)) return { $number: "NaN" };
      if (!Number.isFinite(input)) return { $number: input > 0 ? "Infinity" : "-Infinity" };
      if (Object.is(input, -0)) return { $number: "-0" };
      return input;
    }
    if (typeof input === "bigint") return { $bigint: String(input) };
    if (typeof input === "function") return { $function: true };
    if (input === null || typeof input !== "object") return input;
    if (input instanceof Map) return { $map: [...input.entries()].map(([k, v]) => [encode(k), encode(v)]) };
    if (input instanceof Set) return { $set: [...input.values()].map(encode) };
    if (Array.isArray(input)) return input.map(encode);
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(input)) out[key] = encode((input as Record<string, unknown>)[key]);
    return out;
  };
  return JSON.stringify(encode(value));
}

export type Question = { id: string; question: string };

export function questions(): Question[] {
  const spec = JSON.parse(readFileSync(new URL("../fixtures/forum-spec-v2.34.json", import.meta.url), "utf8")) as {
    rows: Array<{ question: string }>;
  };
  // Cases are keyed by row position in the pinned fixture, not by row id.
  return spec.rows.map((row, index) => ({ id: `row-${String(index).padStart(3, "0")}`, question: String(row.question) }));
}

function actorFor(question: string): string {
  if (/\bdeputy speaker\b/i.test(question)) return "Deputy Speaker";
  if (/\bspeaker\b/i.test(question)) return "Speaker";
  if (/\bminister\b/i.test(question)) return "Minister";
  if (/\bchair(?:person)?\b/i.test(question)) return "chairperson";
  if (/\bbackbench/i.test(question)) return "backbench member";
  return "member";
}

/** Deterministic planner output derived from the question text only. */
export function planFor(question: string, index: number) {
  const words = tokens(question);
  const kind: "incident" | "procedure" = index % 2 === 0 ? "procedure" : "incident";
  const head = words.slice(0, 4).join(" ");
  const tail = words.slice(-3).join(" ");
  const searchQueries = [...new Set([question.replace(/\?+$/, "").slice(0, 90).trim(), head, tail].filter((q) => q.length > 0))];
  const evidence = kind === "incident" ? [...new Set([words.slice(1, 3).join(" "), words.slice(-2).join(" ")])].filter((q) => q.length >= 2) : [];
  return {
    intent: "explain_rule",
    preferredCorpus: null,
    searchQueries,
    salientTerms: words.slice(0, 3),
    notes: "identity harness",
    situation: {
      kind,
      actor: actorFor(question),
      setting: "Chamber",
      action: words.slice(0, 6).join(" ") || "act",
      affectedPerson: "",
      proceduralMoment: "debate",
      decisionQuestion: question.slice(0, 250),
      materialFacts: kind === "incident" ? [question.slice(0, 200)] : [],
      evidenceQueries: evidence.map((q) => q.slice(0, 90)),
    },
  };
}

function corpusFor(index: number): string | null {
  return index % 3 === 2 ? "standing_orders" : null;
}

export type L1Case = { id: string; variant: "A" | "B"; outSha: string; callSeqSha: string; uniqueSetSha: string; calls: number };

function uniqueSet(calls: CallTuple[]): string {
  return sha(JSON.stringify([...new Set(calls.map((call) => JSON.stringify(call)))].sort()));
}

function firstOccurrence(calls: CallTuple[]): CallTuple[] {
  const seen = new Set<string>();
  return calls.filter((call) => {
    const key = JSON.stringify(call);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Level 1: selector output bytes, called directly with route-shaped searches. */
export async function captureL1(subset: Question[], variant: "A" | "B"): Promise<L1Case[]> {
  const { selectV517AuthorityPack } = await import("../../lib/v5-17-semantic-selector.js");
  const { relationsFromPlanner } = await import("../../lib/procedural-mechanisms.js");
  const all = questions();
  const out: L1Case[] = [];
  for (const item of subset) {
    const index = all.findIndex((q) => q.id === item.id);
    const plan = planFor(item.question, index);
    const corpus = corpusFor(index);
    const searches = [...plan.searchQueries, ...plan.situation.evidenceQueries].map((query) => ({
      query, corpus, provenance: "planner", results: mockSearch({ q: query, corpus, limit: 10, offset: 0 }).results,
    }));
    if (index % 4 === 0 && searches[0]?.results[0]?.heading) {
      const query = String(searches[0].results[0].heading);
      searches.push({ query, corpus: null, provenance: "corpus_bridge", results: mockSearch({ q: query, corpus: null, limit: 10, offset: 0 }).results });
    }
    const recorder = recordingSearch(variant, `l1-${item.id}`);
    let selection: unknown;
    try {
      selection = await selectV517AuthorityPack({
        question: item.question,
        searches,
        searchProceduralAuthorities: recorder.search as never,
        plannerRelations: relationsFromPlanner({ intent: plan.intent, situation: plan.situation }),
        situation: plan.situation,
      });
    } catch (error) {
      selection = { $error: error instanceof Error ? error.message : String(error) };
    }
    out.push({
      id: item.id,
      variant,
      outSha: sha(canonical(selection)),
      callSeqSha: sha(JSON.stringify(recorder.calls)),
      uniqueSetSha: uniqueSet(recorder.calls),
      calls: recorder.calls.length,
    });
  }
  return out;
}

const MASK_KEY = /^(requestId|.*Ms|.*At)$/;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Masks only request id, uuid strings and timing fields (keys ending Ms or At). */
export function maskStream(text: string): string {
  const mask = (input: unknown): unknown => {
    if (typeof input === "string") return input.replace(UUID, "<uuid>");
    if (Array.isArray(input)) return input.map(mask);
    if (input && typeof input === "object") {
      const out: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(input)) out[key] = MASK_KEY.test(key) ? "<masked>" : mask(value);
      return out;
    }
    return input;
  };
  return text.split("\n").map((line) => {
    if (!line.startsWith("data: ")) return line.replace(UUID, "<uuid>");
    try {
      return `data: ${JSON.stringify(mask(JSON.parse(line.slice(6))))}`;
    } catch {
      return line.replace(UUID, "<uuid>");
    }
  }).join("\n");
}

export type L2Case = {
  id: string; variant: "A" | "B"; streamSha: string;
  rawSeqSha: string; firstSeqSha: string; uniqueSetSha: string; rawCalls: number; uniqueCalls: number;
  /** Outcome codes only (no answer text), to show which route paths the corpus reached. */
  outcome: string;
};

function outcomeOf(text: string): string {
  const events: string[] = [];
  let done: Record<string, unknown> | null = null;
  for (const block of text.split("\n\n")) {
    let event = "";
    let data = "";
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) event = line.slice(7).trim();
      else if (line.startsWith("data: ")) data += line.slice(6);
    }
    if (!event) continue;
    events.push(event);
    if (event === "done") {
      try { done = JSON.parse(data) as Record<string, unknown>; } catch { done = null; }
    }
  }
  const terminal = events.includes("done") ? "done" : events.includes("error") ? "error" : "none";
  return [terminal, String(done?.answerState ?? "-"), String(done?.fallbackCode ?? "-")].join("/");
}

/** Level 2: route stream bytes with the real selector and mocked models. */
export async function captureL2(subset: Question[], variant: "A" | "B"): Promise<L2Case[]> {
  return (await captureL2Streams(subset, variant)).map((item) => item.case);
}

/** Level 2 with the masked stream text of each case, for content checks. Memory only. */
export async function captureL2Streams(subset: Question[], variant: "A" | "B"): Promise<Array<{ case: L2Case; maskedText: string }>> {
  const { runAnswerRoute } = await import("../../lib/open-order/answer-route");
  const all = questions();
  const out: Array<{ case: L2Case; maskedText: string }> = [];
  for (const item of subset) {
    const index = all.findIndex((q) => q.id === item.id);
    const plan = planFor(item.question, index);
    let adjudicated: { label: string; quote: string } | null = null;
    const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
      request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
      const ok = (value: unknown): T => {
        request.validate?.(value);
        request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
        return value as T;
      };
      if (request.task === "query.plan") return ok(plan);
      if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
        let sources: Array<{ citationLabel: string; text: string }> = [];
        try {
          sources = (JSON.parse(request.prompt) as { sources?: typeof sources }).sources ?? [];
        } catch { sources = []; }
        const first = sources[0];
        if (!first) return ok({ selected: [], remainingUncertainties: [], explanation: "none" });
        const quote = (first.text.split(/(?<=\.)\s/)[0] ?? first.text).slice(0, 160).trim();
        adjudicated = { label: first.citationLabel, quote };
        return ok({
          selected: [{
            citationLabel: first.citationLabel, role: "governing", exactQuote: quote,
            actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "governs",
          }],
          remainingUncertainties: [], explanation: "quoted",
        });
      }
      const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
      return ok({
        claims: found.map((match) => ({ id: match[1], supported: true, reason: "checked" })),
        responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
      });
    };
    const streamText = async (request: AiStreamTextRequest): Promise<string> => {
      request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      const chosen = adjudicated as { label: string; quote: string } | null;
      if (!chosen) return "Bottom line:\nNo governing rule was found.\n\nSettlement: unresolved";
      return `Bottom line:\n${chosen.quote} [${chosen.label}]\n\nSettlement: supported`;
    };
    const recorder = recordingSearch(variant, `l2-${item.id}`);
    const response = await runAnswerRoute(
      new NextRequest("http://localhost/api/ai/answer", {
        method: "POST",
        body: JSON.stringify({ question: item.question, ...(corpusFor(index) ? { corpus: corpusFor(index) } : {}) }),
      }),
      {
        generateJson,
        streamText,
        searchProceduralAuthorities: recorder.search as never,
        loadHeadings: async () => [],
        loadEditionFacts: async () => EF_OK,
      },
    );
    const text = await response.text();
    const first = firstOccurrence(recorder.calls);
    const maskedText = maskStream(text);
    out.push({ maskedText, case: {
      id: item.id,
      variant,
      streamSha: sha(maskedText),
      rawSeqSha: sha(JSON.stringify(recorder.calls)),
      firstSeqSha: sha(JSON.stringify(first)),
      uniqueSetSha: uniqueSet(recorder.calls),
      rawCalls: recorder.calls.length,
      uniqueCalls: first.length,
      outcome: outcomeOf(text),
    } });
  }
  return out;
}

export type L3Query = { sqlSha: string; params: string };
export type L3Case = { id: string; includeDebug: boolean; queries: L3Query[]; responseSha: string };

const PRE_QUERY_MARK = "websearch_to_tsquery('english', $1)::text as ts_query";

type FakePool = { query: (sql: string, params: unknown[]) => Promise<{ rows: unknown[] }> };

/** Level 3: real searchProceduralAuthorities against a fake pool that records SQL text and params. */
export async function captureL3(subset: Question[]): Promise<{ cases: L3Case[]; preSqlSha: string | null; mainSqlSha: string | null }> {
  const log: L3Query[] = [];
  let preSqlSha: string | null = null;
  let mainSqlSha: string | null = null;
  const pool: FakePool = {
    query: async (sql: string, params: unknown[]) => {
      const sqlSha = sha(sql);
      log.push({ sqlSha, params: JSON.stringify(params) });
      if (sql.includes(PRE_QUERY_MARK)) {
        preSqlSha = sqlSha;
        return { rows: [{ ts_query: `ts:${String(params[0])}`, phrase_query: `ph:${String(params[0])}`, singular_phrase_query: params[1] ? `sg:${String(params[1])}` : null }] };
      }
      mainSqlSha = sqlSha;
      const found = mockSearch({ q: String(params[0]), corpus: (params[2] as string | null) ?? null, limit: Number(params[3]), offset: Number(params[4]) });
      return {
        rows: found.results.map((r) => ({
          section_id: r.sectionId, section_key: r.sectionKey, citation_label: r.citationLabel, heading: r.heading,
          section_content: r.sectionContent, path: r.path, path_text: r.pathText, document_slug: r.documentSlug,
          document_title: r.documentTitle, document_corpus: r.documentCorpus, source_url: r.sourceUrl, source_anchor: r.sourceAnchor,
          section_rank: String(r.sectionRank), heading_phrase_rank: 0, body_phrase_rank: String(r.bodyRank), path_phrase_rank: 0,
          chunk_rank: null, chunk_phrase_rank: null, cluster_support_count: "1", overall_rank: String(r.rank),
          total_count: String(found.total), exact_section_key_match: false, exact_citation_match: r.matchSignals.exactCitationMatch,
          exact_heading_match: false, heading_phrase_match: r.matchSignals.headingPhraseMatch,
          body_phrase_match: r.matchSignals.bodyPhraseMatch, path_phrase_match: false,
        })),
      };
    },
  };
  (globalThis as unknown as { __openOrderPool?: unknown }).__openOrderPool = pool;
  const { searchProceduralAuthorities } = await import("../../lib/procedural-search");
  const cases: L3Case[] = [];
  const argsList: Array<{ id: string; args: SearchArgs }> = [];
  subset.forEach((item, n) => {
    const q = planFor(item.question, n).searchQueries[0];
    argsList.push({ id: `${item.id}:auto`, args: { q, corpus: null, limit: 10, offset: 0 } });
    argsList.push({ id: `${item.id}:so30`, args: { q, corpus: "standing_orders", limit: 30, offset: 0, includeDebug: false } });
    argsList.push({ id: `${item.id}:debug`, args: { q, corpus: null, limit: 10, offset: 0, includeDebug: true } });
  });
  argsList.push({ id: "label:SO 12", args: { q: "SO 12", corpus: "standing_orders", limit: 3, offset: 0, includeDebug: false } });
  argsList.push({ id: "zero-rows", args: { q: "zzqx", corpus: null, limit: 10, offset: 0 } });
  argsList.push({ id: "zero-rows:debug", args: { q: "zzqx", corpus: null, limit: 10, offset: 0, includeDebug: true } });
  argsList.push({ id: "clamp", args: { q: "  points   of order  ", corpus: null, limit: 500, offset: -3 } });
  for (const { id, args } of argsList) {
    log.length = 0;
    const response = await searchProceduralAuthorities(args);
    cases.push({ id, includeDebug: Boolean(args.includeDebug), queries: [...log], responseSha: sha(canonical(response)) });
  }
  return { cases, preSqlSha, mainSqlSha };
}

export function stride<T>(items: T[], every: number, offset = 0): T[] {
  return items.filter((_, index) => index % every === offset);
}

export const L2_STRIDE = 6;
export const L3_STRIDE = 22;

export async function captureAll(options: { l1Every: number }) {
  const all = questions();
  const l1Subset = stride(all, options.l1Every);
  const l2Subset = stride(all, L2_STRIDE * options.l1Every);
  const l1 = [...await captureL1(l1Subset, "A"), ...await captureL1(stride(l1Subset, 4), "B")];
  const l2 = [...await captureL2(l2Subset, "A"), ...await captureL2(stride(l2Subset, 2), "B")];
  const l3 = await captureL3(stride(all, L3_STRIDE));
  return { l1, l2, l3 };
}

export async function writeManifest(target: string, base: string): Promise<string> {
  const captured = await captureAll({ l1Every: 1 });
  const manifest = {
    note: "Head D identity digests generated at the base commit by tests/headD/identity-capture.ts. Offline mocks only. Speakers Rulings rows are CONSTRUCTED.",
    base,
    corpora: {
      "tests/fixtures/so-pack.json": sha(readFileSync(new URL("../fixtures/so-pack.json", import.meta.url), "utf8")),
      "tests/fixtures/forum-spec-v2.34.json": sha(readFileSync(new URL("../fixtures/forum-spec-v2.34.json", import.meta.url), "utf8")),
    },
    ...captured,
  };
  writeFileSync(target, `${JSON.stringify(manifest, null, 1)}\n`);
  return `wrote l1=${captured.l1.length} l2=${captured.l2.length} l3=${captured.l3.cases.length}`;
}
