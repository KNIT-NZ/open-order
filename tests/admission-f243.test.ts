// F-243 (CONSTRUCTED questions over the repo SO pack text of SO 243).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { granteeGuard } from "../lib/procedural-mechanisms.js";
import { selectV517AuthorityPack } from "../lib/v5-17-semantic-selector.js";

type Section = { section_id?: string; citation_label: string; heading: string; content: string };
const sections = (JSON.parse(readFileSync(new URL("./fixtures/so-pack.json", import.meta.url), "utf8")) as { sections: Section[] }).sections;
const so243 = sections.find((section) => section.citation_label === "SO 243")!;
const guard = (question: string, label = "SO 243") => granteeGuard("", so243.content, { question, label });

test("F-243: the committee or a member of the committee asking about a disclosure verb passes, served qualified", () => {
  for (const question of [
    "Can a member of the committee disclose the proceedings to the Clerk?",
    "May a member of the committee tell another member of Parliament what was decided?",
    "Can the committee publish its procedural decisions before it reports?",
    "Could a member of the committee share the minutes with a member of Parliament?",
    "Can a member of the committee reveal proceedings that do not relate to business before the committee?",
  ]) {
    const result = guard(question);
    assert.equal(result.fires, false, question);
    assert.equal(result.reason, "f243-anchor", question);
    assert.deepEqual(result.serve, { role: "qualified", carry: ["SO 243(1)", "SO 243(2)", "SO 243(3)"] });
  }
});

test("F-243: any other asker with a disclosure verb is out of scope", () => {
  for (const question of [
    "Can a member of Parliament disclose the committee's proceedings?",
    "Can a Minister reveal what the committee decided?",
    "Can a member of the public publish the committee's proceedings?",
    "Can the committee chairperson leak the draft report?",
    "Can a member disclose select committee proceedings?",
  ]) {
    const result = guard(question);
    assert.equal(result.fires, true, question);
    assert.equal(result.reason, "f243-no-anchor", question);
  }
});

test("F-243: discuss, talk and mention are not in the verb set, and the rule is SO 243 only", () => {
  for (const question of [
    "Can a member of the committee discuss the proceedings?",
    "Can a member of the committee talk about the proceedings?",
    "Can a member of the committee mention the proceedings?",
  ]) assert.notEqual(guard(question).reason, "f243-anchor", question);
  assert.notEqual(guard("Can a member of the committee disclose the proceedings?", "SO 244").reason, "f243-anchor");
  assert.notEqual(granteeGuard("", "The proceedings may be disclosed.", { question: "Can a member of the committee disclose the proceedings?", label: "SO 999" }).reason, "f243-anchor");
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

test("F-243: the selector admits SO 243 for a member of the committee, records the qualified serve role, and abstains for another asker", async () => {
  const row = result("sec-243", "SO 243", so243.heading, so243.content, 0.9);
  const question = "Can a member of the committee disclose the proceedings to the Clerk?";
  const debug = await withSmoke(true, () => pack(question, [row]));
  assert.deepEqual(debug.finalAuthorities.map((item) => item.citationLabel), ["SO 243"]);
  assert.deepEqual(debug.admissionDebug?.servedAs, [{ citationLabel: "SO 243", role: "qualified", carry: ["SO 243(1)", "SO 243(2)", "SO 243(3)"] }]);
  const other = await pack("Can a member of Parliament disclose the committee's proceedings?", [row]);
  assert.deepEqual(other.finalAuthorities.map((item) => item.citationLabel), []);
});
