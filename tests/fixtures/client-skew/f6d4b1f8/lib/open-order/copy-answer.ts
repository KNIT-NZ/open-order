import { copyText } from "./format";

// Copies the answer text and nothing else, to the device clipboard only.
// No network request, no event and no storage write.
export function answerCopyPayload(answerText: string): string {
  return answerText;
}

export function copyAnswerOnly(
  answerText: string,
  write: (text: string) => Promise<boolean> = copyText,
): Promise<boolean> {
  return write(answerCopyPayload(answerText));
}
