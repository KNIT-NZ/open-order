import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { frozenSourceHeader } from "@/lib/p807cq/source-body";
import { runDraftArm, type ArmReason, type ArmResult } from "./harness";

export type DraftArmFixture = {
  readonly id: string;
  readonly question: string;
  readonly authorities: readonly {
    readonly citationLabel: string;
    readonly sectionContent: string;
  }[];
  readonly stubDraft: string;
  readonly stubClosing?: string;
  readonly expectedCheckedHeaders: readonly string[];
};

const SO_NUMBER = /^90(?:0[1-9]|[1-9][0-9])$/;
const SR_NUMBER = /^9(?:0[1-9]|[1-9][0-9])\/[1-9]$/;
const REASONS = new Set<ArmReason>([
  "ok",
  "flag_invalid",
  "production_runtime",
  "anchor_missing",
  "fixture_invalid",
  "draft_unparseable",
  "holdings_unparseable",
  "closing_invalid",
  "body_migration_trimmed",
  "guard_unavailable",
  "model_error",
]);

function headerIsSynthetic(header: string): boolean {
  const standingOrder = /^\[SO (\d+)\]$/.exec(header);
  if (standingOrder) return SO_NUMBER.test(standingOrder[1]);
  const ruling = /^\[Speaker ruling (\d+\/\d+)\]$/.exec(header);
  if (ruling) return SR_NUMBER.test(ruling[1]);
  return false;
}

function labelIsSynthetic(label: string): boolean {
  const header = frozenSourceHeader(label);
  return header !== null && headerIsSynthetic(header);
}

export function acceptFixture(value: unknown): DraftArmFixture | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || row.id.length === 0 || /[\r\n]/.test(row.id)) return null;
  if (typeof row.question !== "string" || typeof row.stubDraft !== "string") return null;
  if (row.stubClosing != null && typeof row.stubClosing !== "string") return null;
  if (!Array.isArray(row.authorities) || !Array.isArray(row.expectedCheckedHeaders)) return null;
  const authorities: { citationLabel: string; sectionContent: string }[] = [];
  for (const item of row.authorities) {
    if (!item || typeof item !== "object") return null;
    const authority = item as Record<string, unknown>;
    if (typeof authority.citationLabel !== "string" || typeof authority.sectionContent !== "string") return null;
    if (!labelIsSynthetic(authority.citationLabel)) return null;
    authorities.push({ citationLabel: authority.citationLabel, sectionContent: authority.sectionContent });
  }
  const expectedCheckedHeaders: string[] = [];
  for (const header of row.expectedCheckedHeaders) {
    if (typeof header !== "string" || !headerIsSynthetic(header)) return null;
    expectedCheckedHeaders.push(header);
  }
  return {
    id: row.id,
    question: row.question,
    authorities,
    stubDraft: row.stubDraft,
    stubClosing: typeof row.stubClosing === "string" ? row.stubClosing : undefined,
    expectedCheckedHeaders,
  };
}

export function cliLine(result: ArmResult): string {
  const common = {
    arm: result.arm,
    status: result.status,
    reason: result.reason,
    modelCalls: result.modelCalls,
    conditionCount: result.conditionCount,
    droppedBodyLines: result.droppedBodyLines,
  };
  if (result.arm === "baseline") return JSON.stringify(common);
  return JSON.stringify({
    ...common,
    droppedBodyLinesUncited: result.droppedBodyLinesUncited,
    droppedBodyLinesOutsideChecked: result.droppedBodyLinesOutsideChecked,
    droppedBodyLinesBeforeAfterOnly: result.droppedBodyLinesBeforeAfterOnly,
  });
}

function failed(reason: ArmReason): ArmResult {
  return {
    arm: "baseline",
    status: "withheld",
    reason: REASONS.has(reason) ? reason : "fixture_invalid",
    modelCalls: 0,
    conditionCount: 0,
    droppedBodyLines: 0,
    text: null,
  };
}

export async function main(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<number> {
  const emit = (result: ArmResult): number => {
    process.stdout.write(`${cliLine(result)}\n`);
    return result.reason === "ok" || result.reason === "body_migration_trimmed" ? 0 : 1;
  };
  if (argv.length !== 2 || argv[0] !== "--fixture" || !argv[1]) return emit(failed("fixture_invalid"));
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(argv[1], "utf8"));
  } catch {
    return emit(failed("fixture_invalid"));
  }
  const fixture = acceptFixture(parsed);
  if (!fixture) return emit(failed("fixture_invalid"));
  try {
    return emit(await runDraftArm({
      question: fixture.question,
      authorities: fixture.authorities,
      stubDraft: fixture.stubDraft,
      stubClosing: fixture.stubClosing,
      env,
    }));
  } catch {
    return emit(failed("model_error"));
  }
}

const entry = process.argv[1] ? resolve(process.argv[1]) : "";
if (entry && fileURLToPath(import.meta.url) === entry) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  }, () => {
    process.exitCode = 1;
  });
}
