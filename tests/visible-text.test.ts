// Visible text, per the approved visible-text list: pins every approved changed string, every KEEP
// string in its place, the unchanged tab title and the absence of the rejected item 15 disclaimer. Mocks only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { emissionLabel } from "../lib/citations/emission-label";
import { corpusLabel } from "../lib/open-order/format";
import { buildFallbackAnswer } from "../lib/procedural-reasoning";
import {
  AI_UNAVAILABLE_NOTICE,
  ANSWER_ERROR_MESSAGE,
  FALLBACK_NOTICE,
  OUTAGE_DRAFT_MARKER,
  OUTAGE_NOTICE_SECTION,
  PROGRESS_MESSAGES,
  RETRY_PROGRESS_MESSAGE,
  SOURCES_ONLY_HEADING,
  SOURCE_TEXT_HEADING,
  SR_SEGMENT,
  SR_SOURCE_CAVEAT,
  SR_SOURCE_LINK_TITLE,
  TRACE_PANEL_HINT,
  TRACE_PANEL_SUMMARY,
  UNANSWERED_PART_NOTICE,
  WORKING_BUTTON_LABEL,
  buildStatusLine,
  progressMessage,
  splitLeadNotices,
  statusLineDisplay,
  type StatusLine,
} from "../lib/open-order/status-line";
import { EMPTY_AI_DIAGNOSTICS, type AiAuthority, type SearchResponse, type UseOpenOrderAssistantReturn } from "../lib/open-order/types";
import { authority } from "./answer-route-harness";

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

const src = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const EF = { ok: true, edition: "2026", inForce: "2 Oct 2026", asAt: "29 Nov 2026", corpusId: "1a2b3c4d" } as const;
const DISCLAIMER = "AI can be wrong. Verify official sources.";

const SO_AUTH: AiAuthority = {
  sectionId: "sec-so-87", sectionKey: "so-87", citationLabel: "SO 87", heading: "Fixture heading", path: ["Fixture"],
  documentSlug: "standing-orders", documentTitle: "Standing Orders", documentCorpus: "standing_orders",
  sourceUrl: "/fixture-source/so", sourceAnchor: null, sourceHref: "/fixture-source/so", rank: 1,
  unconfirmed: false,
};
const SR_AUTH: AiAuthority = {
  ...SO_AUTH, sectionId: "sec-sr-48-2", sectionKey: "sr-48-2", citationLabel: "48/2", documentSlug: "speakers-rulings",
  documentTitle: "Speakers Rulings", documentCorpus: "speakers_rulings", sourceHref: "/fixture-source/sr",
};

function assistant(over: Partial<UseOpenOrderAssistantReturn>): UseOpenOrderAssistantReturn {
  return {
    question: "q", setQuestion: () => {}, stageLabel: null, plan: null, authorities: [], answerText: "",
    error: null, isLoading: false, progressValue: 0, diagnostics: EMPTY_AI_DIAGNOSTICS, copiedToken: null,
    setCopiedToken: () => {}, debugSnapshot: "", hasDebugSnapshot: false, ask: async () => {}, statusLine: null,
    answerGate: "served",
    ...over,
  } as UseOpenOrderAssistantReturn;
}

async function panel(over: Partial<UseOpenOrderAssistantReturn>): Promise<string> {
  const { AssistantPanel } = await import("../components/open-order/AssistantPanel");
  return renderToStaticMarkup(createElement(AssistantPanel, { assistant: assistant(over), corpus: "", currentSearchQuery: "" }));
}

async function statusHtml(line: StatusLine | null): Promise<string> {
  const { AnswerStatusLine } = await import("../components/open-order/AnswerStatusLine");
  return renderToStaticMarkup(createElement(AnswerStatusLine, { line }));
}

const esc = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");

test("visible text: approved strings are byte-exact", () => {
  assert.equal(SOURCES_ONLY_HEADING, "Sources only");
  assert.equal(AI_UNAVAILABLE_NOTICE, "The AI provider is temporarily unavailable. Search still works, and you can retry in a moment.");
  assert.equal(RETRY_PROGRESS_MESSAGE, "The AI service was busy, trying again\u2026");
  assert.deepEqual(PROGRESS_MESSAGES, {
    reading: "Reading your question\u2026",
    finding: "Finding the rules\u2026",
    choosing: "Choosing the rules that apply\u2026",
    drafting: "Drafting the answer\u2026",
    checking: "Checking the answer against the rules\u2026",
    done: "Done",
  });
  assert.equal(WORKING_BUTTON_LABEL, "Working\u2026");
  assert.equal(ANSWER_ERROR_MESSAGE, "Couldn't get an answer. Please try again, or search the texts directly.");
  assert.equal(TRACE_PANEL_SUMMARY, "How this answer was built");
  assert.equal(TRACE_PANEL_HINT, "plan and diagnostics");
  assert.equal(SR_SOURCE_CAVEAT, "Not itself an authoritative source");
  assert.ok(SR_SOURCE_LINK_TITLE.includes(SR_SOURCE_CAVEAT));
  assert.equal(SOURCE_TEXT_HEADING, "Source text");
  assert.equal(corpusLabel("speakers_rulings"), "Speakers\u2019 Rulings");
  assert.equal(corpusLabel("standing_orders"), "Standing Orders");
});

test("visible text item 1: chip, edition line, ruling line; corpus code hidden except on the checksum-mismatch line", async () => {
  const plain = buildStatusLine({ editionFacts: EF, displayStatus: "supported" });
  assert.deepEqual(statusLineDisplay(plain), {
    chip: "Status: supported",
    details: "Standing Orders 2026, in force 2 Oct 2026 \u00b7 as at 29 Nov 2026 \u00b7 does not cover later amendments or sessional orders",
    ruling: "",
  });
  assert.ok(plain.text.includes("corpus 1a2b3c4d"), "the debug copy keeps the corpus code");
  const sr = buildStatusLine({ editionFacts: EF, displayStatus: "partial", srCited: true });
  const srDisplay = statusLineDisplay(sr);
  assert.equal(srDisplay.ruling, SR_SEGMENT.slice(3));
  assert.ok(srDisplay.ruling.startsWith("Speakers\u2019 Rulings 2023 (rulings to the end of the 53rd Parliament;"));
  assert.equal(srDisplay.details.includes("Speakers"), false);
  const mismatch = buildStatusLine({
    editionFacts: { ok: false, reason: "checksum_mismatch", edition: "2026", corpusId: "deadbeef" }, displayStatus: "supported",
  });
  assert.equal(statusLineDisplay(mismatch).details, "Standing Orders 2026 \u00b7 corpus deadbeef does not match the reviewed pack \u00b7 does not cover later amendments or sessional orders");
  assert.equal(statusLineDisplay(mismatch).chip, "Status: not verified");
  const unverified = buildStatusLine({ editionFacts: { ok: false, reason: "query_failed" }, displayStatus: "supported" });
  assert.equal(statusLineDisplay(unverified).details, "Standing Orders edition not verified \u00b7 does not cover later amendments or sessional orders");
  const html = await statusHtml(sr);
  assert.ok(html.includes("<strong class=\"aiAnswerStatusChip\" data-status=\"partial\">Status: partial</strong>"));
  assert.ok(html.includes(`<p class="aiAnswerStatusRuling">${SR_SEGMENT.slice(3)}</p>`));
  assert.equal(html.includes("corpus 1a2b3c4d"), false);
  for (const status of ["supported", "partial", "not_verified"] as const) {
    const each = await statusHtml(buildStatusLine({ editionFacts: EF, displayStatus: status }));
    assert.ok(each.includes(`data-status="${status}">Status: `), status);
  }
});

test("visible text item 2 KEEP: the unanswered-part notice, same words, inside the chip after Status: partial", async () => {
  assert.equal(UNANSWERED_PART_NOTICE, "Part of your question was not answered.");
  const html = await statusHtml(buildStatusLine({ editionFacts: EF, displayStatus: "partial", unansweredPart: true }));
  assert.ok(html.includes("Status: partial <span class=\"aiAnswerStatusNotice\">Part of your question was not answered.</span></strong>"));
});

test("visible text items 3, 4 and 6: lead notices sit in a warning box under SOURCES ONLY on a not-verified card", async () => {
  const notVerified = buildStatusLine({ editionFacts: EF, displayStatus: "not_verified" });
  const fallback = `${FALLBACK_NOTICE}\n\nBottom line:\nNothing checked [SO 87].`;
  assert.deepEqual(splitLeadNotices(fallback), { notices: [FALLBACK_NOTICE], body: "Bottom line:\nNothing checked [SO 87]." });
  const outage = `${OUTAGE_NOTICE_SECTION}\n\n${OUTAGE_DRAFT_MARKER}\n\nWhat this means:\nDraft [SO 87].`;
  assert.deepEqual(splitLeadNotices(outage).notices, [OUTAGE_NOTICE_SECTION, OUTAGE_DRAFT_MARKER]);
  assert.deepEqual(splitLeadNotices(AI_UNAVAILABLE_NOTICE), { notices: [AI_UNAVAILABLE_NOTICE], body: "" });
  const ordinary = "Bottom line:\nThe House may sit [SO 87].";
  assert.deepEqual(splitLeadNotices(ordinary), { notices: [], body: ordinary });
  assert.equal(splitLeadNotices(`Bottom line:\n${FALLBACK_NOTICE}`).notices.length, 0, "only leading notices move");

  for (const text of [fallback, outage, AI_UNAVAILABLE_NOTICE]) {
    const html = await panel({ answerText: text, statusLine: notVerified, authorities: [SO_AUTH] });
    const label = html.indexOf(">Sources only</div>");
    const box = html.indexOf("data-notice-box");
    assert.ok(label > 0 && box > label, "the box sits under the heading");
    assert.equal(html.includes(">Answer</div>"), false);
    for (const notice of splitLeadNotices(text).notices) {
      assert.ok(html.includes(`<p class="aiAnswerNoticeText">${esc(notice)}</p>`), notice);
      assert.equal(html.split(esc(notice)).length - 1, 1, "each notice shows once");
    }
    assert.ok(/<svg[^>]*aria-hidden="true"/.test(html));
  }
  const supported = await panel({ answerText: ordinary, statusLine: buildStatusLine({ editionFacts: EF, displayStatus: "supported" }) });
  assert.ok(supported.includes(">Answer</div>"));
  assert.equal(supported.includes("Sources only"), false);
  assert.equal(supported.includes("data-notice-box"), false);
});

test("visible text item 6: the AI-unavailable string lives only in the approved-wording file, and the route uses it", () => {
  const route = src("lib/open-order/answer-route.ts");
  assert.equal(route.includes(AI_UNAVAILABLE_NOTICE), false);
  assert.ok(route.includes("const PLANNING_RETRY_LATER_TEXT = AI_UNAVAILABLE_NOTICE;"));
  assert.ok(src("lib/open-order/status-line.ts").includes(AI_UNAVAILABLE_NOTICE));
});

test("visible text item 5 option A: a non-answer has no Your options section; the source list stays", () => {
  const text = buildFallbackAnswer({
    question: "q", planIntent: "explain_rule", authorities: [authority("SO 12")], effectiveCorpus: null,
    fallbackReason: "claim_validation_rejected", failureClass: "validation",
  });
  assert.equal(text.includes("Your options:"), false);
  assert.equal(text.includes("Inspect or cite"), false);
  assert.equal(text.includes("to test whether it directly governs"), false);
  assert.ok(text.includes("Best authorities to inspect or cite:\n- [SO 12] Suspension"));
  assert.equal(src("lib/procedural-reasoning.ts").includes("Inspect or cite "), false);
});

test("visible text item 7 KEEP: the retry progress message is unchanged in the route, and retries show it", () => {
  assert.ok(src("lib/open-order/answer-route.ts").includes("label: \"The AI service was busy, trying again\\u2026\","));
  assert.equal(progressMessage("planning", "The AI service was busy, trying again\u2026"), RETRY_PROGRESS_MESSAGE);
  assert.equal(progressMessage("selecting", "Retrying source adjudication after a transient provider error"), RETRY_PROGRESS_MESSAGE);
  assert.equal(progressMessage("validating", "Retrying the claim check after a transient AI-service error"), RETRY_PROGRESS_MESSAGE);
});

test("visible text item 8 KEEP: SR on ruling labels in cards, search results and answers", () => {
  assert.equal(emissionLabel("48/2"), "SR 48/2");
  assert.ok(src("components/open-order/AssistantPanel.tsx").includes("{emissionLabel(authority.citationLabel)}"));
  assert.ok(src("components/open-order/ResultsList.tsx").includes("{emissionLabel(result.citationLabel)}"));
});

test("visible text item 9: plain progress messages by stage key; the detailed labels stay in the debug copy", async () => {
  assert.equal(progressMessage("planning", "Planning retrieval"), "Reading your question\u2026");
  assert.equal(progressMessage("retrieving", "Following corpus-native procedural breadcrumbs"), "Finding the rules\u2026");
  assert.equal(progressMessage("selecting", "Adjudicating source scope and operative evidence"), "Choosing the rules that apply\u2026");
  assert.equal(progressMessage("answering", "Drafting answer"), "Drafting the answer\u2026");
  assert.equal(progressMessage("validating", "Draft rejected; returning grounded fallback"), "Checking the answer against the rules\u2026");
  assert.equal(progressMessage("unknown", "x"), null);
  const hook = src("hooks/useOpenOrderAssistant.ts");
  assert.ok(hook.includes("setStageLabel(PROGRESS_MESSAGES.reading);"));
  assert.ok(hook.includes("setStageLabel(PROGRESS_MESSAGES.done);"));
  assert.ok(hook.includes("stageLabel: \"Starting AI analysis\","), "debug copy keeps the detailed start label");
  assert.ok(hook.includes("stageLabel: payload.label ?? current.stageLabel,"), "debug copy keeps the server label");
  const loading = await panel({ isLoading: true, stageLabel: PROGRESS_MESSAGES.finding });
  assert.ok(loading.includes(">Working\u2026</button>"));
  assert.ok(loading.includes(">Finding the rules\u2026</div>"));
  assert.equal(src("components/open-order/AssistantPanel.tsx").includes("Thinking\u2026"), false);
});

test("visible text item 10: failed requests show the one plain error", () => {
  const hook = src("hooks/useOpenOrderAssistant.ts");
  assert.equal(/setError\("AI request failed\."\)/.test(hook), false);
  assert.equal((hook.match(/setError\(ANSWER_ERROR_MESSAGE\)/g) ?? []).length, 3);
  assert.ok(hook.includes("setError(payload.message ?? ANSWER_ERROR_MESSAGE);"));
});

test("visible text item 11: Authorities used shows open under the answer; the collapsed panel is renamed", async () => {
  const html = await panel({
    answerText: "Bottom line:\nThe House may sit [SO 87].", authorities: [SO_AUTH],
    plan: { intent: "explain_rule", preferredCorpus: null, searchQueries: ["x"] } as UseOpenOrderAssistantReturn["plan"],
    statusLine: buildStatusLine({ editionFacts: EF, displayStatus: "supported" }),
  });
  const used = html.indexOf("Authorities used");
  const details = html.indexOf("<details");
  assert.ok(used > html.indexOf("aiAnswerBody") && used < details, "authorities sit between the answer and the panel");
  assert.ok(html.includes("<span>How this answer was built</span>"));
  assert.ok(html.includes("plan and diagnostics"));
  assert.equal(html.includes("Thinking trace"), false);
  assert.equal(html.includes("plan, diagnostics, authorities"), false);
});

test("visible text item 12: pills show SO 87 and SR 48/2 without the corpus word; the accessible name keeps it", async () => {
  const { renderLinkedAnswer } = await import("../components/open-order/LinkedAnswer");
  const html = renderToStaticMarkup(createElement("div", null,
    ...(renderLinkedAnswer("The House may sit [SO 87]. Noted [SR 48/2].", [SO_AUTH, { ...SR_AUTH, unconfirmed: true }]) as ReactNode[])));
  const visible = html.replace(/<[^>]+>/g, "");
  assert.ok(visible.includes("SO 87"));
  assert.ok(visible.includes("SR 48/2 \u00b7 unconfirmed"));
  assert.equal(visible.includes("Standing Orders"), false);
  assert.equal(visible.includes("Speakers"), false);
  assert.ok(html.includes("aria-label=\"Standing Orders SO 87\""));
  assert.ok(html.includes("aria-label=\"Speakers\u2019 Rulings SR 48/2, unconfirmed"));
  assert.ok(html.includes("corpusTabStandingOrders") && html.includes("corpusTabSpeakersRulings"), "colour kept");
});

test("visible text item 13: ruling Source links show the caveat as visible text", async () => {
  const html = await panel({ answerText: "Bottom line:\nNoted [SR 48/2].", authorities: [SO_AUTH, SR_AUTH] });
  assert.equal(html.split(">Not itself an authoritative source</span>").length - 1, 1, "rulings only");
  const { ResultsList } = await import("../components/open-order/ResultsList");
  const results = renderToStaticMarkup(createElement(ResultsList, { ...listProps(), response: response("speakers_rulings") }));
  assert.ok(results.includes(">Not itself an authoritative source</span>"));
  const so = renderToStaticMarkup(createElement(ResultsList, { ...listProps(), response: response("standing_orders") }));
  assert.equal(so.includes("Not itself an authoritative source"), false);
});

function response(documentCorpus: string): SearchResponse {
  return {
    ok: true, query: "x", corpus: null, limit: 10, offset: 0, total: 1, hasMore: false, latencyMs: 3,
    results: [{
      sectionId: "sec-1", sectionKey: "k-1", citationLabel: documentCorpus === "speakers_rulings" ? "48/2" : "SO 87",
      heading: "Fixture", headingHighlighted: null, path: ["Fixture"], documentSlug: "d", documentTitle: "D", documentCorpus,
      sourceUrl: "/fixture-source/x", sourceAnchor: null, rank: 0.83, sectionRank: 0.71, chunkRank: 0.4,
      sectionContent: "Fixture text.",
      matchSignals: { exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false, headingPhraseMatch: false, bodyPhraseMatch: false },
    }],
  } as SearchResponse;
}
function listProps() {
  return {
    error: null, hasSearched: true, isLoading: false, isLoadingMore: false, summaryText: "1 of 1 results", focusKey: null,
    citationNavigationSerial: 0, submittedQuery: "x", submittedCorpus: "", onLoadMore: () => {},
  };
}

test("visible text item 14: the search panel heading is Source text and rank scores are hidden", async () => {
  const { ResultsList } = await import("../components/open-order/ResultsList");
  const html = renderToStaticMarkup(createElement(ResultsList, { ...listProps(), response: response("standing_orders") }));
  assert.ok(html.includes(">Source text</h2>"));
  assert.equal(html.includes("Search drawer"), false);
  assert.equal(/Rank 0\.83|section 0\.71|chunk 0\.40|Ranked match/.test(html), false);
});

test("visible text item 15 REJECTED: no disclaimer under the status", async () => {
  assert.equal(src("lib/open-order/status-line.ts").includes(DISCLAIMER), false);
  assert.equal(src("components/open-order/AnswerStatusLine.tsx").includes("AI can be wrong"), false);
  assert.equal(src("components/open-order/AssistantPanel.tsx").includes("AI can be wrong"), false);
  for (const status of ["supported", "partial", "not_verified"] as const) {
    assert.equal((await statusHtml(buildStatusLine({ editionFacts: EF, displayStatus: status }))).includes("AI can be wrong"), false);
  }
  const html = await panel({ answerText: FALLBACK_NOTICE, statusLine: buildStatusLine({ editionFacts: EF, displayStatus: "not_verified" }) });
  assert.equal(html.includes("AI can be wrong"), false);
});

test("visible text item 16: the tab title stays open/order; only the apostrophe changes", () => {
  const layout = src("app/layout.tsx");
  assert.ok(layout.includes("title: 'open/order \u00b7 Procedural navigator for the NZ House of Representatives',"));
  assert.equal(layout.includes("Open Order \u00b7 Procedural navigator"), false);
  assert.equal(src("lib/open-order/format.ts").includes("return \"Speakers' Rulings\";"), false);
});
