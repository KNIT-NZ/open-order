import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { applyP807cq, answerCheckUnavailableReport, p807NeedsRegen, P807_ABSTAIN_TEXT, textAfterP807 } from "../lib/p807cq/apply";
import { buildP807Exchange } from "../lib/p807cq/q04-prompt";
import { deriveScopeVerdict } from "../lib/p807cq/scope-verdicts";
import { frozenSourceHeader, sourceBodyFromAuthorities } from "../lib/p807cq/source-body";
import { askRoute } from "./answer-route-harness";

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
  assert.equal(frozenSourceHeader("48/2"), "[Speaker ruling 48/2]");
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

test("a residual abstains after two regens and an edit is served", () => {
  assert.equal(p807NeedsRegen("residual", 0), true);
  assert.equal(p807NeedsRegen("residual", 1), true);
  assert.equal(p807NeedsRegen("residual", 2), false);
  assert.equal(p807NeedsRegen("clean", 0), false);
  assert.equal(textAfterP807({ status: "residual", text: "withheld" }), P807_ABSTAIN_TEXT);
  assert.equal(textAfterP807({ status: "clean", text: "edited sentence." }), "edited sentence.");
  assert.equal(textAfterP807({ status: "clean", text: "   " }), P807_ABSTAIN_TEXT);
  const report = answerCheckUnavailableReport();
  assert.equal(report.message, "The answer check could not run. Please try again.");
  assert.equal("question" in report, false);
  assert.equal("answer" in report, false);
  assert.equal("prompt" in report, false);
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
    c3_entry_patched: boolean;
    c3_comma_where_kept: boolean;
    c3_comma_status: string;
    c3_semi_where_kept: boolean;
    c3_semi_status: string;
    c3_control_where_kept: boolean;
    c3_control_status: string;
    clean_unchanged: boolean;
    abstain_text: string;
    map_keeps_vendored: boolean;
    map_scratch_file_opens: boolean;
    map_no_double_rewrite: boolean;
  };
  assert.equal(report.entry, "act_p825_c3_p807cq");
  assert.equal(report.p807_active, true);
  assert.equal(report.guard_version, "v1.3-FA4");
  assert.equal(report.guard_rules_sha256, "be778db7c2c7fcecc6daa06dfc0e47386e99ed8edf4eaa0bcb8a07d353f9ec88");
  assert.equal(report.c1_space_kept, true);
  assert.equal(report.c1_glued, false);
  assert.equal(report.c2_unflagged_kept, true);
  assert.equal(report.c2_stub, false);
  assert.equal(report.c3_entry_patched, true);
  assert.equal(report.c3_comma_where_kept, true);
  assert.equal(report.c3_comma_status, "residual");
  assert.equal(report.c3_semi_where_kept, true);
  assert.equal(report.c3_semi_status, "residual");
  assert.equal(report.c3_control_where_kept, true);
  assert.equal(
    report.c3_control_status === "clean" || report.c3_control_status === "residual",
    false,
    "control text is served as an edit",
  );
  assert.equal(report.clean_unchanged, true);
  assert.equal(report.map_keeps_vendored, true);
  assert.equal(report.map_scratch_file_opens, true);
  assert.equal(report.map_no_double_rewrite, true);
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
  assert.equal(textAfterP807(clean), answer);

  const leave = await applyP807cq({
    answer: "Bottom line: A member may speak only with leave of the House [SO 85].",
    body,
  });
  assert.equal(leave.status, "residual");
  assert.equal(textAfterP807(leave), P807_ABSTAIN_TEXT);
});

test("the answer prompt uses the shared instructions, the question and derived verdicts", () => {
  const question = "May the House suspend the sitting?";
  const exchange = buildP807Exchange({
    question,
    authorities: [
      { citationLabel: "SO 1", sectionContent: "The House may suspend the sitting." },
      { citationLabel: "SR 19/5", sectionContent: "The Speaker may order a member to resume their seat." },
    ],
  });
  assert.match(exchange.systemInstruction, /You are answering a question about New Zealand parliamentary procedure/);
  assert.match(exchange.prompt, /Part 3, ANSWER/);
  assert.match(exchange.prompt, /Question:\nMay the House suspend the sitting\?/);
  assert.match(exchange.prompt, /\[SO 1\]\nThe House may suspend the sitting\./);
  assert.match(exchange.prompt, /\[Speaker ruling 19\/5\]/);
  assert.match(exchange.prompt, /SCOPE-VERDICT \[Speaker ruling 19\/5\]: /);
  assert.match(exchange.prompt, /SO 1: /);
  assert.equal(exchange.prompt.includes("H13"), false);
  assert.equal(exchange.body.includes("[SO 1]"), true);
  assert.equal(exchange.verdicts["19/5"] === "same act" || exchange.verdicts["19/5"] === "different act" || exchange.verdicts["19/5"] === "unknown", true);
});

test("scope verdicts are same act, different act, or unknown", () => {
  assert.equal(
    deriveScopeVerdict("May the House suspend the sitting?", "The House may suspend the sitting when the Speaker so decides."),
    "same act",
  );
  assert.equal(
    deriveScopeVerdict("May the House suspend the sitting?", "A member may move an amendment."),
    "different act",
  );
  assert.equal(deriveScopeVerdict("May the House suspend the sitting?", "See the note."), "unknown");
  assert.equal(
    deriveScopeVerdict(
      "May the Speaker suspend the sitting during translation?",
      "A member may move an amendment about translation.",
    ),
    "unknown",
  );
});

test("the route abstains after two residual checks and does not serve an unchecked draft", async () => {
  let checks = 0;
  const abstained = await askRoute({
    draft: "Bottom line:\nThe House may suspend the sitting [SO 1].\n",
    applyAnswerCheck: async () => {
      checks += 1;
      return { status: "residual", text: "still residual" };
    },
  });
  assert.equal(checks, 3);
  assert.equal(abstained.done.answerText, P807_ABSTAIN_TEXT);
  assert.equal(abstained.serverAnswerText, P807_ABSTAIN_TEXT);

  const unchecked = "UNIQUE UNGUARDED DRAFT [SO 1]";
  const failed = await askRoute({
    draft: `Bottom line:\n${unchecked}\n`,
    terminal: "error",
    applyAnswerCheck: async () => {
      throw new Error("p807cq_unavailable");
    },
  });
  assert.equal(failed.done.message, "The answer check could not run. Please try again.");
  assert.equal(failed.text.includes(unchecked), false);
  assert.equal(JSON.stringify(failed.done).includes("p807cq_unavailable"), false);
});

test("an edited answer is served even when a claim-support verifier would reject it", async () => {
  const edited = "Bottom line:\nThe House may suspend the sitting when the Speaker so decides [SO 1].";
  const result = await askRoute({
    draft: "Bottom line:\nThe House may suspend the sitting [SO 1].\n",
    applyAnswerCheck: async () => ({ status: "clean", text: edited }),
    route: async (request, deps) => {
      const { runAnswerRoute } = await import("../lib/open-order/answer-route");
      return runAnswerRoute(request, {
        ...deps,
        claimSupportVerifier: (check) => check.answerText === edited
          ? { ok: false, claims: 1, failedClaims: 1, codes: ["verify_no_witness"] }
          : { ok: true, claims: 1 },
      });
    },
  });
  assert.equal(result.done.answerText, edited);
  assert.equal(result.serverAnswerText, edited);
  const removals = (result.done.trace as { claimRemovalCounts?: Record<string, number> }).claimRemovalCounts ?? {};
  assert.equal(removals.verify_unverified_serve, undefined);
});
