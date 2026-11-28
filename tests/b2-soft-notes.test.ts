import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { insertServerNotes } from "../lib/b2-insertions";
import { setSoftNotesEnabled, SOFT_NOTES_ENABLED } from "../lib/open-order/authority-strings";

const RULING = { citationLabel: "95/6", documentCorpus: "speakers_rulings", heading: "Suspension" };
const DRAFT = "Bottom line:\nThe House may suspend the sitting [95/6] [SO 94].";

test("soft notes stay off when SOFT_NOTES_ENABLED is false", () => {
  assert.equal(SOFT_NOTES_ENABLED, true);
  setSoftNotesEnabled(false);
  try {
    const off = insertServerNotes(DRAFT, [RULING]);
    assert.equal(off.text.includes("This ruling applied"), false);
    assert.equal(off.inserted.some((item) => item.kind === "soft_note"), false);
  } finally {
    setSoftNotesEnabled(true);
  }
  const on = insertServerNotes(DRAFT, [RULING]);
  assert.match(on.text, /This ruling applied the 2023 text of SO 94, which has since been amended\./);
});

test("the soft-note sentence is introduced by one commit and is absent from its parent", () => {
  const sentence = "This ruling applied the 2023 text of {so}";
  const introduced = execFileSync("git", ["log", "-S", sentence, "--format=%H"], { encoding: "utf8" })
    .trim()
    .split("\n")
    .filter(Boolean);
  assert.equal(introduced.length, 1);
  const parent = execFileSync("git", ["rev-parse", `${introduced[0]}^`], { encoding: "utf8" }).trim();
  let hits = "";
  try {
    hits = execFileSync("git", ["grep", "-l", "-F", "This ruling applied the 2023 text of", parent, "--", "."], { encoding: "utf8" });
  } catch (error) {
    const failed = error as { status?: number; stdout?: string };
    if (failed.status !== 1) throw error;
    hits = String(failed.stdout ?? "");
  }
  assert.equal(hits.trim(), "");
});
