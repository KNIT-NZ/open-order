"use client";

import type { ReactNode } from "react";
import { corpusLabel } from "../../lib/open-order/format";
import {
  UNCONFIRMED_CARD_HIDDEN,
  UNCONFIRMED_CARD_MARKER,
  UNCONFIRMED_PILL_SUFFIX,
  unconfirmedPillName,
} from "../../lib/open-order/status-line";
import styles from "./openOrder.module.css";

function corpusToneClassName(documentCorpus: string): string {
  return documentCorpus === "standing_orders"
    ? styles.corpusTabStandingOrders
    : documentCorpus === "speakers_rulings"
      ? styles.corpusTabSpeakersRulings
      : "";
}

function corpusTabClassName(documentCorpus: string): string {
  return [styles.corpusTab, corpusToneClassName(documentCorpus)].filter(Boolean).join(" ");
}

export function AuthorityCorpusChip({ documentCorpus }: { documentCorpus: string }) {
  return <div className={corpusTabClassName(documentCorpus)}>{corpusLabel(documentCorpus)}</div>;
}

type AuthorityCiteLinkProps = {
  href: string;
  className: string;
  ariaLabel?: string;
  title?: string;
  state?: string;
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
  title,
  state,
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
      title={title}
      data-state={state}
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
  unconfirmed = true,
}: {
  href: string;
  documentCorpus: string;
  label: string;
  sectionKey: string;
  sectionId: string;
  citationLabel: string;
  original: string;
  /** Fails closed: a pill is unconfirmed unless the caller says otherwise. */
  unconfirmed?: boolean;
}) {
  const corpusName = corpusLabel(documentCorpus);
  const name = unconfirmed ? unconfirmedPillName(corpusName, label) : `${corpusName} ${label}`;
  return (
    <AuthorityCiteLink
      href={href}
      className={[
        styles.answerCitePill,
        styles.answerCitePillTone,
        corpusToneClassName(documentCorpus),
        unconfirmed ? styles.answerCitePillUnconfirmed : "",
      ].filter(Boolean).join(" ")}
      ariaLabel={name}
      title={unconfirmed ? name : undefined}
      state={unconfirmed ? "unconfirmed" : undefined}
      sectionKey={sectionKey}
      sectionId={sectionId}
      citationLabel={citationLabel}
      pin={label}
      original={original}
    >
      <span className={styles.aiAuthorityCitation}>{label}</span>
      {unconfirmed ? <span className={styles.answerCitePillState}>{UNCONFIRMED_PILL_SUFFIX}</span> : null}
    </AuthorityCiteLink>
  );
}

/** A citation that resolves to no listed authority: not a link, and marked unconfirmed (Q2). */
export function UnresolvedCitePill({ label, original }: { label: string; original: string }) {
  return (
    <span
      className={`${styles.answerCitePill} ${styles.answerCitePillUnconfirmed}`}
      data-state="unresolved"
      data-original={original}
    >
      <span className={styles.aiAuthorityCitation}>{label}</span>
      <span className={styles.answerCitePillState}>{UNCONFIRMED_PILL_SUFFIX}</span>
    </span>
  );
}

/** B-1: the authority card's marker for an unconfirmed source. */
export function UnconfirmedCardMarker() {
  return (
    <span className={styles.aiAuthorityHeading}>
      {UNCONFIRMED_CARD_MARKER}
      <span className={styles.visuallyHidden}>{UNCONFIRMED_CARD_HIDDEN}</span>
    </span>
  );
}
