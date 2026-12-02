import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  FALLBACK_NOTICE,
  OUTAGE_DRAFT_MARKER,
  OUTAGE_NOTICE_SECTION,
  UNCONFIRMED_CARD_HIDDEN,
  UNCONFIRMED_CARD_MARKER,
  UNCONFIRMED_PILL_NAME,
  UNCONFIRMED_PILL_SUFFIX,
  WITHHELD_BODY_LEAD,
  unconfirmedPillName,
} from "../lib/open-order/status-line";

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

test("approved wording: OUTAGE_NOTICE_SECTION (P-99a) value is byte-exact", () => {
  const bytes = Buffer.from(OUTAGE_NOTICE_SECTION, "utf8");
  assert.equal(bytes.toString("utf8"), "No answer to quote. Open Order could not check whether the listed sources apply to your question.");
  assert.equal(bytes.length, 97);
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    "2b447f976c67158fef1ef98de7aaf877cf073e79aca046d1c693c533e865c565",
  );
});

test("approved wording: FALLBACK_NOTICE (P-99e) value is byte-exact", () => {
  const bytes = Buffer.from(FALLBACK_NOTICE, "utf8");
  assert.equal(bytes.toString("utf8"), "No checked answer. Treat the listed sources as starting points only.");
  assert.equal(bytes.length, 68);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), "4aa2ae22dbe8cba173c3a49b04662ca48d9e95657708ea8aae7d170c924f8b42");
});

test("approved wording: OUTAGE_DRAFT_MARKER (P-99b) value is byte-exact", () => {
  const bytes = Buffer.from(OUTAGE_DRAFT_MARKER, "utf8");
  assert.equal(bytes.toString("utf8"), "Unchecked draft: do not quote");
  assert.equal(bytes.length, 29);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), "793eb64bc684ae3620de76fa3ce41813d5edddc85174d490cc6124c50477381b");
});

test("approved wording: UNCONFIRMED_CARD_MARKER (B-1 card word) value is byte-exact", () => {
  const bytes = Buffer.from(UNCONFIRMED_CARD_MARKER, "utf8");
  assert.equal(bytes.toString("utf8"), 'Unconfirmed');
  assert.equal(bytes.length, 11);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), "3229d16ca643cb8615493e849ef042cc687c7a94ac44b9b9131668cab75422d5");
});

test("approved wording: UNCONFIRMED_CARD_HIDDEN (B-1 hidden text) value is byte-exact", () => {
  const bytes = Buffer.from(UNCONFIRMED_CARD_HIDDEN, "utf8");
  assert.equal(bytes.toString("utf8"), ' source: not confirmed to apply to your question');
  assert.equal(bytes.length, 48);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), "7d301b340b9cfafb9a5548900c0fdbfd4ddadd247c85d879165b5e3747124fb0");
});

test("approved wording: UNCONFIRMED_PILL_SUFFIX (P-99c pill state) value is byte-exact", () => {
  const bytes = Buffer.from(UNCONFIRMED_PILL_SUFFIX, "utf8");
  assert.equal(bytes.toString("utf8"), ' · unconfirmed');
  assert.equal(bytes.length, 15);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), "a71dc6f8edef0dd27dd247c2d3f7018dcd93438053b4761bb672bfa3059b7b13");
});

test("approved wording: UNCONFIRMED_PILL_NAME (P-99d accessible name) value is byte-exact", () => {
  const bytes = Buffer.from(UNCONFIRMED_PILL_NAME, "utf8");
  assert.equal(bytes.toString("utf8"), '{corpusName} {label}, unconfirmed: not confirmed to apply to your question. Check it before relying on it.');
  assert.equal(bytes.length, 106);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), "be9654aae671813c4d8bdb608026bb4fd268df70aca5606c726014574d4c2f51");
});

test("approved wording: the P-99d name for SO 12 is the approved example", () => {
  assert.equal(
    unconfirmedPillName("Standing Orders", "SO 12"),
    "Standing Orders SO 12, unconfirmed: not confirmed to apply to your question. Check it before relying on it.",
  );
  assert.equal(`SO 12${UNCONFIRMED_PILL_SUFFIX}`, "SO 12 · unconfirmed");
});

test("approved wording: WITHHELD_BODY_LEAD (B-2b) value is byte-exact", () => {
  const bytes = Buffer.from(WITHHELD_BODY_LEAD, "utf8");
  assert.equal(bytes.toString("utf8"), "Relevant sources were found, but the draft answer did not pass the checks, so no answer is given");
  assert.equal(bytes.length, 96);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), "3d7deed564b76c01f75d362139a44c7f71093e96d9dfbb34f93606deb8b87563");
});
