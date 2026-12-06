import { createRequire } from "node:module";
import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import { buildGroundedAnswerPrompt } from "../lib/ai/prompts";
import { canonicalCitationBrackets } from "../lib/citations/canonical-brackets";
import { emissionLabel } from "../lib/citations/emission-label";
import { emissionLabel as grammarEmissionLabel } from "../lib/citations/grammar";
import { runAnswerRoute } from "../lib/open-order/answer-route";
import type { AiAuthority, SearchResponse, SearchResult, UseOpenOrderAssistantReturn } from "../lib/open-order/types";
import { authoritiesReferencedByAnswer, dropUnreferencedCitationEntries, labelBareRulings } from "../lib/procedural-mechanisms";
import type { ProceduralSearchResult } from "../lib/procedural-search";

// R3 (scope item 2): emit-side bracket form, ruling labels with the SR cue. CONSTRUCTED inputs and mocks only.
const nodeRequire = createRequire(import.meta.url);
const nodeModule = nodeRequire("module") as { prototype: { require: (id: string) => unknown } };
const originalRequire = nodeModule.prototype.require;
nodeModule.prototype.require = function (this: unknown, id: string) {
  if (typeof id === "string" && (id.endsWith(".css") || id.includes(".module.css"))) {
    const styles = new Proxy(
      { __esModule: true } as Record<string, unknown>,
      { get: (target, key) => (key in target ? target[key as string] : String(key)) },
    );
    styles.default = styles;
    return styles;
  }
  return originalRequire.apply(this, [id]);
};

const LONG = "Speakers\u0027 ruling";
// Production shape (S3): stored unit text has no number-and-heading line; it opens at the first marker.
const SO39 = "(1) A member may be granted leave.\n(2) A leader may grant a member permission to be absent from the House.";
// The second packed member also grants the asked act, so the packed bracket is a list of two conferring units.
const SO40 = "A leader may grant a member leave for one sitting.";
const AUTH = [
  { citationLabel: "SO 39", sectionContent: SO39 },
  { citationLabel: "SO 40", sectionContent: "40 Proceeding\nThe House proceeds when the Speaker so decides." },
  { citationLabel: "SO 41", sectionContent: "41 Further\nThe House continues." },
  { citationLabel: "48/2", sectionContent: "Ruling 48/2. A member must be heard." },
  { citationLabel: "48/3", sectionContent: "Ruling 48/3. A member must sit." },
  { citationLabel: "Appendix D cl 1", sectionContent: "1 The clause applies." },
];
const PLACEHOLDER = "[citation not verified]";
const canon = (bracket: string) => canonicalCitationBrackets(`Noted ${bracket}.`, AUTH);

const ROWS: Array<[string, string, string]> = [
  ["packed SO list", "[SO 39, 40]", "[SO 39] [SO 40]"],
  ["packed SO list, both prefixed", "[SO 39, SO 40]", "[SO 39] [SO 40]"],
  ["semicolon list", "[SO 39; SO 40]", "[SO 39] [SO 40]"],
  ["bare ruling", "[48/2]", "[SR 48/2]"],
  ["long-form ruling", `[${LONG} 48/2]`, "[SR 48/2]"],
  ["curly long-form ruling", "[Speakers\u2019 ruling 48/2]", "[SR 48/2]"],
  ["dotted SR ruling", "[S.R. 48/2]", "[SR 48/2]"],
  ["Ruling cue", "[Ruling 48/2]", "[SR 48/2]"],
  ["mixed ruling list", `[48/2, ${LONG} 48/3]`, "[SR 48/2] [SR 48/3]"],
  ["SO beside a ruling", "[SO 39(2), 48/2]", "[SO 39(2)] [SR 48/2]"],
  ["pins kept as written", "[SO 39(1), SO 39(2)]", "[SO 39(1)] [SO 39(2)]"],
  ["appendix in a packed list", "[Appendix D cl 1, SO 39]", "[Appendix D cl 1] [SO 39]"],
  ["canonical ruling untouched", "[SR 48/2]", "[SR 48/2]"],
  ["single SO untouched", "[SO 39(1)]", "[SO 39(1)]"],
  ["written SO form untouched", "[Standing Order 39]", "[Standing Order 39]"],
  ["range untouched", "[SO 39-41]", "[SO 39-41]"],
  ["pin range untouched", "[SO 39(1)-(2)]", "[SO 39(1)-(2)]"],
  ["pin continuation untouched", "[SO 39(1), (2)]", "[SO 39(1), (2)]"],
  ["ungrounded member leaves the bracket", "[SO 39, 99]", "[SO 39, 99]"],
  ["ungrounded ruling member leaves the bracket", "[48/2, 48/9]", "[48/2, 48/9]"],
  ["repeated unit untouched", "[SO 39, SO 39]", "[SO 39, SO 39]"],
  ["other joiner untouched", "[SO 39 and SO 40]", "[SO 39 and SO 40]"],
  ["count-only untouched", "[40 working days]", "[40 working days]"],
  ["internal R key is ungrounded and untouched", "[R 48/2]", "[R 48/2]"],
  ["internal APP key is ungrounded and untouched", "[APP D cl 1]", "[APP D cl 1]"],
  ["empty member untouched", "[SO 39,]", "[SO 39,]"],
];

test("R3 canonicaliser: unit table", () => {
  for (const [name, input, expected] of ROWS) {
    assert.equal(canon(input), `Noted ${expected}.`, name);
  }
});

test("R3 canonicaliser: idempotent on every row and on a whole answer", () => {
  for (const [name, input] of ROWS) {
    const once = canon(input);
    assert.equal(canonicalCitationBrackets(once, AUTH), once, name);
  }
  const answer = "Bottom line:\nA leader may grant leave [SO 39, 40; 48/2].\n\nBest authorities to inspect or cite:\n- [SO 39] leave\n- [48/2] ruling";
  const once = canonicalCitationBrackets(answer, AUTH);
  assert.equal(once, "Bottom line:\nA leader may grant leave [SO 39] [SO 40] [SR 48/2].\n\nBest authorities to inspect or cite:\n- [SO 39] leave\n- [SR 48/2] ruling");
  assert.equal(canonicalCitationBrackets(once, AUTH), once);
});

test("R3 canonicaliser: no R n/m bracket member is ever emitted", () => {
  for (const [name, input] of ROWS) {
    if (/\[R 48\/2\]/.test(input)) continue;
    const out = canon(input);
    for (const match of out.matchAll(/\[([^\]]+)\]/g)) {
      for (const member of match[1].split(/[,;]/)) {
        assert.equal(/^\s*R \d+\/\d+/.test(member), false, `${name}: ${out}`);
      }
    }
  }
});

test("R3 canonicaliser: the [citation not verified] marker is left byte-for-byte", () => {
  const lines = [
    `The House may sit ${PLACEHOLDER}.`,
    `The House may sit [SO 39, 40] ${PLACEHOLDER}.`,
    `The House may sit ${PLACEHOLDER} [48/2].`,
    "The House may sit [SO 39, citation not verified].",
    PLACEHOLDER,
  ];
  for (const line of lines) {
    const out = canonicalCitationBrackets(line, AUTH);
    assert.equal(out.split(PLACEHOLDER).length, line.split(PLACEHOLDER).length, line);
    assert.equal(canonicalCitationBrackets(out, AUTH), out, line);
  }
  assert.equal(canonicalCitationBrackets(lines[0], AUTH), lines[0]);
  assert.equal(canonicalCitationBrackets(lines[1], AUTH), `The House may sit [SO 39] [SO 40] ${PLACEHOLDER}.`);
  assert.equal(canonicalCitationBrackets(lines[2], AUTH), `The House may sit ${PLACEHOLDER} [SR 48/2].`);
  assert.equal(canonicalCitationBrackets(lines[3], AUTH), lines[3]);
  assert.equal(canonicalCitationBrackets(PLACEHOLDER, AUTH), PLACEHOLDER);
});

test("R3 canonical forms still list the stored labels and keep their Best authorities bullets", () => {
  const pack = [
    { citationLabel: "SO 39", documentCorpus: "standing_orders" },
    { citationLabel: "SO 40", documentCorpus: "standing_orders" },
    { citationLabel: "48/2", documentCorpus: "speakers_rulings" },
  ];
  const listed = (text: string) => authoritiesReferencedByAnswer(text, pack).map((item: { citationLabel: string }) => item.citationLabel);
  assert.deepEqual(listed("A [SO 39] [SO 40] [SR 48/2]."), ["SO 39", "SO 40", "48/2"]);
  // The packed form never listed the bare member; one bracket per member does.
  assert.deepEqual(listed("A [SO 39, 40, 48/2]."), ["SO 39", "48/2"]);
  assert.deepEqual(listed("A [SR 48/2]."), ["48/2"]);
  const kept = dropUnreferencedCitationEntries("Bottom line:\nThe House sits [SO 39] [SR 48/2].\n\nBest authorities to inspect or cite:\n- [SO 39] sits\n- [SR 48/2] ruling\n- [SO 41] unused");
  assert.deepEqual(kept.dropped, ["SO 41"]);
  assert.match(kept.text, /- \[SR 48\/2\] ruling/);
});

test("R3 ruling relabel does not double an SR cue that is already there", () => {
  const sr = [{ citationLabel: "48/2", documentCorpus: "speakers_rulings" }, { citationLabel: "48/3", documentCorpus: "speakers_rulings" }];
  assert.equal(labelBareRulings("See [SR 48/2].", sr), "See [SR 48/2].");
  assert.equal(labelBareRulings("See [S.R. 48/2].", sr), "See [S.R. 48/2].");
  assert.equal(labelBareRulings("See [SR 48/2, 48/3].", sr), `See [SR 48/2, ${LONG} 48/3].`);
  assert.equal(labelBareRulings("Under SR 48/2.", sr), "Under SR 48/2.");
  assert.equal(labelBareRulings("The limit is 48/2.", sr), `The limit is ${LONG} 48/2.`);
  assert.equal(canonicalCitationBrackets(labelBareRulings("See [SR 48/2, 48/3].", sr), AUTH), "See [SR 48/2] [SR 48/3].");
});

test("R3 emission label: one implementation, shared by the grammar", () => {
  assert.equal(grammarEmissionLabel, emissionLabel);
  assert.equal(emissionLabel("48/2"), "SR 48/2");
  assert.equal(emissionLabel("SO 39"), "SO 39");
  assert.equal(emissionLabel("Appendix D cl 1"), "Appendix D cl 1");
});

function searchResult(label: string, corpus: string): ProceduralSearchResult {
  return {
    sectionId: label, sectionKey: label, citationLabel: label, heading: label,
    path: ["Chapter"], pathText: "Chapter", documentSlug: corpus, documentTitle: corpus,
    documentCorpus: corpus, sourceUrl: null, sourceAnchor: null, rank: 1, sectionRank: 1,
    pathRank: 0, bodyRank: 0, chunkRank: null, clusterSupportCount: 1,
    sectionContent: label === "SO 39" ? SO39 : label === "SO 40" ? SO40 : "Ruling 48/2. A leader may grant a member permission to be absent from the House.",
    matchSignals: {
      exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false,
      headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false,
    },
  };
}

test("R3 drafting prompt shows a ruling with the SR cue and leaves other labels as stored", () => {
  const prompt = buildGroundedAnswerPrompt({
    question: "May a leader grant leave?",
    searches: [{ query: "leave", corpus: null, results: [searchResult("SO 39", "standing_orders"), searchResult("48/2", "speakers_rulings")] }],
  });
  assert.match(prompt, /^Citation: SO 39$/m);
  assert.match(prompt, /^Citation: SR 48\/2$/m);
  assert.equal(/^Citation: 48\/2$/m.test(prompt), false);
  assert.match(prompt, /^Section key: 48\/2$/m);
});

const PACK = [searchResult("SO 39", "standing_orders"), searchResult("SO 40", "standing_orders"), searchResult("48/2", "speakers_rulings")];

async function ask(line: string) {
  const draft = `Bottom line:\n${line}\n\nSettlement: supported`;
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
      const value = {
        intent: "admissibility", preferredCorpus: null, searchQueries: ["leave"],
        salientTerms: ["leave"], notes: "synthetic",
        situation: {
          kind: "procedure", actor: "leader", setting: "the House", action: "grant leave",
          affectedPerson: "", proceduralMoment: "sitting", decisionQuestion: "May a leader grant leave?",
          materialFacts: [], verb: "grant", object: "leave",
        },
      };
      request.validate?.(value);
      return value as T;
    }
    if (request.systemInstruction.includes("repair a missing Bottom line")) return { bottomLine: "" } as T;
    if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
      return { selected: [], remainingUncertainties: [], explanation: "none" } as T;
    }
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    const value = {
      claims: found.map((match) => ({ id: match[1], supported: true, reason: "checked" })),
      responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
    };
    request.validate?.(value);
    return value as T;
  };
  const streamText = async (_request: AiStreamTextRequest): Promise<string> => draft;
  const response = await runAnswerRoute(
    new NextRequest("http://localhost/api/ai/answer", { method: "POST", body: JSON.stringify({ question: "May a leader grant leave?" }) }),
    {
      generateJson,
      streamText,
      loadHeadings: async () => [],
      loadEditionFacts: async () => ({ ok: false, reason: "query_failed" }),
      searchProceduralAuthorities: async () => ({
        query: "leave", corpus: "standing_orders", limit: 10, offset: 0, total: PACK.length, hasMore: false, results: PACK,
      }),
      selectV517ProductionAuthorities: async () => ({
        finalAuthorities: PACK,
        prePruneLabels: [], selectedLabels: PACK.map((item) => item.citationLabel),
        prunedRedundant: [], minObligationCoverage: 1, allObligationsComplete: true,
        obligationDetails: [{ coverage: 1, complete: true }],
        candidateCount: PACK.length, evidenceAdmission: "synthetic", rejectedAuthorities: [],
      }),
    },
  );
  const text = await response.text();
  for (const block of text.split("\n\n")) {
    let event = "";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) event = line.slice(7).trim();
      else if (line.startsWith("data: ")) data.push(line.slice(6));
    }
    if (event === "done" && data.length > 0) return JSON.parse(data.join("\n")) as Record<string, unknown>;
  }
  throw new Error("no done event");
}

const listedLabels = (done: Record<string, unknown>) =>
  ((done.authorities ?? []) as Array<{ citationLabel: string }>).map((item) => item.citationLabel).sort();

test("R3 route: a packed SO list is served one bracket per member and still lists the stored labels", async () => {
  const done = await ask("A leader may grant a member permission to be absent from the House [SO 39, 40].");
  const answer = String(done.answerText);
  assert.equal(done.fallbackCode ?? "none", "none");
  assert.match(answer, /House \[SO 39\] \[SO 40\]\./);
  assert.equal(answer.includes("[SO 39, 40]"), false);
  assert.deepEqual(listedLabels(done), ["SO 39", "SO 40"]);
});

test("R3 route: a bare or SR ruling is served as [SR n/m] and lists the stored ruling", async () => {
  for (const bracket of ["48/2", "SR 48/2", "SO 39(2), 48/2"]) {
    const done = await ask(`A leader may grant a member permission to be absent from the House [${bracket}].`);
    const answer = String(done.answerText);
    assert.equal(done.fallbackCode ?? "none", "none", bracket);
    assert.match(answer, /\[SR 48\/2\]\./, bracket);
    assert.equal(answer.includes("[48/2"), false, bracket);
    assert.equal(answer.includes(LONG), false, bracket);
    assert.ok(listedLabels(done).includes("48/2"), bracket);
  }
});

function authority(label: string, corpus: string): AiAuthority {
  return {
    sectionId: label, sectionKey: label, citationLabel: label, heading: "Fixture heading", path: ["Fixture"],
    documentSlug: "fixture", documentTitle: "Fixture", documentCorpus: corpus, sourceUrl: null, sourceAnchor: null,
    sourceHref: null, rank: 1, canonicalHref: `/fixture-cite/${label}`,
  };
}

test("R3 display: the answer authority list shows SR n/m and keeps the stored label in links", async () => {
  const { AssistantPanel } = await import("../components/open-order/AssistantPanel");
  const diagnostics = {
    retrievals: [], inferredConcepts: [], expandedQueries: [], finalAuthoritySelection: [], latencyMs: null, effectiveCorpus: null,
  };
  const assistant = {
    question: "q", setQuestion: () => {}, stageLabel: null, plan: null,
    authorities: [authority("48/2", "speakers_rulings"), authority("SO 39", "standing_orders")],
    answerText: "", error: null, isLoading: false, progressValue: 0, diagnostics, copiedToken: null,
    setCopiedToken: () => {}, debugSnapshot: "", hasDebugSnapshot: false, ask: async () => {}, statusLine: null,
    answerGate: "served",
  } as unknown as UseOpenOrderAssistantReturn;
  const html = renderToStaticMarkup(createElement(AssistantPanel, { assistant, corpus: "", currentSearchQuery: "" }));
  const shown = [...html.matchAll(/<a\b[^>]*href="\/fixture-cite\/([^"]*)"[^>]*>([^<]*)<\/a>/g)].map((match) => [match[1], match[2]]);
  assert.deepEqual(shown, [["48/2", "SR 48/2"], ["SO 39", "SO 39"]]);
});

test("R3 display: a search result row shows SR n/m and keeps the stored label in its link", async () => {
  const { ResultsList } = await import("../components/open-order/ResultsList");
  const row = (label: string, key: string, documentCorpus: string): SearchResult => ({
    sectionId: key, sectionKey: key, citationLabel: label, heading: "Fixture heading", headingHighlighted: null,
    path: ["Fixture"], documentSlug: "fixture", documentTitle: "Fixture", documentCorpus,
    sourceUrl: null, sourceAnchor: null, rank: 1, sectionRank: 1, chunkRank: null,
    sectionContent: "Fixture body.",
    matchSignals: { exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false, headingPhraseMatch: false, bodyPhraseMatch: false },
  } as SearchResult);
  const results = [row("12/3", "sr-12-3", "speakers_rulings"), row("SO 4", "so-4", "standing_orders")];
  const response: SearchResponse = {
    ok: true, query: "fixture", corpus: null, limit: 10, offset: 0, total: results.length, hasMore: false, latencyMs: 1, results,
  };
  const html = renderToStaticMarkup(createElement(ResultsList, {
    response, error: null, hasSearched: true, isLoading: false, isLoadingMore: false, summaryText: "fixture",
    focusKey: null, citationNavigationSerial: 0, submittedQuery: "fixture", submittedCorpus: "", onLoadMore: () => {},
  }));
  const citations = [...html.matchAll(/<a\b[^>]*class="citation"[^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map((match) => [match[1], match[2]]);
  assert.equal(citations.length, 2);
  assert.equal(citations[0][1], "SR 12/3");
  assert.equal(citations[1][1], "SO 4");
  assert.equal(citations[0][0].includes("SR"), false, citations[0][0]);
});
