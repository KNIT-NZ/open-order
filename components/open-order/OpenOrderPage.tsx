"use client";

import { useRef, useState } from "react";
import type { MouseEvent } from "react";

import styles from "./openOrder.module.css";
import { AssistantPanel } from "./AssistantPanel";
import { Footer } from "./Footer";
import { Hero } from "./Hero";
import { ResultsList } from "./ResultsList";
import { SearchPanel } from "./SearchPanel";
import { useOpenOrderAssistant } from "../../hooks/useOpenOrderAssistant";
import { useOpenOrderSearch } from "../../hooks/useOpenOrderSearch";
import { useOpenOrderTheme } from "../../hooks/useOpenOrderTheme";
import { citationNavigationFromHref } from "../../lib/open-order/citation-navigation";
import { openOrderSearchRequest } from "../../lib/open-order/withheld-card";

export default function OpenOrderPage({ cardLayout, withheldCard = false }: { cardLayout: boolean; withheldCard?: boolean }) {
  const { theme, toggleTheme } = useOpenOrderTheme();
  const search = useOpenOrderSearch();
  const assistant = useOpenOrderAssistant();
  const [citationNavigationSerial, setCitationNavigationSerial] = useState(0);
  const drawerInvokerRef = useRef<HTMLElement | null>(null);

  // Internal canonical authority links are useful as shareable deep links, but
  // following them inside the active assistant must not replace the page.
  function handleCitationClick(event: MouseEvent<HTMLElement>) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      !(event.target instanceof Element)
    ) {
      return;
    }

    const anchor = event.target.closest("a[href]");
    if (!anchor || anchor.hasAttribute("download")) return;
    const target = anchor.getAttribute("target")?.toLowerCase();
    if (target && target !== "_self") return;

    const href = anchor.getAttribute("href");
    if (!href) return;

    const navigation = citationNavigationFromHref(href, window.location.href);
    if (!navigation) return;

    // Search by citation using the existing search hook; do not navigate,
    // replace URL state or remount the assistant conversation/trace.
    event.preventDefault();
    drawerInvokerRef.current = anchor instanceof HTMLElement ? anchor : null;
    search.setQuery(navigation.citation);
    search.setCorpus(navigation.corpus);
    setCitationNavigationSerial((serial) => serial + 1);
    void search.runSearch(
      navigation.citation,
      navigation.corpus,
      0,
      "replace",
      navigation.focus,
    );
  }

  // The reader's question is search text for this request only. It is not written into the address bar.
  function openSearch(text: string) {
    const request = openOrderSearchRequest(text);
    search.setQuery(request.query);
    search.setCorpus(request.corpus);
    if (request.query) {
      void search.runSearch(request.query, request.corpus, 0, "replace", request.focus);
    }
    document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Search query"]')?.focus();
  }

  return (
    <main className={styles.shell} onClickCapture={handleCitationClick}>
      <section className={styles.hero}>
        <Hero theme={theme} onToggleTheme={toggleTheme} />

        <div className={styles.controlGrid}>
          <section className={styles.controlPrimary}>
            <AssistantPanel
              assistant={assistant}
              corpus={search.corpus}
              currentSearchQuery={search.query}
              cardLayout={cardLayout}
              withheldCard={withheldCard}
              onOpenSearch={openSearch}
            />
          </section>

          <aside className={styles.controlSecondary}>
            <SearchPanel
              query={search.query}
              corpus={search.corpus}
              isLoading={search.isLoading}
              isLoadingMore={search.isLoadingMore}
              onQueryChange={search.setQuery}
              onCorpusChange={search.setCorpus}
              onSubmit={() => {
                drawerInvokerRef.current =
                  document.activeElement instanceof HTMLElement
                    ? document.activeElement
                    : null;
                void search.runSearch(search.query, search.corpus, 0, "replace", null);
              }}
            />
          </aside>
        </div>
      </section>

      <ResultsList
        response={search.response}
        error={search.error}
        hasSearched={search.hasSearched}
        isLoading={search.isLoading}
        isLoadingMore={search.isLoadingMore}
        summaryText={search.summaryText}
        focusKey={search.focusKey}
        citationNavigationSerial={citationNavigationSerial}
        submittedQuery={search.submittedQuery}
        submittedCorpus={search.submittedCorpus}
        returnFocusRef={drawerInvokerRef}
        onLoadMore={(offset) =>
          void search.runSearch(
            search.submittedQuery,
            search.submittedCorpus,
            offset,
            "append",
            search.focusKey,
          )
        }
      />

      <Footer />
    </main>
  );
}