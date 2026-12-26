// components/open-order/AssistantPanel.tsx
"use client";

import { useRef } from "react";
import styles from "./openOrder.module.css";
import { emissionLabel } from "../../lib/citations/emission-label";
import {
  buildCanonicalCitationHref,
  copyText,
  corpusLabel,
} from "../../lib/open-order/format";
import { AnswerStatusLine } from "./AnswerStatusLine";
import { withheldNotices } from "../../lib/open-order/answer-gate";
import { copyAnswerOnly } from "../../lib/open-order/copy-answer";
import { COPY_ANSWER_LABEL } from "../../lib/open-order/corrections-wording";
import { AuthorityCiteLink, AuthorityCorpusChip, UnconfirmedCardMarker } from "./AuthorityCiteLink";
import { renderLinkedAnswer } from "./LinkedAnswer";
import {
  CARD_DIAGNOSTICS_NOT_AUTHORITIES,
  CARD_OUTSIDE_CORPUS,
  CARD_WITHHELD_DIAGNOSTICS_TITLE,
  CARD_WITHHELD_NEXT_STEP,
  askedSourceOutsideHeldCorpus,
  checkOutcome,
  checkOutcomeSentence,
  dropLoneListMarker,
} from "../../lib/open-order/card-layout";
import {
  ANSWER_DEADLINE_MESSAGE,
  HELD_NOT_SERVED_CASE_LINE,
  HELD_NOT_SERVED_NEXT_STEP,
  LABEL_ASK_AGAIN,
  LABEL_ASK_STANDING_ORDERS_INSTEAD,
  LABEL_OFFICIAL_SPEAKERS_RULINGS,
  LABEL_OFFICIAL_STANDING_ORDERS,
  LABEL_SEARCH_OPEN_ORDER,
  LABEL_WHAT_OPEN_ORDER_HOLDS,
  NOT_HELD_NEXT_STEP,
  SOURCES_PAGE_OFFICIAL_HREFS,
  UNFINISHED_NEXT_STEP,
  heldOfficialHrefs,
  notHeldCaseLine,
  notHeldOfficialHref,
  notHeldOfficialLabel,
  returnToQuestionBox,
  withheldCardDecision,
} from "../../lib/open-order/withheld-card";
import {
  SOURCES_ONLY_HEADING,
  SR_SOURCE_CAVEAT,
  TRACE_PANEL_HINT,
  TRACE_PANEL_SUMMARY,
  WORKING_BUTTON_LABEL,
  splitLeadNotices,
} from "../../lib/open-order/status-line";
import type {
  ThemeMode,
  UseOpenOrderAssistantReturn,
} from "../../lib/open-order/types";

type AssistantPanelProps = {
  assistant: UseOpenOrderAssistantReturn;
  corpus: string;
  currentSearchQuery: string;
  /** The server's card-layout decision. The client does not read the selector itself. */
  cardLayout?: boolean;
  /** The server's withheld-card decision. The client does not read the selector itself. */
  withheldCard?: boolean;
  /** Opens Open Order's own search. The question is not rewritten and no provision is preselected. */
  onOpenSearch?: (question: string) => void;
};

function LeadNoticeBox({ notices }: { notices: string[] }) {
  return (
    <div className={styles.aiAnswerNoticeBox} data-notice-box="">
      <svg className={styles.aiAnswerNoticeIcon} viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
        <path d="M12 3 2 21h20L12 3Z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
        <path d="M12 10v5M12 18v.01" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
      <div>
        {notices.map((notice) => (
          <p key={notice} className={styles.aiAnswerNoticeText}>{notice}</p>
        ))}
      </div>
    </div>
  );
}

export function AssistantPanel({
  assistant,
  corpus,
  currentSearchQuery,
  cardLayout = false,
  withheldCard = false,
  onOpenSearch,
}: AssistantPanelProps) {
  const questionRef = useRef<HTMLTextAreaElement>(null);
  const answerParts = splitLeadNotices(assistant.answerText);
  const answerBody = cardLayout ? dropLoneListMarker(answerParts.body) : answerParts.body;
  // The answer body and its citations are shown only once the done event says the answer was served.
  // A withheld answer shows its lead notice and nothing else, so no citation reaches the reader.
  const aiAnswerNodes = assistant.answerGate === "served" && assistant.answerText.trim()
    ? renderLinkedAnswer(answerBody, assistant.authorities)
    : null;
  const withheldNoticeList = assistant.answerGate === "withheld" ? withheldNotices(assistant.answerText) : [];
  // Diagnostics that can carry the answer or candidate labels (the debug snapshot copy, the trace panel
  // candidate labels and authority count) are shown only for a served answer.
  const showAnswerDiagnostics = assistant.answerGate === "served";
  const sourcesOnly = assistant.statusLine?.status === "not_verified";

  const hasAiTrace = Boolean(
    assistant.plan ||
    assistant.diagnostics.retrievals.length > 0 ||
    assistant.diagnostics.inferredConcepts.length > 0 ||
    assistant.diagnostics.expandedQueries.length > 0 ||
    assistant.diagnostics.finalAuthoritySelection.length > 0 ||
    assistant.diagnostics.latencyMs !== null,
  );

  // Progress is accumulated per request in the stream hook, not re-derived
  // from mutable stage labels during rendering.
  const displayedProgressValue = assistant.progressValue;
  const resultShown = !assistant.isLoading && (assistant.answerGate === "served" || assistant.answerGate === "withheld");
  const showProgress = (assistant.isLoading || assistant.stageLabel) && !assistant.error && !(cardLayout && resultShown);
  const layoutWithheld = cardLayout && !withheldCard && assistant.answerGate === "withheld";
  const withheldDiagnostics = layoutWithheld;
  // The case follows the question that was submitted. Later edits to the question box do not change it.
  const withheldCase = withheldCard && assistant.answerGate === "withheld"
    ? withheldCardDecision(assistant.diagnostics.question)
    : null;
  const unfinished = withheldCard && assistant.error === ANSWER_DEADLINE_MESSAGE;
  const officialLinks = heldOfficialHrefs(SOURCES_PAGE_OFFICIAL_HREFS);
  const returnToQuestion = () => returnToQuestionBox(questionRef.current);
  const openSearch = () => onOpenSearch?.(assistant.question);
  const traceSummary = withheldDiagnostics ? CARD_WITHHELD_DIAGNOSTICS_TITLE : TRACE_PANEL_SUMMARY;
  const showRankedDiagnostics = cardLayout && showAnswerDiagnostics && assistant.diagnostics.retrievals.some((retrieval) => retrieval.topResults.length > 0);

  return (
    <div className={styles.panel}>
      <div className={styles.aiPanelHeader}>
        <div>
          <div className={styles.aiKicker}>Procedural Assistant</div>
          <h2 className={styles.aiTitle}>
            Ask what is going on, or what your options are
          </h2>
        </div>
      </div>

      <div className={styles.aiControls}>
        <textarea
          ref={questionRef}
          className={styles.aiTextarea}
          value={assistant.question}
          onChange={(event) => assistant.setQuestion(event.target.value)}
          placeholder="Example: A member has just raised a point of order saying the speech is irrelevant. What is that all about, and what are the options for the Chair and the member speaking?"
          aria-label="Ask the procedural assistant"
          rows={5}
        />

        <div className={styles.aiActions}>
          <button
            type="button"
            className={styles.primaryButton}
            onClick={() => void assistant.ask(corpus || null)}
            disabled={assistant.isLoading || !assistant.question.trim()}
          >
            {assistant.isLoading ? WORKING_BUTTON_LABEL : "Ask Assistant"}
          </button>

          {showAnswerDiagnostics && !cardLayout ? (
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => {
                void copyText(assistant.debugSnapshot).then((ok) => {
                  if (ok) assistant.setCopiedToken("ai-debug-snapshot");
                });
              }}
              disabled={assistant.isLoading || !assistant.hasDebugSnapshot}
            >
              {assistant.copiedToken === "ai-debug-snapshot"
                ? "Debug copied"
                : "Copy debug snapshot (includes question and answer)"}
            </button>
          ) : null}
        </div>
      </div>

      {showProgress ? (
        <div className={styles.aiProgressCard} aria-live="polite">
          <div className={styles.aiProgressMeta}>
            <span className={styles.aiProgressLabel}>Processing</span>
            <span className={styles.aiProgressValue}>
              {Math.round(displayedProgressValue)}%
            </span>
          </div>
          <div className={styles.aiProgressTrack} aria-hidden="true">
            <div
              className={`${styles.aiProgressBar} ${
                assistant.isLoading ? styles.aiProgressBarActive : ""
              }`}
              style={{ width: `${displayedProgressValue}%` }}
            />
          </div>
          {assistant.stageLabel ? (
            <div className={styles.aiStageSubtle}>{assistant.stageLabel}</div>
          ) : null}
        </div>
      ) : null}

      {assistant.error ? (
        <div className={styles.error}>
          {assistant.error}
          {unfinished ? (
            <>
              <p>{UNFINISHED_NEXT_STEP}</p>
              <div className={styles.aiActions}>
                <button type="button" className={styles.linkActionButton} onClick={openSearch}>{LABEL_SEARCH_OPEN_ORDER}</button>
                <button type="button" className={styles.linkActionButton} onClick={returnToQuestion}>{LABEL_ASK_AGAIN}</button>
              </div>
            </>
          ) : null}
        </div>
      ) : null}

      {aiAnswerNodes ? (
        <div className={styles.aiAnswerCard}>
          <div className={styles.aiAnswerLabel}>{sourcesOnly ? SOURCES_ONLY_HEADING : "Answer"}</div>
          {answerParts.notices.length > 0 ? <LeadNoticeBox notices={answerParts.notices} /> : null}
          {assistant.isLoading ? null : <AnswerStatusLine line={assistant.statusLine} />}
          <div className={styles.aiAnswerBody}>{aiAnswerNodes}</div>
          <div className={styles.aiActions}>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => {
                void copyAnswerOnly(assistant.answerText);
              }}
              disabled={assistant.isLoading}
            >
              {COPY_ANSWER_LABEL}
            </button>
          </div>
        </div>
      ) : null}

      {withheldNoticeList.length > 0 ? (
        <div className={styles.aiAnswerCard} data-answer-withheld="" data-withheld-route={withheldCase?.route}>
          <LeadNoticeBox notices={withheldNoticeList} />
          {withheldCase ? (
            <>
              <p>{withheldCase.route === "not_held" && withheldCase.namedSource ? notHeldCaseLine(withheldCase.namedSource) : HELD_NOT_SERVED_CASE_LINE}</p>
              <p>{withheldCase.route === "not_held" ? NOT_HELD_NEXT_STEP : HELD_NOT_SERVED_NEXT_STEP}</p>
              <div className={styles.aiActions}>
                {withheldCase.route === "not_held" && withheldCase.namedSource ? (
                  <>
                    {notHeldOfficialHref(withheldCase.namedSource) ? (
                      <a className={styles.linkAction} href={notHeldOfficialHref(withheldCase.namedSource) ?? undefined}>{notHeldOfficialLabel(withheldCase.namedSource)}</a>
                    ) : null}
                    <a className={styles.linkAction} href="/sources">{LABEL_WHAT_OPEN_ORDER_HOLDS}</a>
                    <button type="button" className={styles.linkActionButton} onClick={returnToQuestion}>{LABEL_ASK_STANDING_ORDERS_INSTEAD}</button>
                  </>
                ) : (
                  <>
                    <button type="button" className={styles.linkActionButton} onClick={openSearch}>{LABEL_SEARCH_OPEN_ORDER}</button>
                    {officialLinks.standingOrders ? <a className={styles.linkAction} href={officialLinks.standingOrders}>{LABEL_OFFICIAL_STANDING_ORDERS}</a> : null}
                    {officialLinks.speakersRulings ? <a className={styles.linkAction} href={officialLinks.speakersRulings}>{LABEL_OFFICIAL_SPEAKERS_RULINGS}</a> : null}
                    <button type="button" className={styles.linkActionButton} onClick={returnToQuestion}>{LABEL_ASK_AGAIN}</button>
                  </>
                )}
              </div>
            </>
          ) : null}
          {assistant.isLoading ? null : (
            <AnswerStatusLine
              line={assistant.statusLine}
              withheld
              explanation={layoutWithheld ? checkOutcomeSentence(checkOutcome(assistant.diagnostics.terminalValidation?.fallbackReason)) : undefined}
            />
          )}
          {layoutWithheld ? <p>{CARD_WITHHELD_NEXT_STEP}</p> : null}
          {layoutWithheld && askedSourceOutsideHeldCorpus(assistant.question) ? <p>{CARD_OUTSIDE_CORPUS}</p> : null}
        </div>
      ) : null}

      {assistant.answerGate === "served" && assistant.authorities.length > 0 ? (
        <div className={`${styles.aiAuthorities} ${styles.aiAuthoritiesUnderAnswer}`}>
          <div className={styles.aiAuthoritiesLabel}>
            Authorities used
          </div>
          <div className={styles.aiAuthoritiesList}>
            {assistant.authorities.map((authority) => {
              const canonicalHref =
                authority.canonicalHref ??
                buildCanonicalCitationHref(
                  authority.citationLabel,
                  authority.documentCorpus,
                  authority.sectionKey,
                );

              return (
                <div
                  key={`${authority.documentCorpus}:${authority.sectionId}:${authority.citationLabel}`}
                  className={styles.aiAuthorityCard}
                >
                  <AuthorityCorpusChip documentCorpus={authority.documentCorpus} />

                  <div className={styles.aiAuthorityContent}>
                    <div className={styles.aiAuthorityCitationRow}>
                      <AuthorityCiteLink
                        className={styles.aiAuthorityCitation}
                        href={canonicalHref}
                      >
                        {emissionLabel(authority.citationLabel)}
                      </AuthorityCiteLink>
                      {authority.heading ? (
                        <span className={styles.aiAuthorityHeading}>
                          {authority.heading}
                        </span>
                      ) : null}
                      {authority.unconfirmed ? <UnconfirmedCardMarker /> : null}
                    </div>

                    <div className={styles.aiAuthorityPath}>
                      {authority.path.join(" › ")}
                    </div>
                  </div>

                  <div className={styles.aiAuthorityActions}>
                    {authority.sourceHref ? (
                      <a
                        className={styles.linkAction}
                        href={authority.sourceHref}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Source
                      </a>
                    ) : null}
                    {authority.sourceHref && authority.documentCorpus === "speakers_rulings" ? (
                      <span className={styles.sourceCaveat}>{SR_SOURCE_CAVEAT}</span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {hasAiTrace ? (
        <details className={styles.aiTrace}>
          <summary className={styles.aiTraceSummary}>
            <span>{traceSummary}</span>
            {withheldDiagnostics ? null : (
              <span className={styles.aiTraceHint}>
                {TRACE_PANEL_HINT}
              </span>
            )}
          </summary>

          <div className={styles.aiTraceBody}>
            {assistant.plan ? (
              <div className={styles.aiPlan}>
                <div className={styles.aiPlanLabel}>Retrieval plan</div>
                <div className={styles.aiPlanMeta}>
                  <span>Intent: {assistant.plan.intent}</span>
                  <span>
                    Corpus:{" "}
                    {assistant.plan.preferredCorpus
                      ? corpusLabel(assistant.plan.preferredCorpus)
                      : "Auto"}
                  </span>
                </div>
                <div className={styles.aiPlanMeta}>
                  <span>Queries: {assistant.plan.searchQueries.length}</span>
                </div>
              </div>
            ) : null}

            {assistant.diagnostics.retrievals.length > 0 ? (
              <div className={styles.aiPlan}>
                <div className={styles.aiPlanLabel}>Retrieval diagnostics</div>

                <div className={styles.aiPlanMeta}>
                  <span>
                    Effective corpus:{" "}
                    {assistant.diagnostics.effectiveCorpus
                      ? corpusLabel(assistant.diagnostics.effectiveCorpus)
                      : "Auto"}
                  </span>
                  <span>
                    Concepts: {assistant.diagnostics.inferredConcepts.length}
                  </span>
                  <span>
                    Expanded queries:{" "}
                    {assistant.diagnostics.expandedQueryCount ?? assistant.diagnostics.expandedQueries.length}
                  </span>
                  {showAnswerDiagnostics ? (
                    <span>
                      Final authorities:{" "}
                      {assistant.authorities.length}
                    </span>
                  ) : null}
                  <span>
                    Latency:{" "}
                    {assistant.diagnostics.latencyMs !== null
                      ? `${assistant.diagnostics.latencyMs} ms`
                      : "Pending"}
                  </span>
                </div>

                {assistant.diagnostics.inferredConcepts.length > 0 ? (
                  <div className={styles.aiPlanQueries}>
                    {assistant.diagnostics.inferredConcepts.map((item) => (
                      <span
                        key={`concept-${item}`}
                        className={styles.aiPlanChip}
                      >
                        concept: {item}
                      </span>
                    ))}
                  </div>
                ) : null}

                {showRankedDiagnostics ? <p>{CARD_DIAGNOSTICS_NOT_AUTHORITIES}</p> : null}

                <div className={cardLayout ? styles.aiDiagnosticList : styles.aiAuthoritiesList}>
                  {assistant.diagnostics.retrievals.map(
                    (retrieval, retrievalIndex) => {
                      const row = retrieval.matchedRow || retrieval.resultCount > 0 ? "matched a row" : "no row";
                      const count = `${retrieval.resultCount} result${retrieval.resultCount === 1 ? "" : "s"} · corpus ${
                        retrieval.corpus ? corpusLabel(retrieval.corpus) : "Auto"
                      }`;
                      const ranks = showAnswerDiagnostics && retrieval.topResults.length > 0
                        ? retrieval.topResults
                          .map((result) => [result.citationLabel, result.heading ?? null, `rank ${result.rank.toFixed(2)}`].filter(Boolean).join(" · "))
                          .join(" | ")
                        : "";
                      if (cardLayout) {
                        return (
                          <div key={`retrieval-${retrievalIndex}`} className={styles.aiDiagnosticRow}>
                            <div>{`Query ${retrievalIndex + 1} ${row}`}</div>
                            <div>{count}</div>
                            {ranks ? <div>{ranks}</div> : null}
                          </div>
                        );
                      }
                      return (
                      <div
                        key={`retrieval-${retrievalIndex}`}
                        className={styles.aiAuthorityCard}
                      >
                        <div className={styles.aiAuthorityContent}>
                          <div className={styles.aiAuthorityCitationRow}>
                            <span className={styles.aiAuthorityCitation}>
                              Query {retrievalIndex + 1}
                            </span>
                            <span className={styles.aiAuthorityHeading}>
                              {row}
                            </span>
                          </div>

                          <div className={styles.aiAuthorityPath}>
                            {count}
                          </div>

                          {ranks ? (
                            <div
                              className={styles.aiAuthorityPath}
                              style={{ marginTop: 8 }}
                            >
                              {ranks}
                            </div>
                          ) : null}
                        </div>
                      </div>
                      );
                    },
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </details>
      ) : null}
    </div>
  );
}
