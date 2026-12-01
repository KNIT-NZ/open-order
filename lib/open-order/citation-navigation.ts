export type CitationNavigation = {
  citation: string;
  corpus: "standing_orders" | "speakers_rulings";
  focus: string;
};

/** Same-page authority link used by the trace and by answer-body pills. */
export function citationNavigationFromHref(href: string, baseHref: string): CitationNavigation | null {
  let destination: URL;
  let base: URL;
  try {
    base = new URL(baseHref);
    destination = new URL(href, baseHref);
  } catch {
    return null;
  }
  if (
    destination.origin !== base.origin
    || destination.pathname !== base.pathname
    || destination.hash
  ) {
    return null;
  }

  const params = destination.searchParams;
  const citation = params.get("q");
  const corpus = params.get("corpus");
  const focus = params.get("focus");
  if (
    !citation?.trim()
    || !focus?.trim()
    || (corpus !== "standing_orders" && corpus !== "speakers_rulings")
    || params.getAll("q").length !== 1
    || params.getAll("corpus").length !== 1
    || params.getAll("focus").length !== 1
  ) {
    return null;
  }
  return { citation, corpus, focus };
}
