// Builds the claim-support verifier input from route state. Pure: no I/O, no environment read.
import { ACT_QUALIFICATION, FORUM_QUALIFICATION, emissionLabel } from "@/lib/citations/grammar";
import type { VerifierUnit } from "@/lib/ai/claim-support-verifier";
import { appendEvidenceGapSection, rewriteBestAuthorityBullet } from "@/lib/procedural-reasoning";
import { LEAD_NOTICES, OUTAGE_OPTIONS_LINE, WITHHELD_BODY_LEAD } from "@/lib/open-order/status-line";

type RouteUnit = {
  sectionId: string;
  citationLabel: string;
  documentCorpus: string;
  heading?: string | null;
  path?: string[];
  sectionContent?: string | null;
};

/** The units of the final pack, as the verifier reads them. */
export function verifierUnits(authorities: readonly RouteUnit[]): VerifierUnit[] {
  return authorities.map((authority) => ({
    sectionId: authority.sectionId,
    citationLabel: authority.citationLabel,
    documentCorpus: authority.documentCorpus,
    heading: authority.heading ?? null,
    path: authority.path ? [...authority.path] : [],
    sectionContent: String(authority.sectionContent ?? ""),
  }));
}

/**
 * The exact lines and sentences the route itself writes into an answer: lead notices, the outage options line,
 * the evidence-gap section for this answer's gaps, the act and forum hedge sentences for this answer's labels, and
 * the authority pointer lines for this pack. Exact strings only; a near miss is model text and is checked.
 */
export function claimSupportRouteLines(input: {
  actLabels: readonly string[];
  forumLabels: readonly string[];
  evidenceGaps: readonly string[];
  authorities: readonly RouteUnit[];
}): Set<string> {
  const lines = new Set<string>([...LEAD_NOTICES, OUTAGE_OPTIONS_LINE, WITHHELD_BODY_LEAD]);
  for (const label of input.actLabels) lines.add(`[${emissionLabel(label)}] ${ACT_QUALIFICATION}`);
  for (const label of input.forumLabels) lines.add(`[${emissionLabel(label)}] ${FORUM_QUALIFICATION}`);
  if (input.evidenceGaps.length > 0) {
    for (const line of appendEvidenceGapSection("", [...input.evidenceGaps]).split("\n")) {
      if (line.trim()) lines.add(line.trim());
    }
  }
  for (const authority of input.authorities) {
    const rendered = rewriteBestAuthorityBullet(`- [${authority.citationLabel}]`, input.authorities.map((item) => ({
      citationLabel: item.citationLabel, heading: item.heading ?? null, path: item.path ?? [],
    })));
    for (const line of rendered?.lines ?? []) lines.add(line.trim());
  }
  return lines;
}
