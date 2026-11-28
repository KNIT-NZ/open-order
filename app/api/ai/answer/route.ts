import { NextRequest } from "next/server";
import { runAnswerRoute } from "@/lib/open-order/answer-route";

// Plan assumption: the platform honours this literal. Next.js requires a
// static literal here; the stream deadline is derived from the same number
// in lib/open-order/answer-stream.js (ANSWER_ROUTE_MAX_DURATION_SECONDS).
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  return runAnswerRoute(request);
}
