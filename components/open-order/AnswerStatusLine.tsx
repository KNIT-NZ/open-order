import { STATUS_EXPLANATIONS, type StatusLine } from "@/lib/open-order/status-line";

export function AnswerStatusLine({ line }: { line: StatusLine | null }) {
  if (!line) return null;
  return (
    <p className="aiAnswerStatus" data-status={line.status} title={line.tooltip}>
      {line.text}{" "}
      <span className="aiAnswerStatusExplanation">{STATUS_EXPLANATIONS[line.status]}</span>
    </p>
  );
}
