import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_ACTID_SOURCE_PATH,
  PINNED_ACTID_SOURCE_SHA256,
  actIdOf,
  canonicalJson,
  compareActs,
  loadActIdSource,
  resolveActId,
  sameAct,
  verifyAndParseActIdSource,
  type ActIdSource,
} from "../lib/authority/actid-source";

const GOLDEN_TEXT = String.raw`{"format":"actid-source-v2-rev-c","note":"em—dash \"quote\" \\slash\nline","rulings":{},"source_sha256":"8b9ee4d36e5b4b96c53aa2900a8515176935b2deccd4ae53011cbaba03595388","units":{"so-1":{"acts":[],"found":true,"pins":{"so-1":{"acts":["act.so-1.a01"],"exemption":false,"multi":false}},"unit_act":"act.so-1.a01"}}}`;
const GOLDEN_FILE_SHA256 = "f0e08bf571f3ec1ec7ec0695adfd00dbc82234821c93907c5a37989e22193c05";
const GOLDEN_INNER_SHA256 = "8b9ee4d36e5b4b96c53aa2900a8515176935b2deccd4ae53011cbaba03595388";

type Seal = {
  bytes: Uint8Array;
  sha256: string;
  source: ActIdSource;
};

function sha256(bytes: Uint8Array | string): string {
  const hash = createHash("sha256");
  if (typeof bytes === "string") hash.update(bytes, "utf8");
  else hash.update(bytes);
  return hash.digest("hex");
}

function seal(document: Record<string, unknown>): Seal {
  const copy: Record<string, unknown> = { ...document, format: "actid-source-v2-rev-c" };
  delete copy.source_sha256;
  const sourceSha256 = sha256(canonicalJson(copy));
  const full = { ...copy, source_sha256: sourceSha256 };
  const text = canonicalJson(full);
  const bytes = new TextEncoder().encode(text);
  const fileSha256 = sha256(bytes);
  return { bytes, sha256: fileSha256, source: verifyAndParseActIdSource(bytes, fileSha256) };
}

function withTempFile(bytes: Uint8Array, run: (filePath: string) => void): void {
  const dir = mkdtempSync(path.join(tmpdir(), "actid-source-"));
  const filePath = path.join(dir, "source.json");
  writeFileSync(filePath, bytes);
  try {
    run(filePath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function fixture(): ActIdSource {
  return seal({
    units: {
      "so-386": {
        found: true,
        unit_act: null,
        pins: { "so-386": { acts: ["act.so-386.a01"], exemption: false, multi: false } },
        acts: [],
      },
      "so-399": {
        found: true,
        pins: { "so-399(2)": { acts: ["act.so-399.a02"], exemption: false, multi: false } },
        acts: [],
      },
      "appendix-b-cl-1": {
        found: true,
        pins: { "appendix-b-cl-1": { acts: ["act.appendix-b-cl-1.a01"], exemption: false, multi: false } },
        acts: [],
      },
      "so-10": {
        found: true,
        pins: { "so-10": { acts: ["act.so-10.a01"], exemption: true, multi: false, basis: "EXEMPTION" } },
        acts: [],
      },
      "so-11": {
        found: true,
        pins: { "so-11": { acts: ["act.so-11.a01"], exemption: false, multi: true, basis: "MULTI_PARAGRAPHS" } },
        acts: [],
      },
      "so-12": {
        found: true,
        pins: { "so-12": { acts: ["act.so-12.a01"], exemption: false, multi: true, basis: "REVIEWED_SPLIT_SHARED_PIN" } },
        acts: [],
      },
      "so-13": {
        found: true,
        pins: { "so-13": { acts: ["act.so-13.a01"], exemption: false, multi: true, basis: "REVIEWED_SPLIT_PARENT" } },
        acts: [],
      },
      "so-20": {
        found: true,
        unit_act: "act.so-20.a01",
        pins: {},
        acts: [],
      },
      "so-21": {
        found: true,
        unit_act: "  ",
        pins: {},
        acts: [],
      },
      "so-22": {
        found: false,
        unit_act: "act.so-22.a01",
        pins: { "so-22": { acts: ["act.so-22.a01"], exemption: false, multi: false } },
        acts: [],
      },
      "so-23": {
        found: true,
        pins: {
          "so-23": { acts: [" act.so-23.a01 "], exemption: false, multi: false },
          "so-23(2)": { acts: ["act.so-23.a02", "act.so-23.a03"], exemption: false, multi: false },
        },
        acts: [],
      },
      "so-388": {
        found: true,
        pins: { "so-388(b)": { acts: null, exemption: false, multi: true, basis: "REVIEWED_SPLIT_PARENT" } },
        acts: [{ act_id: "act.so-388.a02", pin: "so-388(b)", exemption: false }],
      },
      "so-389": {
        found: true,
        pins: { "so-389": { acts: null, exemption: false, multi: true } },
        acts: [{ act_id: "act.so-389.a02", pin: "so-389", exemption: true }],
      },
      "so-390": {
        found: false,
        pins: {},
        acts: [{ act_id: "act.so-390.a01", pin: "so-390", exemption: false }],
      },
    },
    rulings: {
      "103/6": { act_id: "act.so-386.a01", basis: "EXPLICIT_SINGLE_PIN_SINGLE_ACT", named_pins: ["so-386"] },
      "102/2": { act_id: "act.so-386.a01", basis: "NAMES_SEVERAL_PINS", named_pins: ["so-386", "so-399(2)"] },
      "102/9": { act_id: "act.other.a09", basis: "EXPLICIT_SINGLE_PIN_SINGLE_ACT", named_pins: ["so-386"] },
      "1/1": { act_id: "act.so-386.a01", basis: "NAMES_NO_SO", named_pins: [] },
      "1/2": { act_id: "  ", basis: "EXPLICIT_SINGLE_PIN_SINGLE_ACT", named_pins: ["so-386"] },
      "181/5": {
        act_id: "act.so-388.a02",
        basis: "REVIEWED_SPLIT_ATTACHMENT",
        named_pins: ["so-388(b)"],
        review_record_sha256: "1a75624a3e2ccbf0505ea62cebafb87441b651ff61856ac317117e3b63b303be",
      },
      "181/6": {
        act_id: "act.so-388.a02",
        basis: "REVIEWED_SPLIT_ATTACHMENT",
        named_pins: ["so-388(b)"],
      },
      "181/7": {
        act_id: "act.so-388.a99",
        basis: "REVIEWED_SPLIT_ATTACHMENT",
        named_pins: ["so-388(b)"],
        review_record_sha256: "abc",
      },
      "181/8": {
        act_id: "act.so-389.a02",
        basis: "REVIEWED_SPLIT_ATTACHMENT",
        named_pins: ["so-389"],
        review_record_sha256: "abc",
      },
      "181/9": {
        act_id: "act.so-388.a02",
        basis: "REVIEWED_SPLIT_ATTACHMENT",
        named_pins: ["so-388(b)"],
        review_record_sha256: "   ",
      },
      "190/1": {
        act_id: "act.so-390.a01",
        basis: "REVIEWED_SPLIT_ATTACHMENT",
        named_pins: ["so-390"],
        review_record_sha256: "abc",
      },
    },
  }).source;
}

test("canonical JSON sorts keys and keeps raw non-ASCII text", () => {
  assert.equal(
    canonicalJson({ b: 1, a: { d: "é—", c: [true, null, "x\"y"] } }),
    String.raw`{"a":{"c":[true,null,"x\"y"],"d":"é—"},"b":1}`,
  );
  assert.equal(canonicalJson("\b\f\n\r\t"), String.raw`"\b\f\n\r\t"`);
  assert.equal(canonicalJson({ z: "\u0001" }), String.raw`{"z":"\u0001"}`);
});

test("a sealed golden file verifies and resolves its single act", () => {
  assert.equal(sha256(GOLDEN_TEXT), GOLDEN_FILE_SHA256);
  const source = verifyAndParseActIdSource(new TextEncoder().encode(GOLDEN_TEXT), GOLDEN_FILE_SHA256);
  assert.equal(source.format, "actid-source-v2-rev-c");
  assert.equal(source.source_sha256, GOLDEN_INNER_SHA256);
  assert.deepEqual(resolveActId(source, "[SO 1]"), { actId: "act.so-1.a01", reason: "PIN_ACT" });
  assert.equal(PINNED_ACTID_SOURCE_SHA256.length, 64);
});

test("bracketed standing orders, an appendix, and canonical pin keys resolve one act", () => {
  const source = fixture();
  assert.equal(resolveActId(source, "[SO 386]").actId, "act.so-386.a01");
  assert.equal(resolveActId(source, "so-386").actId, "act.so-386.a01");
  assert.equal(resolveActId(source, "[SO 399(2)]").actId, "act.so-399.a02");
  assert.equal(resolveActId(source, "so-399(2)").actId, "act.so-399.a02");
  assert.equal(resolveActId(source, "[Appendix B cl 1]").actId, "act.appendix-b-cl-1.a01");
  assert.equal(resolveActId(source, "appendix-b-cl-1").actId, "act.appendix-b-cl-1.a01");
  assert.equal(resolveActId(source, "[SR 103/6]").actId, "act.so-386.a01");
  assert.equal(resolveActId(source, "[Speaker ruling 103/6]").actId, "act.so-386.a01");
  assert.equal(actIdOf(source, "[SO 20]"), "act.so-20.a01");
  assert.equal(resolveActId(source, "[SO 21]").actId, null);
  assert.equal(resolveActId(source, "[SO 22]").actId, null);
  assert.equal(resolveActId(source, "[SO 23]").actId, null);
  assert.equal(resolveActId(source, "[SO 23(2)]").actId, null);
  assert.equal(resolveActId(source, "[SO 999]").actId, null);
});

test("unparsed labels, empty strings, and ruling suffixes are refused", () => {
  const source = fixture();
  for (const label of ["", "   ", " [SO 386]", "[SO 386] ", "[SR 162/1(2)]", "[Speaker ruling 162/1(a)]", "162/1", "not a label", "[SR 103/6 extra]"]) {
    assert.deepEqual(resolveActId(source, label), { actId: null, reason: "LABEL_UNPARSED" });
  }
  assert.equal(resolveActId(source, "[SR 999/9]").actId, null);
  assert.notEqual(resolveActId(source, "[SR 999/9]").reason, "LABEL_UNPARSED");
});

test("a file hash mismatch throws and the loader returns null", () => {
  const sealed = seal({ units: { "so-1": { found: true, unit_act: "act.so-1.a01", pins: {}, acts: [] } }, rulings: {} });
  const wrong = "0".repeat(64);
  assert.throws(() => verifyAndParseActIdSource(sealed.bytes, wrong), /file hash/);
  assert.throws(() => verifyAndParseActIdSource(sealed.bytes), /file hash/);
  withTempFile(sealed.bytes, (filePath) => {
    assert.equal(loadActIdSource(filePath, wrong), null);
    assert.equal(loadActIdSource(filePath), null);
    assert.equal(loadActIdSource(filePath, sealed.sha256)?.source_sha256, sealed.source.source_sha256);
  });
});

test("an inner hash tamper throws after the outer hash is recomputed", () => {
  const sealed = seal({
    units: { "so-1": { found: true, unit_act: "act.so-1.a01", pins: {}, acts: [] } },
    rulings: {},
    note: "kept",
  });
  const parsed = JSON.parse(new TextDecoder().decode(sealed.bytes)) as Record<string, unknown>;
  parsed.note = "tampered";
  const text = canonicalJson(parsed);
  const tampered = new TextEncoder().encode(text);
  const outer = sha256(tampered);
  assert.notEqual(outer, sealed.sha256);
  assert.throws(() => verifyAndParseActIdSource(tampered, outer), /inner hash/);
});

test("an exempt pin resolves to null", () => {
  const source = fixture();
  assert.equal(resolveActId(source, "[SO 10]").actId, null);
  assert.equal(resolveActId(source, "so-10").actId, null);
  assert.equal(sameAct(source, "[SO 10]", "act.so-10.a01"), "code-unknown");
});

test("a multi pin, including a reviewed shared pin, resolves to null for a bare standing order", () => {
  const source = fixture();
  assert.equal(resolveActId(source, "[SO 11]").actId, null);
  assert.equal(resolveActId(source, "[SO 12]").actId, null);
  assert.equal(resolveActId(source, "[SO 13]").actId, null);
  assert.equal(actIdOf(source, "so-12"), null);
});

test("a ruling with several named pins or a mismatched act id resolves to null", () => {
  const source = fixture();
  assert.equal(resolveActId(source, "[SR 102/2]").actId, null);
  assert.equal(resolveActId(source, "[SR 1/1]").actId, null);
  assert.equal(resolveActId(source, "[SR 102/9]").actId, null);
  assert.equal(resolveActId(source, "[Speaker ruling 1/2]").actId, null);
});

test("a reviewed split attachment resolves only with a review record and a matching act", () => {
  const source = fixture();
  assert.equal(resolveActId(source, "[SR 181/5]").actId, "act.so-388.a02");
  assert.equal(resolveActId(source, "[Speaker ruling 181/5]").actId, "act.so-388.a02");
  assert.equal(resolveActId(source, "so-388(b)").actId, null);
  assert.equal(resolveActId(source, "[SR 181/6]").actId, null);
  assert.equal(resolveActId(source, "[SR 181/7]").actId, null);
  assert.equal(resolveActId(source, "[SR 181/8]").actId, null);
  assert.equal(resolveActId(source, "[SR 181/9]").actId, null);
  assert.equal(resolveActId(source, "[SR 190/1]").actId, null);
});

test("comparisons are same only on exact equality and code-unknown when either side is unresolved", () => {
  const source = fixture();
  assert.equal(sameAct(source, "[SO 386]", "act.so-386.a01"), "same");
  assert.equal(sameAct(source, "[SO 386]", "act.so-399.a02"), "different");
  assert.equal(sameAct(source, "[SO 386]", ""), "code-unknown");
  assert.equal(sameAct(source, "[SO 386]", "   "), "code-unknown");
  assert.equal(sameAct(source, "[SO 386]", " act.so-386.a01 "), "code-unknown");
  assert.equal(sameAct(source, "[SO 386]", null), "code-unknown");
  assert.equal(sameAct(source, "[SO 11]", "act.so-11.a01"), "code-unknown");
  assert.equal(sameAct(source, "", "act.so-386.a01"), "code-unknown");
  assert.equal(sameAct(null, "[SO 386]", "act.so-386.a01"), "code-unknown");
  assert.equal(compareActs(source, "[SO 386]", "so-386"), "same");
  assert.equal(compareActs(source, "[SO 386]", "[SR 103/6]"), "same");
  assert.equal(compareActs(source, "[SO 386]", "[SO 399(2)]"), "different");
  assert.equal(compareActs(source, "[SO 386]", "[SO 10]"), "code-unknown");
  assert.equal(compareActs(source, "[SO 11]", "[SO 12]"), "code-unknown");
  assert.equal(compareActs(null, "[SO 386]", "so-386"), "code-unknown");
  assert.equal(compareActs(source, "  ", "[SO 386]"), "code-unknown");
});

test("a missing act-id source file returns null and does not throw", () => {
  const missing = path.join(tmpdir(), "actid-source-missing", `${Date.now()}-absent.json`);
  assert.equal(existsSync(missing), false);
  assert.doesNotThrow(() => {
    assert.equal(loadActIdSource(missing), null);
    assert.equal(loadActIdSource(missing, PINNED_ACTID_SOURCE_SHA256), null);
  });
  const fromModule = path.resolve(path.dirname(fileURLToPath(new URL("../lib/authority/actid-source.ts", import.meta.url))), "..", "..", DEFAULT_ACTID_SOURCE_PATH);
  const fromCwd = path.resolve(process.cwd(), DEFAULT_ACTID_SOURCE_PATH);
  if (!existsSync(fromModule) && !existsSync(fromCwd)) {
    assert.doesNotThrow(() => {
      assert.equal(loadActIdSource(), null);
    });
  }
});

test("the default loader reads the committed act-id source", () => {
  const source = loadActIdSource();
  assert.ok(source);
  assert.equal(source.source_sha256, "8f2e872248e15bbe7e3c8f5248442bf52e94d66a6dc8d5a252398b6dc97a2739");
  assert.equal(Object.keys(source.units).length, 511);
  assert.equal(Object.keys(source.rulings).length, 1337);
  const committed = readFileSync(path.resolve(path.dirname(fileURLToPath(new URL("../lib/authority/actid-source.ts", import.meta.url))), "..", "..", DEFAULT_ACTID_SOURCE_PATH));
  assert.equal(sha256(committed), PINNED_ACTID_SOURCE_SHA256);
  assert.equal(verifyAndParseActIdSource(committed).source_sha256, source.source_sha256);
});

test("an unreadable document returns null from the loader", () => {
  withTempFile(new TextEncoder().encode("{"), (filePath) => {
    assert.equal(loadActIdSource(filePath, sha256(readFileSync(filePath))), null);
  });
});
