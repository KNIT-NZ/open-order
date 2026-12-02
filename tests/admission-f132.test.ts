// F-132 (CONSTRUCTED questions over the repo SO pack text of SO 132 and SO 133).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { granteeGuard } from "../lib/procedural-mechanisms.js";
import { selectV517AuthorityPack } from "../lib/v5-17-semantic-selector.js";

type Section = { citation_label: string; heading: string; content: string };
const sections = (JSON.parse(readFileSync(new URL("./fixtures/so-pack.json", import.meta.url), "utf8")) as { sections: Section[] }).sections;
const so = (label: string) => sections.find((section) => section.citation_label === label)!;
const guard = (label: string, question: string) => granteeGuard("", so(label).content, { question, label });

test("F-132: a list-item event while a member is speaking passes SO 132 and SO 133 as a limit", () => {
  for (const label of ["SO 132", "SO 133"]) {
    for (const question of [
      "Can a member raise a point of order while another member is speaking?",
      "Can a member raise a matter of privilege about the conduct of strangers while a member is speaking?",
      "Can a member who is speaking be stopped by the suspension of a sitting?",
      "Can a member speaking be stopped by a decision of the House?",
      "Can a determination of the Business Committee cut off a member who is speaking?",
    ]) {
      const result = guard(label, question);
      assert.equal(result.fires, false, `${label}: ${question}`);
      assert.equal(result.reason, "f132-limit", `${label}: ${question}`);
      assert.deepEqual(result.serve, { role: "limit", carry: [] });
    }
  }
});

test("F-132: no list item, no member speaking, or another unit: the rule does not apply", () => {
  for (const question of [
    "Can a member raise a point of order?",
    "Can a member interrupt another member who is speaking to ask a question?",
    "Can a member raise a matter of privilege while another member is speaking?",
    "Can a member raise a point of order in a select committee meeting?",
  ]) assert.notEqual(guard("SO 132", question).reason, "f132-limit", question);
  const question = "Can a member raise a point of order while another member is speaking?";
  assert.notEqual(granteeGuard("", so("SO 132").content, { question, label: "SO 134" }).reason, "f132-limit");
  assert.notEqual(granteeGuard("", "A member may raise a point of order at any time.", { question, label: "SO 132" }).reason, "f132-limit");
});

function result(sectionId: string, citationLabel: string, heading: string, sectionContent: string, rank = 0.9) {
  return {
    sectionId, sectionKey: sectionId, citationLabel, heading, path: ["CONSTRUCTED chapter"], pathText: "CONSTRUCTED chapter",
    documentSlug: "standing-orders", documentTitle: "Standing Orders", documentCorpus: "standing_orders",
    sourceUrl: null, sourceAnchor: null, rank, sectionRank: rank, pathRank: 0, bodyRank: 0, chunkRank: null,
    clusterSupportCount: 1, sectionContent,
    matchSignals: { exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false, headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false },
  };
}
function setEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
async function pack(question: string, rows: ReturnType<typeof result>[]) {
  return selectV517AuthorityPack({
    question,
    plannerRelations: ["permission"],
    searches: [{ query: question, corpus: "standing_orders", provenance: "planner", results: [] }],
    searchProceduralAuthorities: async () => ({ results: rows, total: rows.length }),
  });
}
async function withSmoke<T>(on: boolean, run: () => Promise<T>): Promise<T> {
  const saved = [process.env.OPEN_ORDER_SMOKE, process.env.NODE_ENV, process.env.VERCEL_ENV];
  setEnv("OPEN_ORDER_SMOKE", on ? "1" : undefined);
  setEnv("NODE_ENV", "test");
  setEnv("VERCEL_ENV", undefined);
  try { return await run(); } finally {
    setEnv("OPEN_ORDER_SMOKE", saved[0]); setEnv("NODE_ENV", saved[1]); setEnv("VERCEL_ENV", saved[2]);
  }
}

test("F-132: the selector serves SO 132 as a limit for a point of order during a speech", async () => {
  const row = result("sec-132", "SO 132", so("SO 132").heading, so("SO 132").content, 0.9);
  const question = "Can a member raise a point of order while another member is speaking?";
  const debug = await withSmoke(true, () => pack(question, [row]));
  assert.deepEqual(debug.finalAuthorities.map((item) => item.citationLabel), ["SO 132"]);
  assert.deepEqual(debug.admissionDebug?.servedAs, [{ citationLabel: "SO 132", role: "limit", carry: [] }]);
});
