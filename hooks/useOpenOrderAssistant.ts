// hooks/useOpenOrderAssistant.ts
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { answerGateFromDone, type AnswerGate } from "../lib/open-order/answer-gate";
import { presentCitedPart3Answer } from "../lib/open-order/served-part3-display";
import { buildCanonicalCitationHref, formatAiDebugSnapshot, getAiProgressValue } from "../lib/open-order/format";
import {
  ANSWER_ERROR_MESSAGE,
  PROGRESS_MESSAGES,
  progressMessage,
  statusLineFromEvents,
  type StatusLine,
} from "../lib/open-order/status-line";
import {
  EMPTY_AI_DIAGNOSTICS,
  type AiAuthority,
  type AiDiagnostics,
  type AiDiagnosticsPayload,
  type AiPlan,
  type AiPipelineTrace,
} from "../lib/open-order/types";

export function useOpenOrderAssistant() {
  const [question, setQuestion] = useState("");
  const [stageLabel, setStageLabel] = useState<string | null>(null);
  const [plan, setPlan] = useState<AiPlan | null>(null);
  const [authorities, setAuthorities] = useState<AiAuthority[]>([]);
  const [answerText, setAnswerText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [progressValue, setProgressValue] = useState(0);
  const activeRequest = useRef(0);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<AiDiagnostics>(EMPTY_AI_DIAGNOSTICS);
  const [statusLine, setStatusLine] = useState<StatusLine | null>(null);
  // Nothing from the answer stream is shown until its done event says whether the answer was withheld.
  const [answerGate, setAnswerGate] = useState<AnswerGate>("pending");

  useEffect(() => {
    if (!copiedToken) return;
    const timeout = window.setTimeout(() => setCopiedToken(null), 1600);
    return () => window.clearTimeout(timeout);
  }, [copiedToken]);

  async function ask(requestedCorpus: string | null) {
    const trimmed = question.trim();
    if (!trimmed) return;
    const requestId = ++activeRequest.current;

    setProgressValue(8);
    setError(null);
    setStageLabel(PROGRESS_MESSAGES.reading);
    setPlan(null);
    setAuthorities([]);
    setAnswerText("");
    setStatusLine(null);
    setAnswerGate("pending");
    setIsLoading(true);

    setDiagnostics({
      ...EMPTY_AI_DIAGNOSTICS,
      question: trimmed,
      requestedCorpus: requestedCorpus || null,
      stageLabel: "Starting AI analysis",
      startedAt: new Date().toISOString(),
    });

    try {
      const res = await fetch("/api/ai/answer", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          question: trimmed,
          corpus: requestedCorpus || null,
        }),
      });

      if (!res.ok || !res.body) {
        setError(ANSWER_ERROR_MESSAGE);
        setIsLoading(false);
        setDiagnostics((current) => ({
          ...current,
          error: "AI request failed.",
          stageLabel: null,
        }));
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let terminalSeen = false;

      while (true) {
        const { value, done } = await reader.read();
        if (requestId !== activeRequest.current) {
          await reader.cancel();
          return;
        }
        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";

        for (const rawEvent of events) {
          const lines = rawEvent.split("\n");
          let eventName = "message";
          const dataLines: string[] = [];

          for (const line of lines) {
            if (line.startsWith("event:")) {
              eventName = line.slice("event:".length).trim();
            } else if (line.startsWith("data:")) {
              dataLines.push(line.slice("data:".length).trim());
            }
          }

          if (dataLines.length === 0) continue;

          const rawData = dataLines.join("\n");
          let data: unknown;

          try {
            data = JSON.parse(rawData);
          } catch {
            continue;
          }

          if (eventName === "stage") {
            const payload = data as { key?: string; label?: string };
            if (payload.label) {
              if (typeof payload.key === "string") {
                const target = getAiProgressValue(payload.key);
                setProgressValue((current) => Math.max(current, target));
              }
              setStageLabel((current) => progressMessage(payload.key, payload.label) ?? current);
              setDiagnostics((current) => ({
                ...current,
                stageLabel: payload.label ?? current.stageLabel,
              }));
            }
          } else if (eventName === "authorities") {
            const payload = data as { authorities?: AiAuthority[] };
            const nextAuthorities =
              (payload.authorities ?? []).map((authority) => ({
                ...authority,
                canonicalHref: buildCanonicalCitationHref(
                  authority.citationLabel,
                  authority.documentCorpus,
                  authority.sectionKey,
                ),
              })) ?? [];

            setAuthorities(nextAuthorities);
            setDiagnostics((current) => ({
              ...current,
              authorities: nextAuthorities,
            }));
          } else if (eventName === "diagnostics") {
            const payload = data as AiDiagnosticsPayload;
            setDiagnostics((current) => ({
              ...current,
              effectiveCorpus:
                typeof payload.effectiveCorpus === "string" ||
                payload.effectiveCorpus === null
                  ? payload.effectiveCorpus
                  : current.effectiveCorpus,
              inferredConcepts:
                payload.inferredConcepts ?? current.inferredConcepts,
              expandedQueries:
                payload.expandedQueries ?? current.expandedQueries,
              blueprintSlots:
                payload.blueprintSlots ?? current.blueprintSlots,
              requiredSlots:
                payload.requiredSlots ?? current.requiredSlots,
              optionalSlots:
                payload.optionalSlots ?? current.optionalSlots,
              satisfiedSlots:
                payload.satisfiedSlots ?? current.satisfiedSlots,
              missingRequiredSlots:
                payload.missingRequiredSlots ?? current.missingRequiredSlots,
              blueprintSatisfied:
                typeof payload.blueprintSatisfied === "boolean"
                  ? payload.blueprintSatisfied
                  : current.blueprintSatisfied,
              selectedSlotMatches:
                payload.selectedSlotMatches ?? current.selectedSlotMatches,
              retrievals: payload.retrievals ?? current.retrievals,
              finalAuthoritySelection:
                payload.finalAuthoritySelection ??
                current.finalAuthoritySelection,
              selectorSummary: payload.selectorSummary ?? current.selectorSummary,
            }));
          } else if (eventName === "answer_delta") {
            const payload = data as { text?: string };
            if (payload.text) {
              setAnswerText((current) => current + payload.text);
              setDiagnostics((current) => ({
                ...current,
                answerText: current.answerText + payload.text,
              }));
            }
          } else if (eventName === "done") {
            terminalSeen = true;
            const payload = data as {
              answerText?: string;
              authorities?: AiAuthority[];
              corpus?: string | null;
              latencyMs?: number;
              degraded?: boolean;
              fallbackReason?: string;
              fallbackCode?: string;
              degradedReasons?: unknown;
              rewriteNote?: string | null;
              pruneNote?: string | null;
              claimValidationNote?: string | null;
              invalidCitations?: string[];
              trace?: AiPipelineTrace;
            };

            const finalAuthorities =
              (payload.authorities ?? authorities).map((authority) => ({
                ...authority,
                canonicalHref: buildCanonicalCitationHref(
                  authority.citationLabel,
                  authority.documentCorpus,
                  authority.sectionKey,
                ),
              })) ?? [];

            const rawAnswer = typeof payload.answerText === "string" ? payload.answerText : "";
            const answerState = typeof (payload as { answerState?: unknown }).answerState === "string"
              ? (payload as { answerState: string }).answerState
              : "";
            const nextStatus = statusLineFromEvents([{ event: "done", data }]);
            const citedPart3 = (answerState === "supported" || answerState === "partial")
              && rawAnswer.length > 0
              && !/^bottom line:/im.test(rawAnswer);
            const presented = citedPart3
              ? presentCitedPart3Answer({
                answerText: rawAnswer,
                answerState,
                authorityCount: finalAuthorities.length,
                statusLine: nextStatus,
              })
              : null;
            if (typeof payload.answerText === "string") {
              setAnswerText(presented ? presented.answerText : payload.answerText);
            }

            setAuthorities(finalAuthorities);
            setStageLabel(PROGRESS_MESSAGES.done);
            setProgressValue(100);
            setIsLoading(false);
            setStatusLine(presented?.statusLine ?? nextStatus);
            setAnswerGate(answerGateFromDone(data));
            setDiagnostics((current) => ({
              ...current,
              effectiveCorpus:
                typeof payload.corpus === "string" || payload.corpus === null
                  ? payload.corpus
                  : current.effectiveCorpus,
              latencyMs:
                typeof payload.latencyMs === "number"
                  ? payload.latencyMs
                  : current.latencyMs,
              authorities: finalAuthorities,
              answerText:
                presented ? presented.answerText
                  : typeof payload.answerText === "string"
                    ? payload.answerText
                    : current.answerText,
              statusLine: presented?.statusLine ?? nextStatus,
              stageLabel: "Complete",
              pipelineTrace: payload.trace ?? current.pipelineTrace,
              terminalValidation: {
                degraded: payload.degraded === true,
                // A withheld done event sends no fallbackReason; its fallbackCode holds the same code.
                fallbackReason: payload.fallbackReason
                  ?? (typeof payload.fallbackCode === "string" && payload.fallbackCode !== "none" ? payload.fallbackCode : null),
                degradedReasons: Array.isArray(payload.degradedReasons)
                  ? payload.degradedReasons.filter((item): item is string => typeof item === "string" && /^[a-z0-9_:-]{1,60}$/.test(item)).slice(0, 8)
                  : [],
                rewriteNote: payload.rewriteNote ?? null,
                pruneNote: payload.pruneNote ?? null,
                claimValidationNote: payload.claimValidationNote ?? null,
                invalidCitations: payload.invalidCitations ?? [],
              },
            }));
          } else if (eventName === "error") {
            terminalSeen = true;
            const payload = data as { message?: string; trace?: AiPipelineTrace; kind?: string; retryable?: boolean };
            const message = payload.message ?? "AI request failed.";
            setError(payload.message ?? ANSWER_ERROR_MESSAGE);
            setStageLabel(null);
            setIsLoading(false);
            setDiagnostics((current) => ({
              ...current,
              error: message,
              stageLabel: null,
              pipelineTrace: payload.trace ?? current.pipelineTrace,
              errorKind: payload.kind ?? null,
              errorRetryable: typeof payload.retryable === "boolean" ? payload.retryable : null,
            }));
          }
        }
      }
      if (!terminalSeen && requestId === activeRequest.current) {
        const message = "AI stream ended before completion.";
        setError(ANSWER_ERROR_MESSAGE);
        setStageLabel(null);
        setIsLoading(false);
        setDiagnostics((current) => ({ ...current, error: message, stageLabel: null }));
      }
    } catch {
      if (requestId !== activeRequest.current) return;
      setError(ANSWER_ERROR_MESSAGE);
      setStageLabel(null);
      setIsLoading(false);
      setDiagnostics((current) => ({
        ...current,
        error: "AI request failed.",
        stageLabel: null,
      }));
    }
  }

  const debugSnapshot = useMemo(
    () => formatAiDebugSnapshot(diagnostics),
    [diagnostics],
  );

  const hasDebugSnapshot = useMemo(() => {
    return Boolean(
      diagnostics.question ||
        diagnostics.plan ||
        diagnostics.answerText ||
        diagnostics.authorities.length > 0 ||
        diagnostics.inferredConcepts.length > 0 ||
        diagnostics.expandedQueries.length > 0 ||
        diagnostics.retrievals.length > 0 ||
        diagnostics.finalAuthoritySelection.length > 0 ||
        diagnostics.error,
    );
  }, [diagnostics]);

  return {
    question,
    setQuestion,
    stageLabel,
    plan,
    authorities,
    answerText,
    error,
    isLoading,
    progressValue,
    diagnostics,
    copiedToken,
    setCopiedToken,
    debugSnapshot,
    hasDebugSnapshot,
    ask,
    statusLine,
    answerGate,
  };
}