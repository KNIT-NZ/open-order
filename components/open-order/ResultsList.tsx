"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import styles from "./openOrder.module.css";
import { emissionLabel } from "../../lib/citations/emission-label";
import {
  buildCanonicalCitationHref,
  buildFormattedSectionHtml,
  buildSourceHref,
  copyText,
  corpusLabel,
  escapeHtml,
  resultReason,
} from "../../lib/open-order/format";
import {
  drawerHiddenProps,
  isDrawerCloseKey,
  moveFocusIntoDrawer,
  returnFocusFromDrawer,
  shouldMoveDrawerFocus,
} from "../../lib/open-order/drawer-focus";
import { sourceLinkTitle } from "../../lib/open-order/status-line";
import type { SearchResponse } from "../../lib/open-order/types";

type ResultsListProps = {
  response: SearchResponse | null;
  error: string | null;
  hasSearched: boolean;
  isLoading: boolean;
  isLoadingMore: boolean;
  summaryText: string | null;
  focusKey: string | null;
  citationNavigationSerial: number;
  submittedQuery: string;
  submittedCorpus: string;
  onLoadMore: (offset: number) => void;
  /** The element that opened the drawer; focus returns to it on close. */
  returnFocusRef?: { current: HTMLElement | null };
};

export function ResultsList({
  response,
  error,
  hasSearched,
  isLoading,
  isLoadingMore,
  summaryText,
  focusKey,
  citationNavigationSerial,
  submittedQuery,
  submittedCorpus,
  onLoadMore,
  returnFocusRef,
}: ResultsListProps) {
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [activeFlashKey, setActiveFlashKey] = useState<string | null>(null);
  const [dismissedDrawerSignature, setDismissedDrawerSignature] = useState<
    string | null
  >(null);

  const focusedElementMapRef = useRef<Record<string, HTMLLIElement | null>>({});
  const focusAttemptedRef = useRef(false);
  const drawerRef = useRef<HTMLElement | null>(null);
  const drawerHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const drawerToggleRef = useRef<HTMLButtonElement | null>(null);
  const navigationSerialRef = useRef(citationNavigationSerial);
  const focusMovedSerialRef = useRef<number | null>(null);

  const hasDrawerContent = useMemo(() => {
    return Boolean(
      error ||
      isLoading ||
      hasSearched ||
      (response && response.results.length > 0),
    );
  }, [error, isLoading, hasSearched, response]);

  const resultCount = response?.results.length ?? 0;

  const drawerSignature = useMemo(() => {
    return JSON.stringify({
      submittedQuery,
      submittedCorpus,
      resultCount,
      citationNavigationSerial,
      hasError: Boolean(error),
      isLoading,
    });
  }, [submittedQuery, submittedCorpus, resultCount, citationNavigationSerial, error, isLoading]);

  const isDrawerOpen =
    hasDrawerContent && dismissedDrawerSignature !== drawerSignature;

  const closeDrawer = useCallback(() => {
    setDismissedDrawerSignature(drawerSignature);
    returnFocusFromDrawer<HTMLElement>(
      returnFocusRef?.current,
      drawerRef.current,
      drawerToggleRef.current,
    );
    if (returnFocusRef) returnFocusRef.current = null;
  }, [drawerSignature, returnFocusRef]);

  useEffect(() => {
    if (!isDrawerOpen) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (!isDrawerCloseKey(event)) return;
      event.preventDefault();
      closeDrawer();
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isDrawerOpen, closeDrawer]);

  useEffect(() => {
    if (!copiedToken) return;

    const timeout = window.setTimeout(() => {
      setCopiedToken(null);
    }, 1600);

    return () => window.clearTimeout(timeout);
  }, [copiedToken]);

  useEffect(() => {
    focusAttemptedRef.current = false;
    navigationSerialRef.current = citationNavigationSerial;
  }, [citationNavigationSerial]);

  // A cite with no card to land on still moves focus into the drawer.
  useEffect(() => {
    if (!isDrawerOpen || isLoading || isLoadingMore) return;
    if (!shouldMoveDrawerFocus(citationNavigationSerial, focusMovedSerialRef.current)) return;
    if (focusKey && !error) {
      const hasTarget = response?.results.some(
        (result) =>
          result.sectionKey === focusKey ||
          result.citationLabel === focusKey ||
          result.sectionId === focusKey,
      );
      if (hasTarget || response?.hasMore) return;
    }
    focusMovedSerialRef.current = citationNavigationSerial;
    moveFocusIntoDrawer(null, drawerHeadingRef.current);
  }, [isDrawerOpen, isLoading, isLoadingMore, citationNavigationSerial, focusKey, error, response]);

  useEffect(() => {
    if (!focusKey || !response || response.results.length === 0) return;
    if (focusAttemptedRef.current) return;

    const focusedResult = response.results.find(
      (result) =>
        result.sectionKey === focusKey ||
        result.citationLabel === focusKey ||
        result.sectionId === focusKey,
    );

    if (!focusedResult) {
      if (response.hasMore && !isLoadingMore && submittedQuery.trim()) {
        focusAttemptedRef.current = true;
        onLoadMore(response.results.length);
        window.setTimeout(() => {
          focusAttemptedRef.current = false;
        }, 300);
      }
      return;
    }

    const element = focusedElementMapRef.current[focusedResult.sectionId];
    if (!element) return;

    focusAttemptedRef.current = true;

    window.requestAnimationFrame(() => {
      element.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });

      const serial = navigationSerialRef.current;
      if (shouldMoveDrawerFocus(serial, focusMovedSerialRef.current)) {
        focusMovedSerialRef.current = serial;
        moveFocusIntoDrawer(element, drawerHeadingRef.current);
      }

      setActiveFlashKey(focusedResult.sectionId);

      window.setTimeout(() => {
        setActiveFlashKey((current) =>
          current === focusedResult.sectionId ? null : current,
        );
        focusAttemptedRef.current = false;
      }, 2200);
    });
  }, [
    focusKey,
    response,
    isLoadingMore,
    submittedQuery,
    submittedCorpus,
    onLoadMore,
  ]);

  if (!hasDrawerContent) {
    return null;
  }

  return (
    <>
      {isDrawerOpen ? (
        <button
          type="button"
          className={styles.resultsDrawerOverlay}
          aria-label="Close search results drawer"
          onClick={closeDrawer}
        />
      ) : null}

      <button
        ref={drawerToggleRef}
        type="button"
        className={`${styles.resultsDrawerToggle} ${
          isDrawerOpen ? styles.resultsDrawerToggleOpen : ""
        }`}
        onClick={() => {
          if (isDrawerOpen) {
            closeDrawer();
          } else {
            if (returnFocusRef) returnFocusRef.current = drawerToggleRef.current;
            setDismissedDrawerSignature(null);
          }
        }}
        aria-expanded={isDrawerOpen}
        aria-controls="open-order-results-drawer"
        aria-label={
          isDrawerOpen ? "Hide search results" : "Show search results"
        }
        title={isDrawerOpen ? "Hide search results" : "Show search results"}
      >
        <svg
          className={`${styles.resultsDrawerChevron} ${
            isDrawerOpen ? styles.resultsDrawerChevronOpen : ""
          }`}
          viewBox="0 0 20 20"
          aria-hidden="true"
        >
          <path
            d="M7 4.5L12.5 10L7 15.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      <aside
        ref={drawerRef}
        id="open-order-results-drawer"
        className={`${styles.resultsDrawer} ${
          isDrawerOpen ? styles.resultsDrawerOpen : styles.resultsDrawerClosed
        }`}
        {...drawerHiddenProps(isDrawerOpen)}
      >
        <div className={styles.resultsDrawerHeader}>
          <div className={styles.resultsDrawerHeaderText}>
            <div className={styles.searchKicker}>Direct search results</div>
            <h2
              ref={drawerHeadingRef}
              className={styles.searchTitle}
              tabIndex={-1}
            >
              Search drawer
            </h2>
          </div>

          <button
            type="button"
            className={styles.resultsDrawerClose}
            onClick={closeDrawer}
            aria-label="Collapse search results drawer"
          >
            ×
          </button>
        </div>

        <div className={styles.resultsDrawerBody}>
          {error ? <div className={styles.error}>{error}</div> : null}

          {hasSearched && !isLoading && summaryText ? (
            <div className={styles.summary}>{summaryText}</div>
          ) : null}

          {hasSearched &&
          !isLoading &&
          response &&
          response.results.length === 0 ? (
            <div className={styles.empty}>
              No results found. Try a broader term, or search by citation like{" "}
              <code>SO 112</code>.
            </div>
          ) : null}

          {response?.results?.length ? (
            <>
              <ol className={styles.resultsList}>
                {response.results.map((result) => {
                  const sourceHref = buildSourceHref(result);
                  const canonicalCitationHref = buildCanonicalCitationHref(
                    result.citationLabel,
                    result.documentCorpus,
                    result.sectionKey,
                  );
                  const formattedSectionHtml =
                    buildFormattedSectionHtml(result);
                  const citationCopyToken = `${result.sectionId}:citation`;
                  const sourceCopyToken = `${result.sectionId}:source`;
                  const isCitationCopied = copiedToken === citationCopyToken;
                  const isSourceCopied = copiedToken === sourceCopyToken;
                  const isFocused = activeFlashKey === result.sectionId;

                  const corpusClass =
                    result.documentCorpus === "standing_orders"
                      ? styles.corpusTabStandingOrders
                      : result.documentCorpus === "speakers_rulings"
                        ? styles.corpusTabSpeakersRulings
                        : "";

                  return (
                    <li
                      key={result.sectionId}
                      ref={(node) => {
                        focusedElementMapRef.current[result.sectionId] = node;
                      }}
                      tabIndex={-1}
                      className={`${styles.resultCard} ${
                        isFocused ? styles.resultCardFocused : ""
                      }`}
                    >
                      <div className={`${styles.corpusTab} ${corpusClass}`}>
                        {corpusLabel(result.documentCorpus)}
                      </div>

                      <div className={styles.resultTop}>
                        <div className={styles.resultIdentity}>
                          <div className={styles.citationRow}>
                            <a
                              className={styles.citation}
                              href={canonicalCitationHref}
                            >
                              {emissionLabel(result.citationLabel)}
                            </a>
                            {result.heading ? (
                              <span
                                className={styles.heading}
                                dangerouslySetInnerHTML={{
                                  __html:
                                    result.headingHighlighted ||
                                    escapeHtml(result.heading),
                                }}
                              />
                            ) : null}
                          </div>

                          <div className={styles.path}>
                            {result.path.map((part, pathIndex) => (
                              <span
                                key={`${result.sectionId}-path-${pathIndex}`}
                              >
                                {pathIndex > 0 ? (
                                  <span className={styles.pathSep}>›</span>
                                ) : null}
                                <span>{part}</span>
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className={styles.cardActions}>
                          {sourceHref ? (
                            <a
                              className={styles.linkAction}
                              href={sourceHref}
                              target="_blank"
                              rel="noreferrer"
                              title={sourceLinkTitle(result.documentCorpus)}
                              onClick={(event) => {
                                if (!event.altKey) return;

                                event.preventDefault();

                                void copyText(sourceHref).then((ok) => {
                                  if (ok) {
                                    setCopiedToken(sourceCopyToken);
                                  }
                                });
                              }}
                            >
                              {isSourceCopied ? "Source copied" : "Source"}
                            </a>
                          ) : null}

                          <button
                            type="button"
                            className={`${styles.linkAction} ${styles.linkActionButton}`}
                            onClick={() => {
                              const absoluteUrl =
                                typeof window !== "undefined"
                                  ? new URL(
                                      canonicalCitationHref,
                                      window.location.origin,
                                    ).toString()
                                  : canonicalCitationHref;

                              void copyText(absoluteUrl).then((ok) => {
                                if (ok) {
                                  setCopiedToken(citationCopyToken);
                                }
                              });
                            }}
                            title="Copy canonical Open Order citation link"
                          >
                            {isCitationCopied ? "Copied" : "Copy citation"}
                          </button>
                        </div>
                      </div>

                      <div className={styles.sectionCard}>
                        <div className={styles.sectionCardHeader}>
                          <div className={styles.sectionCardLabel}>
                            Section text
                          </div>
                        </div>

                        <div
                          className={styles.sectionBody}
                          dangerouslySetInnerHTML={{
                            __html: formattedSectionHtml,
                          }}
                        />
                      </div>

                      <div className={styles.resultFooter}>
                        <div className={styles.ranks}>
                          <span className={styles.rankLabel}>
                            Rank {result.rank.toFixed(2)}
                          </span>
                          <span className={styles.rankMeta}>
                            section {result.sectionRank.toFixed(2)}
                            {result.chunkRank !== null
                              ? ` · chunk ${result.chunkRank.toFixed(2)}`
                              : ""}
                            {` · ${resultReason(result)}`}
                          </span>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>

              {response.hasMore ? (
                <div className={styles.loadMoreWrap}>
                  <button
                    type="button"
                    className={styles.loadMoreButton}
                    disabled={isLoadingMore}
                    onClick={() => onLoadMore(response.results.length)}
                  >
                    {isLoadingMore ? "Loading…" : "Load more"}
                  </button>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </aside>
    </>
  );
}
