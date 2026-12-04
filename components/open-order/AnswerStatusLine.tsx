import { STATUS_EXPLANATIONS, UNANSWERED_PART_NOTICE, statusLineDisplay, type StatusLine } from "@/lib/open-order/status-line";

/** Visible text item 1: a bold chip styled by state, the edition line, and the ruling clause when a ruling is cited. */
export function AnswerStatusLine({ line }: { line: StatusLine | null }) {
  if (!line) return null;
  const display = statusLineDisplay(line);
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
        <span className="aiAnswerStatusExplanation">{STATUS_EXPLANATIONS[line.status]}</span>
      </p>
      {display.details ? <p className="aiAnswerStatusDetails">{display.details}</p> : null}
      {display.ruling ? <p className="aiAnswerStatusRuling">{display.ruling}</p> : null}
    </div>
  );
}
