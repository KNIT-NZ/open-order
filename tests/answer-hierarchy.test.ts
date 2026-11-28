import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import { setSrRefOverlay } from "../lib/authority-instrument";
import { pointerBulletFor } from "../lib/procedural-reasoning";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";
import { NOTE_PREFIX_PATTERN, NOTE_REVOKED, NOTE_SOFT_AMENDED, SOFT_NOTE_PATTERN, fillAuthorityTemplate } from "../lib/open-order/authority-strings";
import type { EditionFacts } from "../lib/open-order/status-line";

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";
}

type RunAnswerRoute = typeof import("../lib/open-order/answer-route").runAnswerRoute;
let runAnswerRoute: RunAnswerRoute | undefined;
async function loadAnswerRoute(): Promise<RunAnswerRoute> {
  runAnswerRoute ??= (await import("../lib/open-order/answer-route")).runAnswerRoute;
  return runAnswerRoute;
}

const QUOTE = "The House may suspend the sitting when the Speaker so decides.";

function authority(label: string, corpus: string, content = QUOTE, heading = label): ProceduralSearchResult {
  return {
    sectionId: label, sectionKey: label, citationLabel: label, heading,
    path: ["Debate"], pathText: "Debate",
    documentSlug: corpus === "speakers_rulings" ? "speakers-rulings" : "standing-orders",
    documentTitle: corpus === "speakers_rulings" ? "Speakers' Rulings" : "Standing Orders",
    documentCorpus: corpus, sourceUrl: null, sourceAnchor: null, rank: 1, sectionRank: 1,
    pathRank: 0, bodyRank: 0, chunkRank: null, clusterSupportCount: 1, sectionContent: content,
    matchSignals: {
      exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false,
      headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false,
    },
  };
}

async function ask(
  draft: string,
  authorities: ProceduralSearchResult[],
  editionFacts?: EditionFacts,
): Promise<{ done: Record<string, unknown>; prompts: string[] }> {
  const prompts: string[] = [];
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    prompts.push(request.prompt);
    if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
      const value = {
        selected: authorities.map((item) => ({
          citationLabel: item.citationLabel, role: "governing", exactQuote: item.sectionContent,
          actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "governs",
        })),
        remainingUncertainties: [], explanation: "quoted",
      };
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    }
    if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
      const value = {
        intent: "explain_rule", preferredCorpus: null, searchQueries: ["suspension"], salientTerms: ["suspension"],
        notes: "synthetic",
        situation: {
          kind: "procedure" as const, actor: "member", setting: "Chamber", action: "suspend the sitting",
          affectedPerson: "", proceduralMoment: "debate", decisionQuestion: "May the House suspend the sitting?",
          materialFacts: [] as string[], verb: "suspend", object: "sitting",
        },
      };
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    }
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    const value = {
      claims: found.map((match) => ({
        id: match[1],
        supported: !match[2].includes("REJECTME"),
        reason: "checked",
        unsupportedSpan: match[2].includes("REJECTME") ? "REJECTME" : "",
      })),
      responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
    };
    request.validate?.(value);
    request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
    return value as T;
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
    return draft;
  };
  const response = await (await loadAnswerRoute())(
    new NextRequest("http://localhost/api/ai/answer", {
      method: "POST",
      body: JSON.stringify({ question: "May the House suspend the sitting?" }),
    }),
    {
      generateJson, streamText, loadHeadings: async () => [],
      loadEditionFacts: async () => editionFacts ?? { ok: false, reason: "query_failed" },
      loadAuthoritiesByLabel: async () => [],
      searchProceduralAuthorities: async (): Promise<ProceduralSearchResponse> => ({
        query: "suspension", corpus: null, limit: 10, offset: 0, total: authorities.length, hasMore: false, results: authorities,
      }),
      selectV517ProductionAuthorities: async () => ({
        finalAuthorities: authorities, prePruneLabels: [], selectedLabels: [], prunedRedundant: [],
        minObligationCoverage: 1, allObligationsComplete: true, obligationDetails: [{ coverage: 1, complete: true }],
        candidateCount: authorities.length, evidenceAdmission: "synthetic", rejectedAuthorities: [],
      }),
    },
  );
  const raw = await response.text();
  let done: Record<string, unknown> | undefined;
  for (const block of raw.split("\n\n")) {
    let event = "";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) event = line.slice(7).trim();
      else if (line.startsWith("data: ")) data.push(line.slice(6));
    }
    if (event === "done" && data.length > 0) done = JSON.parse(data.join("\n")) as Record<string, unknown>;
  }
  assert.ok(done);
  return { done, prompts };
}

const SO = authority("SO 1", "standing_orders");
const SO263 = authority("SO 263A", "standing_orders", QUOTE, "Omnibus bills");
const R111 = authority("111/1", "speakers_rulings", QUOTE, "Omnibus bills");
const R95 = authority("95/6", "speakers_rulings", QUOTE, "Suspension");
const SO94 = authority("SO 94", "standing_orders", QUOTE, "Sitting");

test("E5 nothing assigns the answer between note insertion and the send", () => {
  const route = readFileSync(new URL("../lib/open-order/answer-route.ts", import.meta.url), "utf8");
  const start = route.indexOf("insertServerNotes(finalAnswer, finalAuthorities)");
  const send = route.indexOf("send(\"answer_delta\"", start);
  const between = route.slice(start, send);
  assert.equal(/finalAnswer\s*=/.test(between), false);
});

test("E1 and C1-neg the revoked note survives a rejected claim, and a dropped line leaves the badge only", async () => {
  const kept = await ask([
    "Bottom line:",
    `${QUOTE} [SO 263A] [111/1].`,
    "",
    "What this means:",
    "REJECTME this extra claim [SO 263A].",
    "",
    "Settlement: supported",
  ].join("\n"), [R111, SO263, SO]);
  const text = String(kept.done.answerText);
  assert.equal(text.split("Note: Speakers’ ruling 111/1 applied SO 265").length - 1, 1);
  assert.equal(kept.prompts.some((prompt) => NOTE_PREFIX_PATTERN.test(prompt) || SOFT_NOTE_PATTERN.test(prompt)), false);
  const inserted = (kept.done.trace as { b2Inserted?: Array<{ kind: string; ruling: string }> }).b2Inserted ?? [];
  assert.ok(inserted.some((item) => item.kind === "revoked_note" && item.ruling === "111/1"));
  assert.equal((kept.done.answerEdits as string[]).some((item) => item.includes("applied SO 265")), false);
  const dropped = await ask([
    "Bottom line:",
    `${QUOTE} [SO 1].`,
    "",
    "What this means:",
    `${QUOTE} [111/1].`,
    "",
    "Best authorities to inspect or cite:",
    "- [111/1] Omnibus bills",
    `- [${SO.citationLabel}] ${SO.heading}`,
    "",
    "Settlement: supported",
  ].join("\n"), [R111, SO]);
  const droppedText = String(dropped.done.answerText);
  assert.equal(droppedText.includes("- [111/1] Omnibus bills"), false);
  assert.match(droppedText, /- \[SO 1\] /);
  assert.equal(droppedText.includes("applied SO 265"), false);
  assert.ok((dropped.done.answerEdits as string[]).includes("revoked_basis"));
  const flags = (dropped.done.authorities as Array<{ citationLabel?: string; flags?: unknown[] }>)
    .find((item) => item.citationLabel === "111/1")?.flags;
  assert.ok(Array.isArray(flags) && flags.length > 0);
});

test("E3 a cited model copy of the revoked note is replaced by one server line", async () => {
  const serverNote = fillAuthorityTemplate(NOTE_REVOKED, {
    ruling: "111/1", ref: "SO 265", pointerDisplay: "SO 263A",
  });
  const result = await ask([
    "Bottom line:",
    `${QUOTE} [SO 263A] [111/1].`,
    `${serverNote} [Speakers’ ruling 111/1] [SO 263A]`,
    "",
    "Settlement: supported",
  ].join("\n"), [R111, SO263, SO]);
  const notes = String(result.done.answerText).split("\n").filter((line) => line.startsWith("Note: Speakers’ ruling 111/1"));
  assert.deepEqual(notes, [serverNote]);
  assert.ok((result.done.answerEdits as string[]).includes("model_note_removed"));
});

const EDITION: EditionFacts = { ok: true, edition: "2026", inForce: "2 Oct 2026", asAt: "29 Nov 2026", corpusId: "34b59245" };

test("E2 E4 and 95/6 soft notes sit under the ruling and a model copy is not repeated", async () => {
  const ruling = authority("107/3", "speakers_rulings", QUOTE, "Form of bills");
  const so264 = authority("SO 264", "standing_orders", QUOTE, "Form");
  const e2 = await ask([
    "Bottom line:",
    `${QUOTE} [SO 264] [107/3].`,
    "",
    "What this means:",
    "REJECTME another claim [SO 264].",
    "",
    "Best authorities to inspect or cite:",
    "- [Speakers’ ruling 107/3] outdated gloss",
    "",
    "Settlement: supported",
  ].join("\n"), [ruling, so264]);
  const bullet = pointerBulletFor(ruling);
  const note = NOTE_SOFT_AMENDED.replace("{so}", "SO 264");
  assert.match(String(e2.done.answerText), new RegExp(`${bullet.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\n${note}`));
  assert.equal(e2.prompts.some((prompt) => prompt.includes("This ruling applied the 2023 text of")), false);
  const copy = await ask([
    "Bottom line:",
    `${QUOTE} [SO 264] [107/3].`,
    `${note} [107/3]`,
    "",
    "Best authorities to inspect or cite:",
    `- [107/3] ${note}`,
    "",
    "Settlement: supported",
  ].join("\n"), [ruling, so264]);
  assert.equal(String(copy.done.answerText).split(note).length - 1, 1);
  assert.equal(String(copy.done.answerText).includes("["), true);
  const range = await ask([
    "Bottom line:",
    `${QUOTE} [SO 94] [95/6].`,
    "",
    "Settlement: supported",
  ].join("\n"), [R95, SO94]);
  assert.equal(String(range.done.answerText).split("2023 text of SO 94").length - 1, 1);
  assert.equal(String(range.done.answerText).includes("2023 text of SO 90"), false);
  assert.equal(String(range.done.answerText).includes("2023 text of SO 218"), false);
});

test("D1 the Speakers’ Rulings segment is on the status line and not in the answer", async () => {
  const withRuling = await ask([
    "Bottom line:",
    `${QUOTE} [SO 263A] [111/1].`,
    "",
    "Settlement: supported",
  ].join("\n"), [R111, SO263], EDITION);
  const status = (withRuling.done.statusLine as { text: string }).text;
  assert.equal(status.split("Speakers’ Rulings 2023").length, 2);
  assert.ok(status.includes("copy not pinned"));
  const body = String(withRuling.done.answerText);
  assert.equal(body.includes("copy not pinned"), false);
  assert.equal(body.includes("not itself an authoritative source"), false);
  const soOnly = await ask([
    "Bottom line:",
    `${QUOTE} [SO 1].`,
    "",
    "Settlement: supported",
  ].join("\n"), [SO], EDITION);
  assert.equal((soOnly.done.statusLine as { text: string }).text.includes("Speakers’ Rulings"), false);
});

test("F1 A1-R1 and C1-BA", async () => {
  setSrRefOverlay({
    "901/4": { soRefs: [{ label: "SO 4", raw: "[Standing Order 4(2)]", editorial: true, fromRange: false }], heading: "Quorum" },
  });
  try {
    const synthetic = authority("901/4", "speakers_rulings", QUOTE, "Quorum");
    const so4 = authority("SO 4", "standing_orders", "A suspension motion may be moved when more than half of all members of the House are present in the Chamber. (2A) The member moving a suspension motion—", "Quorum");
    assert.equal(so4.sectionContent.includes("at least 60 members"), false);
    const f1 = await ask([
      "Bottom line:",
      "A suspension motion may be moved without notice only if more than half of all members of the House are present in the Chamber [SO 4] [901/4].",
      "",
      "Settlement: supported",
    ].join("\n"), [synthetic, so4]);
    assert.equal(String(f1.done.answerText).includes("Best authorities to inspect or cite:"), false);
    assert.match(String(f1.done.answerText), /\[901\/4\]\.\nThis ruling applied the 2023 text of SO 4/);
  } finally {
    setSrRefOverlay(null);
  }
  const so2 = authority("SO 2", "standing_orders", QUOTE, "Naming");
  const ruling = authority("40/7", "speakers_rulings", QUOTE, "Speaker guided by previous rulings");
  const rewritten = await ask([
    "Bottom line:",
    `${QUOTE} [SO 2] [40/7].`,
    "",
    "Best authorities to inspect or cite:",
    "- [Speakers’ ruling 40/7] Rulings prevail",
    "- [SO 2] Final say rests with the Speaker",
    "",
    "Settlement: supported",
  ].join("\n"), [so2, ruling]);
  const answer = String(rewritten.done.answerText);
  assert.match(answer, new RegExp(pointerBulletFor(ruling).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(answer, new RegExp(pointerBulletFor(so2).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.equal(answer.includes("Rulings prevail"), false);
  assert.equal(answer.includes("Final say rests"), false);
  assert.equal((rewritten.done.answerEdits as string[]).includes("hierarchy_inversion"), false);
  const claim = await ask([
    "Bottom line:",
    `${QUOTE} [SO 263A] [111/1].`,
    "",
    "Best authorities to inspect or cite:",
    "The Speaker may stop an omnibus bill at any stage. [Speakers’ ruling 111/1]",
    pointerBulletFor(R111),
    "",
    "Settlement: supported",
  ].join("\n"), [R111, SO263]);
  assert.equal(String(claim.done.answerText).includes("stop an omnibus bill"), false);
  assert.match(String(claim.done.answerText), /applied SO 265/);
  assert.ok((claim.done.answerEdits as string[]).includes("revoked_basis"));
});
