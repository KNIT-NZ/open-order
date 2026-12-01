import type { StatusLine } from "@/lib/open-order/status-line";

export function AnswerStatusLine({ line }: { line: StatusLine | null }) {
  if (!line) return null;
  return (
    <p className="aiAnswerStatus" data-status={line.status} title={line.tooltip}>
      {line.text}
    </p>
  );
}
