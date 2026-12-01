import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { OUTAGE_NOTICE_SECTION } from "../lib/open-order/status-line";

// The wording is pinned by digest because the strings may live only in status-line.ts.

test("approved wording: status-line header comment (line 1) is byte-exact", () => {
  const bytes = readFileSync(new URL("../lib/open-order/status-line.ts", import.meta.url));
  const line = bytes.subarray(0, bytes.indexOf(0x0a));
  assert.equal(line.length, 110);
  assert.equal(
    createHash("sha256").update(line).digest("hex"),
    "c32d4c6c1a8bedf4d9735911771c3709bb804ac8a839ff07f9cdeee6daf0da4e",
  );
});

test("approved wording: OUTAGE_NOTICE_SECTION value is byte-exact", () => {
  const bytes = Buffer.from(OUTAGE_NOTICE_SECTION, "utf8");
  assert.equal(bytes.length, 126);
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    "16c0d74a3a4a581b5365e52d724d2cc02ab229d70ba9e085837ab9964a9c46ea",
  );
});
