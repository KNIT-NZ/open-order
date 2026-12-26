import { spawnSync } from "node:child_process";
import { NextResponse } from "next/server";

const PROBE = [
  "import json, sys, sysconfig",
  "print(json.dumps({'version': sys.version.split()[0], 'abi': sysconfig.get_config_var('SOABI')}))",
].join("\n");

export async function GET() {
  const command = process.env.OPEN_ORDER_DEPENDENCY_PARSER || "python3";
  const probe = spawnSync(/* turbopackIgnore: true */ command, ["-c", PROBE], {
    encoding: "utf8",
    timeout: 10000,
  });
  let version: string | null = null;
  let abi: string | null = null;
  if (probe.status === 0) {
    try {
      const parsed = JSON.parse(probe.stdout) as { version?: unknown; abi?: unknown };
      if (typeof parsed.version === "string") version = parsed.version;
      if (typeof parsed.abi === "string") abi = parsed.abi;
    } catch {
      version = null;
      abi = null;
    }
  }
  return NextResponse.json({ version, abi });
}
