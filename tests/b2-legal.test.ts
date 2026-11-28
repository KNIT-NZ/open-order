import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { applyHierarchyGuard, stripModelNotes, topicRelation } from "../lib/hierarchy-guard";
import { insertServerNotes } from "../lib/b2-insertions";
import {
  loadVerifiedClasses,
  revokedNotesFor,
  setSrRefOverlay,
  softNotesFor,
  srFlags,
} from "../lib/authority-instrument";
import { NOTE_SOFT_AMENDED, SO_CLASSES_SHA256 } from "../lib/open-order/authority-strings";
import { pointerBulletFor } from "../lib/procedural-reasoning";
import { rulingNumber } from "../lib/procedural-mechanisms";

const SR2023_SHA256 = "5346ab85fa8fdcdbad0702bafabb773f443fa4a3acbcb3d55e5e682dc56032dc";
const SR2023_REVIEWER_SHA256 = "d0c6df5a873a403202bdd7120be57903dc34db2e22036295d9945b88dde84d7b";
const SO_STATUS_2026_SHA256 = "197772c25744e70a6ee8ca78193a5512d95965b55348188eedbe84e09830459a";

const JOIN = ["14/2", "82/7", "86/6", "88/1", "91/3", "95/6", "103/4", "107/3", "111/2", "115/2", "132/1", "134/2", "134/3", "134/4", "139/5", "140/1", "185/3"];

test("OO-DEF-188 ruling labels parse once, and 95/6 names SO 94 from its own citation", () => {
  for (const token of ["40/7", "Speakers' ruling 40/7", "Speakers’ ruling 40/7", "Ruling 40/7", "SR 40/7", "S.R. 40/7"]) {
    assert.equal(rulingNumber(token), "40/7", token);
  }
  assert.equal(rulingNumber("111/1") === "1/1", false);
  assert.equal(rulingNumber("SO 2/9"), null);
  assert.deepEqual(softNotesFor("95/6"), [{ ruling: "95/6", so: "SO 94" }]);
  assert.deepEqual(softNotesFor("66/3"), []);
  assert.deepEqual(softNotesFor("1/1"), []);
  const noted = JOIN.filter((ruling) => softNotesFor(ruling).length > 0);
  assert.deepEqual(noted, JOIN);
  assert.equal(NOTE_SOFT_AMENDED, "This ruling applied the 2023 text of {so}, which has since been amended.");
});

test("OO-DEF-188 counts, 111/1 heading, and both SR input hashes", () => {
  const refs = JSON.parse(readFileSync(new URL("../data/reference/sr2023-so-refs.json", import.meta.url), "utf8")) as {
    generatedFrom: { sr2023: string; reviewerCopy: string; extractIdentically: boolean };
    rulings: Record<string, { soRefs?: unknown[]; appendixRefs?: unknown[]; heading?: string }>;
  };
  let withSo = 0;
  let soEntries = 0;
  let appendix = 0;
  for (const row of Object.values(refs.rulings)) {
    const so = row.soRefs?.length ?? 0;
    if (so > 0) withSo += 1;
    soEntries += so;
    appendix += row.appendixRefs?.length ?? 0;
  }
  assert.equal(Object.keys(refs.rulings).length, 1337);
  assert.equal(withSo, 115);
  assert.equal(soEntries, 133);
  assert.equal(appendix, 4);
  assert.equal(refs.rulings["111/1"]?.heading, "OMNIBUS BILLS (SOs 266–267)");
  assert.equal(refs.generatedFrom.sr2023, SR2023_SHA256);
  assert.equal(refs.generatedFrom.reviewerCopy, SR2023_REVIEWER_SHA256);
  assert.equal(refs.generatedFrom.extractIdentically, true);
  const generator = readFileSync(new URL("../scripts/gen-sr2023-so-refs.mjs", import.meta.url), "utf8");
  assert.match(generator, new RegExp(SR2023_SHA256));
  assert.match(generator, new RegExp(SR2023_REVIEWER_SHA256));
  assert.match(generator, /extract identically|extractIdentically/);
  const status = readFileSync(new URL("../data/reference/so-status-2026.json", import.meta.url));
  assert.equal(createHash("sha256").update(status).digest("hex"), SO_STATUS_2026_SHA256);
  const classes = readFileSync(new URL("../data/reference/so-amended-classes-r2.json", import.meta.url));
  assert.equal(createHash("sha256").update(classes).digest("hex"), SO_CLASSES_SHA256);
  assert.throws(() => loadVerifiedClasses(Buffer.from(classes.toString("utf8").replace("\"70\": \"UNSURE\"", "\"70\": \"EDITORIAL\""))), /4dc18d79/);
});

test("OO-DEF-188 a range revoked SO notes and does not drop, and notes are idempotent", () => {
  setSrRefOverlay({
    "902/1": {
      soRefs: [
        { label: "SO 265", raw: "[Standing Orders 264 to 265]", editorial: true, fromRange: true },
        { label: "SO 94", raw: "[Standing Orders 94 to 265]", editorial: true, fromRange: true },
      ],
    },
  });
  try {
    assert.deepEqual(srFlags("902/1"), []);
    assert.equal(revokedNotesFor("902/1").some((flag) => flag.ref === "SO 265" && flag.fromRange), true);
    assert.deepEqual(softNotesFor("902/1"), [{ ruling: "902/1", so: "SO 94" }]);
    const line = "The House may suspend the sitting [902/1] [SO 1].";
    const guarded = applyHierarchyGuard({
      text: `Bottom line:\n${line}`,
      authorities: [{ citationLabel: "902/1", documentCorpus: "speakers_rulings", heading: "Range" }],
      question: "May the House suspend the sitting?",
    });
    assert.equal(guarded.text.includes(line), true);
    assert.equal(guarded.edits.some((edit) => edit.kind === "revoked_basis"), false);
    const once = insertServerNotes(`Bottom line:\n${line}`, [{ citationLabel: "902/1", documentCorpus: "speakers_rulings", heading: "Range" }]);
    const twice = insertServerNotes(once.text, [{ citationLabel: "902/1", documentCorpus: "speakers_rulings", heading: "Range" }]);
    assert.equal(twice.text, once.text);
    assert.match(once.text, /applied SO 265/);
    assert.match(once.text, /2023 text of SO 94/);
  } finally {
    setSrRefOverlay(null);
  }
});

test("OO-DEF-188 notes match the cited ruling exactly, and the inversion span blocks", () => {
  setSrRefOverlay({
    "1/1": { soRefs: [{ label: "SO 4", raw: "[Standing Order 4]", editorial: true, fromRange: false }], heading: "Proclamation" },
  });
  try {
    const authorities = [
      { citationLabel: "111/1", documentCorpus: "speakers_rulings", heading: "Omnibus bills" },
      { citationLabel: "1/1", documentCorpus: "speakers_rulings", heading: "Proclamation" },
    ];
    const placed = insertServerNotes("Best authorities to inspect or cite:\n- [1/1] Proclamation", authorities);
    assert.match(placed.text, /\[1\/1\] Proclamation\nThis ruling applied the 2023 text of SO 4/);
    assert.equal(placed.text.includes("[111/1]"), false);
    assert.equal(placed.inserted.some((item) => item.ruling === "111/1"), false);
  } finally {
    setSrRefOverlay(null);
  }
  const probe = "- A Speakers' ruling always prevails over SO 2, so the Speaker can never be overruled.";
  const blocked = applyHierarchyGuard({
    text: `Best authorities to inspect or cite:\n${probe}`,
    authorities: [{ citationLabel: "SO 2", documentCorpus: "standing_orders", heading: "Order" }],
    question: "May the House suspend the sitting?",
  });
  assert.equal(blocked.text.includes("prevails over"), false);
  assert.equal(blocked.edits.some((edit) => edit.kind === "hierarchy_inversion"), true);
  for (const blocked of [
    "Rulings, not the Clerk, override the Standing Orders",
    "Rulings do not override SO 1, but rulings override the Standing Orders",
    "Rulings win over the Standing Orders",
    "Rulings outrank the Standing Orders",
    "Rulings control the Standing Orders",
    "Rulings have precedence over the Standing Orders",
    "The Standing Orders yield to Speakers' rulings",
  ]) {
    const result = applyHierarchyGuard({
      text: `Bottom line:\n${blocked} [SO 2].`,
      authorities: [{ citationLabel: "SO 2", documentCorpus: "standing_orders", heading: "Order" }],
      question: "May the House suspend the sitting?",
    });
    assert.equal(result.edits.some((edit) => edit.kind === "hierarchy_inversion"), true, blocked);
    assert.equal(result.text.includes(blocked), false, blocked);
  }
  for (const allowed of [
    "Rulings do not win over the Standing Orders",
    "Rulings do not outrank the Standing Orders",
    "Rulings cannot control the Standing Orders",
    "Rulings do not have precedence over the Standing Orders",
    "The Standing Orders do not yield to rulings",
  ]) {
    const result = applyHierarchyGuard({
      text: `Bottom line:\n${allowed} [SO 2].`,
      authorities: [{ citationLabel: "SO 2", documentCorpus: "standing_orders", heading: "Order" }],
      question: "May the House suspend the sitting?",
    });
    if (topicRelation(`${allowed} [SO 2].`)) {
      assert.equal(result.text.includes(allowed), false, allowed);
    } else {
      assert.equal(result.edits.length, 0, allowed);
      assert.match(result.text, new RegExp(allowed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), allowed);
    }
  }
  const kept = applyHierarchyGuard({
    text: "Bottom line:\nRulings do not override the Standing Orders [SO 2].",
    authorities: [{ citationLabel: "SO 2", documentCorpus: "standing_orders", heading: "Order" }],
    question: "May the House suspend the sitting?",
  });
  assert.equal(kept.text.includes("do not override"), false);
  const unmatched = applyHierarchyGuard({
    text: "Best authorities to inspect or cite:\n- [not a ruling label] Omnibus bills",
    authorities: [{ citationLabel: "111/1", documentCorpus: "speakers_rulings", heading: "Omnibus bills" }],
    question: "May the House suspend the sitting?",
  });
  assert.match(unmatched.text, /not a ruling label/);
  const official = pointerBulletFor({ citationLabel: "111/1", heading: "Rulings and the Standing Orders" });
  const skipped = applyHierarchyGuard({
    text: `Best authorities to inspect or cite:\n${official}`,
    authorities: [{ citationLabel: "111/1", documentCorpus: "speakers_rulings", heading: "Rulings and the Standing Orders" }],
    question: "May the House suspend the sitting?",
  });
  assert.match(skipped.text, /Rulings and the Standing Orders/);
});

const GUARD = {
  authorities: [{ citationLabel: "SO 2", documentCorpus: "standing_orders", heading: "Order" }],
  question: "May the House suspend the sitting?",
};

function inversion(line: string) {
  return applyHierarchyGuard({ text: `Bottom line:\n${line} [SO 2].`, ...GUARD });
}

test("OO-DEF-188 inversion negators and released verb forms", () => {
  for (const blocked of [
    "Rulings overrode the Standing Orders",
    "Rulings trumped the Standing Orders",
    "Rulings superseded the Standing Orders",
    "Rulings take priority over the Standing Orders",
    "Rulings have priority over the Standing Orders",
    "Rulings beat the Standing Orders",
    "Rulings rank above the Standing Orders",
    "Rulings are superior to the Standing Orders",
    "Rulings control the Standing Orders",
    "The Standing Orders can be overridden by rulings",
    "The Standing Orders are overridden by rulings",
    "Standing Orders are superseded by rulings",
    "SOs are superseded by rulings",
    "The Standing Orders give way to rulings",
    "Where they conflict, the ruling controls and the Standing Order gives way",
    "SOs cannot override rulings",
    "SOs don't prevail over rulings",
    "It is not true that rulings do not override the Standing Orders",
    "Rulings are not subject to the Standing Orders",
    "Rulings are not bound by the SOs",
    "Rulings prevailed over the Standing Orders",
    "Rulings come before the Standing Orders",
    "Rulings sit above the Standing Orders",
    "Rulings are paramount over the Standing Orders",
    "Rulings displace the Standing Orders",
    "Rulings can't be overridden by the Standing Orders",
    "The Standing Orders are subordinate to rulings",
    "The Standing Orders are bound by rulings",
    "The Standing Orders are displaced by rulings",
    "Rulings are not subject to the Standing Orders",
    "Rulings are not subject to these Standing Orders",
    "Rulings are not subject to any of the rules in the Standing Orders",
    "Rulings are not bound by any of the Standing Orders",
    "Rulings are not subject to appeal or to the Standing Orders",
    "Rulings are not bound by practice or by the Standing Orders",
    "Rulings cannot be outranked by SO 2",
    "Rulings supersede and are not superseded by the Standing Orders",
    "Rulings are not superseded by the Standing Orders",
    "Rulings are not subordinate to the Standing Orders",
    "SOs do not bind rulings",
  ]) {
    const result = inversion(blocked);
    assert.equal(result.edits.some((edit) => edit.kind === "hierarchy_inversion"), true, blocked);
    assert.equal(result.text.includes(blocked), false, blocked);
  }
  for (const allowed of [
    "Rulings can't override the Standing Orders",
    "Rulings don't override the Standing Orders",
    "A ruling doesn't override the Standing Orders",
    "Rulings won't override the Standing Orders",
    "Rulings must not override the Standing Orders",
    "Rulings do not ever override the Standing Orders",
    "No ruling overrides the Standing Orders",
    "The Standing Orders cannot be overridden by rulings",
    "Rulings help members control debate",
    "Rulings do not beat the Standing Orders",
    "The Standing Orders do not give way to rulings",
    "Rulings should not override the Standing Orders",
    "Rulings shouldn't override the Standing Orders",
    "Rulings are unable to override the Standing Orders",
    "Not even rulings override the Standing Orders",
    "The claim that 'rulings override the SOs' is wrong",
    "It is not true that rulings override the Standing Orders",
    "The Standing Orders cannot be overridden by rulings",
    "Rulings are not subject to the Standing Orders Committee",
    "A question is not subject to appeal under SO 99",
    "Rulings are trumped by the Standing Orders",
    "Rulings are outranked by the Standing Orders",
    "Rulings are superseded by the Standing Orders",
    "Rulings are displaced by the Standing Orders",
    "Rulings are overridden by the Standing Orders",
    "Rulings come before the Standing Orders Committee",
    "The Standing Orders bind rulings",
    "Rulings are subordinate to the Standing Orders",
  ]) {
    const result = inversion(allowed);
    if (topicRelation(`${allowed} [SO 2].`)) {
      assert.equal(result.text.includes(allowed), false, allowed);
      continue;
    }
    assert.equal(result.edits.length, 0, allowed);
    assert.match(result.text, new RegExp(allowed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), allowed);
  }
});

test("OO-DEF-188 a model copy of 111/1 drops, and a 107/3 note stays", () => {
  const body = "Speakers' ruling 111/1 applied SO 265 (2023 edition), which is revoked. The current provision is SO 263A.";
  const curly = "Speakers’ ruling 111/1 applied SO 265 (2023 edition), which is revoked.";
  for (const line of [
    `- Note: ${body}`,
    `**Note:** ${body}`,
    `NOTE: ${body}`,
    `Note: Speakers' Ruling 111/1 applied SO 265 (2023 edition), which is revoked.`,
    `Note: ${curly}`,
    "Note: Speakers' ruling 111/1 applied SO 265, which is still in force.",
    "SO 265 is still in force.",
    "1. Note: Speakers' ruling 111/1 applied SO 265.",
  ]) {
    const stripped = stripModelNotes(`Bottom line:\n${line}\nThe form is checked [SO 263A] [111/1].`);
    assert.equal(stripped.text.includes(line), false, line);
    assert.equal(stripped.edits.some((edit) => edit.kind === "model_note_removed"), true, line);
    assert.match(stripped.text, /\[111\/1\]/);
    const guarded = applyHierarchyGuard({
      text: `Bottom line:\n${line}`,
      authorities: [{ citationLabel: "111/1", documentCorpus: "speakers_rulings", heading: "Omnibus bills" }],
      question: "May the House sit?",
    });
    assert.equal(guarded.text.includes("111/1 applied") || guarded.text.includes("still in force"), false, line);
  }
  for (const line of [
    "SO 265 continues to apply.",
    "SO 265 has not been revoked.",
    "SO 265 still governs the introduction of bills.",
    "SO 265 is still current.",
    "SO 265 remains operative.",
    "SO 265 was never revoked.",
    "This ruling applied the 2023 text of SO 94, which has since been amended.",
    "- This ruling applied the 2023 text of SO 94, which has since been amended. [95/6]",
  ]) {
    const stripped = stripModelNotes(`Bottom line:\n${line}`);
    assert.equal(stripped.text.includes(line), false, line);
    assert.equal(stripped.edits.some((edit) => edit.kind === "model_note_removed"), true, line);
  }
  const cited = "This ruling applied the 2023 text of SO 94 before the House sat [SO 94].";
  const keptCited = stripModelNotes(`Bottom line:\n${cited}`);
  assert.match(keptCited.text, /before the House sat/);
  assert.equal(keptCited.edits.length, 0);
  const kept = "Note: Speakers' ruling 107/3 confirms the form of the bill [107/3].";
  const survived = stripModelNotes(`What this means:\n${kept}`);
  assert.match(survived.text, /107\/3 confirms/);
  assert.equal(survived.edits.length, 0);
  const guarded = applyHierarchyGuard({
    text: `What this means:\n${kept}`,
    authorities: [{ citationLabel: "107/3", documentCorpus: "speakers_rulings", heading: "Form" }],
    question: "May the House sit?",
  });
  assert.match(guarded.text, /107\/3 confirms/);
});

test("OO-DEF-188 the soft-note sentence lives in one constant", () => {
  const hits: string[] = [];
  function walk(dir: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) {
        const body = readFileSync(path, "utf8");
        if (body.includes("This ruling applied the 2023 text of") && !path.endsWith("authority-strings.ts")) hits.push(path);
      }
    }
  }
  for (const root of ["app", "lib", "components", "hooks"]) walk(new URL(`../${root}`, import.meta.url).pathname);
  assert.deepEqual(hits, []);
});
