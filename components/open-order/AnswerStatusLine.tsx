import { STATUS_EXPLANATIONS, UNANSWERED_PART_NOTICE, type StatusLine } from "@/lib/open-order/status-line";

export function AnswerStatusLine({ line }: { line: StatusLine | null }) {
  if (!line) return null;
  return (
    <p className="aiAnswerStatus" data-status={line.status}>
      {line.text}{" "}
      <span className="aiAnswerStatusExplanation">{STATUS_EXPLANATIONS[line.status]}</span>
      {line.status === "partial" && line.unansweredPart === true ? (
        <>
          {" "}
          <span className="aiAnswerStatusNotice">{UNANSWERED_PART_NOTICE}</span>
        </>
      ) : null}
    </p>
  );
}
