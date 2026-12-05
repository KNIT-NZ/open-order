// Unit tests for the Groq reply parser: when the first JSON bracket after fences and any prose opens an array,
// that array must close and parse whole, or the reply is a parse failure. Pure function; no network or provider.
import assert from "node:assert/strict";
import test from "node:test";
import { parseModelJson } from "../lib/ai/groq";

const FULL = JSON.stringify({ selected: [{ citationLabel: "SO 1190", exactQuote: "constructed [bracketed] quote" }], explanation: "x" });

function rejects(text: string): void {
  assert.throws(() => parseModelJson(text), (error: unknown) => (error as { rawMessage?: string }).rawMessage === "groq_parse", text);
}

test("groq parser: cut-off arrays are parse failures wherever the array starts", () => {
  rejects(`[${FULL},{"selected":["SO 1191"]`);
  rejects(`[${FULL},{"selected":[]`);
  rejects(`[${FULL},{"selected":[`);
  rejects(` [${FULL},{"selected":[`);
  rejects(`[${FULL}, `);
  rejects("```json\n[" + FULL + ",{\"selected\":[");
  rejects(`Here is the result:\n[${FULL},{"selected":[`);
  rejects(`Here is the result:\n[${FULL},{"selected":["SO 1191"]`);
  rejects("Here is the result:\n```json\n[" + FULL + ",{\"selected\":[");
  rejects(`Here is the result:\n[${FULL},{"selected":["SO 1191"]\n]`);
  rejects(`Here is the result:\n[${FULL},{"selected":[}]`);
  rejects(`[{"note":"a ] b"},{"selected":[`);
});

test("groq parser: a closed array that is not valid JSON is a parse failure", () => {
  rejects(`[${FULL},]`);
  rejects(`Here is the result:\n[${FULL} {"selected":[]}]`);
});

test("groq parser: well-formed object replies parse as before", () => {
  const expected = JSON.parse(FULL);
  assert.deepEqual(parseModelJson(FULL), expected);
  assert.deepEqual(parseModelJson(`Here is the result:\n${FULL}`), expected);
  assert.deepEqual(parseModelJson("```json\n" + FULL + "\n```"), expected);
  assert.deepEqual(parseModelJson(`Here is the result:\n${FULL}\nThat is all.`), expected);
  assert.deepEqual(parseModelJson(`{"note":"a [ b","list":[1]}`), { note: "a [ b", list: [1] });
});

test("groq parser: well-formed arrays parse as before", () => {
  const expected = JSON.parse(FULL);
  assert.deepEqual(parseModelJson(`[${FULL}]`), expected);
  assert.deepEqual(parseModelJson("```json\n[" + FULL + "]\n```"), expected);
  assert.deepEqual(parseModelJson(`Here is the result:\n[${FULL}]`), expected);
  assert.deepEqual(parseModelJson("[1,2,3]"), [1, 2, 3]);
  assert.deepEqual(parseModelJson(`[{"note":"a ] b [ c"}]`), { note: "a ] b [ c" });
  assert.deepEqual(parseModelJson(`[{"note":"say \\"]\\" here"}]`), { note: "say \"]\" here" });
});
