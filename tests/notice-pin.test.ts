// data/NOTICE.md carries the attribution for the parliamentary material. Any change to it
// must be deliberate, so the whole file is pinned by sha256.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

const NOTICE_SHA256 = "1f399f86f28da77d007ef0d382d5f06b925c840aadfc69ee961df32994205e63";

test("data/NOTICE.md matches its pinned sha256", () => {
  const bytes = readFileSync(new URL("../data/NOTICE.md", import.meta.url));
  assert.equal(createHash("sha256").update(bytes).digest("hex"), NOTICE_SHA256);
});
