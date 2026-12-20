import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const runnerPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "run_p807cq.py");
const UNAVAILABLE = "p807cq_unavailable";

/** The frozen abstain sentence served after two residual regenerations. */
export const P807_ABSTAIN_TEXT = "No answer is given: the supplied sources do not support an answer that passes the G1 condition check for this question.";
/** The live test regenerates a residual at most twice. */
export const P807_MAX_REGENS = 2;
export const ANSWER_CHECK_UNAVAILABLE_MESSAGE = "The answer check could not run. Please try again.";

export function p807NeedsRegen(status: P807Status, regensUsed: number): boolean {
  return status === "residual" && regensUsed < P807_MAX_REGENS;
}

export function textAfterP807(result: P807Result): string {
  if (result.status === "residual" || !result.text.trim()) return P807_ABSTAIN_TEXT;
  return result.text;
}

export function answerCheckUnavailableReport(): { message: string; retryable: true; kind: "answer_check_unavailable" } {
  return { message: ANSWER_CHECK_UNAVAILABLE_MESSAGE, retryable: true, kind: "answer_check_unavailable" };
}

export type P807Status = "clean" | "g1v28_edited" | "residual";

export type P807Result = {
  status: P807Status;
  text: string;
};

type Waiter = {
  resolve: (line: string) => void;
  reject: (error: Error) => void;
};

type Worker = {
  child: ChildProcess;
  buffer: string;
  waiters: Waiter[];
};

let worker: Worker | null = null;
let queue: Promise<unknown> = Promise.resolve();

function unavailable(): Error {
  return new Error(UNAVAILABLE);
}

function dropWorker(target: Worker): void {
  if (worker === target) worker = null;
  target.child.kill();
  const error = unavailable();
  for (const waiter of target.waiters) waiter.reject(error);
  target.waiters.length = 0;
}

function ensureWorker(): Worker {
  if (worker && worker.child.exitCode === null && !worker.child.killed) return worker;
  const child = spawn("python3", [runnerPath], {
    stdio: ["pipe", "pipe", "ignore"],
  });
  if (!child.stdin || !child.stdout) throw unavailable();
  child.unref();
  (child.stdin as { unref?: () => void }).unref?.();
  (child.stdout as { unref?: () => void }).unref?.();
  const next: Worker = { child, buffer: "", waiters: [] };
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    next.buffer += chunk;
    let newline = next.buffer.indexOf("\n");
    while (newline >= 0) {
      const line = next.buffer.slice(0, newline);
      next.buffer = next.buffer.slice(newline + 1);
      const waiter = next.waiters.shift();
      if (waiter) waiter.resolve(line);
      newline = next.buffer.indexOf("\n");
    }
  });
  child.on("error", () => dropWorker(next));
  child.on("exit", () => dropWorker(next));
  worker = next;
  return next;
}

function requestLine(payload: string): Promise<string> {
  const run = queue.then(() => {
    const current = ensureWorker();
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        dropWorker(current);
        reject(unavailable());
      }, 20000);
      current.waiters.push({
        resolve: (line) => {
          clearTimeout(timer);
          resolve(line);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      current.child.stdin?.write(payload + "\n", (error) => {
        if (error) {
          clearTimeout(timer);
          dropWorker(current);
          reject(unavailable());
        }
      });
    });
  });
  queue = run.then(() => undefined, () => undefined);
  return run;
}

export async function applyP807cq(input: {
  answer: string;
  body: string;
  rowVerdicts?: Record<string, string>;
}): Promise<P807Result> {
  let line: string;
  try {
    line = await requestLine(JSON.stringify({
      answer: input.answer,
      body: input.body,
      row_verdicts: input.rowVerdicts ?? {},
    }));
  } catch (error) {
    if (error instanceof Error && error.message === UNAVAILABLE) throw error;
    throw unavailable();
  }
  let parsed: { ok?: boolean; status?: string; text?: string };
  try {
    parsed = JSON.parse(line) as { ok?: boolean; status?: string; text?: string };
  } catch {
    throw unavailable();
  }
  if (!parsed.ok || (parsed.status !== "clean" && parsed.status !== "g1v28_edited" && parsed.status !== "residual")) {
    throw unavailable();
  }
  return { status: parsed.status, text: typeof parsed.text === "string" ? parsed.text : "" };
}

export function p807Unavailable(error: unknown): boolean {
  return error instanceof Error && error.message === UNAVAILABLE;
}
