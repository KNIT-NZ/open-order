import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { applyP807cq, servedTextAfterP807 } from "../lib/p807cq/apply";
import { frozenSourceHeader, sourceBodyFromAuthorities } from "../lib/p807cq/source-body";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = path.join(repo, "vendor", "p807cq");
const frozen = path.join(root, "frozen");
const runner = path.join(repo, "lib", "p807cq", "run_p807cq.py");

const CANDIDATE_SHA = "24fffcdcfb4e8cf094168666e66c4a692cd1d75bc1923f39e31dfa0a92499cc6";
const GUARD_SHA = "931b0657adad48bdcb78d181a88b039e8f9d7ad659897ab76b7e5bf704ae1059";
const PROMPT_SHA = "69233058c1919b49738910901489766cdce210109af45bcea291a60219381e97";

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

test("vendored P807CQ runtime files match their frozen hashes", () => {
  const listed = readFileSync(path.join(root, "FROZEN.sha256"), "utf8")
    .trim()
    .split("\n")
    .map((line) => {
      const [hash, rel] = line.split(/\s+/, 2);
      return { hash, rel };
    });
  const onDisk = new Set(walk(frozen).map((full) => path.relative(frozen, full).split(path.sep).join("/")));
  assert.equal(onDisk.size, listed.length);
  for (const row of listed) {
    assert.equal(onDisk.has(row.rel), true, row.rel);
    const hash = createHash("sha256").update(readFileSync(path.join(frozen, row.rel))).digest("hex");
    assert.equal(hash, row.hash, row.rel);
  }
  assert.equal(
    listed.find((row) => row.rel.endsWith("g1_p807_abstention_dropped_citation_cand.py"))?.hash,
    CANDIDATE_SHA,
  );
  assert.equal(
    listed.find((row) => row.rel.endsWith("guard_p730_v13_fa4.py"))?.hash,
    GUARD_SHA,
  );
  assert.equal(listed.some((row) => row.hash === PROMPT_SHA), false);
  assert.equal([...onDisk].some((rel) => rel.includes("g1_v28_fa4.py")), false);
  assert.equal([...onDisk].some((rel) => rel.includes("p807cq_send")), false);
});

test("source headers follow the frozen guard pattern", () => {
  assert.equal(frozenSourceHeader("SO 85"), "[SO 85]");
  assert.equal(frozenSourceHeader("SR 20/1"), "[Speaker ruling 20/1]");
  assert.equal(frozenSourceHeader("Appendix D cl 3"), "[Appendix d cl 3]");
  assert.equal(frozenSourceHeader("not a citation"), null);
  const body = sourceBodyFromAuthorities([
    { citationLabel: "SO 85", sectionContent: "A member may speak when called." },
    { citationLabel: "QX 1", sectionContent: "ignored" },
  ]);
  assert.match(body, /^\[SO 85\]\nA member may speak when called\.\nStanding Orders 2026 excerpts:\n$/);
  assert.equal(body.includes("QX"), false);
  assert.equal(body.includes("ignored"), false);
});

test("served text keeps a residual and serves an edit", () => {
  assert.equal(servedTextAfterP807("keep", { status: "residual", text: "withheld" }), "keep");
  assert.equal(servedTextAfterP807("keep", { status: "g1v28_edited", text: "edited sentence." }), "edited sentence.");
  assert.equal(servedTextAfterP807("keep", { status: "clean", text: "   " }), "keep");
});

test("frozen candidate checks C1, C2 and C3 offline", () => {
  const run = spawnSync("python3", [runner, "--check"], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const report = JSON.parse(run.stdout) as {
    entry: string;
    p807_active: boolean;
    guard_version: string;
    guard_rules_sha256: string;
    c1_space_kept: boolean;
    c1_glued: boolean;
    c2_unflagged_kept: boolean;
    c2_stub: boolean;
    c3_comma_orphan_removed: number;
    c3_major_orphan_removed: number;
    c3_major_where_removed: boolean;
    clean_unchanged: boolean;
    abstain_text: string;
  };
  assert.equal(report.entry, "act_p807_abstention_dropped_citation_fix");
  assert.equal(report.p807_active, true);
  assert.equal(report.guard_version, "v1.3-FA4");
  assert.equal(report.guard_rules_sha256, "be778db7c2c7fcecc6daa06dfc0e47386e99ed8edf4eaa0bcb8a07d353f9ec88");
  assert.equal(report.c1_space_kept, true);
  assert.equal(report.c1_glued, false);
  assert.equal(report.c2_unflagged_kept, true);
  assert.equal(report.c2_stub, false);
  assert.equal(report.c3_comma_orphan_removed, 0);
  assert.equal(report.c3_major_orphan_removed, 1);
  assert.equal(report.c3_major_where_removed, true);
  assert.equal(report.clean_unchanged, true);
  assert.equal(
    report.abstain_text,
    "No answer is given: the supplied sources do not support an answer that passes the G1 condition check for this question.",
  );
});

test("applyP807cq leaves a plain cited sentence unchanged and reports a residual", async () => {
  const body = sourceBodyFromAuthorities([
    { citationLabel: "SO 85", sectionContent: "A member may speak in the House when called by the Speaker." },
  ]);
  const answer = "Bottom line: A member may speak in the House when called by the Speaker [SO 85].";
  const clean = await applyP807cq({ answer, body });
  assert.equal(clean.status, "clean");
  assert.equal(clean.text, answer);
  assert.equal(servedTextAfterP807(answer, clean), answer);

  const leave = await applyP807cq({
    answer: "Bottom line: A member may speak only with leave of the House [SO 85].",
    body,
  });
  assert.equal(leave.status, "residual");
  assert.equal(servedTextAfterP807(answer, leave), answer);
});
