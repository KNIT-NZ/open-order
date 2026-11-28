import assert from "node:assert/strict";
import test from "node:test";
import { selectV517AuthorityPack } from "../lib/v5-17-semantic-selector.js";
import { contentFreeSmokeDiagnostics, smokeDiagnosticsEnabled } from "../lib/open-order/smoke-diagnostics";

const SECTIONS = [
  ["sec-18", "SO 18", "One member nominated", "If only one member is nominated for election as Speaker, the Clerk declares that member elected."],
  ["sec-22", "SO 22", "Election of Speaker", "A member, on being elected by the House, takes the Chair as Speaker-Elect and the Mace is laid upon the Table."],
  ["sec-23", "SO 23", "Adjournment following election of Speaker", "After electing a Speaker, the House adjourns until the time indicated by the Governor-General for the delivery of the Speech from the Throne."],
  ["sec-26", "SO 26", "Vacancy in Speakership", "When the office of Speaker becomes vacant, the House proceeds to the election of a Speaker."],
  ["sec-27", "SO 27", "Deputy Speaker", "The House appoints a member to be Deputy Speaker."],
] as const;

function result(sectionId: string, citationLabel: string, heading: string, sectionContent: string, rank: number) {
  return {
    sectionId,
    sectionKey: sectionId,
    citationLabel,
    heading,
    path: ["Officers of the House"],
    pathText: "Officers of the House",
    documentSlug: "standing-orders",
    documentTitle: "Standing Orders",
    documentCorpus: "standing_orders",
    sourceUrl: null,
    sourceAnchor: null,
    rank,
    sectionRank: rank,
    pathRank: 0,
    bodyRank: 0,
    chunkRank: null,
    clusterSupportCount: 1,
    sectionContent,
    matchSignals: {
      exactSectionKeyMatch: false,
      exactCitationMatch: false,
      exactHeadingMatch: false,
      headingPhraseMatch: false,
      bodyPhraseMatch: false,
      pathPhraseMatch: false,
    },
  };
}

const QUERIES = ["how the speaker is elected", "election of the speaker", "speaker appointed by the house"];

function pack(question: string, queries: string[], rows: ReturnType<typeof result>[]) {
  return selectV517AuthorityPack({
    question,
    plannerRelations: ["rule"],
    searches: queries.map((query) => ({ query, corpus: "standing_orders", provenance: "planner", results: [] })),
    searchProceduralAuthorities: async ({ q }: { q: string }) => {
      if (/^SO \d+$/.test(q)) {
        const wanted = rows.find((item) => item.citationLabel === q);
        return { results: wanted ? [wanted] : [], total: wanted ? 1 : 0 };
      }
      return { results: rows, total: rows.length };
    },
  });
}

function permutations(values: string[]): string[][] {
  if (values.length <= 1) return [values];
  const out: string[][] = [];
  values.forEach((value, index) => {
    for (const rest of permutations(values.filter((_, item) => item !== index))) out.push([value, ...rest]);
  });
  return out;
}

test("the Speaker question never selects the Deputy Speaker", async () => {
  const rows = SECTIONS.map(([id, label, heading, content], index) => result(id, label, heading, content, 1 - index * 0.01));
  for (const queries of permutations([...QUERIES])) {
    const selection = await pack("How is the Speaker elected?", queries, rows);
    assert.equal(selection.selectedLabels.includes("SO 27"), false, queries.join(" | "));
    assert.equal(selection.finalAuthorities.some((item) => item.citationLabel === "SO 27"), false);
  }
});

test("query order does not change the selected section", async () => {
  const rows = SECTIONS.map(([id, label, heading, content], index) => result(id, label, heading, content, 1 - index * 0.01));
  const labels = [];
  for (const queries of permutations([...QUERIES])) {
    const selection = await pack("How is the Speaker elected?", queries, rows);
    labels.push(selection.selectedLabels.join(","));
  }
  assert.equal(new Set(labels).size, 1, labels.join(" || "));
  assert.equal(labels[0]?.includes("SO 27"), false);
  assert.notEqual(labels[0], "");
});

test("a Deputy Speaker question still selects SO 27", async () => {
  const rows = SECTIONS.map(([id, label, heading, content], index) => result(id, label, heading, content, 0.5));
  const selection = await pack("How is the Deputy Speaker appointed?", QUERIES, rows);
  assert.deepEqual(selection.selectedLabels, ["SO 27"]);
  for (const qualifier of ["Assistant", "temporary", "acting"]) {
    const qualified = result("sec-qualified", "SO 27", `${qualifier} Speaker`, `The House appoints a member to be ${qualifier} Speaker.`, 0.4);
    const bare = result("sec-22", "SO 22", "Election of Speaker", SECTIONS[1][3], 0.99);
    const named = await pack(`How is the ${qualifier} Speaker appointed?`, ["appointed speaker"], [bare, qualified]);
    assert.deepEqual(named.selectedLabels, ["SO 27"], qualifier);
    const plain = await pack("How is the Speaker elected?", ["elected speaker"], [bare, qualified]);
    assert.equal(plain.selectedLabels.includes("SO 27"), false, qualifier);
  }
});

test("the Speaker question withholds when SO 27 is the only authority", async () => {
  const only = result("sec-27", "SO 27", "Deputy Speaker", SECTIONS[4][3], 0.998);
  const selection = await pack("How is the Speaker elected?", QUERIES, [only]);
  assert.deepEqual(selection.selectedLabels, []);
  assert.deepEqual(selection.finalAuthorities, []);
});

test("an exact tie is deterministic across runs and ignores result order", async () => {
  const left = result("sec-b", "SO 22", "Election of Speaker", "A member, on being elected by the House, takes the Chair as Speaker.", 0.998);
  const right = result("sec-a", "SO 18", "Election of Speaker", "A member, on being elected by the House, takes the Chair as Speaker.", 0.998);
  const first = await pack("How is the Speaker elected?", ["elected speaker"], [left, right]);
  const second = await pack("How is the Speaker elected?", ["speaker elected"], [right, left]);
  const third = await pack("How is the Speaker elected?", ["the speaker elected"], [left, right]);
  assert.deepEqual(first.selectedLabels, ["SO 18"]);
  assert.deepEqual(second.selectedLabels, first.selectedLabels);
  assert.deepEqual(third.selectedLabels, first.selectedLabels);
});

test("smoke diagnostics stay content-free and off outside the smoke path", () => {
  assert.equal(smokeDiagnosticsEnabled({ OPEN_ORDER_SMOKE: "1", NODE_ENV: "test" }), true);
  assert.equal(smokeDiagnosticsEnabled({ OPEN_ORDER_SMOKE: "1", NODE_ENV: "production" }), false);
  assert.equal(smokeDiagnosticsEnabled({ OPEN_ORDER_SMOKE: "1", NODE_ENV: "test", VERCEL_ENV: "production" }), false);
  assert.equal(smokeDiagnosticsEnabled({ NODE_ENV: "test" }), false);
  const smoke = contentFreeSmokeDiagnostics({
    claimCheckTrace: ["omitted_source_qualification", "How is the Speaker elected?"],
    claimRemovalCounts: { omitted_source_qualification: 1, "the answer text": 2 },
    selectedLabels: ["SO 22", "The House appoints a member to be Deputy Speaker."],
  });
  assert.deepEqual(smoke, {
    claimCheckTrace: ["omitted_source_qualification"],
    claimRemovalCounts: { omitted_source_qualification: 1 },
    selectedLabels: ["SO 22"],
  });
  const encoded = JSON.stringify(smoke);
  assert.equal(encoded.includes("How is the Speaker"), false);
  assert.equal(encoded.includes("Deputy Speaker"), false);
});
