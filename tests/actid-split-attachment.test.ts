import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_ACTID_SOURCE_PATH,
  HELD_RULING_SOURCE_SHA256,
  PINNED_ACTID_SOURCE_SHA256,
  actIdOf,
  canonicalJson,
  compareActs,
  compareSplitAttachments,
  compareSplitAttachmentsForTest,
  loadSplitAttachmentSource,
  resolveActId,
  resolveSplitAttachment,
  resolveSplitAttachmentForTest,
  sameAct,
  verifyAndParseActIdSource,
  verifyAndParseSplitAttachmentSource,
  type ActIdSource,
  type SplitAttachmentReason,
  type SplitAttachmentResolution,
  type SplitAttachmentSource,
  type SplitRulingSource,
} from "../lib/authority/actid-source";

const HASH_SPLITS = "11".repeat(32);
const HASH_SUPERSEDES = "22".repeat(32);
const SCOPE_1 = "Whenever a synthetic trigger is met, a member may require a paper to be tabled.";
const SECTION_901 = "A member may ask a question only about the synthetic subject.";
const HASH_REVIEW = "ab".repeat(32);
const ACT_LIMB_1 = "act.so-900.a01";
const ACT_LIMB_2 = "act.so-900.a02";
const ACT_901 = "act.so-901(1).a01";
const LIMB_2 = " limb-2 ";
const PROVISO_2 = "synthetic proviso: 'unless the synthetic condition holds'";
const SCOPE_2 = "The clerk must then table the paper unless the synthetic condition holds.";
const SECTION_900 = `${SCOPE_1} ${SCOPE_2}`;
const VERDICT_2 = "SPLIT BY LIMB (synthetic qualified duty)";
const RULING_NOTE = " synthetic ruling note ";
const ALIGN_2 = " SYNTHETIC_ALIGN ";
const LIMB_A = "(a)";
const PROVISO_A = "synthetic chapeau";
const SCOPE_A = SECTION_901;
const VERDICT_A = "SPLIT BY PARAGRAPH (synthetic)";
const UNIT_NOTE = "synthetic unit note\nsecond line";
const ALIGN_A = "SYNTHETIC_ALIGN";
const RULING_900_1 = "The clerk must then table the paper only when the synthetic trigger is met.";
const RULING_900_2 = "A member may ask a question only about the synthetic subject.";
const RULING_900_4 = "That placed limb applies only when the same trigger is met.";

type Act = {
  act_id: string;
  pin: string;
  exemption: boolean | string;
  multi: boolean | string;
  limb_or_paragraph?: unknown;
  proviso_or_chapeau?: unknown;
  scope_text?: unknown;
  verdict_basis?: unknown;
};

type Pin = {
  acts: unknown;
  exemption: unknown;
  multi: unknown;
};

type Unit = {
  found: boolean;
  revoked?: unknown;
  split: unknown;
  unit_basis: unknown;
  section_content_sha256?: unknown;
  section_content?: unknown;
  notes?: unknown;
  unit_act: null;
  pins: Record<string, Pin>;
  acts: Act[] | null;
};

type Ruling = {
  act_id: unknown;
  align: unknown;
  named_pins: unknown;
  notes?: unknown;
  basis?: unknown;
  review_record_sha256?: unknown;
  public_text?: unknown;
  public_text_sha256?: unknown;
};

type Ledger = {
  ruling_placements: Record<string, unknown>;
  split_sos: unknown[];
  keep_multi_sos: unknown[];
  ruling_excluded_general_practice: unknown[];
  act_splits_source_sha256: unknown;
  supersedes_file_sha256: unknown;
  split_act_count: unknown;
};

type Fixture = {
  provenance: { reviewed_splits: Ledger };
  units: Record<string, Unit>;
  rulings: Record<string, Ruling>;
};

type Sealed = {
  bytes: Uint8Array;
  sha256: string;
  text: string;
  plain: ActIdSource;
  source: SplitAttachmentSource;
};

function sha256(bytes: Uint8Array | string): string {
  const hash = createHash("sha256");
  if (typeof bytes === "string") hash.update(bytes, "utf8");
  else hash.update(bytes);
  return hash.digest("hex");
}

const HASH_900 = sha256(SECTION_900);
const HASH_901 = sha256(SECTION_901);

function defaultRulings(): Record<string, string> {
  return {
    "900/1": RULING_900_1,
    "900/2": RULING_900_2,
    "900/4": RULING_900_4,
  };
}

function heldPin(entries: Record<string, string>): string {
  return sha256(canonicalJson(entries));
}

function seal(document: object): Sealed {
  const copy: Record<string, unknown> = { ...(document as Record<string, unknown>), format: "actid-source-v2-rev-c" };
  delete copy.source_sha256;
  const sourceSha256 = sha256(canonicalJson(copy));
  const full = { ...copy, source_sha256: sourceSha256 };
  const text = canonicalJson(full);
  const bytes = new TextEncoder().encode(text);
  const fileSha256 = sha256(bytes);
  return {
    bytes,
    sha256: fileSha256,
    text,
    plain: verifyAndParseActIdSource(bytes, fileSha256),
    source: verifyAndParseSplitAttachmentSource(bytes, fileSha256),
  };
}

function baseFixture(): Fixture {
  return {
    provenance: {
      reviewed_splits: {
        ruling_placements: {
          "900/1": ACT_LIMB_2,
          "900/2": ACT_901,
          "900/4": ACT_LIMB_2,
        },
        split_sos: ["so-900", "so-901(1)"],
        keep_multi_sos: ["so-902"],
        ruling_excluded_general_practice: ["900/9"],
        act_splits_source_sha256: HASH_SPLITS,
        supersedes_file_sha256: HASH_SUPERSEDES,
        split_act_count: 3,
      },
    },
    units: {
      "so-900": {
        found: true,
        revoked: null,
        split: "RULE_V1",
        unit_basis: "UNIT_ONLY_ACT_MULTI",
        section_content_sha256: HASH_900,
        section_content: SECTION_900,
        notes: null,
        unit_act: null,
        pins: { "so-900": { acts: null, exemption: false, multi: true } },
        acts: [
          {
            act_id: ACT_LIMB_1,
            pin: "so-900",
            exemption: false,
            multi: true,
            limb_or_paragraph: "limb-1",
            proviso_or_chapeau: "synthetic trigger kept whole",
            scope_text: SCOPE_1,
            verdict_basis: "SPLIT BY LIMB (synthetic)",
          },
          {
            act_id: ACT_LIMB_2,
            pin: "so-900",
            exemption: false,
            multi: true,
            limb_or_paragraph: LIMB_2,
            proviso_or_chapeau: PROVISO_2,
            scope_text: SCOPE_2,
            verdict_basis: VERDICT_2,
          },
        ],
      },
      "so-901": {
        found: true,
        revoked: null,
        split: "RULE_V1",
        unit_basis: "UNIT_LABEL_MULTI_ACT",
        section_content_sha256: HASH_901,
        section_content: SECTION_901,
        notes: [UNIT_NOTE],
        unit_act: null,
        pins: { "so-901(1)(a)": { acts: [ACT_901], exemption: false, multi: false } },
        acts: [
          {
            act_id: ACT_901,
            pin: "so-901(1)(a)",
            exemption: false,
            multi: false,
            limb_or_paragraph: LIMB_A,
            proviso_or_chapeau: PROVISO_A,
            scope_text: SCOPE_A,
            verdict_basis: VERDICT_A,
          },
        ],
      },
    },
    rulings: {
      "900/1": { act_id: ACT_LIMB_2, align: ALIGN_2, named_pins: ["so-900"], notes: [RULING_NOTE], public_text: RULING_900_1 },
      "900/2": { act_id: ACT_901, align: ALIGN_A, named_pins: ["so-901(1)(a)"], notes: [], public_text: RULING_900_2 },
      "900/3": { act_id: ACT_LIMB_1, align: ALIGN_A, named_pins: ["so-900"], notes: [] },
      "900/4": { act_id: ACT_LIMB_2, align: ALIGN_A, named_pins: ["so-900"], notes: [], public_text: RULING_900_4 },
      "900/9": { act_id: null, align: ALIGN_A, named_pins: [], notes: [] },
    },
  };
}

function open(edit?: (fixture: Fixture) => void): Sealed {
  const fixture = baseFixture();
  edit?.(fixture);
  return seal(fixture);
}

function assertRefusal(
  source: SplitAttachmentSource | ActIdSource | null,
  label: string,
  reason: SplitAttachmentReason,
  rulings?: SplitRulingSource | null,
  heldRulingSourceSha256?: string | null,
): void {
  const result = heldRulingSourceSha256 === undefined || heldRulingSourceSha256 === null
    ? resolveSplitAttachment(source, label, rulings ?? undefined)
    : resolveSplitAttachmentForTest(source, label, rulings, heldRulingSourceSha256);
  assert.equal(result.reason, reason);
  assert.equal(Object.hasOwn(result, "actId"), false);
  assert.equal(result.attachment, null);
  assert.equal(Object.isFrozen(result), true);
}

function assertInvalidLedger(edit: (fixture: Fixture) => void): void {
  const sealed = open(edit);
  assert.equal(sealed.source.splitLedger, null);
  for (const label of ["[SR 900/1]", "[SR 900/2]", "[SO 900]", "not a label"]) {
    assertRefusal(sealed.source, label, "SPLIT_LEDGER_INVALID");
  }
}

function withTempFile(bytes: Uint8Array, run: (filePath: string) => void): void {
  const dir = mkdtempSync(path.join(tmpdir(), "split-attachment-"));
  const filePath = path.join(dir, "source.json");
  writeFileSync(filePath, bytes);
  try {
    run(filePath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function addUnit(fixture: Fixture, unitKey: string): void {
  fixture.units[unitKey] = {
    found: true,
    revoked: null,
    split: "RULE_V1",
    unit_basis: "UNIT_ONLY_ACT_MULTI",
    section_content_sha256: HASH_900,
    notes: null,
    unit_act: null,
    pins: {},
    acts: [],
  };
}

function placeRuling(fixture: Fixture, rulingKey: string, pinKey: string, actId: string): void {
  fixture.rulings[rulingKey] = { act_id: actId, align: ALIGN_A, named_pins: [pinKey], notes: [] };
  fixture.provenance.reviewed_splits.ruling_placements[rulingKey] = actId;
}

function actById(unit: Unit, actId: string): Act {
  const act = unit.acts?.find((entry) => entry.act_id === actId);
  assert.ok(act);
  return act;
}

function resolutionWithUnitAct(unitKey: string, actId: string, label: string, edit: (act: Act) => void): SplitAttachmentResolution {
  const sealed = open();
  const units = structuredClone(sealed.source.units) as Fixture["units"];
  edit(actById(units[unitKey], actId));
  return resolveSplitAttachment({ ...sealed.source, units }, label);
}

test("an absent or undefined basis stays on the ordinary ruling path", () => {
  const units = {
    "so-50": {
      found: true,
      pins: { "so-50": { acts: null, exemption: false, multi: true } },
      acts: [{ act_id: "act.so-50.a01", pin: "so-50", exemption: false }],
    },
  };
  function ruling(basis?: unknown, includeBasis = true): Record<string, unknown> {
    const value: Record<string, unknown> = {
      act_id: "act.so-50.a01",
      named_pins: ["so-50"],
      review_record_sha256: HASH_REVIEW,
    };
    if (includeBasis) value.basis = basis;
    return value;
  }
  const attached = seal({ units, rulings: { "50/1": ruling("REVIEWED_SPLIT_ATTACHMENT") } }).plain;
  assert.deepEqual(resolveActId(attached, "[SR 50/1]"), { actId: "act.so-50.a01", reason: "RULING_ATTACHMENT" });
  const absent = seal({ units, rulings: { "50/1": ruling(undefined, false) } }).plain;
  assert.deepEqual(resolveActId(absent, "[SR 50/1]"), { actId: null, reason: "RULING_MISMATCH" });
  const explicitUndefined: ActIdSource = {
    format: "actid-source-v2-rev-c",
    source_sha256: HASH_REVIEW,
    units,
    rulings: { "50/1": ruling(undefined, true) },
  };
  assert.deepEqual(resolveActId(explicitUndefined, "[SR 50/1]"), { actId: null, reason: "RULING_MISMATCH" });
  for (const basis of [null, "", "reviewed_split_attachment", "EXPLICIT_SINGLE_PIN_SINGLE_ACT"]) {
    const source = seal({ units, rulings: { "50/1": ruling(basis) } }).plain;
    assert.deepEqual(resolveActId(source, "[SR 50/1]"), { actId: null, reason: "RULING_MISMATCH" });
  }
});

test("the ordinary loader still drops provenance and the split ledger", () => {
  const sealed = open();
  assert.deepEqual(Object.keys(sealed.plain).sort(), ["format", "rulings", "source_sha256", "units"]);
  assert.equal(Object.hasOwn(sealed.plain, "splitLedger"), false);
  assert.equal(Object.hasOwn(sealed.plain, "provenance"), false);
  assert.deepEqual(Object.keys(sealed.source).sort(), ["format", "rulings", "source_sha256", "splitLedger", "units"]);
});

test("existing exports ignore the split ledger and keep their ordinary results", () => {
  const sealed = open();
  assert.deepEqual(resolveActId(sealed.plain, "[SR 900/1]"), { actId: null, reason: "RULING_MISMATCH" });
  assert.deepEqual(resolveActId(sealed.source, "[SR 900/1]"), { actId: null, reason: "RULING_MISMATCH" });
  assert.deepEqual(resolveActId(sealed.plain, "[SR 900/2]"), { actId: ACT_901, reason: "RULING_ACT" });
  assert.deepEqual(resolveActId(sealed.source, "[SR 900/2]"), { actId: ACT_901, reason: "RULING_ACT" });
  const labels = ["[SR 900/1]", "[SR 900/2]", "[SR 900/3]", "[SR 900/4]", "[SR 900/9]", "[SO 900]", "so-901(1)(a)", "so-900", "", "not a label"];
  for (const label of labels) {
    assert.deepEqual(resolveActId(sealed.plain, label), resolveActId(sealed.source, label));
    assert.equal(actIdOf(sealed.plain, label), actIdOf(sealed.source, label));
    assert.equal(sameAct(sealed.plain, label, ACT_LIMB_2), sameAct(sealed.source, label, ACT_LIMB_2));
    assert.equal(sameAct(sealed.plain, label, null), sameAct(sealed.source, label, null));
  }
  const pairs: Array<[string, string]> = [
    ["[SR 900/1]", "[SR 900/2]"],
    ["[SR 900/2]", "[Speaker ruling 900/2]"],
    ["[SO 900]", "so-900"],
    ["[SR 900/4]", "[SR 900/1]"],
  ];
  for (const [left, right] of pairs) {
    assert.equal(compareActs(sealed.plain, left, right), compareActs(sealed.source, left, right));
  }
  assert.equal(compareActs(sealed.source, "[SR 900/1]", "[SR 900/2]"), "code-unknown");
  assert.equal(compareActs(sealed.source, "[SR 900/2]", "[Speaker ruling 900/2]"), "same");
  assert.equal(actIdOf(sealed.source, "[SR 900/1]"), null);
  assert.equal(actIdOf(sealed.source, "[SR 900/2]"), ACT_901);
});

test("a multi-pin ruling attaches to the placed limb and keeps its qualifications", () => {
  const sealed = open();
  assert.ok(sealed.source.splitLedger);
  assert.equal(Object.isFrozen(sealed.source.splitLedger), true);
  const rulings = defaultRulings();
  const pin = heldPin(rulings);
  const bracketed = resolveSplitAttachmentForTest(sealed.source, "[SR 900/1]", rulings, pin);
  const spoken = resolveSplitAttachmentForTest(sealed.source, "[Speaker ruling 900/1]", rulings, pin);
  assert.equal(HELD_RULING_SOURCE_SHA256, null);
  assertRefusal(sealed.source, "[SR 900/1]", "SPLIT_QUALIFICATION_MISSING", rulings);
  assert.notEqual(bracketed, spoken);
  assert.deepEqual(bracketed, spoken);
  assert.equal(bracketed.reason, "SPLIT_ATTACHED");
  assert.equal(Object.hasOwn(bracketed, "actId"), false);
  assert.deepEqual(Object.keys(bracketed).sort(), ["attachment", "reason"]);
  assert.ok(bracketed.attachment);
  assert.equal(bracketed.attachment.actId, ACT_LIMB_2);
  assert.equal(bracketed.attachment.rulingKey, "900/1");
  assert.equal(bracketed.attachment.unitKey, "so-900");
  assert.equal(bracketed.attachment.pinKey, "so-900");
  assert.equal(bracketed.attachment.pinMulti, true);
  assert.deepEqual(bracketed.attachment.qualifications, {
    act: SCOPE_2,
    subject: SCOPE_1,
    text: SECTION_900,
    rulingText: RULING_900_1,
  });
  assert.deepEqual(bracketed.attachment.review, {
    limbOrParagraph: LIMB_2,
    provisoOrChapeau: PROVISO_2,
    scopeText: SCOPE_2,
    verdictBasis: VERDICT_2,
    rulingNotes: [RULING_NOTE],
    unitNotes: [],
    align: ALIGN_2,
  });
  assert.equal(bracketed.attachment.qualifications.text.includes("must then table"), true);
  assert.equal(bracketed.attachment.qualifications.subject.includes("Whenever a synthetic trigger is met"), true);
  assert.equal(JSON.stringify(bracketed.attachment.qualifications).includes(ALIGN_2.trim()), false);
  assert.equal(JSON.stringify(bracketed.attachment.qualifications).includes("SPLIT BY"), false);
  assert.equal(JSON.stringify(bracketed.attachment.qualifications).includes("UNIT_ONLY_ACT_MULTI"), false);
  assert.equal(JSON.stringify(bracketed.attachment.qualifications).includes("limb-2"), false);
  assert.deepEqual(bracketed.attachment.evidence, {
    placementActId: ACT_LIMB_2,
    splitLocator: "so-900",
    unitBasis: "UNIT_ONLY_ACT_MULTI",
    actSplitsSourceSha256: HASH_SPLITS,
    supersedesFileSha256: HASH_SUPERSEDES,
    sectionContentSha256: HASH_900,
  });
  assert.equal(Object.isFrozen(bracketed), true);
  assert.equal(Object.isFrozen(bracketed.attachment), true);
  assert.equal(Object.isFrozen(bracketed.attachment.qualifications), true);
  assert.equal(Object.isFrozen(bracketed.attachment.review), true);
  assert.equal(Object.isFrozen(bracketed.attachment.review.rulingNotes), true);
  assert.equal(Object.isFrozen(bracketed.attachment.review.unitNotes), true);
  assert.equal(Object.isFrozen(bracketed.attachment.evidence), true);
  const frozenNotes = bracketed.attachment.review.rulingNotes as string[];
  assert.throws(() => {
    frozenNotes.push("later");
  });
});

test("an ancestor split locator attaches a single-act pin", () => {
  const words = defaultRulings();
  const result = resolveSplitAttachmentForTest(open().source, "[SR 900/2]", words, heldPin(words));
  assert.equal(result.reason, "SPLIT_ATTACHED");
  assert.equal(Object.hasOwn(result, "actId"), false);
  assert.equal(result.attachment?.actId, ACT_901);
  assert.ok(result.attachment);
  assert.equal(result.attachment.pinMulti, false);
  assert.equal(result.attachment.pinKey, "so-901(1)(a)");
  assert.equal(result.attachment.unitKey, "so-901");
  assert.deepEqual(result.attachment.qualifications, {
    act: "A member may ask a question",
    subject: "only about the synthetic subject.",
    text: SECTION_901,
    rulingText: RULING_900_2,
  });
  assert.equal(/\bonly\b/.test(result.attachment.qualifications.subject), true);
  assert.deepEqual(result.attachment.review, {
    limbOrParagraph: LIMB_A,
    provisoOrChapeau: PROVISO_A,
    scopeText: SCOPE_A,
    verdictBasis: VERDICT_A,
    rulingNotes: [],
    unitNotes: [UNIT_NOTE],
    align: ALIGN_A,
  });
  assert.equal(JSON.stringify(result.attachment.qualifications).includes(ALIGN_A), false);
  assert.equal(JSON.stringify(result.attachment.qualifications).includes(UNIT_NOTE), false);
  assert.equal(JSON.stringify(result.attachment.qualifications).includes("UNIT_LABEL_MULTI_ACT"), false);
  assert.equal(result.attachment.evidence.splitLocator, "so-901(1)");
  assert.equal(result.attachment.evidence.unitBasis, "UNIT_LABEL_MULTI_ACT");
  assert.equal(result.attachment.evidence.placementActId, ACT_901);
  assert.equal(result.attachment.evidence.sectionContentSha256, HASH_901);
});

test("a returned attachment is a copy of the source qualifications", () => {
  const sealed = open();
  const rulings = defaultRulings();
  const pin = heldPin(rulings);
  const result = resolveSplitAttachmentForTest(sealed.source, "[SR 900/1]", rulings, pin);
  assert.ok(result.attachment);
  const unit = sealed.source.units["so-900"] as { acts: Array<{ act_id: string; scope_text: string }>; notes: null };
  const ruling = sealed.source.rulings["900/1"] as { notes: string[]; align: string };
  const scope = result.attachment.review.scopeText;
  const carried = result.attachment.qualifications.text;
  const notes = [...result.attachment.review.rulingNotes];
  unit.acts.find((entry) => entry.act_id === ACT_LIMB_2)!.scope_text = "changed";
  ruling.notes.push("changed");
  ruling.align = "changed";
  assert.equal(result.attachment.review.scopeText, scope);
  assert.equal(result.attachment.review.scopeText, SCOPE_2);
  assert.equal(result.attachment.qualifications.text, carried);
  assert.equal(result.attachment.qualifications.text, SECTION_900);
  assert.deepEqual(result.attachment.review.rulingNotes, notes);
  assert.equal(result.attachment.review.align, ALIGN_2);
  const other = sealed.source.units["so-901"] as { notes: string[] };
  const second = resolveSplitAttachmentForTest(sealed.source, "[SR 900/2]", rulings, pin);
  assert.ok(second.attachment);
  const unitNotes = [...second.attachment.review.unitNotes];
  other.notes.push("changed");
  assert.deepEqual(second.attachment.review.unitNotes, unitNotes);
  assert.notEqual(result.attachment.review.rulingNotes, second.attachment.review.rulingNotes);
});

test("revoked false, an omitted revoked field, and an omitted unit note still attach", () => {
  const revokedFalse = open((fixture) => {
    fixture.units["so-901"].revoked = false;
  });
  const rulings = defaultRulings();
  const pin = heldPin(rulings);
  assert.equal(resolveSplitAttachmentForTest(revokedFalse.source, "[SR 900/2]", rulings, pin).reason, "SPLIT_ATTACHED");
  const revokedAbsent = open((fixture) => {
    delete fixture.units["so-901"].revoked;
  });
  assert.equal(resolveSplitAttachmentForTest(revokedAbsent.source, "[SR 900/2]", rulings, pin).reason, "SPLIT_ATTACHED");
  const notesAbsent = open((fixture) => {
    delete fixture.units["so-901"].notes;
  });
  const result = resolveSplitAttachmentForTest(notesAbsent.source, "[SR 900/2]", rulings, pin);
  assert.deepEqual(result.attachment?.review.unitNotes, []);
});

test("a legacy reviewed basis with a lowercase review hash still attaches", () => {
  const sealed = open((fixture) => {
    fixture.rulings["900/1"].basis = "REVIEWED_SPLIT_ATTACHMENT";
    fixture.rulings["900/1"].review_record_sha256 = HASH_REVIEW;
  });
  const legacyWords = defaultRulings();
  assert.equal(resolveSplitAttachmentForTest(sealed.source, "[SR 900/1]", legacyWords, heldPin(legacyWords)).attachment?.actId, ACT_LIMB_2);
});

test("split attachment refuses a missing source, a plain source, and a bad label", () => {
  const sealed = open();
  assertRefusal(null, "[SR 900/1]", "SPLIT_SOURCE_ABSENT");
  assertRefusal(sealed.plain, "[SR 900/1]", "SPLIT_LEDGER_ABSENT");
  assert.equal(compareSplitAttachments(sealed.plain, "[SR 900/2]", "[Speaker ruling 900/2]"), "code-unknown");
  assert.equal(compareActs(sealed.plain, "[SR 900/2]", "[Speaker ruling 900/2]"), "same");
  for (const label of ["", "   ", "not a label", "[SR 900/1 extra]"]) {
    assertRefusal(sealed.source, label, "SPLIT_LABEL_UNPARSED");
  }
  for (const label of ["[SO 900]", "so-900", "so-901(1)(a)"]) {
    assertRefusal(sealed.source, label, "SPLIT_NOT_A_RULING");
  }
});

test("split attachment refuses a missing, excluded, or unplaced ruling", () => {
  const sealed = open();
  assertRefusal(sealed.source, "[SR 900/8]", "SPLIT_RULING_MISSING");
  assertRefusal(sealed.source, "[SR 900/9]", "SPLIT_EXCLUDED");
  assertRefusal(sealed.source, "[SR 900/3]", "SPLIT_NOT_PLACED");
});

test("split attachment refuses pins that are not one canonical pin", () => {
  const cases: unknown[] = [[], ["so-900", "so-901(1)(a)"], ["SO 900"], ["so-900 "], ["so-900(1"], [1], "so-900"];
  for (const namedPins of cases) {
    const sealed = open((fixture) => {
      fixture.rulings["900/1"].named_pins = namedPins;
    });
    assertRefusal(sealed.source, "[SR 900/1]", "SPLIT_PINS");
  }
});

test("split attachment refuses an act id that is not clean or not in the unit", () => {
  const padded = open((fixture) => {
    fixture.rulings["900/1"].act_id = ` ${ACT_LIMB_2}`;
  });
  assertRefusal(padded.source, "[SR 900/1]", "SPLIT_ACT_INVALID");
  const empty = open((fixture) => {
    fixture.rulings["900/1"].act_id = null;
  });
  assertRefusal(empty.source, "[SR 900/1]", "SPLIT_ACT_INVALID");
  const foreign = open((fixture) => {
    const wrong = "act.so-9000.a02";
    fixture.rulings["900/1"].act_id = wrong;
    fixture.provenance.reviewed_splits.ruling_placements["900/1"] = wrong;
    actById(fixture.units["so-900"], ACT_LIMB_2).act_id = wrong;
  });
  assertRefusal(foreign.source, "[SR 900/1]", "SPLIT_ACT_INVALID");
});

test("split attachment refuses a placement that disagrees with the ruling", () => {
  const sealed = open((fixture) => {
    fixture.rulings["900/1"].act_id = ACT_LIMB_1;
  });
  assertRefusal(sealed.source, "[SR 900/1]", "SPLIT_PLACEMENT_MISMATCH");
  assert.equal(sealed.source.splitLedger === null, false);
});

test("an own conflicting basis or a non-hex review hash is refused", () => {
  const basis = open((fixture) => {
    fixture.rulings["900/1"].basis = "EXPLICIT_SINGLE_PIN_SINGLE_ACT";
    fixture.rulings["900/1"].review_record_sha256 = HASH_REVIEW;
  });
  assertRefusal(basis.source, "[SR 900/1]", "SPLIT_BASIS_CONFLICT");
  for (const value of ["abc", "a".repeat(63), "a".repeat(65), "A".repeat(64), `${"a".repeat(63)}g`, ` ${HASH_REVIEW}`, `${HASH_REVIEW} `, 1]) {
    const sealed = open((fixture) => {
      fixture.rulings["900/1"].basis = "REVIEWED_SPLIT_ATTACHMENT";
      fixture.rulings["900/1"].review_record_sha256 = value;
    });
    assertRefusal(sealed.source, "[SR 900/1]", "SPLIT_BASIS_CONFLICT");
  }
});

test("an unresolved or unreviewed unit is refused", () => {
  const missingUnit = open((fixture) => {
    placeRuling(fixture, "777/1", "so-777", "act.so-777.a01");
  });
  assertRefusal(missingUnit.source, "[SR 777/1]", "SPLIT_UNIT_UNRESOLVED");
  const notFound = open((fixture) => {
    fixture.units["so-900"].found = false;
  });
  assertRefusal(notFound.source, "[SR 900/1]", "SPLIT_UNIT_UNRESOLVED");
  for (const revoked of [true, "false", 1]) {
    const sealed = open((fixture) => {
      fixture.units["so-900"].revoked = revoked;
    });
    assertRefusal(sealed.source, "[SR 900/1]", "SPLIT_UNIT_UNRESOLVED");
  }
  const badHash = open((fixture) => {
    fixture.units["so-900"].section_content_sha256 = "abc";
  });
  assertRefusal(badHash.source, "[SR 900/1]", "SPLIT_UNIT_UNRESOLVED");
  const upperHash = open((fixture) => {
    fixture.units["so-900"].section_content_sha256 = "ab".repeat(32).toUpperCase();
  });
  assertRefusal(upperHash.source, "[SR 900/1]", "SPLIT_UNIT_UNRESOLVED");
  const missingHash = open((fixture) => {
    delete fixture.units["so-900"].section_content_sha256;
  });
  assertRefusal(missingHash.source, "[SR 900/1]", "SPLIT_UNIT_UNRESOLVED");
  const otherSplit = open((fixture) => {
    fixture.units["so-900"].split = "PILOT_FIELD_SET";
  });
  assertRefusal(otherSplit.source, "[SR 900/1]", "SPLIT_UNIT_UNREVIEWED");
  const singleBasis = open((fixture) => {
    fixture.units["so-901"].unit_basis = "UNIT_SINGLE_ACT";
  });
  assertRefusal(singleBasis.source, "[SR 900/2]", "SPLIT_UNIT_UNREVIEWED");
});

test("a named pin that overlaps a keep-multi locator is refused in either direction", () => {
  const exact = open((fixture) => {
    addUnit(fixture, "so-902");
    placeRuling(fixture, "902/1", "so-902", "act.so-902.a01");
  });
  assertRefusal(exact.source, "[SR 902/1]", "SPLIT_KEEP_MULTI");
  const locatorCoversPin = open((fixture) => {
    addUnit(fixture, "so-902");
    placeRuling(fixture, "902/2", "so-902(1)", "act.so-902.a01");
  });
  assertRefusal(locatorCoversPin.source, "[SR 902/2]", "SPLIT_KEEP_MULTI");
  const pinCoversLocator = open((fixture) => {
    fixture.provenance.reviewed_splits.keep_multi_sos = ["so-904(1)"];
    addUnit(fixture, "so-904");
    placeRuling(fixture, "904/1", "so-904", "act.so-904.a01");
  });
  assertRefusal(pinCoversLocator.source, "[SR 904/1]", "SPLIT_KEEP_MULTI");
});

test("a pin with no covering split locator is refused, including a shorter numeric prefix", () => {
  const absent = open((fixture) => {
    addUnit(fixture, "so-910");
    placeRuling(fixture, "910/1", "so-910", "act.so-910.a01");
  });
  assertRefusal(absent.source, "[SR 910/1]", "SPLIT_LOCATOR_ABSENT");
  const boundary = open((fixture) => {
    fixture.provenance.reviewed_splits.split_sos.push("so-90");
    placeRuling(fixture, "901/1", "so-901", "act.so-901.a01");
  });
  assertRefusal(boundary.source, "[SR 901/1]", "SPLIT_LOCATOR_ABSENT");
});

test("more than one covering split locator is ambiguous", () => {
  const sealed = open();
  assert.ok(sealed.source.splitLedger);
  const source: SplitAttachmentSource = {
    ...sealed.source,
    splitLedger: { ...sealed.source.splitLedger, splitLocators: ["so-900", "so-900"] },
  };
  assertRefusal(source, "[SR 900/1]", "SPLIT_AMBIGUOUS");
});

test("a missing pin, an exempt pin, and an exempt limb are refused", () => {
  const missingPin = open((fixture) => {
    delete fixture.units["so-900"].pins["so-900"];
  });
  assertRefusal(missingPin.source, "[SR 900/1]", "SPLIT_PIN_ABSENT");
  const nullPin = open((fixture) => {
    fixture.units["so-900"].pins["so-900"] = null as unknown as Pin;
  });
  assertRefusal(nullPin.source, "[SR 900/1]", "SPLIT_PIN_ABSENT");
  const exemptPin = open((fixture) => {
    fixture.units["so-900"].pins["so-900"].exemption = true;
  });
  assertRefusal(exemptPin.source, "[SR 900/1]", "SPLIT_EXEMPT");
  const exemptLimb = open((fixture) => {
    actById(fixture.units["so-900"], ACT_LIMB_2).exemption = true;
  });
  assertRefusal(exemptLimb.source, "[SR 900/1]", "SPLIT_EXEMPT");
  const exemptSingle = open((fixture) => {
    const acts = fixture.units["so-901"].acts;
    assert.ok(acts);
    acts[0].exemption = true;
  });
  assertRefusal(exemptSingle.source, "[SR 900/2]", "SPLIT_EXEMPT");
});

test("a limb that is missing or recorded on another pin is refused", () => {
  const missing = open((fixture) => {
    fixture.units["so-900"].acts = fixture.units["so-900"].acts?.filter((entry) => entry.act_id !== ACT_LIMB_2) ?? [];
    fixture.provenance.reviewed_splits.split_act_count = 2;
  });
  assertRefusal(missing.source, "[SR 900/1]", "SPLIT_ACT_ABSENT");
  const otherPin = open((fixture) => {
    actById(fixture.units["so-900"], ACT_LIMB_2).pin = "so-900(9)";
  });
  assertRefusal(otherPin.source, "[SR 900/1]", "SPLIT_ACT_ABSENT");
  const notArray = open((fixture) => {
    fixture.units["so-900"].acts = null;
    fixture.provenance.reviewed_splits.split_act_count = 1;
  });
  assertRefusal(notArray.source, "[SR 900/1]", "SPLIT_ACT_ABSENT");
});

test("two limb entries with one act id, or two siblings with one limb, are ambiguous", () => {
  const duplicateAct = open((fixture) => {
    const twin = structuredClone(actById(fixture.units["so-900"], ACT_LIMB_2));
    twin.limb_or_paragraph = "limb-3";
    fixture.units["so-900"].acts?.push(twin);
    fixture.provenance.reviewed_splits.split_act_count = 4;
  });
  assertRefusal(duplicateAct.source, "[SR 900/1]", "SPLIT_AMBIGUOUS");
  const duplicateLimb = open((fixture) => {
    actById(fixture.units["so-900"], ACT_LIMB_1).limb_or_paragraph = LIMB_2;
  });
  assertRefusal(duplicateLimb.source, "[SR 900/1]", "SPLIT_AMBIGUOUS");
});

test("pin records that disagree with their limb entries are refused", () => {
  const actsPresent = open((fixture) => {
    fixture.units["so-900"].pins["so-900"].acts = [ACT_LIMB_2];
  });
  assertRefusal(actsPresent.source, "[SR 900/1]", "SPLIT_PIN_INCONSISTENT");
  const oneLimb = open((fixture) => {
    fixture.units["so-900"].acts = fixture.units["so-900"].acts?.filter((entry) => entry.act_id === ACT_LIMB_2) ?? [];
    fixture.provenance.reviewed_splits.split_act_count = 2;
  });
  assertRefusal(oneLimb.source, "[SR 900/1]", "SPLIT_PIN_INCONSISTENT");
  const unqualifiedSibling = open((fixture) => {
    const sibling = actById(fixture.units["so-900"], ACT_LIMB_1);
    delete sibling.limb_or_paragraph;
    delete sibling.proviso_or_chapeau;
    delete sibling.scope_text;
    delete sibling.verdict_basis;
    fixture.provenance.reviewed_splits.split_act_count = 2;
  });
  assertRefusal(unqualifiedSibling.source, "[SR 900/1]", "SPLIT_PIN_INCONSISTENT");
  const otherAct = open((fixture) => {
    fixture.units["so-901"].pins["so-901(1)(a)"].acts = ["act.so-901(1).a99"];
  });
  assertRefusal(otherAct.source, "[SR 900/2]", "SPLIT_PIN_INCONSISTENT");
  const multiFlag = open((fixture) => {
    actById(fixture.units["so-900"], ACT_LIMB_2).multi = false;
  });
  assertRefusal(multiFlag.source, "[SR 900/1]", "SPLIT_PIN_INCONSISTENT");
  const pinFlag = open((fixture) => {
    fixture.units["so-900"].pins["so-900"].multi = "true";
  });
  assertRefusal(pinFlag.source, "[SR 900/1]", "SPLIT_PIN_INCONSISTENT");
  const exemptionFlag = open((fixture) => {
    fixture.units["so-900"].pins["so-900"].exemption = "false";
  });
  assertRefusal(exemptionFlag.source, "[SR 900/1]", "SPLIT_PIN_INCONSISTENT");
  const siblingExempt = open((fixture) => {
    actById(fixture.units["so-900"], ACT_LIMB_1).exemption = true;
  });
  assertRefusal(siblingExempt.source, "[SR 900/1]", "SPLIT_PIN_INCONSISTENT");
});

test("a missing, blank, or non-string qualification is refused", () => {
  const fields = ["limb_or_paragraph", "proviso_or_chapeau", "scope_text", "verdict_basis"] as const;
  for (const field of fields) {
    for (const value of ["", "   ", 5] as const) {
      const result = resolutionWithUnitAct("so-901", ACT_901, "[SR 900/2]", (act) => {
        act[field] = value;
      });
      assert.equal(result.reason, "SPLIT_QUALIFICATION_MISSING");
      assert.equal(Object.hasOwn(result, "actId"), false);
      assert.equal(result.attachment, null);
    }
    const removed = resolutionWithUnitAct("so-901", ACT_901, "[SR 900/2]", (act) => {
      delete act[field];
    });
    assert.equal(removed.reason, "SPLIT_QUALIFICATION_MISSING");
  }
  const dropped = open((fixture) => {
    const act = fixture.units["so-901"].acts?.[0];
    assert.ok(act);
    delete act.limb_or_paragraph;
    delete act.proviso_or_chapeau;
    delete act.scope_text;
    delete act.verdict_basis;
    fixture.provenance.reviewed_splits.split_act_count = 2;
  });
  assertRefusal(dropped.source, "[SR 900/2]", "SPLIT_QUALIFICATION_MISSING");
  const badNotes: unknown[] = ["note", [""], ["kept", " "], [1], ["kept", 2]];
  for (const notes of badNotes) {
    const sealed = open((fixture) => {
      fixture.rulings["900/2"].notes = notes;
    });
    assertRefusal(sealed.source, "[SR 900/2]", "SPLIT_QUALIFICATION_MISSING");
  }
  const missingNotes = open((fixture) => {
    delete fixture.rulings["900/2"].notes;
  });
  assertRefusal(missingNotes.source, "[SR 900/2]", "SPLIT_QUALIFICATION_MISSING");
  for (const notes of ["x", [""], ["kept", " "], [2]]) {
    const sealed = open((fixture) => {
      fixture.units["so-901"].notes = notes;
    });
    assertRefusal(sealed.source, "[SR 900/2]", "SPLIT_QUALIFICATION_MISSING");
  }
  for (const align of ["", "   ", null, 4]) {
    const sealed = open((fixture) => {
      fixture.rulings["900/2"].align = align;
    });
    assertRefusal(sealed.source, "[SR 900/2]", "SPLIT_QUALIFICATION_MISSING");
  }
});

test("a missing or non-object split ledger is invalid", () => {
  assertInvalidLedger((fixture) => {
    delete (fixture as { provenance?: Fixture["provenance"] }).provenance;
  });
  assertInvalidLedger((fixture) => {
    (fixture as { provenance: unknown }).provenance = {};
  });
  assertInvalidLedger((fixture) => {
    (fixture.provenance as { reviewed_splits: unknown }).reviewed_splits = null;
  });
});

test("a ledger hash that is not lowercase 64-hex is invalid", () => {
  const variants: unknown[] = ["abc", "a".repeat(63), "a".repeat(65), "A".repeat(64), `${"a".repeat(63)}g`, ` ${HASH_SPLITS}`, `${HASH_SPLITS} `, 7];
  for (const value of variants) {
    assertInvalidLedger((fixture) => {
      fixture.provenance.reviewed_splits.act_splits_source_sha256 = value;
    });
    assertInvalidLedger((fixture) => {
      fixture.provenance.reviewed_splits.supersedes_file_sha256 = value;
    });
  }
});

test("a split act count that does not match, or a partial act, invalidates the ledger", () => {
  const mismatch = open((fixture) => {
    fixture.provenance.reviewed_splits.split_act_count = 99;
  });
  assert.equal(mismatch.source.splitLedger, null);
  assertRefusal(mismatch.source, "[SR 900/2]", "SPLIT_LEDGER_INVALID");
  assert.equal(resolveActId(mismatch.source, "[SR 900/2]").actId, ACT_901);
  assertInvalidLedger((fixture) => {
    delete actById(fixture.units["so-900"], ACT_LIMB_2).verdict_basis;
    fixture.provenance.reviewed_splits.split_act_count = 2;
  });
});

test("a placement that is not a clean ruling act id invalidates the ledger", () => {
  assertInvalidLedger((fixture) => {
    fixture.provenance.reviewed_splits.ruling_placements["901/1"] = ACT_LIMB_1;
  });
  assertInvalidLedger((fixture) => {
    fixture.provenance.reviewed_splits.ruling_placements["900/1"] = ` ${ACT_LIMB_2}`;
  });
  assertInvalidLedger((fixture) => {
    fixture.provenance.reviewed_splits.ruling_placements["900/1"] = "";
  });
  assertInvalidLedger((fixture) => {
    fixture.provenance.reviewed_splits.ruling_placements["not-a-key"] = ACT_LIMB_2;
  });
});

test("a ruling that is both placed and excluded invalidates the ledger", () => {
  assertInvalidLedger((fixture) => {
    fixture.provenance.reviewed_splits.ruling_excluded_general_practice.push("900/1");
  });
});

test("overlapping split locators, including a keep-multi overlap, invalidate the ledger", () => {
  assertInvalidLedger((fixture) => {
    fixture.provenance.reviewed_splits.split_sos = ["so-900", "so-900(1)", "so-901(1)"];
  });
  assertInvalidLedger((fixture) => {
    fixture.provenance.reviewed_splits.keep_multi_sos = ["so-900"];
  });
  assertInvalidLedger((fixture) => {
    fixture.provenance.reviewed_splits.keep_multi_sos = ["so-901(1)(a)"];
  });
  assertInvalidLedger((fixture) => {
    fixture.provenance.reviewed_splits.split_sos = ["so-900", "so-900", "so-901(1)"];
  });
});

test("a duplicate object key in the raw ledger invalidates the ledger", () => {
  const sealed = open();
  const needle = `"900/1":"${ACT_LIMB_2}"`;
  const injected = `"900/1":"act.wrong.a01",${needle}`;
  assert.equal(sealed.text.split(needle).length, 2);
  assert.equal(sealed.text.includes(injected), false);
  const text = sealed.text.replace(needle, injected);
  assert.equal(text.includes(injected), true);
  const bytes = new TextEncoder().encode(text);
  const fileSha256 = sha256(bytes);
  const plain = verifyAndParseActIdSource(bytes, fileSha256);
  assert.deepEqual(Object.keys(plain).sort(), ["format", "rulings", "source_sha256", "units"]);
  const source = verifyAndParseSplitAttachmentSource(bytes, fileSha256);
  assert.equal(source.splitLedger, null);
  assertRefusal(source, "[SR 900/1]", "SPLIT_LEDGER_INVALID");
  assert.equal(resolveActId(source, "[SR 900/2]").actId, ACT_901);
});

test("split comparisons are same, different, or code-unknown and do not use the ordinary resolver", () => {
  const sealed = open();
  const rulings = defaultRulings();
  const pin = heldPin(rulings);
  assert.equal(compareSplitAttachmentsForTest(sealed.source, "[SR 900/1]", "[SR 900/4]", rulings, pin), "same");
  assert.equal(compareSplitAttachmentsForTest(sealed.source, "[SR 900/1]", "[Speaker ruling 900/1]", rulings, pin), "same");
  assert.equal(compareSplitAttachmentsForTest(sealed.source, "[SR 900/1]", "[SR 900/2]", rulings, pin), "different");
  assert.equal(compareSplitAttachmentsForTest(sealed.source, "[SR 900/4]", "[Speaker ruling 900/2]", rulings, pin), "different");
  assert.equal(compareSplitAttachments(sealed.source, "[SR 900/1]", "[SR 900/4]", rulings), "code-unknown");
  assert.equal(compareSplitAttachments(sealed.source, "[SR 900/1]", "[SR 900/9]", rulings), "code-unknown");
  assert.equal(compareSplitAttachments(sealed.source, "[SR 900/3]", "[SR 900/8]"), "code-unknown");
  assert.equal(compareSplitAttachments(sealed.source, "[SR 900/1]", "not a label"), "code-unknown");
  assert.equal(compareSplitAttachments(null, "[SR 900/1]", "[SR 900/2]"), "code-unknown");
  assert.equal(compareSplitAttachments(sealed.plain, "[SR 900/2]", "[SR 900/2]"), "code-unknown");
});

test("the split loader returns null for a missing or integrity-failing file", () => {
  const missing = path.join(tmpdir(), "split-attachment-missing", `${Date.now()}-absent.json`);
  assert.equal(existsSync(missing), false);
  assert.doesNotThrow(() => {
    assert.equal(loadSplitAttachmentSource(missing), null);
  });
  const sealed = open();
  const wrong = "0".repeat(64);
  assert.throws(() => verifyAndParseSplitAttachmentSource(sealed.bytes, wrong), /file hash/);
  withTempFile(sealed.bytes, (filePath) => {
    assert.equal(loadSplitAttachmentSource(filePath, wrong), null);
    const loaded = loadSplitAttachmentSource(filePath, sealed.sha256);
    assert.equal(loaded?.splitLedger === null, false);
    const loadedWords = defaultRulings();
    const loadedPin = heldPin(loadedWords);
    assert.equal(resolveSplitAttachmentForTest(loaded, "[SR 900/1]", loadedWords, loadedPin).attachment?.actId, ACT_LIMB_2);
    assert.equal(Object.hasOwn(resolveSplitAttachmentForTest(loaded, "[SR 900/1]", loadedWords, loadedPin), "actId"), false);
    assert.equal(resolveSplitAttachment(loaded, "[SR 900/1]", loadedWords).attachment, null);
  });
  const parsed = JSON.parse(new TextDecoder().decode(sealed.bytes)) as Record<string, unknown>;
  parsed.pack_label = "tampered";
  const tampered = new TextEncoder().encode(canonicalJson(parsed));
  const outer = sha256(tampered);
  assert.throws(() => verifyAndParseSplitAttachmentSource(tampered, outer), /inner hash/);
  withTempFile(tampered, (filePath) => {
    assert.equal(loadSplitAttachmentSource(filePath, outer), null);
  });
});

test("a missing public section refuses and does not fall back to the ordinary resolver", () => {
  const sealed = open((fixture) => {
    delete fixture.units["so-901"].section_content;
    fixture.units["so-901"].section_content_sha256 = "55".repeat(32);
  });
  assertRefusal(sealed.source, "[SR 900/2]", "SPLIT_QUALIFICATION_MISSING");
  assert.equal(resolveActId(sealed.source, "[SR 900/2]").actId, ACT_901);
});

test("a following-consequence duty without its antecedent sentence is refused", () => {
  const duty = "The clerk must then table the paper unless the synthetic condition holds.";
  const sealed = open((fixture) => {
    fixture.units["so-900"].section_content = duty;
    fixture.units["so-900"].section_content_sha256 = sha256(duty);
    const placed = actById(fixture.units["so-900"], ACT_LIMB_2);
    placed.scope_text = duty;
  });
  assertRefusal(sealed.source, "[SR 900/1]", "SPLIT_QUALIFICATION_MISSING");
  assert.equal(resolveActId(sealed.source, "[SR 900/1]").actId, null);
});

test("a joined list keeps the conjunctive marker with the placed limb", () => {
  const section = "(2) The Speaker may allow the debate if the matter—\n\n(a) is recent, and\n\n(b) is public, and\n\n(c) needs a decision now.";
  const sealed = open((fixture) => {
    fixture.provenance.reviewed_splits.split_sos.push("so-905(2)");
    fixture.provenance.reviewed_splits.split_act_count = 6;
    fixture.provenance.reviewed_splits.ruling_placements["905/1"] = "act.so-905(2).a03";
    fixture.units["so-905"] = {
      found: true,
      revoked: null,
      split: "RULE_V1",
      unit_basis: "UNIT_LABEL_MULTI_ACT",
      section_content_sha256: sha256(section),
      section_content: section,
      notes: null,
      unit_act: null,
      pins: {
        "so-905(2)": { acts: null, exemption: false, multi: true },
        "so-905(2)(c)": { acts: ["act.so-905(2).a03"], exemption: false, multi: false },
      },
      acts: [
        {
          act_id: "act.so-905(2).a01",
          pin: "so-905(2)(a)",
          exemption: false,
          multi: false,
          limb_or_paragraph: "(a)",
          proviso_or_chapeau: "editorial chapeau kept whole",
          scope_text: "(a) is recent, and",
          verdict_basis: "SPLIT BY PARAGRAPH (synthetic conjunct)",
        },
        {
          act_id: "act.so-905(2).a02",
          pin: "so-905(2)(b)",
          exemption: false,
          multi: false,
          limb_or_paragraph: "(b)",
          proviso_or_chapeau: "editorial chapeau kept whole",
          scope_text: "(b) is public, and",
          verdict_basis: "SPLIT BY PARAGRAPH (synthetic conjunct)",
        },
        {
          act_id: "act.so-905(2).a03",
          pin: "so-905(2)(c)",
          exemption: false,
          multi: false,
          limb_or_paragraph: "(c)",
          proviso_or_chapeau: "editorial chapeau kept whole: [conjunctive with (a) and (b)]",
          scope_text: "(c) needs a decision now. [conjunctive with (a) and (b)]",
          verdict_basis: "SPLIT BY PARAGRAPH (synthetic conjunct)",
        },
      ],
    };
    fixture.rulings["905/1"] = {
      act_id: "act.so-905(2).a03",
      align: "REVIEW_SCHEME_LABEL",
      named_pins: ["so-905(2)(c)"],
      notes: ["NOTE_CODE"],
      public_text: "The debate is allowed only when the joined criteria are met.",
    };
  });
  const joinedWords = { "905/1": "The debate is allowed only when the joined criteria are met." };
  const result = resolveSplitAttachmentForTest(sealed.source, "[SR 905/1]", joinedWords, heldPin(joinedWords));
  assert.equal(result.reason, "SPLIT_ATTACHED");
  assert.equal(Object.hasOwn(result, "actId"), false);
  assert.equal(result.attachment?.actId, "act.so-905(2).a03");
  assert.ok(result.attachment);
  const qualifications = result.attachment.qualifications;
  assert.match(qualifications.text, /\(a\) is recent, and\s+\(b\) is public, and\s+\(c\) needs a decision now/);
  assert.match(qualifications.subject, /\(a\) is recent, and\s+\(b\) is public, and\s+\(c\) needs a decision now/);
  assert.notEqual(qualifications.text.trim(), "(c) needs a decision now.");
  assert.notEqual(qualifications.subject.trim(), "(c) needs a decision now.");
  assert.equal(qualifications.rulingText, "The debate is allowed only when the joined criteria are met.");
  assert.match(qualifications.rulingText, /\bonly\b/);
  assert.equal(result.attachment.review.align, "REVIEW_SCHEME_LABEL");
  assert.deepEqual(result.attachment.review.rulingNotes, ["NOTE_CODE"]);
  assert.equal(JSON.stringify(qualifications).includes("REVIEW_SCHEME_LABEL"), false);
  assert.equal(JSON.stringify(qualifications).includes("NOTE_CODE"), false);
  assert.equal(JSON.stringify(qualifications).includes("SPLIT BY"), false);
  assert.equal(JSON.stringify(qualifications).includes("[conjunctive"), false);
  assert.equal(JSON.stringify(qualifications).includes("UNIT_LABEL_MULTI_ACT"), false);
  assert.equal(qualifications.act.includes("act.so-905(2).a03"), false);
});

test("the held ruling pin is separate from the supplied rulings and the words are carried whole", () => {
  const own = "The duty applies only to the quoted paper unless that paper is confidential.";
  const keptKeyword = "applies only to the quoted paper unless that paper is confidential.";
  const unlisted = "The duty is confined to the paper the Minister quoted.";
  const words = { "900/1": own };
  const pin = heldPin(words);
  const whole = open((fixture) => {
    fixture.rulings["900/1"].public_text = own;
    fixture.rulings["900/1"].public_text_sha256 = pin;
  });
  const attached = resolveSplitAttachmentForTest(whole.source, "[SR 900/1]", words, pin);
  const ignored = resolveSplitAttachment(whole.source, "[SR 900/1]", words);
  assert.equal(ignored.attachment, null);
  assert.equal(attached.reason, "SPLIT_ATTACHED");
  assert.equal(Object.hasOwn(attached, "actId"), false);
  assert.equal(attached.attachment?.qualifications.rulingText, own);
  assert.equal(JSON.stringify(attached.attachment?.qualifications).includes("SYNTHETIC_ALIGN"), false);
  assertRefusal(whole.source, "[SR 900/1]", "SPLIT_QUALIFICATION_MISSING", words);
  assertRefusal(whole.source, "[SR 900/1]", "SPLIT_QUALIFICATION_MISSING", { ...words, sha256: pin }, pin);
  const keywordOnly = open((fixture) => {
    fixture.rulings["900/1"].public_text = keptKeyword;
  });
  assertRefusal(keywordOnly.source, "[SR 900/1]", "SPLIT_QUALIFICATION_MISSING", words, pin);
  const unlistedWords = { "900/1": unlisted };
  const unlistedPin = heldPin(unlistedWords);
  const plainWords = open((fixture) => {
    fixture.rulings["900/1"].public_text = unlisted;
  });
  const carried = resolveSplitAttachmentForTest(plainWords.source, "[SR 900/1]", unlistedWords, unlistedPin);
  assert.equal(carried.reason, "SPLIT_ATTACHED");
  assert.equal(carried.attachment?.qualifications.rulingText, unlisted);
  assertRefusal(plainWords.source, "[SR 900/1]", "SPLIT_QUALIFICATION_MISSING", unlistedWords);
  assertRefusal(whole.source, "[SR 900/1]", "SPLIT_QUALIFICATION_MISSING", { "900/4": RULING_900_4 }, heldPin({ "900/4": RULING_900_4 }));
  const cited = "The duty applies only to the quoted paper under [SO 386].";
  const citedWords = { "900/1": cited };
  const citedSource = open((fixture) => {
    fixture.rulings["900/1"].public_text = cited;
  });
  const citedResult = resolveSplitAttachmentForTest(citedSource.source, "[SR 900/1]", citedWords, heldPin(citedWords));
  assert.equal(citedResult.reason, "SPLIT_ATTACHED");
  assert.equal(citedResult.attachment?.qualifications.rulingText, cited);
  assert.equal(citedResult.attachment?.qualifications.rulingText.includes("[SO 386]"), true);
  const nested = "The duty applies only under [SO 399(2)(c)].";
  const nestedWords = { "900/1": nested };
  const nestedSource = open((fixture) => {
    fixture.rulings["900/1"].public_text = nested;
  });
  const nestedResult = resolveSplitAttachmentForTest(nestedSource.source, "[SR 900/1]", nestedWords, heldPin(nestedWords));
  assert.equal(nestedResult.attachment?.qualifications.rulingText, nested);
  const spelled = "The duty applies only to the quoted paper under [Standing Order 386].";
  const spelledWords = { "900/1": spelled };
  const spelledSource = open((fixture) => {
    fixture.rulings["900/1"].public_text = spelled;
  });
  const spelledResult = resolveSplitAttachmentForTest(spelledSource.source, "[SR 900/1]", spelledWords, heldPin(spelledWords));
  assert.equal(spelledResult.reason, "SPLIT_ATTACHED");
  assert.equal(spelledResult.attachment?.qualifications.rulingText, spelled);
  assert.equal(spelledResult.attachment?.qualifications.rulingText.includes("[Standing Order 386]"), true);
  const spelledPin = "The duty applies only under [Standing Order 399(2)(c)].";
  const spelledPinWords = { "900/1": spelledPin };
  const spelledPinSource = open((fixture) => {
    fixture.rulings["900/1"].public_text = spelledPin;
  });
  const spelledPinResult = resolveSplitAttachmentForTest(spelledPinSource.source, "[SR 900/1]", spelledPinWords, heldPin(spelledPinWords));
  assert.equal(spelledPinResult.attachment?.qualifications.rulingText, spelledPin);
  const reviewNote = "The duty applies only to the quoted paper [conjunctive with the proviso].";
  const reviewWords = { "900/1": reviewNote };
  const reviewSource = open((fixture) => {
    fixture.rulings["900/1"].public_text = reviewNote;
  });
  assertRefusal(reviewSource.source, "[SR 900/1]", "SPLIT_QUALIFICATION_MISSING", reviewWords, heldPin(reviewWords));
  const ellipsis = "The duty applies only to the quoted paper [...].";
  const ellipsisWords = { "900/1": ellipsis };
  const ellipsisSource = open((fixture) => {
    fixture.rulings["900/1"].public_text = ellipsis;
  });
  assertRefusal(ellipsisSource.source, "[SR 900/1]", "SPLIT_QUALIFICATION_MISSING", ellipsisWords, heldPin(ellipsisWords));
  const labelled = "The duty applies only to the quoted paper. SPLIT BY LIMB";
  const labelledWords = { "900/1": labelled };
  const labelledSource = open((fixture) => {
    fixture.rulings["900/1"].public_text = labelled;
  });
  assertRefusal(labelledSource.source, "[SR 900/1]", "SPLIT_QUALIFICATION_MISSING", labelledWords, heldPin(labelledWords));
});

test("an exception in the opt-in resolver is a refusal and does not use the ordinary resolver", () => {
  const exploding = new Proxy({ splitLedger: { placements: {} } }, {
    get() {
      throw new Error("boom");
    },
  }) as unknown as SplitAttachmentSource;
  const result = resolveSplitAttachment(exploding, "[SR 900/2]", defaultRulings());
  assert.equal(result.reason, "SPLIT_RESOLVER_FAILED");
  assert.equal(result.attachment, null);
  assert.equal(Object.hasOwn(result, "actId"), false);
  const sealed = open();
  assert.equal(resolveActId(sealed.source, "[SR 900/2]").actId, ACT_901);
  assert.equal(compareSplitAttachments(exploding, "[SR 900/2]", "[SR 900/2]", defaultRulings()), "code-unknown");
});

test("the committed public source ledger attaches every placed ruling", () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(new URL("../lib/authority/actid-source.ts", import.meta.url))), "..", "..");
  const sourcePath = path.resolve(repoRoot, DEFAULT_ACTID_SOURCE_PATH);
  const bytes = readFileSync(sourcePath);
  assert.equal(sha256(bytes), PINNED_ACTID_SOURCE_SHA256);
  const source = loadSplitAttachmentSource();
  assert.ok(source);
  assert.ok(source.splitLedger);
  assert.equal(verifyAndParseActIdSource(bytes).source_sha256, source.source_sha256);
  assert.equal(Object.hasOwn(verifyAndParseActIdSource(bytes), "splitLedger"), false);
  const pack = JSON.parse(readFileSync(path.resolve(repoRoot, "data/sources/standing-orders-2026-old-pack-sections.json"), "utf8")) as {
    sections: Array<{ section_key: string; content: string }>;
  };
  const sectionOf = (key: string): string => {
    const section = pack.sections.find((entry) => entry.section_key === key);
    assert.ok(section);
    return section.content;
  };
  const placed = new Map<string, { unit: string; actIncludes: RegExp; subjectIncludes: RegExp; textIncludes: RegExp }>([
    [
      "162/1",
      {
        unit: "so-386",
        actIncludes: /must then table the document unless it is of a confidential nature/,
        subjectIncludes: /Whenever a Minister quotes from a document relating to public affairs/,
        textIncludes: /Whenever a Minister quotes from a document relating to public affairs[\s\S]*must then table the document unless it is of a confidential nature/,
      },
    ],
    [
      "181/5",
      {
        unit: "so-388",
        actIncludes: /Questions may be put to a Minister relating to/,
        subjectIncludes: /\(b\) proceedings in the House or any matter of administration for which the Minister is responsible/,
        textIncludes: /relating to[\s\S]*\(b\) proceedings in the House or any matter of administration/,
      },
    ],
    [
      "226/1",
      {
        unit: "so-399",
        actIncludes: /The Speaker may allow the urgent debate to be held/,
        subjectIncludes: /\(a\) is a particular case of recent occurrence, and\s+\(b\) involves the administrative or ministerial responsibility of the Government, and\s+\(c\) requires the immediate attention of the House and the Government/,
        textIncludes: /\(a\) is a particular case of recent occurrence, and\s+\(b\) involves the administrative or ministerial responsibility of the Government, and\s+\(c\) requires the immediate attention/,
      },
    ],
  ]);
  const syntheticRulings: Record<string, string> = {
    "162/1": "The tabling duty applies only after the Minister quotes the document.",
    "181/5": "A question may be put only on that ministerial subject.",
    "226/1": "The urgent debate is allowed only when every joined criterion is met.",
  };
  for (const [key, placedActId] of Object.entries(source.splitLedger.placements)) {
    const absent = resolveSplitAttachment(source, `[SR ${key}]`);
    assert.equal(absent.reason, "SPLIT_QUALIFICATION_MISSING", key);
    assert.equal(absent.attachment, null);
    assert.equal(Object.hasOwn(absent, "actId"), false);
    const rulings = structuredClone(source.rulings) as Record<string, { public_text?: string }>;
    const words = syntheticRulings[key];
    assert.ok(words);
    rulings[key].public_text = words;
    const supplied = { [key]: words };
    const resolved = resolveSplitAttachmentForTest({ ...source, rulings }, `[SR ${key}]`, supplied, heldPin(supplied));
    assert.equal(resolveSplitAttachment({ ...source, rulings }, `[SR ${key}]`, supplied).reason, "SPLIT_QUALIFICATION_MISSING");
    assert.equal(resolved.reason, "SPLIT_ATTACHED", key);
    assert.equal(Object.hasOwn(resolved, "actId"), false);
    const attachment = resolved.attachment;
    assert.ok(attachment);
    assert.equal(attachment.actId, placedActId);
    assert.equal(attachment.evidence.placementActId, placedActId);
    const expected = placed.get(key);
    assert.ok(expected);
    const section = sectionOf(expected.unit);
    const qualifications = attachment.qualifications;
    assert.equal(section.includes(qualifications.act), true, key);
    assert.equal(section.includes(qualifications.subject), true, key);
    assert.equal(section.includes(qualifications.text), true, key);
    assert.match(qualifications.act, expected.actIncludes);
    assert.match(qualifications.subject, expected.subjectIncludes);
    assert.match(qualifications.text, expected.textIncludes);
    assert.equal(qualifications.rulingText, words);
    assert.match(qualifications.rulingText, /\bonly\b/);
    assert.equal(qualifications.act === placedActId, false);
    assert.equal(qualifications.text === placedActId, false);
    assert.equal(JSON.stringify(qualifications).includes("SAME_PAGE_ORDINAL_SCHEME_2023"), false);
    assert.equal(JSON.stringify(qualifications).includes("SPLIT BY"), false);
    assert.equal(JSON.stringify(qualifications).includes(attachment.evidence.unitBasis), false);
    assert.equal(JSON.stringify(qualifications).includes("[conjunctive"), false);
    assert.equal(JSON.stringify(qualifications).includes("[...]"), false);
    assert.equal(attachment.review.align, "SAME_PAGE_ORDINAL_SCHEME_2023");
    assert.match(attachment.review.verdictBasis, /SPLIT BY/);
    const dropped = "The tabling duty applies";
    rulings[key].public_text = dropped;
    const refused = resolveSplitAttachmentForTest({ ...source, rulings }, `[SR ${key}]`, { [key]: words }, heldPin({ [key]: words }));
    assert.equal(refused.reason, "SPLIT_QUALIFICATION_MISSING", key);
    assert.equal(refused.attachment, null);
  }
  assert.equal(resolveSplitAttachment(source, "[SR 163/1]").reason, "SPLIT_EXCLUDED");
  assert.equal(resolveSplitAttachment(source, "[SR 163/1]").attachment, null);
  for (const key of Object.keys(source.rulings)) {
    const ordinary: string | null = resolveActId(source, `[SR ${key}]`).actId;
    const split = resolveSplitAttachment(source, `[SR ${key}]`);
    assert.equal(split.attachment, null);
    assert.equal(ordinary === null || split.reason !== "SPLIT_ATTACHED", true);
  }
});
