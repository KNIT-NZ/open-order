// data/NOTICE.md carries the attribution for the parliamentary material. Any change to it
// must be deliberate, so the whole file is pinned by sha256.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

const NOTICE_SHA256 = "c417d3259ac40f98b3a5a0bc1ac2691bea3ed417b5fe49b0e654746b6ab5a1ed";

test("data/NOTICE.md matches its pinned sha256", () => {
  const bytes = readFileSync(new URL("../data/NOTICE.md", import.meta.url));
  assert.equal(createHash("sha256").update(bytes).digest("hex"), NOTICE_SHA256);
});
