"use client";

import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import {
  isCitationShapedToken,
  isUnconfirmedCite,
  resolveAnswerCite,
  segmentAnswerCitations,
  type AnswerCiteAuthority,
} from "../../lib/open-order/answer-citations";
import { stripNonIdentifierBracketLabels } from "../../lib/citations/bracket-labels";
import { renderAiAnswerNodes } from "../../lib/open-order/answer-markup";
import { buildCanonicalCitationHref } from "../../lib/open-order/format";
import { AuthorityCitePill, UnresolvedCitePill } from "./AuthorityCiteLink";

function nodeText(node: ReactNode): string | null {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) {
    let text = "";
    for (const child of node) {
      const part = nodeText(child);
      if (part === null) return null;
      text += part;
    }
    return text;
  }
  if (isValidElement(node)) return nodeText((node.props as { children?: ReactNode }).children);
  return null;
}

function isPlainAuthorityPill(node: ReactElement): boolean {
  if (node.type !== "span") return false;
  const className = (node.props as { className?: string }).className ?? "";
  return className.split(/\s+/).includes("oo-aiAuthorityPill");
}

function pillFor(
  authority: AnswerCiteAuthority,
  label: string,
  original: string,
  key: string,
): ReactElement {
  return (
    <AuthorityCitePill
      key={key}
      href={buildCanonicalCitationHref(authority.citationLabel, authority.documentCorpus, authority.sectionKey)}
      documentCorpus={authority.documentCorpus}
      label={label}
      sectionKey={authority.sectionKey}
      sectionId={authority.sectionId}
      citationLabel={authority.citationLabel}
      original={original}
      unconfirmed={isUnconfirmedCite(authority)}
    />
  );
}

function linkChildren(
  children: ReactNode,
  authorities: readonly AnswerCiteAuthority[],
  prefix: string,
): ReactNode[] {
  const linked: ReactNode[] = [];
  Children.forEach(children, (child, index) => {
    const next = linkNode(child, authorities, `${prefix}.${index}`);
    if (Array.isArray(next)) linked.push(...next);
    else linked.push(next);
  });
  return linked;
}

function linkNode(
  node: ReactNode,
  authorities: readonly AnswerCiteAuthority[],
  key: string,
): ReactNode | ReactNode[] {
  if (typeof node === "string" || typeof node === "number") {
    const text = String(node);
    const segments = segmentAnswerCitations(text, authorities, { markUnresolved: true });
    if (segments.length === 1 && segments[0]?.kind === "text") return text;
    return segments.map((segment, index) => {
      if (segment.kind === "text") return segment.text;
      if (segment.kind === "unresolved") {
        return <UnresolvedCitePill key={`${key}.${index}`} label={segment.label} original={segment.original} />;
      }
      return pillFor(segment.authority, segment.label, segment.original, `${key}.${index}`);
    });
  }
  if (!isValidElement(node)) return node;
  if (isPlainAuthorityPill(node)) {
    const text = nodeText((node.props as { children?: ReactNode }).children);
    const authority = text ? resolveAnswerCite(text, authorities) : null;
    if (text && authority) return pillFor(authority, text.trim(), text, key);
    if (text && isCitationShapedToken(text)) return <UnresolvedCitePill key={key} label={text.trim()} original={text} />;
    return node;
  }
  const children = (node.props as { children?: ReactNode }).children;
  if (children == null) return node;
  return cloneElement(node, undefined, ...linkChildren(children, authorities, key));
}

export function renderLinkedAnswer(
  answerText: string,
  authorities: readonly AnswerCiteAuthority[],
): ReactNode[] {
  const nodes = renderAiAnswerNodes(stripNonIdentifierBracketLabels(answerText));
  const linked: ReactNode[] = [];
  nodes.forEach((node, index) => {
    const next = linkNode(node, authorities, `a${index}`);
    if (Array.isArray(next)) linked.push(...next);
    else linked.push(next);
  });
  return linked;
}
