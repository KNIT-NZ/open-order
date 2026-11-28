import assert from "node:assert/strict";
import test from "node:test";
import { insertServerNotes } from "../lib/b2-insertions";
import { setSoftNotesEnabled, SOFT_NOTES_ENABLED } from "../lib/open-order/authority-strings";

const RULING = { citationLabel: "95/6", documentCorpus: "speakers_rulings", heading: "Suspension" };
const DRAFT = "Bottom line:\nThe House may suspend the sitting [95/6] [SO 94].";

test("soft notes follow the kill switch directly", () => {
  assert.equal(SOFT_NOTES_ENABLED, true);
  const on = insertServerNotes(DRAFT, [RULING]);
  assert.match(on.text, /This ruling applied the 2023 text of SO 94, which has since been amended\./);
  assert.equal(on.inserted.some((item) => item.kind === "soft_note"), true);
  setSoftNotesEnabled(false);
  try {
    const off = insertServerNotes(DRAFT, [RULING]);
    assert.equal(off.text, DRAFT);
    assert.equal(off.text.includes("This ruling applied"), false);
    assert.equal(off.inserted.some((item) => item.kind === "soft_note"), false);
  } finally {
    setSoftNotesEnabled(true);
  }
  assert.equal(SOFT_NOTES_ENABLED, true);
});
