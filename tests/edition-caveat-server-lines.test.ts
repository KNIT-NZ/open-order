import assert from "node:assert/strict";
import test from "node:test";
import {
  EDITION_CAVEAT,
  SR_SEGMENT,
  STATUS_LINE_CHECKSUM_MISMATCH,
  STATUS_LINE_EDITION_UNVERIFIED,
  STATUS_TOOLTIPS,
  buildStatusLine,
  parseStatusLine,
  statusLineFromEvents,
  type EditionFacts,
} from "../lib/open-order/status-line";

// A server line from a build that did not add the edition caveat (or a cached payload) is read by the
// client parse step. The parse must produce exactly the line the current build makes for the same facts.

const SUFFIX = " · Status: ";
const SEPARATOR = " · ";
const UNVERIFIED: EditionFacts = { ok: false, reason: "query_failed" };
const MISMATCH: EditionFacts = { ok: false, reason: "checksum_mismatch", edition: "2026", corpusId: "34771e4a" };

/** The line as a build without the caveat wrote it: the SR clause, when cited, just before the status word. */
function lineWithoutCaveat(facts: EditionFacts, srCited: boolean): string {
  const base = !facts.ok && facts.reason === "checksum_mismatch"
    ? STATUS_LINE_CHECKSUM_MISMATCH.replace("{edition}", facts.edition ?? "").replace("{corpusId}", facts.corpusId ?? "")
    : STATUS_LINE_EDITION_UNVERIFIED;
  if (!srCited) return base;
  const at = base.lastIndexOf(SUFFIX);
  return `${base.slice(0, at)}${SR_SEGMENT}${base.slice(at)}`;
}

/** The expected text, spelled out: the caveat goes before the SR clause and before the status word. */
function expectedText(facts: EditionFacts, srCited: boolean): string {
  const base = lineWithoutCaveat(facts, false);
  const at = base.lastIndexOf(SUFFIX);
  return `${base.slice(0, at)}${SEPARATOR}${EDITION_CAVEAT}${srCited ? SR_SEGMENT : ""}${base.slice(at)}`;
}

const serverLine = (text: string) => ({ text, status: "not_verified", tooltip: STATUS_TOOLTIPS.not_verified });

const SHAPES = [
  ["unverified", UNVERIFIED, false],
  ["unverified with the SR clause", UNVERIFIED, true],
  ["checksum mismatch", MISMATCH, false],
  ["checksum mismatch with the SR clause", MISMATCH, true],
] as const;

for (const [label, facts, srCited] of SHAPES) {
  test(`edition caveat: a server line without it (${label}) is read as the line the current build makes`, () => {
    const old = lineWithoutCaveat(facts, srCited);
    assert.equal(old.includes(EDITION_CAVEAT), false);
    assert.equal(old.includes(SR_SEGMENT), srCited);
    const built = buildStatusLine({ editionFacts: facts, displayStatus: "supported", srCited });
    assert.equal(built.text, expectedText(facts, srCited));
    assert.equal(built.text.replace(`${SEPARATOR}${EDITION_CAVEAT}`, ""), old, "the old shape is the built line without the caveat");

    const parsed = parseStatusLine(serverLine(old));
    assert.equal(parsed.text, built.text);
    assert.equal(parsed.text, expectedText(facts, srCited));
    assert.equal(parsed.status, "not_verified");
    assert.equal(parsed.text.split(EDITION_CAVEAT).length, 2);

    const fromStream = statusLineFromEvents([{ event: "done", data: { statusLine: serverLine(old) } }]);
    assert.ok(fromStream);
    assert.equal(fromStream.text, built.text);
  });
}

test("edition caveat: a server line with no status word gets the caveat appended at the end", () => {
  const old = "Standing Orders 2026 · corpus 34b59245";
  assert.equal(old.includes(SUFFIX), false);
  assert.equal(old.startsWith("Status: "), false);
  const parsed = parseStatusLine({ text: old, status: "partial", tooltip: STATUS_TOOLTIPS.partial });
  assert.equal(parsed.text, `${old}${SEPARATOR}${EDITION_CAVEAT}`);
  assert.equal(parsed.status, "partial");
});

test("edition caveat: reading a line that already carries it leaves it unchanged", () => {
  for (const [label, facts, srCited] of SHAPES) {
    const built = buildStatusLine({ editionFacts: facts, displayStatus: "supported", srCited });
    const once = parseStatusLine(serverLine(built.text));
    assert.equal(once.text, built.text, label);
    assert.equal(parseStatusLine(once).text, built.text, `${label}: read twice`);
    const fromOld = parseStatusLine(serverLine(lineWithoutCaveat(facts, srCited)));
    assert.equal(parseStatusLine(fromOld).text, fromOld.text, `${label}: old shape read twice`);
  }
});
