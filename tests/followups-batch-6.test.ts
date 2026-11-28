import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import {
  mintPlaceholderToken,
  placeholderTokensMintedInTests,
  placeholderTokensRenderedInTests,
  resetPlaceholderTokensMintedInTests,
} from "../lib/citations/placeholder";
import { rewriteForbiddenAuthorityMentions } from "../lib/procedural-reasoning";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";
import { isRemoteDatabaseHost } from "../scripts/so-cutover-start-state.mjs";

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";
}

const QUOTE = "The House may suspend the sitting when the Speaker so decides.";

function setNodeEnv(value: string | undefined): void {
  const env = process.env as { NODE_ENV?: string };
  if (value === undefined) delete env.NODE_ENV;
  else env.NODE_ENV = value;
}
const MARKER = "OO-ROUTE-PLACEHOLDER";

function rewrite(input: string, labels = ["SO 1"]): string {
  return rewriteForbiddenAuthorityMentions({
    answerText: input,
    authorities: labels.map((citationLabel) => ({ citationLabel })),
  }).rewrittenText;
}

test("OO-DEF-207 broken placeholder grammar is repaired without changing the bracket", () => {
  const cases: Array<[string, string, string[]]> = [
    ["These SO 99 apply.", "These provision [citation not verified] apply.", ["SO 1"]],
    ["His SO 99 applies.", "His provision [citation not verified] applies.", ["SO 1"]],
    ["Each SO 99 applies.", "Each provision [citation not verified] applies.", ["SO 1"]],
    ["e. g. SO 99 applies.", "e. g. a provision [citation not verified] applies.", ["SO 1"]],
    ["Nos. SO 99 applies.", "Nos. a provision [citation not verified] applies.", ["SO 1"]],
    ["a) SO 99 applies.", "a) A provision [citation not verified] applies.", ["SO 1"]],
    ["> SO 99 applies.", "> A provision [citation not verified] applies.", ["SO 1"]],
    [
      "Standing Orders 97, 98 and 99 apply.",
      "A provision [citation not verified], SO 98 and a provision [citation not verified] apply.",
      ["SO 98"],
    ],
    [
      "These Standing Orders 97 and 99 apply.",
      "These provision [citation not verified] and a provision [citation not verified] apply.",
      ["SO 1"],
    ],
    [
      "The House sits. Standing Orders 97 and 99 apply.",
      "The House sits. A provision [citation not verified] and a provision [citation not verified] apply.",
      ["SO 1"],
    ],
    [
      "e.g. Standing Orders 97 and 99 apply.",
      "e.g. a provision [citation not verified] and a provision [citation not verified] apply.",
      ["SO 1"],
    ],
    [
      "Those SO 99 apply.",
      "Those provision [citation not verified] apply.",
      ["SO 1"],
    ],
    ["Ruling 99/9 applies.", "A provision [citation not verified] applies.", ["SO 1"]],
    [
      "- Standing Orders 97 and 99 apply.",
      "- A provision [citation not verified] and a provision [citation not verified] apply.",
      ["SO 1"],
    ],
  ];
  for (const [input, expected, labels] of cases) {
    assert.equal(rewrite(input, labels), expected, input);
  }
});

test("OO-DEF-206 open tails, host edges, and the replace script stay pinned", () => {
  assert.equal(rewrite("SO 99 ff. apply.").includes("ff"), false);
  assert.match(rewrite("SO 99 ff. apply."), /\[citation not verified\] apply\./);
  assert.equal(rewrite("SO 99 and following apply.").includes("following"), false);
  assert.match(rewrite("SO 99 and following apply."), /\[citation not verified\] apply\./);
  for (const host of ["foo.localhost", "256.1.1.1", "999.1.1.1", "1.2.3.256"]) {
    assert.equal(isRemoteDatabaseHost(host), false, host);
  }
  const script = readFileSync(new URL("../scripts/replace-standing-orders-corpus.mjs", import.meta.url), "utf8");
  assert.match(script, /isRemoteDatabaseHost\(/);
  assert.match(script, /documentPriorEditionForCheck\(/);
  const previous = process.env.NODE_ENV;
  try {
    setNodeEnv("test");
    resetPlaceholderTokensMintedInTests();
    for (let index = 0; index < 25; index += 1) mintPlaceholderToken();
    assert.equal(placeholderTokensMintedInTests().length, 20);
    setNodeEnv("production");
    const before = placeholderTokensMintedInTests().length;
    mintPlaceholderToken();
    assert.equal(placeholderTokensMintedInTests().length, before);
  } finally {
    setNodeEnv(previous);
  }
});

test("OO-DEF-178 numeric loopback and zero aliases are refused", () => {
  for (const host of ["127.1", "127.0.1", "2130706433", "0x7f000001", "0x7f.0.0.1", "0177.0.0.1", "0", "0x0"]) {
    assert.equal(isRemoteDatabaseHost(host), false, host);
  }
  for (const host of ["db.example", "192.0.2.10", "2001:db8::1"]) {
    assert.equal(isRemoteDatabaseHost(host), true, host);
  }
});

test("OO-DEF-208 the token record is test-only and returns a copy", () => {
  const previous = process.env.NODE_ENV;
  try {
    resetPlaceholderTokensMintedInTests();
    for (const value of [undefined, "", "development", "Production", " production", "prod"] as const) {
      setNodeEnv(value);
      mintPlaceholderToken();
      assert.equal(placeholderTokensMintedInTests().length, 0, String(value));
    }
    setNodeEnv("test");
    const token = mintPlaceholderToken();
    const copy = placeholderTokensMintedInTests() as string[];
    assert.deepEqual(copy, [token]);
    copy.push("extra");
    assert.deepEqual(placeholderTokensMintedInTests(), [token]);
    setNodeEnv("production");
    mintPlaceholderToken();
    assert.deepEqual(placeholderTokensMintedInTests(), [token]);
  } finally {
    setNodeEnv(previous);
    resetPlaceholderTokensMintedInTests();
  }
});

type RunAnswerRoute = typeof import("../lib/open-order/answer-route").runAnswerRoute;
let runAnswerRoute: RunAnswerRoute | undefined;
async function loadAnswerRoute(): Promise<RunAnswerRoute> {
  runAnswerRoute ??= (await import("../lib/open-order/answer-route")).runAnswerRoute;
  return runAnswerRoute;
}

function source(): ProceduralSearchResult {
  return {
    sectionId: "SO 1", sectionKey: "SO 1", citationLabel: "SO 1", heading: "Suspension",
    path: ["Debate"], pathText: "Debate", documentSlug: "standing-orders", documentTitle: "Standing Orders",
    documentCorpus: "standing_orders", sourceUrl: null, sourceAnchor: null, rank: 1, sectionRank: 1,
    pathRank: 0, bodyRank: 0, chunkRank: null, clusterSupportCount: 1, sectionContent: QUOTE,
    matchSignals: {
      exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false,
      headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false,
    },
  };
}

async function ask(options: {
  draft: string;
  incident?: boolean;
  repairText?: string;
  bottomLine?: string;
  support?: boolean;
}): Promise<Record<string, unknown>> {
  const pack = [source()];
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
      const value = {
        intent: "explain_rule", preferredCorpus: null, searchQueries: ["suspension"], salientTerms: ["suspension"],
        notes: "synthetic",
        situation: {
          kind: options.incident ? "incident" as const : "procedure" as const,
          actor: "member", setting: "the House", action: "suspend the sitting", affectedPerson: "",
          proceduralMoment: "debate", decisionQuestion: "May the House suspend the sitting?",
          materialFacts: options.incident ? ["an occurrence was recorded"] : [],
          verb: "suspend", object: "sitting",
        },
      };
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    }
    if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
      const value = {
        selected: [{
          citationLabel: "SO 1", role: "governing", exactQuote: QUOTE,
          actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "governs",
        }],
        remainingUncertainties: [], explanation: "quoted",
      };
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    }
    if (options.bottomLine && request.systemInstruction.includes("repair a missing Bottom line")) {
      const value = { bottomLine: options.bottomLine };
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    }
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    const value = {
      claims: found.map((match) => ({ id: match[1], supported: options.support !== false, reason: "checked" })),
      responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
    };
    request.validate?.(value);
    request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
    return value as T;
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
    if (options.repairText && request.systemInstruction.includes("repairing an incomplete")) return options.repairText;
    return options.draft;
  };
  const response = await (await loadAnswerRoute())(
    new NextRequest("http://localhost/api/ai/answer", {
      method: "POST",
      body: JSON.stringify({ question: "May the House suspend the sitting?" }),
    }),
    {
      generateJson, streamText, loadHeadings: async () => [],
      searchProceduralAuthorities: async (): Promise<ProceduralSearchResponse> => ({
        query: "suspension", corpus: null, limit: 10, offset: 0, total: 1, hasMore: false, results: pack,
      }),
      selectV517ProductionAuthorities: async () => ({
        finalAuthorities: pack, prePruneLabels: [], selectedLabels: [], prunedRedundant: [],
        minObligationCoverage: 1, allObligationsComplete: true, obligationDetails: [{ coverage: 1, complete: true }],
        candidateCount: 1, evidenceAdmission: "synthetic", rejectedAuthorities: [],
      }),
    },
  );
  let done: Record<string, unknown> | undefined;
  for (const block of (await response.text()).split("\n\n")) {
    let event = "";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) event = line.slice(7).trim();
      else if (line.startsWith("data: ")) data.push(line.slice(6));
    }
    if (event === "done" && data.length > 0) done = JSON.parse(data.join("\n")) as Record<string, unknown>;
  }
  assert.ok(done);
  return done;
}

function assertNoBareHeading(text: string): void {
  assert.equal(/Bottom line:\n(?:\n|What this means:|Your options:|Risks or constraints:|Best authorities|$)/.test(text), false);
}

test("OO-DEF-169 a marker-only line stays pruned and does not leave a bare heading", async () => {
  const markerLine = `The House may suspend the sitting [${MARKER}].`;
  const finalAnswer = await ask({
    draft: `Bottom line:\n${markerLine}\n\nWhat this means:\n${QUOTE} [SO 1].\n\nSettlement: supported`,
  });
  const text = String(finalAnswer.answerText);
  assert.equal(text.includes(MARKER), false);
  assert.equal(text.includes("sitting [citation not verified]"), false);
  assertNoBareHeading(text);
  assert.equal(finalAnswer.fallbackCode, "bottom_line_lost");
  assert.match(text, /Bottom line:\n\S/);

  const repaired = await ask({
    incident: true,
    draft: `What this means:\n${QUOTE} [SO 1].\n\nSettlement: partial`,
    repairText: `Bottom line:\n${markerLine}`,
  });
  const repairText = String(repaired.answerText);
  assert.equal(repairText.includes(MARKER), false);
  assert.equal(repairText.includes("sitting [citation not verified]"), false);
  assertNoBareHeading(repairText);
  assert.match(repairText, /Bottom line:\n\S/);
  assert.ok(
    repaired.fallbackCode === "not_responsive" || repaired.answerState === "not_answered",
    `fallbackCode=${String(repaired.fallbackCode)} answerState=${String(repaired.answerState)}`,
  );

  const recovered = await ask({
    support: false,
    draft: `What this means:\n${QUOTE} [SO 1].\n\nSettlement: partial`,
    bottomLine: markerLine,
  });
  const recoveryText = String(recovered.answerText);
  assert.equal(recoveryText.includes(MARKER), false);
  assert.equal(recoveryText.includes("sitting [citation not verified]"), false);
  assertNoBareHeading(recoveryText);
  assert.match(recoveryText, /Bottom line:\n\S/);
});

test("OO-DEF-169 a formatted mention keeps its placeholder, and the rendered token is the minted one", async () => {
  const previous = process.env.NODE_ENV;
  setNodeEnv("test");
  try {
    resetPlaceholderTokensMintedInTests();
    const shifted = await ask({
      draft: [
        "Bottom line:",
        `${QUOTE} [SO 1].`,
        "",
        "What this means:",
        "** Standing Order 99 must be read before the House sits [SO 1].",
        "",
        "Settlement: supported",
      ].join("\n"),
    });
    const shiftedText = String(shifted.answerText);
    assert.match(shiftedText, /must be read before the House sits/);
    assert.match(shiftedText, /\[citation not verified\]/);
    assert.equal(shiftedText.includes("Standing Order 99"), false);
    assert.notEqual(shifted.answerState, "supported");
    assert.equal(placeholderTokensRenderedInTests().at(-1), placeholderTokensMintedInTests().at(-1));
    const again = await ask({
      draft: `Bottom line:\n${QUOTE} [SO 1].\n\nWhat this means:\nSee Standing Order 98 before the vote [SO 1].\n\nSettlement: supported`,
    });
    assert.match(String(again.answerText), /\[citation not verified\]/);
    const rendered = placeholderTokensRenderedInTests();
    assert.equal(rendered.at(-1), placeholderTokensMintedInTests().at(-1));
    assert.notEqual(rendered.at(-1), rendered.at(-2));
  } finally {
    setNodeEnv(previous);
  }
});

test("OO-DEF-169 a range beside an ungrounded mention is replaced and is not supported", async () => {
  const done = await ask({
    draft: [
      "Bottom line:",
      `${QUOTE} [SO 1].`,
      "",
      "What this means:",
      "Standing Order 99 applies [SO 1(1) to (9)].",
      "",
      "Settlement: supported",
    ].join("\n"),
  });
  const text = String(done.answerText);
  assert.match(text, /\[citation not verified\]/);
  assert.equal(text.includes("(9)"), false);
  assert.equal(text.includes("Standing Order 99"), false);
  assert.notEqual(done.answerState, "supported");
  assert.notEqual(done.fallbackCode, "invalid_citations");
});
