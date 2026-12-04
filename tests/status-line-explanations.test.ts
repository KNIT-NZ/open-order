import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AnswerStatusLine } from "../components/open-order/AnswerStatusLine";
import {
  FORBIDDEN_STATUS_WORDS,
  STATUS_EXPLANATIONS,
  STATUS_TOOLTIPS,
  STATUS_WORDS,
  assertStatusVocabulary,
  buildStatusLine,
  type DisplayStatus,
  type EditionFacts,
} from "../lib/open-order/status-line";

// The wording is pinned by digest because the strings may live only in status-line.ts.
const PINS: Record<DisplayStatus, { length: number; sha256: string }> = {
  supported: { length: 93, sha256: "8e0d9fbbbfbfdf0b00657b862ce6a6e1b2b86330e3ea7fafe7d7cff9e56e7060" },
  partial: { length: 89, sha256: "6b850a97b3673ffa9a6e7e958c02820d0952b79dda8f72d8f60f6ae92e389acc" },
  not_verified: { length: 97, sha256: "c7da60b5ed386a49a54ef3efd1bf209179e38d753bdff5b7bc19e136100061ec" },
};
const STATUSES: DisplayStatus[] = ["supported", "partial", "not_verified"];
const EF_OK: EditionFacts = { ok: true, edition: "2026", inForce: "2 Oct 2026", asAt: "29 Nov 2026", corpusId: "34b59245" };

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}

test("approved wording: STATUS_EXPLANATIONS values are byte-exact", () => {
  assert.deepEqual(Object.keys(STATUS_EXPLANATIONS).sort(), [...STATUSES].sort());
  for (const status of STATUSES) {
    const bytes = Buffer.from(STATUS_EXPLANATIONS[status], "utf8");
    assert.equal(bytes.length, PINS[status].length, status);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), PINS[status].sha256, status);
  }
});

test("approved wording: B-2a not_verified explanation reads as approved", () => {
  assert.equal(STATUS_EXPLANATIONS.not_verified, "Checks did not run, did not finish or did not pass; treat listed sources as starting points only.");
});

test("status explanations avoid forbidden words and stay in one module", () => {
  for (const status of STATUSES) {
    const value = STATUS_EXPLANATIONS[status];
    for (const pattern of FORBIDDEN_STATUS_WORDS) assert.equal(pattern.test(value), false, value);
    assert.doesNotThrow(() => assertStatusVocabulary(value));
  }
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(entry.name) && !path.endsWith("lib/open-order/status-line.ts")) files.push(path);
    }
  };
  for (const root of ["app", "components", "hooks", "lib"]) walk(root);
  for (const path of files) {
    const source = readFileSync(path, "utf8");
    for (const status of STATUSES) {
      assert.equal(source.includes(STATUS_EXPLANATIONS[status]), false, `${path} contains a status explanation`);
    }
  }
});

test("each status renders its explanation on the chip line (visible text item 1)", () => {
  const cases: Array<[DisplayStatus, EditionFacts]> = [
    ["supported", EF_OK],
    ["partial", EF_OK],
    ["not_verified", { ok: false, reason: "query_failed" }],
  ];
  for (const [status, editionFacts] of cases) {
    const line = buildStatusLine({ editionFacts, displayStatus: status, srCited: false });
    assert.equal(line.status, status);
    const html = renderToStaticMarkup(createElement(AnswerStatusLine, { line }));
    assert.equal(/\stitle=/.test(html), false, status);
    assert.equal(/tooltip/i.test(html), false, status);
    assert.equal(html.includes(escapeHtml(STATUS_TOOLTIPS[status])), false, status);
    const lead = /<p class="aiAnswerStatusLead">([\s\S]*?)<\/p>/.exec(html)?.[1];
    assert.equal(
      lead,
      `<strong class="aiAnswerStatusChip" data-status="${status}">Status: ${escapeHtml(STATUS_WORDS[status])}</strong> <span class="aiAnswerStatusExplanation">${escapeHtml(STATUS_EXPLANATIONS[status])}</span>`,
      status,
    );
  }
});
