import { spawn, type ChildProcess } from "node:child_process";
import { statSync } from "node:fs";
import path from "node:path";
import { connection, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 15;

const CHECK_TIMEOUT_MS = 10_000;
const STDOUT_CAP = 65_536;
const ERROR_CODE = /^[A-Z][A-Z0-9_]{0,31}$/;
const KEY_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

type Probe = {
  exitCode: number | null;
  errorCode: string | null;
  python3Started: boolean;
  checkKeys: string[];
};

function isFile(filePath: string): boolean {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isDirectory(filePath: string): boolean {
  try {
    return statSync(filePath).isDirectory();
  } catch {
    return false;
  }
}

function errorCodeOf(error: unknown): string | null {
  if (!error || typeof error !== "object" || !("code" in error)) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && ERROR_CODE.test(code) ? code : null;
}

function keysFromCheckStdout(stdout: string): string[] {
  const lines = stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length !== 1) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(lines[0]);
  } catch {
    return [];
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return [];
  const keys: string[] = [];
  for (const key of Object.keys(parsed)) {
    if (KEY_NAME.test(key)) keys.push(key);
  }
  return keys;
}

function runCheck(runnerPath: string): Promise<Probe> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawn("python3", [runnerPath, "--check"], {
        stdio: ["pipe", "pipe", "ignore"],
      });
    } catch (error) {
      resolve({
        exitCode: null,
        errorCode: errorCodeOf(error),
        python3Started: false,
        checkKeys: [],
      });
      return;
    }

    child.stdin?.end();

    let settled = false;
    let timedOut = false;
    let python3Started = false;
    let startError: string | null = null;
    let stdout = "";
    let overflow = false;
    let timer: ReturnType<typeof setTimeout>;

    const finish = (probe: Probe) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(probe);
    };

    timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
      finish({
        exitCode: null,
        errorCode: "ETIMEDOUT",
        python3Started,
        checkKeys: [],
      });
    }, CHECK_TIMEOUT_MS);

    child.on("spawn", () => {
      python3Started = true;
    });

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      if (overflow || settled) return;
      if (stdout.length + chunk.length > STDOUT_CAP) {
        overflow = true;
        stdout = "";
        return;
      }
      stdout += chunk;
    });

    child.on("error", (error) => {
      if (timedOut) return;
      startError = errorCodeOf(error);
      if (!python3Started) {
        finish({
          exitCode: null,
          errorCode: startError,
          python3Started: false,
          checkKeys: [],
        });
      }
    });

    child.on("exit", (code) => {
      if (timedOut) return;
      if (!python3Started) {
        setImmediate(() => {
          if (timedOut) return;
          finish({
            exitCode: null,
            errorCode: startError,
            python3Started: false,
            checkKeys: [],
          });
        });
        return;
      }
      finish({
        exitCode: code,
        errorCode: null,
        python3Started: true,
        checkKeys: overflow ? [] : keysFromCheckStdout(stdout),
      });
    });
  });
}

export async function GET() {
  await connection();
  const root = process.cwd();
  const runnerPath = path.join(root, "lib", "p807cq", "run_p807cq.py");
  const frozenPath = path.join(root, "vendor", "p807cq", "frozen");
  const probe = await runCheck(runnerPath);
  return NextResponse.json(
    {
      exitCode: probe.exitCode,
      errorCode: probe.errorCode,
      python3Started: probe.python3Started,
      runnerPresent: isFile(runnerPath),
      frozenPresent: isDirectory(frozenPath),
      checkKeys: probe.checkKeys,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
