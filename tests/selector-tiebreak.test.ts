import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import { selectV517AuthorityPack } from "../lib/v5-17-semantic-selector.js";
import { contentFreeSmokeDiagnostics, smokeDiagnosticsEnabled } from "../lib/open-order/smoke-diagnostics";

// CI runs with DATABASE_URL unset. The route module must load without a
// stand-in URL; the stubs never open a connection.
type RunAnswerRoute = typeof import("../lib/open-order/answer-route").runAnswerRoute;
let runAnswerRoute: RunAnswerRoute | undefined;
async function loadAnswerRoute(): Promise<RunAnswerRoute> {
  runAnswerRoute ??= (await import("../lib/open-order/answer-route")).runAnswerRoute;
  return runAnswerRoute;
}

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

function setEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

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
    officeFiltered: [],
  });
  const noisy = contentFreeSmokeDiagnostics({
    claimCheckTrace: [],
    claimRemovalCounts: {},
    selectedLabels: ["SO 22"],
    officeFiltered: ["SO 27", "The House appoints a member to be Deputy Speaker."],
  });
  assert.deepEqual(noisy.officeFiltered, ["SO 27"]);
  assert.equal(smokeDiagnosticsEnabled({ OPEN_ORDER_SMOKE: "true", NODE_ENV: "test" }), false);
  assert.equal(smokeDiagnosticsEnabled({ OPEN_ORDER_SMOKE: " 1", NODE_ENV: "test" }), false);
  assert.equal(smokeDiagnosticsEnabled({ OPEN_ORDER_SMOKE: "1 ", NODE_ENV: "test" }), false);
  const encoded = JSON.stringify(smoke);
  assert.equal(encoded.includes("How is the Speaker"), false);
  assert.equal(encoded.includes("Deputy Speaker"), false);
});

test("per-query lists change insertion order and the section id still wins the tie", async () => {
  const body = "A member, on being elected by the House, takes the Chair as Speaker.";
  const early = result("sec-a", "SO 18", "Election of Speaker", body, 0.5);
  const late = result("sec-b", "SO 22", "Election of Speaker", body, 0.5);
  const orders = [
    { "elected speaker": [late], "speaker elected": [early] },
    { "elected speaker": [early], "speaker elected": [late] },
  ];
  const labels = [];
  for (const table of orders) {
    const selection = await selectV517AuthorityPack({
      question: "How is the Speaker elected?",
      plannerRelations: ["rule"],
      searches: Object.keys(table).map((query) => ({ query, corpus: "standing_orders", provenance: "planner", results: [] })),
      searchProceduralAuthorities: async ({ q }: { q: string }) => {
        const rows = table[q as keyof typeof table] ?? [];
        return { results: rows, total: rows.length };
      },
    });
    labels.push(selection.selectedLabels.join(","));
    assert.equal(selection.selectedLabels.includes("SO 27"), false);
  }
  assert.equal(new Set(labels).size, 1, labels.join(" || "));
  assert.equal(labels[0], "SO 18");
});

test("an exact tie is broken by route fit, then by rank when route fit is equal", async () => {
  const body = "A member, on being elected by the House, takes the Chair as Speaker.";
  const weak = result("sec-a", "SO 18", "Election of Speaker", body, 0.4);
  const strong = result("sec-b", "SO 22", "Election of Speaker", body, 0.4);
  const byRoute = await selectV517AuthorityPack({
    question: "How is the Speaker elected?",
    plannerRelations: ["rule"],
    searches: [
      { query: "how is the speaker elected", corpus: "standing_orders", provenance: "planner", results: [] },
      { query: "minerals", corpus: "standing_orders", provenance: "planner", results: [] },
    ],
    searchProceduralAuthorities: async ({ q }: { q: string }) => {
      if (q === "how is the speaker elected") return { results: [strong], total: 1 };
      if (q === "minerals") return { results: [weak], total: 1 };
      return { results: [], total: 0 };
    },
  });
  assert.deepEqual(byRoute.selectedLabels, ["SO 22"]);
  const low = result("sec-a", "SO 18", "Election of Speaker", body, 0.2);
  const high = result("sec-b", "SO 22", "Election of Speaker", body, 0.9);
  const byRank = await selectV517AuthorityPack({
    question: "How is the Speaker elected?",
    plannerRelations: ["rule"],
    searches: [{ query: "how is the speaker elected", corpus: "standing_orders", provenance: "planner", results: [] }],
    searchProceduralAuthorities: async () => ({ results: [low, high], total: 2 }),
  });
  assert.deepEqual(byRank.selectedLabels, ["SO 22"]);
});

// Admission head, agreed condition C11: office identity is by exact office. A bare
// "Speaker" grant is not served alone for a Deputy, Assistant or acting Speaker
// question (the SO 28 / SO 29 link is not built; see probe AP-46).
test("a qualified office does not take a bare Speaker power alone (C11)", async () => {
  const power = [
    ["Can the Deputy Speaker order a member to withdraw from the House?", "SO 90", "Disorderly conduct", "The Speaker may order any member whose conduct is highly disorderly to withdraw immediately from the House.", "SO 43", "Strangers withdraw", "If the House resolves that strangers be ordered to withdraw, all strangers must leave the galleries."],
    ["Can the Assistant Speaker name a member whose conduct is grossly disorderly?", "SO 91", "Naming of member", "The Speaker may name any member whose conduct is grossly disorderly and call on the House to judge the conduct of the member.", "SO 27", "Deputy Speaker", "The House appoints a member to be Deputy Speaker."],
    ["Can the acting Speaker suspend a sitting of the House?", "SO 50", "Speaker may suspend sitting", "The Speaker may suspend a sitting or adjourn the House if the Speaker thinks it is necessary to do so.", "SO 46", "Sittings of the House", "The House sits on Tuesday and Wednesday and the sitting is suspended at 6 pm."],
  ] as const;
  for (const [question, keep, keepHeading, keepBody, drop, dropHeading, dropBody] of power) {
    const rows = [
      result("sec-keep", keep, keepHeading, keepBody, 0.99),
      result("sec-drop", drop, dropHeading, dropBody, 0.5),
    ];
    const selection = await pack(question, [question], rows);
    assert.equal(selection.finalAuthorities.some((item) => item.citationLabel === keep), false, question);
    assert.equal(selection.candidateCount >= 2, true, question);
  }
  const delegated = result("sec-28", "SO 28", "Powers of Deputy Speaker", "The Deputy Speaker performs the duties and exercises the authority of the Speaker.", 0.7);
  const bare = result("sec-22", "SO 22", "Election of Speaker", SECTIONS[1][3], 0.7);
  const deputy = await pack("What authority does the Deputy Speaker exercise?", ["deputy speaker authority"], [delegated, bare]);
  assert.equal(deputy.candidateCount, 2);
  const plain = await pack("How is the Speaker elected?", ["speaker elected"], [delegated, bare]);
  assert.equal(plain.selectedLabels.includes("SO 28"), false);
});

test("possessives and plurals name the office, and the previous speaker does not", async () => {
  const deputy = result("sec-27", "SO 27", "Deputy Speaker", "The House appoints a member to be Deputy Speaker.", 0.99);
  const speaker = result("sec-22", "SO 22", "Election of Speaker", "A member, on being elected by the House, takes the Chair as Speaker.", 0.4);
  const powers = await pack("What are the Speaker's powers?", ["What are the Speaker's powers?"], [deputy, speaker]);
  assert.equal(powers.selectedLabels.includes("SO 27"), false);
  const filled = await pack("How is the Deputy Speaker's office appointed?", ["How is the Deputy Speaker's office appointed?"], [deputy, speaker]);
  assert.deepEqual(filled.selectedLabels, ["SO 27"]);
  const assistants = result("sec-29", "SO 29", "Assistant Speakers", "The House appoints members to be Assistant Speakers.", 0.99);
  const plural = await pack("How are the Assistant Speakers appointed?", ["How are the Assistant Speakers appointed?"], [assistants, speaker]);
  assert.deepEqual(plural.selectedLabels, ["SO 29"]);
  const debate = result("sec-debate", "SO 110", "Resuming a speech", "The previous speaker resumes their seat when the interruption ends.", 0.4);
  const previous = await pack("How is the Deputy Speaker appointed after the previous speaker sits?", ["How is the Deputy Speaker appointed after the previous speaker sits?"], [deputy, debate]);
  assert.deepEqual(previous.selectedLabels, ["SO 27"]);
});

test("section ids that contain a null sort by code unit, not locale collation", async () => {
  const body = "A member, on being elected by the House, takes the Chair as Speaker.";
  const nulled = result("a\u0000c", "SO 18", "Election of Speaker", body, 0.5);
  const plain = result("ac", "SO 22", "Election of Speaker", body, 0.5);
  const forward = await pack("How is the Speaker elected?", ["elected speaker"], [plain, nulled]);
  const reverse = await pack("How is the Speaker elected?", ["speaker elected"], [nulled, plain]);
  assert.equal(forward.finalAuthorities[0]?.sectionId, "a\u0000c");
  assert.equal(reverse.finalAuthorities[0]?.sectionId, "a\u0000c");
});

test("dropped offices are traced only under the smoke flag, and a late actor-class candidate is guarded", async () => {
  const speaker = result("sec-22", "SO 22", "Election of Speaker", "A member, on being elected by the House, takes the Chair as Speaker.", 0.8);
  const deputy = result("sec-27", "SO 27", "Deputy Speaker", "Only a member who is not a minister may be Deputy Speaker.", 0.8);
  const saved = {
    OPEN_ORDER_SMOKE: process.env.OPEN_ORDER_SMOKE,
    NODE_ENV: process.env.NODE_ENV,
    VERCEL_ENV: process.env.VERCEL_ENV,
  };
  const run = (actor?: string) => selectV517AuthorityPack({
    question: "How is the Speaker elected?",
    plannerRelations: ["rule"],
    situation: actor ? { actor } : undefined,
    searches: [{ query: "how is the speaker elected", corpus: "standing_orders", provenance: "planner", results: [] }],
    searchProceduralAuthorities: async ({ q }: { q: string }) => {
      if (q.startsWith("qualifications on")) return { results: [deputy], total: 1 };
      return { results: [speaker, deputy], total: 2 };
    },
  });
  try {
    setEnv("OPEN_ORDER_SMOKE", undefined);
    const quiet = await run();
    assert.equal("officeFiltered" in quiet, false);
    setEnv("OPEN_ORDER_SMOKE", "1");
    setEnv("NODE_ENV", "test");
    setEnv("VERCEL_ENV", undefined);
    const traced = await run("a member who is not a minister");
    assert.equal(traced.selectedLabels.includes("SO 27"), false);
    assert.equal(traced.candidateCount, 1);
    assert.ok(traced.officeFiltered?.includes("SO 27"));
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("the route hides smoke for odd flags and does not cite a lone Deputy Speaker", async () => {
  const deputy = result("sec-27", "SO 27", "Deputy Speaker", "The House appoints a member to be Deputy Speaker.", 0.99);
  const saved = {
    OPEN_ORDER_SMOKE: process.env.OPEN_ORDER_SMOKE,
    NODE_ENV: process.env.NODE_ENV,
    VERCEL_ENV: process.env.VERCEL_ENV,
  };
  const ask = async () => {
    const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
      if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
        const value = {
          intent: "explain_rule",
          preferredCorpus: null,
          searchQueries: ["how is the speaker elected"],
          salientTerms: ["speaker"],
          notes: "synthetic",
          situation: {
            kind: "procedure",
            actor: "the Speaker",
            setting: "the House",
            action: "elect the Speaker",
            affectedPerson: "",
            proceduralMoment: "election",
            decisionQuestion: "How is the Speaker elected?",
            materialFacts: [],
            verb: "elect",
            object: "Speaker",
          },
        };
        request.validate?.(value);
        return value as T;
      }
      if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
        return { selected: [], remainingUncertainties: [], explanation: "none" } as T;
      }
      const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
      return {
        claims: found.map((match) => ({ id: match[1], supported: false, reason: "rejected deputy office" })),
        responsiveness: { answersUserQuestion: false, reason: "office", unaddressedParts: [] },
      } as T;
    };
    const streamText = async (request: AiStreamTextRequest): Promise<string> => {
      void request;
      return "Bottom line:\nThe House appoints a Deputy Speaker [SO 27].\n\nSettlement: supported";
    };
    const response = await (await loadAnswerRoute())(
      new NextRequest("http://localhost/api/ai/answer", {
        method: "POST",
        body: JSON.stringify({ question: "How is the Speaker elected?" }),
      }),
      {
        generateJson,
        streamText,
        loadHeadings: async () => [],
        searchProceduralAuthorities: async () => ({
          query: "speaker",
          corpus: "standing_orders",
          limit: 10,
          offset: 0,
          total: 1,
          hasMore: false,
          results: [deputy],
        }),
      },
    );
    const events: Array<{ event: string; data: Record<string, unknown> }> = [];
    for (const block of (await response.text()).split("\n\n")) {
      let event = "";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7).trim();
        else if (line.startsWith("data: ")) data.push(line.slice(6));
      }
      if (event && data.length > 0) events.push({ event, data: JSON.parse(data.join("\n")) as Record<string, unknown> });
    }
    const done = events.find((item) => item.event === "done");
    assert.ok(done);
    return done.data;
  };
  try {
    setEnv("OPEN_ORDER_SMOKE", undefined);
    setEnv("NODE_ENV", "test");
    const off = await ask();
    assert.equal("smoke" in off, false);
    // This answer is withheld: the office rejection labels are not sent, only their count.
    assert.equal(off.abstained !== false || off.answerState === "not_answered", true);
    const trace = off.trace as { officeRejections?: string[]; officeRejectionCount?: number };
    assert.deepEqual(trace.officeRejections, []);
    assert.ok((trace.officeRejectionCount ?? 0) >= 1, "the office rejection is counted");
    assert.equal(JSON.stringify(off).includes("SO 27"), false);
    assert.equal(String(off.answerText).includes("SO 27"), false);
    assert.equal(JSON.stringify(off.authorities ?? []).includes("SO 27"), false);
    for (const flag of ["true", " 1"]) {
      setEnv("OPEN_ORDER_SMOKE", flag);
      const odd = await ask();
      assert.equal("smoke" in odd, false, flag);
    }
    setEnv("OPEN_ORDER_SMOKE", "1");
    const on = await ask();
    assert.equal(typeof on.smoke, "object");
    assert.equal(String(on.answerText).includes("[SO 27]"), false);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("the route smoke field carries the selector labels, the office drops, and the claim trace", async () => {
  const speaker = result("sec-22", "SO 22", "Election of Speaker", "A member, on being elected by the House, takes the Chair as Speaker.", 0.9);
  const deputy = result("sec-27", "SO 27", "Deputy Speaker", "The House appoints a member to be Deputy Speaker.", 0.4);
  const saved = {
    OPEN_ORDER_SMOKE: process.env.OPEN_ORDER_SMOKE,
    NODE_ENV: process.env.NODE_ENV,
    VERCEL_ENV: process.env.VERCEL_ENV,
  };
  try {
    setEnv("OPEN_ORDER_SMOKE", "1");
    setEnv("NODE_ENV", "test");
    setEnv("VERCEL_ENV", undefined);
    const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
      if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
        const value = {
          intent: "explain_rule",
          preferredCorpus: null,
          searchQueries: ["how is the speaker elected"],
          salientTerms: ["speaker"],
          notes: "synthetic",
          situation: {
            kind: "procedure", actor: "the Speaker", setting: "the House", action: "elect the Speaker",
            affectedPerson: "", proceduralMoment: "election", decisionQuestion: "How is the Speaker elected?",
            materialFacts: [], verb: "elect", object: "Speaker",
          },
        };
        request.validate?.(value);
        return value as T;
      }
      if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
        return { selected: [], remainingUncertainties: [], explanation: "none" } as T;
      }
      const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
      return {
        claims: found.map((match) => ({ id: match[1], supported: true, reason: "checked" })),
        responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
      } as T;
    };
    const response = await (await loadAnswerRoute())(
      new NextRequest("http://localhost/api/ai/answer", {
        method: "POST",
        body: JSON.stringify({ question: "How is the Speaker elected?" }),
      }),
      {
        generateJson,
        streamText: async () => "Bottom line:\nA member takes the Chair as Speaker [SO 22].\n\nWhat this means:\nAn aside with no citation.\n\nSettlement: supported",
        loadHeadings: async () => [],
        searchProceduralAuthorities: async () => ({
          query: "speaker", corpus: "standing_orders", limit: 10, offset: 0, total: 2, hasMore: false,
          results: [speaker, deputy],
        }),
      },
    );
    const done = (await response.text()).split("\n\n").map((block) => {
      let event = "";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7).trim();
        else if (line.startsWith("data: ")) data.push(line.slice(6));
      }
      return event && data.length ? { event, data: JSON.parse(data.join("\n")) as Record<string, unknown> } : null;
    }).find((item) => item?.event === "done");
    assert.ok(done);
    const smoke = done.data.smoke as { selectedLabels: string[]; officeFiltered: string[]; claimCheckTrace: string[] };
    assert.ok(smoke.selectedLabels.length > 0);
    assert.equal(smoke.selectedLabels.includes("SO 27"), false);
    assert.equal(smoke.officeFiltered.includes("SO 27"), true);
    assert.equal(smoke.claimCheckTrace.includes("no_citation"), true);
    const trace = done.data.trace as { officeRejections?: string[] };
    assert.ok(trace.officeRejections?.includes("SO 27"));
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("a dropped office is rejected with a reason even when smoke is off", async () => {
  const speaker = result("sec-22", "SO 22", "Election of Speaker", "A member, on being elected by the House, takes the Chair as Speaker.", 0.8);
  const deputy = result("sec-27", "SO 27", "Deputy Speaker", "The House appoints a member to be Deputy Speaker.", 0.8);
  const saved = {
    OPEN_ORDER_SMOKE: process.env.OPEN_ORDER_SMOKE,
    NODE_ENV: process.env.NODE_ENV,
    VERCEL_ENV: process.env.VERCEL_ENV,
  };
  const run = () => selectV517AuthorityPack({
    question: "How is the Speaker elected?",
    plannerRelations: ["rule"],
    searches: [{ query: "how is the speaker elected", corpus: "standing_orders", provenance: "planner", results: [] }],
    searchProceduralAuthorities: async () => ({ results: [speaker, deputy], total: 2 }),
  });
  try {
    setEnv("OPEN_ORDER_SMOKE", undefined);
    setEnv("NODE_ENV", "test");
    const quiet = await run();
    assert.equal("officeFiltered" in quiet, false);
    assert.equal(quiet.rejectedAuthorities?.some((item) => item.citationLabel === "SO 27" && item.reason === "office-mismatch"), true);
    setEnv("OPEN_ORDER_SMOKE", "1");
    const traced = await run();
    assert.equal(traced.officeFiltered?.includes("SO 27"), true);
    setEnv("NODE_ENV", "production");
    const production = await run();
    assert.equal("officeFiltered" in production, false);
    assert.equal(production.rejectedAuthorities?.some((item) => item.reason === "office-mismatch"), true);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("plural Speakers and a previous speaker are not the same office", async () => {
  const deputy = result("sec-27", "SO 27", "Deputy Speaker", "The House appoints a member to be Deputy Speaker.", 0.99);
  const speaker = result("sec-22", "SO 22", "Election of Speaker", "A member, on being elected by the House, takes the Chair as Speaker.", 0.1);
  const plural = await pack("How are the Speakers appointed?", ["How are the Speakers appointed?"], [deputy, speaker]);
  assert.deepEqual(plural.selectedLabels, ["SO 22"]);
  assert.equal(plural.rejectedAuthorities?.some((item) => item.citationLabel === "SO 27" && item.reason === "office-mismatch"), true);
  const resumed = result("sec-27", "SO 27", "Deputy Speaker", "The Deputy Speaker may resume the chair after the interruption ends and the member sits down.", 0.99);
  const plain = result("sec-22", "SO 22", "Election of Speaker", "A member takes the Chair as Speaker.", 0.2);
  const previous = await pack("How does the previous speaker resume?", ["How does the previous speaker resume?"], [resumed, plain]);
  assert.equal(previous.rejectedAuthorities?.some((item) => item.reason === "office-mismatch"), false);
});

async function neighbourQueries(question: string, searches: Array<{ query: string; rows: ReturnType<typeof result>[] }>) {
  const queries: string[] = [];
  await selectV517AuthorityPack({
    question,
    plannerRelations: ["rule"],
    searches: searches.map((item) => ({ query: item.query, corpus: "standing_orders", provenance: "planner", results: [] })),
    searchProceduralAuthorities: async ({ q }: { q: string }) => {
      queries.push(q);
      const found = searches.find((item) => item.query === q);
      return { results: found?.rows ?? [], total: found?.rows.length ?? 0 };
    },
  });
  return queries.filter((query) => /^SO \d+$/.test(query));
}

test("zeroing actor fit on an office mismatch changes which neighbours are seeded", async () => {
  const shared = "notes the galleries in a short record";
  const deputy = result("m-deputy", "SO 10", "Deputy Speaker", `The Deputy Speaker ${shared}.`, 0.99);
  const speaker = result("m-speaker", "SO 20", "Speaker", `The Speaker ${shared}.`, 0.4);
  const other = result("m-other", "SO 30", "Speaker", `The Speaker ${shared}.`, 0.4);
  const neighbours = await neighbourQueries("What does the Speaker record about the galleries?", [
    { query: "speaker galleries", rows: [deputy, speaker, other] },
  ]);
  assert.equal(neighbours.includes("SO 19"), true);
  assert.equal(neighbours.includes("SO 9"), false);
});

test("neighbour ranking keeps a null in the section id ahead of the same letters", async () => {
  const body = "A member, on being elected by the House, takes the Chair as Speaker.";
  const ids: Record<string, string> = { a: "SO 10", "a\u0000b": "SO 20", ab: "SO 30" };
  const orders = [["a", "a\u0000b", "ab"], ["ab", "a", "a\u0000b"]];
  const seeded = [];
  for (const order of orders) {
    const rows = order.map((id) => result(id, ids[id], "Election of Speaker", body, 0.5));
    seeded.push(await neighbourQueries("How is the Speaker elected?", [{ query: "elected speaker", rows }]));
  }
  for (const neighbours of seeded) {
    assert.equal(neighbours.includes("SO 19"), true);
    assert.equal(neighbours.includes("SO 29"), false);
  }
});

test("neighbour ranking uses route fit when lexical scores are tied at the ceiling", async () => {
  const body = "A member, on being elected by the House, takes the Chair as Speaker.";
  const highRoute = result("r20", "SO 20", "Election of Speaker", body, 0.1);
  const highRank = result("r30", "SO 30", "Election of Speaker", body, 0.9);
  const midRank = result("r10", "SO 10", "Election of Speaker", body, 0.8);
  const neighbours = await neighbourQueries("How is the Speaker elected?", [
    { query: "how is the speaker elected", rows: [highRoute] },
    { query: "minerals", rows: [highRank, midRank] },
  ]);
  assert.equal(neighbours.includes("SO 19"), true);
  assert.equal(neighbours.includes("SO 9"), false);
});
