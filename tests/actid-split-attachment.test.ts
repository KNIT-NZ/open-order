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
  compareSplitAttachments,
  loadSplitAttachmentSource,
  resolveActId,
  resolveSplitAttachment,
  sameAct,
  verifyAndParseActIdSource,
  verifyAndParseSplitAttachmentSource,
  type ActIdSource,
  type SplitAttachmentReason,
  type SplitAttachmentResolution,
  type SplitAttachmentSource,
} from "../lib/authority/actid-source";

const HASH_SPLITS = "11".repeat(32);
const HASH_SUPERSEDES = "22".repeat(32);
const HASH_900 = "33".repeat(32);
const HASH_901 = "44".repeat(32);
const HASH_REVIEW = "ab".repeat(32);
const ACT_LIMB_1 = "act.so-900.a01";
const ACT_LIMB_2 = "act.so-900.a02";
const ACT_901 = "act.so-901(1).a01";
const LIMB_2 = " limb-2 ";
const PROVISO_2 = "synthetic proviso: 'unless the synthetic condition holds'";
const SCOPE_2 = " Synthetic second limb.\n";
const VERDICT_2 = "SPLIT BY LIMB (synthetic qualified duty)";
const RULING_NOTE = " synthetic ruling note ";
const ALIGN_2 = " SYNTHETIC_ALIGN ";
const LIMB_A = "(a)";
const PROVISO_A = "synthetic chapeau";
const SCOPE_A = "Synthetic paragraph.";
const VERDICT_A = "SPLIT BY PARAGRAPH (synthetic)";
const UNIT_NOTE = "synthetic unit note\nsecond line";
const ALIGN_A = "SYNTHETIC_ALIGN";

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
            scope_text: "Synthetic first limb.",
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
      "900/1": { act_id: ACT_LIMB_2, align: ALIGN_2, named_pins: ["so-900"], notes: [RULING_NOTE] },
      "900/2": { act_id: ACT_901, align: ALIGN_A, named_pins: ["so-901(1)(a)"], notes: [] },
      "900/3": { act_id: ACT_LIMB_1, align: ALIGN_A, named_pins: ["so-900"], notes: [] },
      "900/4": { act_id: ACT_LIMB_2, align: ALIGN_A, named_pins: ["so-900"], notes: [] },
      "900/9": { act_id: null, align: ALIGN_A, named_pins: [], notes: [] },
    },
  };
}

function open(edit?: (fixture: Fixture) => void): Sealed {
  const fixture = baseFixture();
  edit?.(fixture);
  return seal(fixture);
}

function assertRefusal(source: SplitAttachmentSource | ActIdSource | null, label: string, reason: SplitAttachmentReason): void {
  const result = resolveSplitAttachment(source, label);
  assert.equal(result.reason, reason);
  assert.equal(result.actId, null);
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
  const bracketed = resolveSplitAttachment(sealed.source, "[SR 900/1]");
  const spoken = resolveSplitAttachment(sealed.source, "[Speaker ruling 900/1]");
  assert.notEqual(bracketed, spoken);
  assert.deepEqual(bracketed, spoken);
  assert.equal(bracketed.reason, "SPLIT_ATTACHED");
  assert.equal(bracketed.actId, ACT_LIMB_2);
  assert.ok(bracketed.attachment);
  assert.equal(bracketed.attachment.actId, ACT_LIMB_2);
  assert.equal(bracketed.attachment.rulingKey, "900/1");
  assert.equal(bracketed.attachment.unitKey, "so-900");
  assert.equal(bracketed.attachment.pinKey, "so-900");
  assert.equal(bracketed.attachment.pinMulti, true);
  assert.deepEqual(bracketed.attachment.qualifications, {
    limbOrParagraph: LIMB_2,
    provisoOrChapeau: PROVISO_2,
    scopeText: SCOPE_2,
    verdictBasis: VERDICT_2,
    rulingNotes: [RULING_NOTE],
    unitNotes: [],
    align: ALIGN_2,
  });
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
  assert.equal(Object.isFrozen(bracketed.attachment.qualifications.rulingNotes), true);
  assert.equal(Object.isFrozen(bracketed.attachment.qualifications.unitNotes), true);
  assert.equal(Object.isFrozen(bracketed.attachment.evidence), true);
  const frozenNotes = bracketed.attachment.qualifications.rulingNotes as string[];
  assert.throws(() => {
    frozenNotes.push("later");
  });
});

test("an ancestor split locator attaches a single-act pin", () => {
  const result = resolveSplitAttachment(open().source, "[SR 900/2]");
  assert.equal(result.reason, "SPLIT_ATTACHED");
  assert.equal(result.actId, ACT_901);
  assert.ok(result.attachment);
  assert.equal(result.attachment.pinMulti, false);
  assert.equal(result.attachment.pinKey, "so-901(1)(a)");
  assert.equal(result.attachment.unitKey, "so-901");
  assert.deepEqual(result.attachment.qualifications, {
    limbOrParagraph: LIMB_A,
    provisoOrChapeau: PROVISO_A,
    scopeText: SCOPE_A,
    verdictBasis: VERDICT_A,
    rulingNotes: [],
    unitNotes: [UNIT_NOTE],
    align: ALIGN_A,
  });
  assert.equal(result.attachment.evidence.splitLocator, "so-901(1)");
  assert.equal(result.attachment.evidence.unitBasis, "UNIT_LABEL_MULTI_ACT");
  assert.equal(result.attachment.evidence.placementActId, ACT_901);
  assert.equal(result.attachment.evidence.sectionContentSha256, HASH_901);
});

test("a returned attachment is a copy of the source qualifications", () => {
  const sealed = open();
  const result = resolveSplitAttachment(sealed.source, "[SR 900/1]");
  assert.ok(result.attachment);
  const unit = sealed.source.units["so-900"] as { acts: Array<{ act_id: string; scope_text: string }>; notes: null };
  const ruling = sealed.source.rulings["900/1"] as { notes: string[]; align: string };
  const scope = result.attachment.qualifications.scopeText;
  const notes = [...result.attachment.qualifications.rulingNotes];
  unit.acts.find((entry) => entry.act_id === ACT_LIMB_2)!.scope_text = "changed";
  ruling.notes.push("changed");
  ruling.align = "changed";
  assert.equal(result.attachment.qualifications.scopeText, scope);
  assert.equal(result.attachment.qualifications.scopeText, SCOPE_2);
  assert.deepEqual(result.attachment.qualifications.rulingNotes, notes);
  assert.equal(result.attachment.qualifications.align, ALIGN_2);
  const other = sealed.source.units["so-901"] as { notes: string[] };
  const second = resolveSplitAttachment(sealed.source, "[SR 900/2]");
  assert.ok(second.attachment);
  const unitNotes = [...second.attachment.qualifications.unitNotes];
  other.notes.push("changed");
  assert.deepEqual(second.attachment.qualifications.unitNotes, unitNotes);
  assert.notEqual(result.attachment.qualifications.rulingNotes, second.attachment.qualifications.rulingNotes);
});

test("revoked false, an omitted revoked field, and an omitted unit note still attach", () => {
  const revokedFalse = open((fixture) => {
    fixture.units["so-901"].revoked = false;
  });
  assert.equal(resolveSplitAttachment(revokedFalse.source, "[SR 900/2]").reason, "SPLIT_ATTACHED");
  const revokedAbsent = open((fixture) => {
    delete fixture.units["so-901"].revoked;
  });
  assert.equal(resolveSplitAttachment(revokedAbsent.source, "[SR 900/2]").reason, "SPLIT_ATTACHED");
  const notesAbsent = open((fixture) => {
    delete fixture.units["so-901"].notes;
  });
  const result = resolveSplitAttachment(notesAbsent.source, "[SR 900/2]");
  assert.deepEqual(result.attachment?.qualifications.unitNotes, []);
});

test("a legacy reviewed basis with a lowercase review hash still attaches", () => {
  const sealed = open((fixture) => {
    fixture.rulings["900/1"].basis = "REVIEWED_SPLIT_ATTACHMENT";
    fixture.rulings["900/1"].review_record_sha256 = HASH_REVIEW;
  });
  assert.equal(resolveSplitAttachment(sealed.source, "[SR 900/1]").actId, ACT_LIMB_2);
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
      assert.equal(result.actId, null);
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
  assert.equal(compareSplitAttachments(sealed.source, "[SR 900/1]", "[SR 900/4]"), "same");
  assert.equal(compareSplitAttachments(sealed.source, "[SR 900/1]", "[Speaker ruling 900/1]"), "same");
  assert.equal(compareSplitAttachments(sealed.source, "[SR 900/1]", "[SR 900/2]"), "different");
  assert.equal(compareSplitAttachments(sealed.source, "[SR 900/4]", "[Speaker ruling 900/2]"), "different");
  assert.equal(compareSplitAttachments(sealed.source, "[SR 900/1]", "[SR 900/9]"), "code-unknown");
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
    assert.equal(resolveSplitAttachment(loaded, "[SR 900/1]").actId, ACT_LIMB_2);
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

test("the committed public source ledger attaches every placed ruling", () => {
  const sourcePath = path.resolve(path.dirname(fileURLToPath(new URL("../lib/authority/actid-source.ts", import.meta.url))), "..", "..", DEFAULT_ACTID_SOURCE_PATH);
  const bytes = readFileSync(sourcePath);
  assert.equal(sha256(bytes), PINNED_ACTID_SOURCE_SHA256);
  const source = loadSplitAttachmentSource();
  assert.ok(source);
  assert.ok(source.splitLedger);
  assert.equal(verifyAndParseActIdSource(bytes).source_sha256, source.source_sha256);
  assert.equal(Object.hasOwn(verifyAndParseActIdSource(bytes), "splitLedger"), false);
  const qualifications = ["limbOrParagraph", "provisoOrChapeau", "scopeText", "verdictBasis"] as const;
  for (const [key, placedActId] of Object.entries(source.splitLedger.placements)) {
    const resolved = resolveSplitAttachment(source, `[SR ${key}]`);
    assert.equal(resolved.reason, "SPLIT_ATTACHED");
    assert.equal(resolved.actId, placedActId);
    const attachment = resolved.attachment;
    assert.ok(attachment);
    assert.equal(attachment.actId, placedActId);
    assert.equal(attachment.evidence.placementActId, placedActId);
    for (const field of qualifications) {
      const qualificationText: string = attachment.qualifications[field];
      assert.equal(qualificationText.trim().length > 0, true);
    }
  }
  for (const key of Object.keys(source.rulings)) {
    const ordinary: string | null = resolveActId(source, `[SR ${key}]`).actId;
    const attached: string | null = resolveSplitAttachment(source, `[SR ${key}]`).actId;
    if (ordinary !== null && attached !== null) assert.equal(ordinary, attached);
  }
});
