// Visible text: README 17A with LIM-A, and the interfaces logging-claim fix. Static file checks only.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("README is the 17A text with the LIM-A block, marks removed", () => {
  const readme = read("README.md");
  assert.equal(createHash("sha256").update(readme).digest("hex"), "356a8f227a8e32cf3d15f1e853d441228493614d9d0747d544086c9bc202af2f");
  assert.ok(readme.startsWith("# Open Order\n"));
  assert.ok(readme.includes("## Status and limits\n\nIndependent experimental guidance \u2014 AI can be wrong. Verify official sources.\n"));
  assert.equal(/\[(?:reused|kept|adapted|NEW)\b/.test(readme), false);
  assert.equal(readme.includes("<<chosen LIM block"), false);
  assert.equal(readme.includes("<!--"), false, "the internal marker comment is gone");
  assert.equal(readme.includes("data/NOTICE.md"), false, "the NOTICE pointer moved to the CI-hygiene head");
  assert.equal(readme.includes("Standing Orders (2023)"), false);
});

test("interfaces.md no longer says search queries are logged", () => {
  const doc = read("docs/interfaces.md");
  assert.equal(doc.includes("search queries are logged"), false);
  assert.ok(doc.includes("removed its routine search-content log in November 2026"));
  assert.ok(read("components/open-order/LaunchNotice.tsx").includes("Open Order removed its routine application search-content log"));
});
