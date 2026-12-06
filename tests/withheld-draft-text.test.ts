// A withheld answer sends no text the drafting model wrote: not the body, not the cite list and not the
// facets of its Unresolved trailer. Every event and every field of each event is walked. Synthetic labels; mocks only.
import assert from "node:assert/strict";
import test from "node:test";
import { withheldDonePayload } from "../lib/open-order/withheld-payload";
import { answerDraft, askRoute, assertWithheldPayload, authority, QUOTE, type AskInput, type AskResult } from "./answer-route-harness";
import { FALLBACK_NOTICE, OUTAGE_NOTICE_SECTION } from "../lib/open-order/status-line";

const SO = authority("SO 990", "s990");
// Distinctive draft wording: a body word and an Unresolved trailer whose facet names a unit in lower case.
const TRAILER = "Unresolved: interpretive_uncertainty: zq so 990 sitting power";
const DRAFT = answerDraft([
  ["Bottom line:", [QUOTE + " The quorvane rule applies [SO 990]"]],
  ["What this means:", [QUOTE + " [SO 990]"]],
]) + "\n" + TRAILER;
const DRAFT_WORDING = [/\bzq\b/i, /quorvane/i, /so 990/i, /sitting power/i];

type Event = { event: string; data: unknown; raw: string };

function streamEvents(text: string): Event[] {
  const out: Event[] = [];
  for (const block of text.split("\n\n")) {
    let event = "";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) event = line.slice(7).trim();
      else if (line.startsWith("data: ")) data.push(line.slice(6));
    }
    if (event) out.push({ event, data: data.length > 0 ? JSON.parse(data.join("\n")) : null, raw: block });
  }
  return out;
}

/** Every key and every string value in a payload, with its path. */
function strings(value: unknown, path: string, out: Array<[string, string]> = []): Array<[string, string]> {
  if (typeof value === "string") out.push([path, value]);
  else if (Array.isArray(value)) value.forEach((item, index) => strings(item, `${path}[${index}]`, out));
  else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      out.push([`${path}{key}`, key]);
      strings(item, `${path}.${key}`, out);
    }
  }
  return out;
}

/** Paths of every field of every event that carries draft wording; the raw stream is checked as well. */
function draftHits(result: AskResult): string[] {
  const hits: string[] = [];
  for (const [index, item] of streamEvents(result.text).entries()) {
    for (const [path, text] of strings(item.data, `${item.event}#${index}`)) {
      if (DRAFT_WORDING.some((pattern) => pattern.test(text))) hits.push(`${path}: ${text}`);
    }
  }
  for (const pattern of DRAFT_WORDING) if (pattern.test(result.text)) hits.push(`raw stream: ${pattern}`);
  return hits;
}

const WITHHELD: Array<[string, AskInput, string, number]> = [
  ["claim check rejects the draft", { draft: DRAFT, authorities: [SO], reject: ["claim-1", "claim-2"] }, FALLBACK_NOTICE, 2],
  ["claim check unavailable", { draft: DRAFT, authorities: [SO], validator: "throw" }, FALLBACK_NOTICE, 1],
  ["adjudication and claim check unavailable", { draft: DRAFT, authorities: [SO], incident: true, adjudicator: "throw", validator: "throw" }, OUTAGE_NOTICE_SECTION, 2],
];

for (const [name, input, notice, uncertaintyCount] of WITHHELD) {
  test(`withheld (${name}): no event and no field carries draft wording`, async () => {
    const result = await askRoute(input);
    assertWithheldPayload(result, [notice]);
    assert.match(String(result.serverAnswerText ?? ""), /SO 990/, "the route built the answer in memory");
    assert.deepEqual(draftHits(result), []);
    assert.deepEqual(result.done.uncertainty, [], "uncertainty is present and empty");
    assert.equal(result.done.uncertaintyCount, uncertaintyCount, "its count goes with it");
  });
}

test("withheld (drafting failed): no draft, so the uncertainty count is zero", async () => {
  const result = await askRoute({ draft: DRAFT, authorities: [SO], drafter: "throw" });
  assertWithheldPayload(result, [FALLBACK_NOTICE]);
  assert.deepEqual(draftHits(result), []);
  assert.deepEqual([result.done.uncertainty, result.done.uncertaintyCount], [[], 0]);
});

test("served: the trailer facets are sent as before", async () => {
  const result = await askRoute({ draft: DRAFT, authorities: [SO] });
  assert.equal(result.done.abstained, false);
  assert.deepEqual(result.done.uncertainty, [{ class: "interpretive_uncertainty", facet: "zq so 990 sitting power" }]);
  assert.equal("uncertaintyCount" in result.done, false, "a served answer carries no count field");
  assert.equal(draftHits(result).length > 0, true, "the served stream carries the draft");
});

test("withheld done: uncertainty is sent as a count only and the server record is unchanged", () => {
  const uncertainty = [
    { class: "interpretive_uncertainty", facet: "zq so 990 sitting power" },
    { class: "retrieval_uncertainty", facet: "claim withheld after checking" },
  ];
  const done = { answerText: "", uncertainty };
  const shown = withheldDonePayload(done, 0);
  assert.deepEqual([shown.uncertainty, shown.uncertaintyCount], [[], 2]);
  assert.equal(JSON.stringify(shown).includes("zq"), false);
  assert.equal(done.uncertainty.length, 2, "the server list is not changed");
  assert.deepEqual([withheldDonePayload({ answerText: "" }, 0).uncertainty, withheldDonePayload({ answerText: "" }, 0).uncertaintyCount], [[], 0]);
});
