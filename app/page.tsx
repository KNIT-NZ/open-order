// app/page.tsx
"use client";

import { useRef, useState } from "react";
import type { MouseEvent } from "react";

import styles from "../components/open-order/openOrder.module.css";
import { AssistantPanel } from "../components/open-order/AssistantPanel";
import { Footer } from "../components/open-order/Footer";
import { Hero } from "../components/open-order/Hero";
import { ResultsList } from "../components/open-order/ResultsList";
import { SearchPanel } from "../components/open-order/SearchPanel";
import { useOpenOrderAssistant } from "../hooks/useOpenOrderAssistant";
import { useOpenOrderSearch } from "../hooks/useOpenOrderSearch";
import { useOpenOrderTheme } from "../hooks/useOpenOrderTheme";
import { citationNavigationFromHref } from "../lib/open-order/citation-navigation";

export default function Page() {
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