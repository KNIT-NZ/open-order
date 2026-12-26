// Synthetic questions only. A committed tree is not added here.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { askedTokens, parserCommand } from "../lib/ai/ask";
import { structuredAskedActs, structuredGoverning } from "../lib/ai/structured-authority";

const PARSER_ENV = "OPEN_ORDER_DEPENDENCY_PARSER";
const live = "May a member accept a closure motion today?";
const blocked = "May a member accept a closure motion tomorrow?";
const supplied = "May a member accept a closure motion this afternoon?";
const selectorOff = "May a member present a petition tonight?";

const closureTokens = [
  { i: 0, text: "May", lemma: "may", pos: "AUX", tag: "MD", dep: "aux", head: 3, morph: "VerbForm=Fin" },
  { i: 1, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 2, morph: "Definite=Ind|PronType=Art" },
  { i: 2, text: "member", lemma: "member", pos: "NOUN", tag: "NN", dep: "nsubj", head: 3, morph: "Number=Sing" },
  { i: 3, text: "accept", lemma: "accept", pos: "VERB", tag: "VB", dep: "ROOT", head: 3, morph: "VerbForm=Inf" },
  { i: 4, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 6, morph: "Definite=Ind|PronType=Art" },
  { i: 5, text: "closure", lemma: "closure", pos: "ADJ", tag: "JJ", dep: "compound", head: 6, morph: "Degree=Pos" },
  { i: 6, text: "motion", lemma: "motion", pos: "NOUN", tag: "NN", dep: "dobj", head: 3, morph: "Number=Sing" },
  { i: 7, text: "today", lemma: "today", pos: "NOUN", tag: "NN", dep: "npadvmod", head: 3, morph: "Number=Sing" },
  { i: 8, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 3, morph: "PunctType=Peri" },
];

function configuredParser(): string {
  return process.env[PARSER_ENV] || parserCommand();
}

const VERSION_PROBE = [
  "import importlib.util, sys",
  "spec = importlib.util.spec_from_file_location('dependency_parser', sys.argv[1])",
  "mod = importlib.util.module_from_spec(spec)",
  "spec.loader.exec_module(mod)",
  "nlp = mod.load_parser()",
  "ok = mod.spacy.__version__ == '3.8.21' and nlp.meta.get('version') == '3.8.0'",
  "raise SystemExit(0 if ok else 1)",
].join("\n");

function parserAvailability(command: string): "ready" | "absent" | "rejected" {
  const script = fileURLToPath(new URL("../lib/ai/dependency_parser.py", import.meta.url));
  const presence = spawnSync(command, ["-c", "import sys; raise SystemExit(0)"], { encoding: "utf8", timeout: 30000 });
  if (presence.error && (presence.error as NodeJS.ErrnoException).code === "ENOENT") return "absent";
  if (presence.error || presence.status !== 0) return "rejected";
  const probe = spawnSync(command, ["-c", VERSION_PROBE, script], {
    encoding: "utf8",
    timeout: 30000,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONUNBUFFERED: "1", PYTHONNOUSERSITE: "1" },
  });
  return probe.status === 0 ? "ready" : "rejected";
}

test("a question with no stored tree follows the configured parser and a missed parse does not stick", () => {
  const recovery = process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
  const parser = process.env[PARSER_ENV];
  const extra = process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;
  try {
    process.env.OPEN_ORDER_AUTHORITY_RECOVERY = "1";
    delete process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;
    const availability = parserAvailability(configuredParser());
    if (availability === "rejected") assert.fail("pinned spaCy 3.8.21 and en_core_web_sm 3.8.0 did not load");
    const ready = availability === "ready";

    if (ready) {
      const tokens = askedTokens(live);
      assert.ok(tokens && tokens.length > 1);
      assert.equal(tokens.some((token) => token.dep === "ROOT"), true);
      assert.deepEqual(structuredAskedActs(live), ["pa-258"]);
      assert.deepEqual(structuredGoverning(live), ["68/1"]);
    } else {
      assert.equal(askedTokens(live), null);
      assert.deepEqual(structuredAskedActs(live), []);
      assert.deepEqual(structuredGoverning(live), []);
    }

    process.env[PARSER_ENV] = "false";
    assert.equal(askedTokens(blocked), null);
    assert.deepEqual(structuredAskedActs(blocked), []);
    assert.deepEqual(structuredGoverning(blocked), []);
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
    if (ready) {
      assert.deepEqual(structuredAskedActs(blocked), ["pa-258"]);
      assert.deepEqual(structuredGoverning(blocked), ["68/1"]);
    } else {
      assert.deepEqual(structuredAskedActs(blocked), []);
      assert.deepEqual(structuredGoverning(blocked), []);
    }

    process.env[PARSER_ENV] = "false";
    const dir = mkdtempSync(join(tmpdir(), "dependency-extra-"));
    const path = join(dir, "extra.json");
    writeFileSync(path, JSON.stringify({ questions: [{ question: supplied, tokens: closureTokens }] }));
    process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA = path;
    assert.deepEqual(structuredAskedActs(supplied), ["pa-258"]);
    assert.deepEqual(structuredGoverning(supplied), ["68/1"]);

    delete process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
    delete process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
    assert.deepEqual(structuredAskedActs(selectorOff), []);
    assert.deepEqual(structuredGoverning(selectorOff), []);
  } finally {
    if (recovery === undefined) delete process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
    else process.env.OPEN_ORDER_AUTHORITY_RECOVERY = recovery;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
    if (extra === undefined) delete process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;
    else process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA = extra;
  }
});

test("one parser process serves a later question and a failed parser is released", async () => {
  const parser = process.env[PARSER_ENV];
  const recovery = process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
  const availability = parserAvailability(configuredParser());
  if (availability === "absent") return;
  if (availability === "rejected") assert.fail("pinned spaCy 3.8.21 and en_core_web_sm 3.8.0 did not load");
  const dir = mkdtempSync(join(tmpdir(), "parser-process-"));
  const starts = join(dir, "starts");
  const wrapper = join(dir, "parser");
  const interpreter = configuredParser();
  writeFileSync(wrapper, `#!/bin/sh\necho 1 >> '${starts}'\nexec '${interpreter}' "$@"\n`);
  chmodSync(wrapper, 0o755);
  try {
    process.env.OPEN_ORDER_AUTHORITY_RECOVERY = "1";
    process.env[PARSER_ENV] = wrapper;
    const [first, second] = await Promise.all([
      Promise.resolve().then(() => askedTokens(live)),
      Promise.resolve().then(() => askedTokens(blocked)),
    ]);
    assert.equal(first?.some((token) => token.text === "today"), true);
    assert.equal(second?.some((token) => token.text === "tomorrow"), true);
    assert.equal(readFileSync(starts, "utf8").trim().split("\n").length, 1);
    assert.deepEqual(structuredAskedActs(blocked), ["pa-258"]);
    assert.deepEqual(structuredGoverning(blocked), ["68/1"]);
    process.env[PARSER_ENV] = "false";
    const missed = "May a member accept a closure motion this evening?";
    assert.equal(askedTokens(missed), null);
    assert.deepEqual(structuredAskedActs(missed), []);
    process.env[PARSER_ENV] = wrapper;
    assert.deepEqual(structuredAskedActs(missed), ["pa-258"]);
    assert.deepEqual(structuredGoverning(missed), ["68/1"]);
    assert.equal(readFileSync(starts, "utf8").trim().split("\n").length, 2);
  } finally {
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
    if (recovery === undefined) delete process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
    else process.env.OPEN_ORDER_AUTHORITY_RECOVERY = recovery;
  }
});

test("an interpreter that already has the pinned packages is not shadowed", () => {
  const availability = parserAvailability(configuredParser());
  if (availability === "absent") return;
  if (availability === "rejected") assert.fail("pinned spaCy 3.8.21 and en_core_web_sm 3.8.0 did not load");
  const parser = process.env[PARSER_ENV];
  const pythonPath = process.env.PYTHONPATH;
  const dir = mkdtempSync(join(tmpdir(), "pinned-spacy-"));
  mkdirSync(join(dir, "spacy-3.8.21.dist-info"));
  mkdirSync(join(dir, "en_core_web_sm-3.8.0.dist-info"));
  mkdirSync(join(dir, "spacy"));
  writeFileSync(join(dir, "spacy-3.8.21.dist-info", "METADATA"), "Metadata-Version: 2.1\nName: spacy\nVersion: 3.8.21\n");
  writeFileSync(join(dir, "en_core_web_sm-3.8.0.dist-info", "METADATA"), "Metadata-Version: 2.1\nName: en-core-web-sm\nVersion: 3.8.0\n");
  writeFileSync(join(dir, "spacy", "__init__.py"), "raise RuntimeError('interpreter pin')\n");
  const shadowed = "May a member accept a closure motion this evening?";
  try {
    delete process.env[PARSER_ENV];
    process.env.PYTHONPATH = dir;
    assert.equal(askedTokens(shadowed), null);
    delete process.env.PYTHONPATH;
    const tokens = askedTokens(shadowed);
    assert.equal(tokens?.some((token) => token.text === "evening"), true);
  } finally {
    if (pythonPath === undefined) delete process.env.PYTHONPATH;
    else process.env.PYTHONPATH = pythonPath;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});

test("selector-off does not start the parser and does not cache that abstention", () => {
  const availability = parserAvailability(configuredParser());
  if (availability === "absent") return;
  if (availability === "rejected") assert.fail("pinned spaCy 3.8.21 and en_core_web_sm 3.8.0 did not load");
  const parser = process.env[PARSER_ENV];
  const recovery = process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
  const dir = mkdtempSync(join(tmpdir(), "parser-off-"));
  const starts = join(dir, "starts");
  const wrapper = join(dir, "parser");
  const interpreter = configuredParser();
  writeFileSync(wrapper, `#!/bin/sh\necho 1 >> '${starts}'\nexec '${interpreter}' "$@"\n`);
  chmodSync(wrapper, 0o755);
  const morning = "May a member accept a closure motion this morning?";
  try {
    process.env[PARSER_ENV] = wrapper;
    delete process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
    assert.deepEqual(structuredAskedActs(morning), []);
    assert.deepEqual(structuredGoverning(morning), []);
    assert.equal(existsSync(starts), false);
    process.env.OPEN_ORDER_AUTHORITY_RECOVERY = "1";
    assert.deepEqual(structuredAskedActs(morning), ["pa-258"]);
    assert.deepEqual(structuredGoverning(morning), ["68/1"]);
    assert.equal(readFileSync(starts, "utf8").trim().split("\n").length, 1);
  } finally {
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
    if (recovery === undefined) delete process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
    else process.env.OPEN_ORDER_AUTHORITY_RECOVERY = recovery;
  }
});

test("extension matching rejects a mixed or wrong-architecture tree", () => {
  const command = configuredParser();
  const availability = parserAvailability(command);
  if (availability !== "ready") return;
  const root = mkdtempSync(join(tmpdir(), "ext-match-"));
  const version = spawnSync(command, ["-c", "import sys; print(f'{sys.version_info.major}{sys.version_info.minor}')"], { encoding: "utf8" }).stdout.trim();
  const make = (dir: string, names: string[]) => {
    mkdirSync(dir, { recursive: true });
    for (const name of names) writeFileSync(join(dir, name), "");
  };
  make(join(root, "only"), [`cy.cpython-${version}-x86_64-linux-gnu.so`, "libscipy_openblas64_-shared.so"]);
  make(join(root, "mixed"), [`cy.cpython-${version}-x86_64-linux-gnu.so`, "cy.cpython-39-x86_64-linux-gnu.so"]);
  make(join(root, "arm"), [`cy.cpython-${version}-aarch64-linux-gnu.so`]);
  make(join(root, "blas"), ["libscipy_openblas64_-shared.so"]);
  const script = fileURLToPath(new URL("../lib/ai/dependency_parser.py", import.meta.url));
  const probe = [
    "import importlib.util, sys",
    "spec = importlib.util.spec_from_file_location('dependency_parser', sys.argv[1])",
    "mod = importlib.util.module_from_spec(spec)",
    "spec.loader.exec_module(mod)",
    "root = sys.argv[2]",
    "print(mod.extensions_match(root + '/only'))",
    "print(mod.extensions_match(root + '/mixed'))",
    "print(mod.extensions_match(root + '/arm'))",
    "print(mod.extensions_match(root + '/blas'))",
  ].join("\n");
  const run = spawnSync(command, ["-c", probe, script, root], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, "True\nFalse\nFalse\nFalse\n");
});
