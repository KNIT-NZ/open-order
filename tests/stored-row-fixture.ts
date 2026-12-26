import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const COPIED = ["structured-authority.ts", "structured-authority.json", "ordinary-complement.json", "question-dependencies.json"];

/** Load a separate authority module whose bundled rows include the supplied rows. */
export async function loadStoredRowFixture(rows: readonly unknown[]): Promise<typeof import("../lib/ai/structured-authority")> {
  const dir = mkdtempSync(join(tmpdir(), "stored-row-fixture-"));
  const source = new URL("../lib/ai/", import.meta.url);
  for (const name of COPIED) cpSync(new URL(name, source), join(dir, name));
  const file = JSON.parse(readFileSync(join(dir, "structured-authority.json"), "utf8")) as { stored: unknown[] };
  file.stored.push(...rows);
  writeFileSync(join(dir, "structured-authority.json"), JSON.stringify(file));
  return import(pathToFileURL(join(dir, "structured-authority.ts")).href);
}
