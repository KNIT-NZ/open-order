// Test-support mutation hook. With OO_MUTANT set to an id from definitions.json, a source file read through
// fs.readFileSync (as the TypeScript loader and source-reading tests read it) has one exact text replaced in
// memory. Nothing is written to disk. Load it before the TypeScript loader:
//   OO_MUTANT=<id> node --import ./tests/mutants/apply.mjs --import tsx --test <files>
// Without OO_MUTANT it does nothing. A mutant whose text does not occur exactly once ends the process (97).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const id = process.env.OO_MUTANT;
if (id) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const root = path.resolve(here, "..", "..");
  const read = fs.readFileSync;
  const definitions = JSON.parse(read.call(fs, path.join(here, "definitions.json"), "utf8"));
  const mutant = definitions.mutants.find((item) => item.id === id);
  if (!mutant) {
    process.stderr.write(`mutant ${id}: not defined\n`);
    process.exit(97);
  }
  const target = path.join(root, mutant.file);
  fs.readFileSync = function readFileSyncMutated(file, ...rest) {
    const out = read.call(this, file, ...rest);
    let resolved = "";
    try {
      resolved = file instanceof URL ? fileURLToPath(file) : typeof file === "string" ? path.resolve(file) : "";
    } catch {
      resolved = "";
    }
    if (resolved !== target) return out;
    const text = typeof out === "string" ? out : out.toString("utf8");
    const count = text.split(mutant.old).length - 1;
    if (count !== 1) {
      process.stderr.write(`mutant ${id}: expected one occurrence in ${mutant.file}, found ${count}\n`);
      process.exit(97);
    }
    const next = text.replace(mutant.old, () => mutant.new);
    process.stderr.write(`mutant ${id}: applied to ${mutant.file}\n`);
    return typeof out === "string" ? next : Buffer.from(next, "utf8");
  };
}
