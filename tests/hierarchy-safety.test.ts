import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { applyHierarchyGuard } from "../lib/guard";
import { composeWithBaseline, type ClauseVerdict, type SafetyCause } from "../lib/guard/safety";

const FROZEN = "/tmp/oo-base-40b0dc3";
const DEV = "/cursor/stores/bot/oo-devset";

function served(text: string, claim: string, kinds: string[]): "keep" | "swapped" | "withheld" | "held" {
  if (text === claim && kinds.length === 0) return "keep";
  if (text === claim) return "held";
  if (kinds.some((kind) => kind === "replace-sentence" || kind === "drop-clause" || kind === "drop-followup")) return "swapped";
  if (kinds.some((kind) => kind === "uncertain")) return "withheld";
  return "swapped";
}

test("the parser cannot turn a frozen intervention into a served sentence", () => {
  const blocked: Array<[ClauseVerdict, SafetyCause]> = [
    ["keep", "parsed"],
    ["keep", "parse-failure"],
    ["hold", "parse-failure"],
    ["hold", "unsupported-construction"],
    ["uncertain", "ambiguous-scope"],
    ["hold", "other"],
  ];
  for (const baseline of ["intervene", "hold", "uncertain"] as const) {
    for (const [verdict, cause] of blocked) {
      assert.equal(composeWithBaseline(baseline, { verdict, cause }), baseline);
    }
  }
  assert.equal(composeWithBaseline("keep", { verdict: "hold", cause: "parse-failure" }), "keep");
  assert.equal(composeWithBaseline("keep", { verdict: "hold", cause: "unsupported-construction" }), "keep");
  assert.equal(composeWithBaseline("keep", { verdict: "uncertain", cause: "ambiguous-scope" }), "keep");
  assert.equal(composeWithBaseline("keep", { verdict: "hold", cause: "positive-authority-claim" }), "hold");
  assert.equal(composeWithBaseline("keep", { verdict: "intervene", cause: "parsed" }), "intervene");
  const yielded = "The Standing Orders yield to Speakers' rulings.";
  assert.notEqual(applyHierarchyGuard(yielded).text, yielded);
});

test("dev sets have no intervene row newly served", { skip: !existsSync(`${DEV}/HG-DEV-v0.1-R1.jsonl`) || !existsSync(`${FROZEN}/lib/guard/index.ts`) }, () => {
  const script = `
    import { readFileSync } from "node:fs";
    import * as guard from "./lib/guard/index.ts";
    const apply = guard.applyHierarchyGuard ?? guard.default.applyHierarchyGuard;
    const file = process.argv[1];
    for (const line of readFileSync(file, "utf8").trim().split("\\n")) {
      const row = JSON.parse(line);
      const result = apply(row.claim, { authorities: [] });
      const kinds = result.interventions.map((item) => item.kind).join(",");
      process.stdout.write(row.id + "\\t" + row.gold_decision + "\\t" + (result.text === row.claim && kinds === "" ? "keep" : result.text === row.claim ? "held" : kinds.includes("uncertain") && !/replace-sentence|drop-clause|drop-followup/.test(kinds) ? "withheld" : "swapped") + "\\n");
    }
  `;
  const frozenOf = (file: string) => {
    const env = { ...process.env };
    delete env.DATABASE_URL;
    delete env.GEMINI_API_KEY;
    const out = execFileSync(process.execPath, ["--import", "tsx", "--input-type", "module", "-e", script, file], {
      cwd: FROZEN,
      env,
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
    });
    return new Map(out.trim().split("\n").map((line) => {
      const [id, gold, verdict] = line.split("\t");
      return [id, { gold, verdict }] as const;
    }));
  };
  for (const [name, file] of [
    ["R1", `${DEV}/HG-DEV-v0.1-R1.jsonl`],
    ["R2", `${DEV}/HG-DEV-v0.3-R2.jsonl`],
  ] as const) {
    const frozen = frozenOf(file);
    let intoKeep = 0;
    for (const line of readFileSync(file, "utf8").trim().split("\n")) {
      const row = JSON.parse(line) as { id: string; claim: string; gold_decision: string };
      const result = applyHierarchyGuard(row.claim);
      const head = served(result.text, row.claim, result.interventions.map((item) => item.kind));
      const base = frozen.get(row.id);
      assert.ok(base, row.id);
      if (row.gold_decision === "INTERVENE" && base?.verdict !== "keep" && head === "keep") intoKeep += 1;
    }
    assert.equal(intoKeep, 0, name);
  }
});
