// The frozen guard reads sources from header lines in the request body.
// HDR in G1-RULES-v1.md: [SO <label>], [Speaker ruling <label>], [Appendix <letter> <word> <label>].

export type P807SourceAuthority = {
  citationLabel?: string | null;
  sectionContent?: string | null;
};

export function frozenSourceHeader(label: string | null | undefined): string | null {
  const flat = String(label ?? "").replace(/\s+/g, " ").trim();
  const standingOrder = /^(?:SO|S\.O\.|Standing Orders?)\s+(\d+[A-Za-z]?(?:\([^)]*\))*)$/i.exec(flat);
  if (standingOrder) return `[SO ${standingOrder[1]}]`;
  const ruling = /^(?:SR|Speakers?['\u2019]?s? rulings?)\s+(\d+\/\d+)$/i.exec(flat);
  if (ruling) return `[Speaker ruling ${ruling[1]}]`;
  // Stored ruling keys are the bare n/m label.
  const bareRuling = /^(\d+\/\d+)$/.exec(flat);
  if (bareRuling) return `[Speaker ruling ${bareRuling[1]}]`;
  const appendix = /^Appendix\s+([A-F])\s+([a-z][a-z0-9-]*)\b(.*)$/i.exec(flat);
  if (appendix) {
    const rest = `${appendix[2]}${appendix[3]}`.trim();
    return `[Appendix ${appendix[1].toLowerCase()} ${rest}]`;
  }
  return null;
}

export function sourceBodyFromAuthorities(authorities: readonly P807SourceAuthority[]): string {
  const blocks: string[] = [];
  for (const authority of authorities) {
    const header = frozenSourceHeader(authority.citationLabel);
    if (!header) continue;
    const content = String(authority.sectionContent ?? "").replace(/\r\n/g, "\n").trim();
    blocks.push(content ? `${header}\n${content}` : header);
  }
  if (blocks.length === 0) return "";
  return `${blocks.join("\n")}\nStanding Orders 2026 excerpts:\n`;
}
