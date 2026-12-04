import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { RECORD_EMPTY, RECORD_INTRO } from "../lib/open-order/corrections-wording";

// Pins the schema of the public correction record and the shape of the correction issue form.

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const FORM_PATH = ".github/ISSUE_TEMPLATE/correction.yml";
const CONFIG_PATH = ".github/ISSUE_TEMPLATE/config.yml";

const COLUMNS = [
  "id",
  "recorded",
  "affected",
  "what_was_wrong",
  "authority",
  "correct_position",
  "effect",
  "classification",
  "fix",
  "commit",
  "regression_test",
  "confirmed_by",
  "credit",
] as const;

const EFFECTS = ["changed", "withdrawn", "made conditional", "coverage changed"];
const CLASSIFICATIONS = ["ANSWER", "INTEGRATION", "MODEL", "UNDETERMINED"];

// Form fields that correspond to a record column use the column name as their id.
const FORM_IDS = ["what_was_wrong", "authority", "answer_part", "when_used", "privacy_screen", "credit"];
const FORM_IDS_MAPPED_TO_COLUMNS = ["what_was_wrong", "authority", "credit"];

const cells = (row: string) => {
  assert.ok(row.startsWith("|") && row.endsWith("|"), `not a table row: ${row}`);
  return row.slice(1, -1).split("|").map((cell) => cell.trim());
};

test("corrections record: header row has the exact columns in order", () => {
  const rows = read("CORRECTIONS.md").split("\n").filter((line) => line.startsWith("|"));
  assert.ok(rows.length >= 2, "the record table is missing");
  assert.deepEqual(cells(rows[0]), [...COLUMNS]);
  const separator = cells(rows[1]);
  assert.equal(separator.length, COLUMNS.length);
  for (const cell of separator) assert.match(cell, /^:?-{3,}:?$/);
});

test("corrections record: the table is empty", () => {
  const rows = read("CORRECTIONS.md").split("\n").filter((line) => line.trimStart().startsWith("|"));
  assert.equal(rows.length, 2, "the record table must hold only the header and separator rows");
});

test("corrections record: schema comment matches the header and value sets", () => {
  const block = read("CORRECTIONS.md").match(/<!-- corrections-record schema v1\n([\s\S]*?)\n-->/);
  assert.ok(block, "schema comment is missing");
  const fields = new Map(
    block[1].split("\n").map((line) => {
      const at = line.indexOf(": ");
      return [line.slice(0, at), line.slice(at + 2)] as const;
    }),
  );
  assert.deepEqual([...fields.keys()], ["columns", "id", "effect", "classification"]);
  assert.deepEqual(fields.get("columns")?.split(", "), [...COLUMNS]);
  assert.equal(fields.get("id"), "1, 2, 3, ...");
  assert.doesNotMatch(read("CORRECTIONS.md"), /\b[A-Z]+-[0-9]/);
  assert.deepEqual(fields.get("effect")?.split(" | "), EFFECTS);
  assert.deepEqual(fields.get("classification")?.split(" | "), CLASSIFICATIONS);
});

test("corrections record: visible prose is the title, the intro and the empty state only", () => {
  const prose = read("CORRECTIONS.md")
    .replace(/<!--[\s\S]*?-->/g, "")
    .split("\n")
    .filter((line) => line.trim() !== "" && !line.startsWith("|"));
  assert.deepEqual(prose, ["# Corrections", RECORD_INTRO, RECORD_EMPTY]);
});

const formIds = (yaml: string) =>
  yaml
    .split("\n")
    .map((line) => line.match(/^ {4}id: ([a-z_]+)$/))
    .filter((match): match is RegExpMatchArray => match !== null)
    .map((match) => match[1]);

test("correction form: field ids are fixed and line up with record columns", () => {
  const ids = formIds(read(FORM_PATH));
  assert.deepEqual(ids, FORM_IDS);
  const columns: readonly string[] = COLUMNS;
  for (const id of FORM_IDS_MAPPED_TO_COLUMNS) assert.ok(columns.includes(id), `${id} is not a record column`);
  for (const id of ids.filter((value) => !FORM_IDS_MAPPED_TO_COLUMNS.includes(value))) {
    assert.equal(columns.includes(id), false, `${id} must not share a name with a record column`);
  }
});

// The config contact link may carry exactly this one url. It is removed once and the
// unchanged prefilled-link check runs over what is left. The issue form allows no link.
const CONFIG_ALLOWED_URL = "https://openorder.knit.nz/corrections";
const PREFILLED_LINK = /https?:|issues\/new|[?&](?:title|body|labels|template)=/;
const linkCheckText = (path: string, yaml: string) => (path === CONFIG_PATH ? yaml.replace(CONFIG_ALLOWED_URL, "") : yaml);

test("correction form and config: nothing is prefilled", () => {
  for (const path of [FORM_PATH, CONFIG_PATH]) {
    const yaml = read(path);
    assert.doesNotMatch(yaml, /^\s*(?:-\s+)?(?:value|placeholder|title|assignees|projects|render|default):/m, `${path} prefills content`);
    assert.doesNotMatch(linkCheckText(path, yaml), PREFILLED_LINK, `${path} carries a prefilled link`);
  }
  const required = [...read(FORM_PATH).matchAll(/required: (true|false)/g)].map((match) => match[1]);
  assert.deepEqual(required, ["true", "true", "false", "false", "true", "false"]);
});

test("correction config: only the one allowed url passes the link check", () => {
  const line = (url: string) => `    url: "${url}"\n`;
  const ok = line(CONFIG_ALLOWED_URL);
  assert.doesNotMatch(linkCheckText(CONFIG_PATH, ok), PREFILLED_LINK);
  const rejected = [
    ok + line(CONFIG_ALLOWED_URL.replace("/corrections", "/other")),
    ok + line(CONFIG_ALLOWED_URL),
    ok + line("issues/new/choose"),
    line(`${CONFIG_ALLOWED_URL}?title=x`),
    line(CONFIG_ALLOWED_URL.replace("https:", "http:")),
  ];
  for (const text of rejected) assert.match(linkCheckText(CONFIG_PATH, text), PREFILLED_LINK, text);
  assert.match(linkCheckText(FORM_PATH, ok), PREFILLED_LINK);
});
