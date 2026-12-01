import assert from "node:assert/strict";
import test from "node:test";
import { appendOutageNotice } from "../lib/procedural-reasoning";
import { OUTAGE_NOTICE_SECTION } from "../lib/open-order/status-line";

function noticeCount(text: string): number {
  return text.split(OUTAGE_NOTICE_SECTION).length - 1;
}

const cases = [
  "",
  "The Speaker decides when the House sits.",
  "- first point\n* second point\n** third point\nBottom line:\nA direct answer.\n\nWhat this means:\nA second heading.",
  `Bottom line:\nText.\n\n${OUTAGE_NOTICE_SECTION}`,
  "Line one.   \r\n\r\n\r\n\r\nLine two.   \r\n",
  OUTAGE_NOTICE_SECTION,
  OUTAGE_NOTICE_SECTION.split("\n").map((line) => `${line} \t`).join("\n"),
];

test("outage notice: appendOutageNotice is idempotent, f(f(x)) === f(x)", () => {
  for (const input of cases) {
    const once = appendOutageNotice(input);
    assert.equal(appendOutageNotice(once), once);
    assert.equal(appendOutageNotice(appendOutageNotice(once)), once);
  }
});

test("outage notice: the notice appears exactly once after one, two and three calls", () => {
  for (const input of cases) {
    let text = input;
    for (let call = 0; call < 3; call += 1) {
      text = appendOutageNotice(text);
      assert.equal(noticeCount(text), 1);
    }
  }
});
