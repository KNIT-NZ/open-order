// Synthetic fixtures for the withheld-answer render tests. Labels SO 990+ and SR 990+ only. Mocks only.
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  FALLBACK_NOTICE,
  OUTAGE_DRAFT_MARKER,
  OUTAGE_NOTICE_SECTION,
  WITHHELD_BODY_LEAD,
  buildStatusLine,
  type EditionFacts,
} from "../lib/open-order/status-line";
import {
  EMPTY_AI_DIAGNOSTICS,
  type AiAuthority,
  type AiDiagnostics,
  type AiPlan,
  type UseOpenOrderAssistantReturn,
} from "../lib/open-order/types";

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

export const EF: EditionFacts = { ok: true, edition: "2026", inForce: "2 Oct 2026", asAt: "29 Nov 2026", corpusId: "9f0e9d0c" };
export const SUPPORTED = buildStatusLine({ editionFacts: EF, displayStatus: "supported" });
export const NOT_VERIFIED = buildStatusLine({ editionFacts: EF, displayStatus: "not_verified" });

export const SO_990: AiAuthority = {
  sectionId: "sec-so-990", sectionKey: "so-990", citationLabel: "SO 990", heading: "Synthetic heading", path: ["Synthetic"],
  documentSlug: "standing-orders", documentTitle: "Standing Orders", documentCorpus: "standing_orders",
  sourceUrl: "/fixture-source/so-990", sourceAnchor: null, sourceHref: "/fixture-source/so-990", rank: 1,
  unconfirmed: false,
};
export const SR_990: AiAuthority = {
  ...SO_990, sectionId: "sec-sr-990-1", sectionKey: "sr-990-1", citationLabel: "990/1", documentSlug: "speakers-rulings",
  documentTitle: "Speakers Rulings", documentCorpus: "speakers_rulings", sourceUrl: "/fixture-source/sr-990",
  sourceHref: "/fixture-source/sr-990",
};

/** A withheld fallback as the route builds it: lead notice, then a body that cites. */
export const WITHHELD_TEXT = [
  FALLBACK_NOTICE,
  "",
  "Bottom line:",
  `${WITHHELD_BODY_LEAD} [SO 990] [SR 990/1].`,
  "",
  "Best authorities to inspect or cite:",
  "- [SO 990] Synthetic heading",
  "- [SR 990/1] Synthetic heading",
].join("\n");

/** A served answer that cites both corpora. */
export const SERVED_TEXT = [
  "Bottom line:",
  "The sitting may be suspended [SO 990].",
  "",
  "What this means:",
  "A ruling applies to the suspension [SR 990/1].",
].join("\n");

/** A served draft after an adjudication outage: lead notice and marker, then the draft. */
export const SERVED_OUTAGE_DRAFT_TEXT = [OUTAGE_NOTICE_SECTION, OUTAGE_DRAFT_MARKER, SERVED_TEXT].join("\n\n");

export function assistant(over: Partial<UseOpenOrderAssistantReturn>): UseOpenOrderAssistantReturn {
  return {
    question: "q", setQuestion: () => {}, stageLabel: null, plan: null, authorities: [], answerText: "",
    error: null, isLoading: false, progressValue: 0, diagnostics: EMPTY_AI_DIAGNOSTICS, copiedToken: null,
    setCopiedToken: () => {}, debugSnapshot: "", hasDebugSnapshot: false, ask: async () => {}, statusLine: null,
    answerGate: "pending",
    ...over,
  } as UseOpenOrderAssistantReturn;
}

export async function panel(over: Partial<UseOpenOrderAssistantReturn> & {
  cardLayout?: boolean;
  withheldCard?: boolean;
  onOpenSearch?: (question: string) => void;
}): Promise<string> {
  const { cardLayout, withheldCard = false, onOpenSearch, ...rest } = over;
  const { AssistantPanel } = await import("../components/open-order/AssistantPanel");
  const decided = cardLayout ?? process.env.OPEN_ORDER_CARD_LAYOUT === "1";
  return renderToStaticMarkup(createElement(AssistantPanel, {
    assistant: assistant(rest),
    corpus: "",
    currentSearchQuery: "",
    cardLayout: decided,
    withheldCard,
    onOpenSearch,
  }));
}

/** Trace panel state with retrieval candidates that carry labels, as the diagnostics event sends them. */
export const DIAGNOSTICS_WITH_TRACE = {
  ...EMPTY_AI_DIAGNOSTICS,
  effectiveCorpus: null,
  inferredConcepts: ["synthetic_suspension"],
  latencyMs: 1234,
  retrievals: [{
    query: "synthetic suspension", corpus: "standing_orders", resultCount: 2, matchedRow: true,
    topResults: [
      { citationLabel: "SO 998", heading: "Synthetic candidate 998", rank: 0.91 },
      { citationLabel: "SO 999", heading: "Synthetic candidate 999", rank: 0.42 },
    ],
  }],
} as unknown as AiDiagnostics;

export const SYNTHETIC_PLAN = {
  intent: "admissibility", preferredCorpus: null, searchQueries: ["synthetic suspension"], notes: "synthetic",
} as AiPlan;

/** Debug and trace state for a finished request: snapshot available, trace present. */
export const WITH_DIAGNOSTICS: Partial<UseOpenOrderAssistantReturn> = {
  diagnostics: DIAGNOSTICS_WITH_TRACE, plan: SYNTHETIC_PLAN, hasDebugSnapshot: true,
  debugSnapshot: "synthetic snapshot [SO 990] [SO 998]",
};

/** The served rows whose render output is pinned to its value before the withheld-answer change. */
export const SERVED_PIN_CASES: Record<string, Partial<UseOpenOrderAssistantReturn>> = {
  supported: { answerGate: "served", answerText: SERVED_TEXT, authorities: [SO_990, SR_990], statusLine: SUPPORTED },
  outageDraft: { answerGate: "served", answerText: SERVED_OUTAGE_DRAFT_TEXT, authorities: [SO_990, SR_990], statusLine: NOT_VERIFIED },
  withDiagnostics: { answerGate: "served", answerText: SERVED_TEXT, authorities: [SO_990, SR_990], statusLine: SUPPORTED, ...WITH_DIAGNOSTICS },
  debugCopied: {
    answerGate: "served", answerText: SERVED_TEXT, authorities: [SO_990], statusLine: SUPPORTED, ...WITH_DIAGNOSTICS,
    copiedToken: "ai-debug-snapshot",
  },
};
