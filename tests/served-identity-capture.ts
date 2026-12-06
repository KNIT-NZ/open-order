// Served answer content, for the identity check against main. Every event except diagnostics and done is kept
// byte for byte; the done payload is compared with its cite-target monitor set apart, and the monitor and the
// diagnostics payload are kept on their own. Offline: mocked search and models only. Synthetic labels.
import { captureL2Streams, maskStream, questions, sha } from "./headD/identity-capture";
import { answerDraft, askRoute, authority, QUOTE, type AskInput } from "./answer-route-harness";

/** The rows of the identity harness that are served (every one of them, in either variant). */
export const SERVED_ROWS = ["row-203", "row-311", "row-313", "row-315", "row-343", "row-345"] as const;

const SO = authority("SO 990", "s990");
const SR = authority("SR 990/1", "r990", "speakers_rulings");
const GRANT = "The sponsor of a measure may move that the review panel pause its review and resume it later at the same meeting.";
const unit = (label: string, heading: string, content: string) => ({ ...authority(label, `syn-${label}`), heading, sectionContent: content });
const SO995B = unit("SO 995B", "Pause motion", `Subject to SO 997B, ${GRANT.charAt(0).toLowerCase()}${GRANT.slice(1)}`);
const SR990_1 = unit("SR 990/1", "Repeated pause motions", "Where the panel has rejected a motion to pause, no further pause motion is in order until the panel reaches a new clause.");
const SO997B = unit("SO 997B", "Suspension", QUOTE);

/**
 * Served requests through the shared route harness: plain, with a ruling, with an Unresolved trailer, and one
 * whose cite-target rule trims units, so its monitor names units that were not served.
 */
export const SERVED_HARNESS: Array<[string, AskInput]> = [
  ["harness-so", { draft: answerDraft([["Bottom line:", [QUOTE + " [SO 990]"]], ["What this means:", [QUOTE + " [SO 990]"]]]), authorities: [SO] }],
  ["harness-sr", { draft: answerDraft([["Bottom line:", [QUOTE + " [SO 990]"]], ["What this means:", [QUOTE + " [SR 990/1]"]]]), authorities: [SO, SR] }],
  ["harness-trailer", {
    draft: answerDraft([["Bottom line:", [QUOTE + " [SO 990]"]]]) + "\nUnresolved: interpretive_uncertainty: zq so 990 sitting power",
    authorities: [SO],
  }],
  ["harness-cite-target", {
    question: "Which member can move that the review panel pause and resume later at the same meeting?",
    draft: answerDraft([["Bottom line", [`${GRANT.slice(0, -1)} [SO 995B].`]]]),
    authorities: [SO995B, SR990_1, SO997B],
    adjudicatorSelects: ["SO 997B"],
  }],
];

export type ServedCase = {
  id: string;
  /** Event names in order, without the diagnostics event. */
  events: string[];
  /** Position of the diagnostics event in the full stream (recorded; it moves on purpose). */
  diagnosticsIndex: number;
  /** Every event except diagnostics and done, masked bytes in order. */
  streamSha: string;
  answerSha: string;
  authoritiesSha: string;
  /** The done payload with trace.citeTarget set apart. */
  doneSha: string;
  /** The cite-target monitor of the done trace, or null when there is none. */
  citeTarget: unknown;
  diagnosticsSha: string;
  abstained: unknown;
};

export function digest(id: string, masked: string): ServedCase {
  const blocks = masked.split("\n\n").filter((block) => block.length > 0).map((raw) => {
    const event = raw.split("\n").find((line) => line.startsWith("event: "))?.slice(7).trim() ?? "";
    const data = raw.split("\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)).join("\n");
    return { event, raw, data };
  });
  const kept = blocks.filter((block) => block.event !== "diagnostics");
  const of = (name: string) => sha(JSON.stringify(blocks.filter((block) => block.event === name).map((block) => block.data)));
  const doneBlock = blocks.find((block) => block.event === "done");
  const done = doneBlock ? JSON.parse(doneBlock.data) as { abstained?: unknown; trace?: { citeTarget?: unknown } } : null;
  const citeTarget = done?.trace?.citeTarget ?? null;
  if (done?.trace && "citeTarget" in done.trace) done.trace.citeTarget = "<set apart>";
  return {
    id,
    events: kept.map((block) => block.event),
    diagnosticsIndex: blocks.findIndex((block) => block.event === "diagnostics"),
    streamSha: sha(kept.filter((block) => block.event !== "done").map((block) => block.raw).join("\n\n")),
    answerSha: of("answer_delta"),
    authoritiesSha: of("authorities"),
    doneSha: sha(JSON.stringify(done)),
    citeTarget,
    diagnosticsSha: of("diagnostics"),
    abstained: done ? done.abstained : null,
  };
}

/** Captures every served case: the harness rows in variants A and B, then the route harness requests. */
export async function captureServed(): Promise<ServedCase[]> {
  const rows = questions().filter((row) => (SERVED_ROWS as readonly string[]).includes(row.id));
  const out: ServedCase[] = [];
  for (const variant of ["A", "B"] as const) {
    for (const item of await captureL2Streams(rows, variant)) out.push(digest(`${item.case.id}:${variant}`, item.maskedText));
  }
  for (const [id, input] of SERVED_HARNESS) out.push(digest(id, maskStream((await askRoute(input)).text)));
  return out;
}
