"use client";

import type { ReactNode } from "react";
import { corpusLabel } from "../../lib/open-order/format";
import styles from "./openOrder.module.css";

function corpusTabClassName(documentCorpus: string, inline: boolean): string {
  const tone =
    documentCorpus === "standing_orders"
      ? styles.corpusTabStandingOrders
      : documentCorpus === "speakers_rulings"
        ? styles.corpusTabSpeakersRulings
        : "";
  return [styles.corpusTab, tone, inline ? styles.corpusTabInline : ""].filter(Boolean).join(" ");
}

export function AuthorityCorpusChip({ documentCorpus }: { documentCorpus: string }) {
  return <div className={corpusTabClassName(documentCorpus, false)}>{corpusLabel(documentCorpus)}</div>;
}

type AuthorityCiteLinkProps = {
  href: string;
  className: string;
  ariaLabel?: string;
  sectionKey?: string;
  sectionId?: string;
  citationLabel?: string;
  pin?: string;
  original?: string;
  children: ReactNode;
};

/** The trace panel's authority link. Answer pills use the same link. */
export function AuthorityCiteLink({
  href,
  className,
  ariaLabel,
  sectionKey,
  sectionId,
  citationLabel,
  pin,
  original,
  children,
}: AuthorityCiteLinkProps) {
  return (
    <a
      className={className}
      href={href}
      aria-label={ariaLabel}
      data-section-key={sectionKey}
      data-section-id={sectionId}
      data-citation-label={citationLabel}
      data-pin={pin}
      data-original={original}
    >
      {children}
    </a>
  );
}

export function AuthorityCitePill({
  href,
  documentCorpus,
  label,
  sectionKey,
  sectionId,
  citationLabel,
  original,
}: {
  href: string;
  documentCorpus: string;
  label: string;
  sectionKey: string;
  sectionId: string;
  citationLabel: string;
  original: string;
}) {
  const corpusName = corpusLabel(documentCorpus);
  return (
    <AuthorityCiteLink
      href={href}
      className={styles.answerCitePill}
      ariaLabel={`${corpusName} ${label}`}
      sectionKey={sectionKey}
      sectionId={sectionId}
      citationLabel={citationLabel}
      pin={label}
      original={original}
    >
      <span className={corpusTabClassName(documentCorpus, true)} aria-hidden="true">
        {corpusName}
      </span>
      <span className={styles.aiAuthorityCitation}>{label}</span>
    </AuthorityCiteLink>
  );
}
