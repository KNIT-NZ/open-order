import {
  STATUS_EXPLANATIONS,
  UNANSWERED_PART_NOTICE,
  WITHHELD_NOT_VERIFIED_EXPLANATION,
  statusLineDisplay,
  type StatusLine,
} from "@/lib/open-order/status-line";

/**
 * Visible text item 1: a bold chip styled by state, the edition line, and the ruling clause when a ruling is cited.
 * On a withheld answer card, which lists no sources, the not-verified explanation drops its source-list clause.
 */
export function AnswerStatusLine({
  line,
  withheld = false,
  explanation,
}: {
  line: StatusLine | null;
  withheld?: boolean;
  /** Set only by the card-layout selector. Absent, the existing explanation is used. */
  explanation?: string;
}) {
  if (!line) return null;
  const display = statusLineDisplay(line);
  const shown =
    explanation ??
    (withheld && line.status === "not_verified" ? WITHHELD_NOT_VERIFIED_EXPLANATION : STATUS_EXPLANATIONS[line.status]);
  return (
    <div className="aiAnswerStatus" data-status={line.status}>
      <p className="aiAnswerStatusLead">
        <strong className="aiAnswerStatusChip" data-status={line.status}>
          {display.chip}
          {line.status === "partial" && line.unansweredPart === true ? (
            <>
              {" "}
              <span className="aiAnswerStatusNotice">{UNANSWERED_PART_NOTICE}</span>
            </>
          ) : null}
        </strong>{" "}
        <span className="aiAnswerStatusExplanation">{shown}</span>
      </p>
      {display.details ? <p className="aiAnswerStatusDetails">{display.details}</p> : null}
      {display.ruling ? <p className="aiAnswerStatusRuling">{display.ruling}</p> : null}
    </div>
  );
}
