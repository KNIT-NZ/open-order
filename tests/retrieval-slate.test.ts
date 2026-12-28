// Retrieval slate is default-off and active only when OPEN_ORDER_RETRIEVAL_SLATE is exactly "1".
// Constructed units and questions only. Search and models are mocked. No measurement question is copied here.
import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { governingCitations } from "../lib/ai/act-identity";
import { askedTokens } from "../lib/ai/ask";
import { unitGovernsAskedAct } from "../lib/ai/authority-recovery";
import { admittedUnitAttestsAskedAct, carryRetrievalSlate, handSlateAuthorities, legacyChoiceStays, slateMeetsGate, headingOnlyInObjectCircumstance, questionNamesHeading, retainedAdmittedUnits, retrievalSlateEnabled, slateKeepsUnit, slateMissesSubjectQualifier, unitStoresAskedAct, unitsAreNeighbours, RETRIEVAL_SLATE_BOUND, RETRIEVAL_SLATE_ENV } from "../lib/ai/retrieval-slate";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";
import { answerDraft, authority, EF_OK } from "./answer-route-harness";

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";
}

const MARKER = "What is the rule on the constructed slate marker?";
const MOVE = "May a member move a motion to suspend Standing Orders?";
const NOTE = { action: "note the marker", verb: "note", object: "marker" };
const ATTEST = "The House may note the marker before the record is closed.";
const OTHER = "The House may adjourn the sitting when the Speaker so decides.";

function row(id: string, label: string, body: string): ProceduralSearchResult {
  return { ...authority(label, id), heading: "Constructed rule", sectionContent: body, sectionKey: id };
}

test("the selector is active only when the variable is exactly 1", () => {
  const saved = process.env[RETRIEVAL_SLATE_ENV];
  try {
    delete process.env[RETRIEVAL_SLATE_ENV];
    assert.equal(retrievalSlateEnabled(), false);
    assert.equal(retrievalSlateEnabled({}), false);
    assert.equal(retrievalSlateEnabled({ [RETRIEVAL_SLATE_ENV]: "1" }), true);
    for (const value of ["", "0", "true", "yes", "11", " 1"]) {
      assert.equal(retrievalSlateEnabled({ [RETRIEVAL_SLATE_ENV]: value }), false, value);
    }
  } finally {
    if (saved === undefined) delete process.env[RETRIEVAL_SLATE_ENV];
    else process.env[RETRIEVAL_SLATE_ENV] = saved;
  }
});

test("the carry is two units in discovery order, and does not copy the slate", () => {
  const units = ["a", "b", "c", "d", "e"].map((id) => row(id, `SO ${id}`, ATTEST));
  const admitted = new Set(["a"]);
  const carried = carryRetrievalSlate({
    admittedIds: admitted,
    slate: units,
    granteeScope: [units[4]],
  });
  assert.equal(RETRIEVAL_SLATE_BOUND, 2);
  assert.deepEqual(carried.map((unit) => unit.sectionId), ["b", "c"]);
  assert.equal(carried.some((unit) => admitted.has(unit.sectionId)), false);
  const emptyBody = { ...units[3], sectionContent: "  " };
  assert.deepEqual(carryRetrievalSlate({ admittedIds: new Set(), slate: [emptyBody], granteeScope: [] }), []);
});

test("an empty act is not attestation, and an unconfirmed act is withheld unless the question confirms the unit", () => {
  assert.equal(slateKeepsUnit({
    baselineStays: false, actIdentified: false, attestation: "clean", headingNamed: false, actStored: false,
  }), false);
  assert.equal(slateKeepsUnit({
    baselineStays: false, actIdentified: false, attestation: "clean", headingNamed: true, actStored: false,
  }), true);
  assert.equal(slateKeepsUnit({
    baselineStays: false, actIdentified: false, attestation: "clean", headingNamed: false, actStored: true,
  }), true);
  assert.equal(slateKeepsUnit({
    baselineStays: true, actIdentified: false, attestation: "clean", headingNamed: false, actStored: false,
  }), true);
  assert.equal(slateKeepsUnit({
    baselineStays: false, actIdentified: true, attestation: "unconfirmed", headingNamed: false, actStored: false,
  }), false);
  assert.equal(slateKeepsUnit({
    baselineStays: false, actIdentified: true, attestation: "unconfirmed", headingNamed: false, actStored: true,
  }), true);
  assert.equal(slateKeepsUnit({
    baselineStays: false, actIdentified: true, attestation: "clean", headingNamed: false, actStored: false,
  }), false);
});

test("the question names a heading only when every content word of that heading is present", () => {
  assert.equal(questionNamesHeading("What is the rule on closure motion?", "Closure motion"), true);
  assert.equal(questionNamesHeading("What is the rule on closure motion?", "Acceptance of closure motion"), false);
  assert.equal(questionNamesHeading("What is the rule on closure motion?", "Effect of carrying closure motion"), false);
  assert.equal(questionNamesHeading("What is the rule on closure motions?", "Closure motion"), true);
  assert.equal(questionNamesHeading("What is the rule on closure of a motion?", "Closure motion"), true);
  assert.equal(questionNamesHeading("What is the rule on the constructed slate marker?", "marker"), false);
  assert.equal(questionNamesHeading("What is the rule on the constructed slate marker?", "constructed slate marker"), true);
  assert.equal(questionNamesHeading(
    "What is the rule on the constructed slate marker?",
    "slate marker",
    ["constructed slate marker"],
  ), false);
  assert.equal(questionNamesHeading("What is the rule on amendments?", "Amendments"), true);
  assert.equal(questionNamesHeading("On Monday, what is the rule on amendments?", "Amendments"), true);
  assert.equal(questionNamesHeading("On Monday, what is the rule on amendments?", "Monday"), false);
  assert.equal(questionNamesHeading("What is the rule on amendments to a motion?", "Amendments"), false);
  assert.equal(questionNamesHeading("What is the rule on a joint meeting?", "Joint meetings"), true);
  assert.equal(questionNamesHeading(
    "What is the rule on the constructed slate marker?",
    "slate marker",
    [{ heading: "marker of the constructed slate", kept: false }],
  ), true);
  assert.equal(questionNamesHeading(
    "What is the rule on the constructed slate marker?",
    "slate marker",
    ["marker of the constructed slate"],
  ), false);
});

test("a neighbour that only sits beside the governing unit is omitted and is not listed first", () => {
  const neighbour = { sectionId: "n", citationLabel: "SO 11", heading: "Beside", documentCorpus: "standing_orders" };
  const governing = { sectionId: "g", citationLabel: "SO 10", heading: "Rule", documentCorpus: "standing_orders" };
  const dropped = handSlateAuthorities({
    units: [neighbour, governing],
    preference: ["g", "n"],
    governs: (unit) => unit.sectionId === "g",
    qualifies: () => false,
  });
  assert.deepEqual(dropped.map((unit) => unit.citationLabel), ["SO 10"]);
  const qualified = handSlateAuthorities({
    units: [neighbour, governing],
    preference: ["g", "n"],
    governs: (unit) => unit.sectionId === "g",
    qualifies: (unit) => unit.sectionId === "n",
  });
  assert.deepEqual(qualified.map((unit) => unit.citationLabel), ["SO 10", "SO 11"]);
});

type Silent = { sectionId: string; citationLabel: string; documentCorpus: string; reason: string };

async function runRoute(input: {
  slate: "1" | "off";
  question: string;
  pack: ProceduralSearchResult[];
  retrieved: ProceduralSearchResult[];
  silent?: Silent[];
  verb: string;
  object: string;
  action: string;
  cite: string[];
  recovery?: "1" | "off";
  intent?: string;
}) {
  const saved = [process.env[RETRIEVAL_SLATE_ENV], process.env.OPEN_ORDER_AUTHORITY_RECOVERY];
  if (input.recovery === "off") delete process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
  else process.env.OPEN_ORDER_AUTHORITY_RECOVERY = "1";
  if (input.slate === "1") process.env[RETRIEVAL_SLATE_ENV] = "1";
  else delete process.env[RETRIEVAL_SLATE_ENV];
  try {
    const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
      request.onProviderAttemptStart?.("mock");
      const ok = (value: unknown): T => {
        request.validate?.(value);
        request.onProviderAttempt?.({ model: "mock", outcome: "ok" });
        return value as T;
      };
      const sys = request.systemInstruction;
      if (sys.includes("ONLY planning targeted retrieval")) {
        return ok({
          intent: input.intent ?? "explain_rule", preferredCorpus: null, searchQueries: ["constructed rule"], salientTerms: ["rule"],
          notes: "constructed",
          situation: {
            kind: "procedure", actor: "", setting: "", action: input.action, affectedPerson: "",
            proceduralMoment: "", decisionQuestion: "", materialFacts: [],
            verb: input.verb, object: input.object,
          },
        });
      }
      if (sys.includes("PROCEDURAL SOURCE adjudicator") || sys.includes("fresh bounded review")) {
        return ok({ selected: [], remainingUncertainties: [], explanation: "constructed" });
      }
      const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
      return ok({
        claims: found.map((match) => ({ id: match[1], supported: true, reason: "checked" })),
        responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
      });
    };
    const streamText = async (request: AiStreamTextRequest): Promise<string> => {
      request.onProviderAttemptStart?.("mock");
      request.onProviderAttempt?.({ model: "mock", outcome: "ok" });
      const lines = input.cite.map((label) => `The constructed rule applies [${label}].`);
      return answerDraft([["Bottom line", lines.length > 0 ? lines : ["The constructed rule applies."]]]);
    };
    const { runAnswerRoute } = await import("../lib/open-order/answer-route");
    const response = await runAnswerRoute(new NextRequest("http://localhost/api/ai/answer", {
      method: "POST", body: JSON.stringify({ question: input.question }),
    }), {
      generateJson, streamText, loadEditionFacts: async () => EF_OK, loadHeadings: async () => [],
      searchProceduralAuthorities: async (params): Promise<ProceduralSearchResponse> => ({
        query: String(params?.q ?? "q"), corpus: null, limit: 10, offset: 0, total: input.retrieved.length, hasMore: false,
        results: input.retrieved,
      }),
      selectV517ProductionAuthorities: async () => ({
        finalAuthorities: input.pack,
        prePruneLabels: [],
        selectedLabels: input.pack.map((item) => item.citationLabel),
        prunedRedundant: [],
        minObligationCoverage: 1,
        allObligationsComplete: true,
        obligationDetails: [{ coverage: 1, complete: true }],
        candidateCount: input.retrieved.length,
        evidenceAdmission: "constructed",
        rejectedAuthorities: [],
        ...(input.silent ? { silentIneligible: input.silent } : {}),
      }),
    });
    const text = await response.text();
    let done: Record<string, unknown> = {};
    for (const block of text.split("\n\n")) {
      let event = "";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7).trim();
        else if (line.startsWith("data: ")) data.push(line.slice(6));
      }
      if (event === "done" && data.length) done = JSON.parse(data.join("\n")) as Record<string, unknown>;
    }
    const shown = ((done.authorities ?? []) as Array<{ citationLabel: string }>).map((item) => item.citationLabel);
    return { shown, abstained: done.abstained, fallbackCode: done.fallbackCode };
  } finally {
    if (saved[0] === undefined) delete process.env[RETRIEVAL_SLATE_ENV];
    else process.env[RETRIEVAL_SLATE_ENV] = saved[0];
    if (saved[1] === undefined) delete process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
    else process.env.OPEN_ORDER_AUTHORITY_RECOVERY = saved[1];
  }
}

test("selector-off stays cleared, and an already-admitted unit stays only when its heading is named", async () => {
  const named = { ...row("sec-named", "SO 8801", ATTEST), heading: "constructed slate marker" };
  const other = { ...row("sec-other", "SO 8804", ATTEST), heading: "adjourn the sitting" };
  const off = await runRoute({
    slate: "off", question: MARKER, pack: [named], retrieved: [named, other],
    verb: "", object: "", action: "", cite: ["SO 8801"],
  });
  assert.deepEqual(off.shown, []);
  const on = await runRoute({
    slate: "1", question: MARKER, pack: [named, other], retrieved: [named, other],
    verb: "", object: "", action: "", cite: ["SO 8801", "SO 8804"],
  });
  assert.deepEqual(on.shown, ["SO 8801"]);
});

test("a move to close a debate hands the closure motion and not a different ruling", async () => {
  const question = "If someone moves to close a debate, can the Speaker refuse?";
  const closure = { ...row("so-137", "SO 137", "After a question has been proposed, any member may move that the debate now close."), heading: "Closure motion" };
  const other = { ...row("66/5", "66/5", "The Speaker may refuse a request that is not a motion to close the debate."), heading: "Refusal" };
  assert.equal(unitStoresAskedAct(closure, question), true);
  assert.equal(unitStoresAskedAct(other, question), false);
  const run = await runRoute({
    slate: "1", question, pack: [], retrieved: [other, closure],
    verb: "", object: "", action: "", cite: ["SO 137", "66/5"],
  });
  assert.deepEqual(run.shown, ["SO 137"]);
  const interrupt = { sectionId: "so-134", sectionKey: "so-134", citationLabel: "SO 134" };
  const savedParser = process.env.OPEN_ORDER_DEPENDENCY_PARSER;
  try {
    delete process.env.OPEN_ORDER_DEPENDENCY_PARSER;
    assert.equal(unitStoresAskedAct(closure, question), true);
    assert.equal(unitStoresAskedAct(interrupt, question), false);
    assert.equal(unitStoresAskedAct(closure, "Can a member close the debate?"), true);
    const parser = savedParser || "python3";
    process.env.OPEN_ORDER_DEPENDENCY_PARSER = parser;
    if (askedTokens(question)) {
      assert.equal(unitStoresAskedAct(closure, question), true);
      assert.equal(unitStoresAskedAct(interrupt, question), false);
      assert.equal(unitStoresAskedAct(closure, "Can a member close the debate?"), true);
    }
  } finally {
    if (savedParser === undefined) delete process.env.OPEN_ORDER_DEPENDENCY_PARSER;
    else process.env.OPEN_ORDER_DEPENDENCY_PARSER = savedParser;
  }
});

test("a stored inventory term confirms without the parser", () => {
  const saved = process.env.OPEN_ORDER_DEPENDENCY_PARSER;
  process.env.OPEN_ORDER_DEPENDENCY_PARSER = "false";
  try {
    const question = "May a member move a closure motion?";
    assert.equal(unitStoresAskedAct({ sectionKey: "so-137", citationLabel: "SO 137" }, question), true);
    assert.equal(unitStoresAskedAct({ sectionKey: "66/5", citationLabel: "66/5" }, question), false);
  } finally {
    if (saved === undefined) delete process.env.OPEN_ORDER_DEPENDENCY_PARSER;
    else process.env.OPEN_ORDER_DEPENDENCY_PARSER = saved;
  }
});

test("the keep runs when authority recovery is off", async () => {
  const named = { ...row("sec-named", "SO 8840", ATTEST), heading: "constructed slate marker" };
  const other = { ...row("sec-other", "SO 8844", ATTEST), heading: "adjourn the sitting" };
  const run = await runRoute({
    slate: "1", recovery: "off", question: MARKER, pack: [], retrieved: [other, named],
    verb: "", object: "", action: "", cite: ["SO 8840", "SO 8844"],
  });
  assert.deepEqual(run.shown, ["SO 8840"]);
});

test("a confirmed carried unit is not dropped by the early cite-target filter", async () => {
  const named = {
    ...row("so-137", "SO 137", "After a question has been proposed, any member may ask that the debate now finish."),
    heading: "Closure motion",
  };
  const run = await runRoute({
    slate: "1", question: "May a member move a closure motion?", pack: [], retrieved: [named],
    verb: "move", object: "closure motion", action: "move a closure motion", cite: ["SO 137"],
  });
  assert.deepEqual(run.shown, ["SO 137"]);
});

test("the keep runs on a route that skips the act check", async () => {
  const named = { ...row("sec-named", "SO 8846", ATTEST), heading: "constructed slate marker" };
  const other = { ...row("sec-other", "SO 8848", ATTEST), heading: "adjourn the sitting" };
  const run = await runRoute({
    slate: "1", intent: "admissibility", question: MARKER, pack: [], retrieved: [other, named],
    verb: "", object: "", action: "", cite: ["SO 8846", "SO 8848"],
  });
  assert.deepEqual(run.shown, ["SO 8846"]);
});

test("a slate-confirmed pack is not emptied by the later governing clear", async () => {
  const ruling = {
    ...row("sr-keep", "5/5", "Members may note the marker. See SO 99."),
    heading: "constructed slate marker",
    documentCorpus: "speakers_rulings" as const,
  };
  const run = await runRoute({
    slate: "1", question: MARKER, pack: [ruling], retrieved: [ruling],
    verb: "", object: "", action: "", cite: ["5/5"],
  });
  assert.deepEqual(run.shown, ["5/5"]);
});

test("an appendix companion is a neighbour, and an admitted governing sibling leads a carried one", () => {
  const order = { sectionId: "so", citationLabel: "SO 226", heading: "Public attendance at hearings", path: ["Chapter 4"], documentCorpus: "standing_orders" };
  const appendix = { sectionId: "app", citationLabel: "Appendix D cl 2", heading: "Select committee hearings of evidence", path: ["Appendix D"], documentCorpus: "standing_orders" };
  assert.equal(unitsAreNeighbours(order, appendix), true);
  const sibling = { sectionId: "sib", citationLabel: "SO 227", heading: "Public attendance at hearings", path: ["Chapter 4"], documentCorpus: "standing_orders" };
  const handed = handSlateAuthorities({
    units: [sibling, order],
    preference: ["so", "sib"],
    governs: () => true,
    qualifies: (unit) => unit.sectionId === "sib",
    stored: (unit) => unit.sectionId === "sib",
    slate: [order],
  });
  assert.deepEqual(handed.map((unit) => unit.citationLabel), ["SO 227"]);
  const admitted = { sectionId: "adm", citationLabel: "SO 10", heading: "slate marker", documentCorpus: "standing_orders" };
  const carried = { sectionId: "car", citationLabel: "SO 11", heading: "constructed slate marker", documentCorpus: "standing_orders" };
  const led = handSlateAuthorities({
    units: [admitted, carried],
    preference: ["adm", "car"],
    governs: () => true,
    qualifies: () => false,
    stored: () => false,
    carried: new Set(["car"]),
  });
  assert.deepEqual(led.map((unit) => unit.citationLabel), ["SO 10"]);
  const lead = { sectionId: "lead", citationLabel: "SO 20", heading: "constructed slate marker", documentCorpus: "standing_orders" };
  const later = { sectionId: "later", citationLabel: "SO 22", heading: "constructed slate marker", documentCorpus: "standing_orders" };
  const stoodIn = handSlateAuthorities({
    units: [later],
    preference: ["later"],
    governs: () => true,
    qualifies: () => false,
    stored: () => false,
    slate: [lead, later],
    question: "What is the rule on the constructed slate marker?",
  });
  assert.deepEqual(stoodIn.map((unit) => unit.citationLabel), ["SO 22"]);
  const keptLead = handSlateAuthorities({
    units: [lead],
    preference: ["lead"],
    governs: () => true,
    qualifies: () => false,
    stored: () => false,
    slate: [lead, later],
    question: "What is the rule on the constructed slate marker?",
  });
  assert.deepEqual(keptLead.map((unit) => unit.citationLabel), ["SO 20"]);
});

test("an empty planner act does not hand a carried unit", async () => {
  const carried = row("sec-empty", "SO 8820", ATTEST);
  const run = await runRoute({
    slate: "1", question: MARKER, pack: [], retrieved: [carried],
    verb: "", object: "", action: "", cite: ["SO 8820"],
  });
  assert.deepEqual(run.shown, []);
});

test("unconfirmed act attestation does not hand a carried unit", async () => {
  const carried = row("sec-unconfirmed", "SO 8821", OTHER);
  const run = await runRoute({
    slate: "1", question: MARKER, pack: [], retrieved: [carried],
    ...NOTE, cite: ["SO 8821"],
  });
  assert.deepEqual(run.shown, []);
});

test("a cite-target guard stop does not empty a confirmed carried pack", async () => {
  const admitted = row("sec-admitted", "SO 8847", "The record is closed.");
  const carried = { ...row("sec-carried", "SO 8849", "A member may note the marker."), heading: "marker" };
  const run = await runRoute({
    slate: "1", question: "May a member note the marker?", pack: [admitted], retrieved: [admitted, carried],
    verb: "note", object: "marker", action: "note the marker", cite: ["SO 8849"],
  });
  assert.deepEqual(run.shown, ["SO 8849"]);
});

test("a carried non-conferring unit on an actor-power question is withheld", async () => {
  const carried = row("sec-nonconfer", "SO 8822", "The marker is written in the record.");
  const run = await runRoute({
    slate: "1", question: "May a member note the marker?", pack: [], retrieved: [carried],
    verb: "note", object: "marker", action: "note the marker", cite: ["SO 8822"],
  });
  assert.deepEqual(run.shown, []);
});

test("a neighbouring provision that only sits beside the governing unit is not served", async () => {
  const governing = { ...row("sec-gov", "SO 8830", ATTEST), heading: "constructed slate marker" };
  const neighbour = { ...row("sec-near", "SO 8831", OTHER), heading: "next constructed slate marker" };
  const run = await runRoute({
    slate: "1", question: MARKER, pack: [], retrieved: [neighbour, governing],
    ...NOTE, cite: ["SO 8830", "SO 8831"],
  });
  assert.deepEqual(run.shown, ["SO 8830"]);
});

test("a bounded slate passes the selector and includes a grantee-scope unit", async () => {
  const units = [0, 1, 2, 3].map((index) => row(`sec-${index}`, `SO 881${index}`, ATTEST));
  units[0].heading = "slate marker";
  units[0].path = ["Chapter one"];
  units[3].heading = "constructed marker";
  units[3].path = ["Chapter two"];
  const grantee = units[3];
  const run = await runRoute({
    slate: "1", question: MARKER, pack: [], retrieved: units,
    silent: [{ sectionId: grantee.sectionId, citationLabel: grantee.citationLabel, documentCorpus: grantee.documentCorpus, reason: "grantee-scope" }],
    ...NOTE, cite: units.map((unit) => unit.citationLabel),
  });
  assert.equal(run.abstained, false);
  assert.equal(run.shown.length, RETRIEVAL_SLATE_BOUND);
  assert.equal(run.shown.includes(grantee.citationLabel), true);
  assert.equal(run.shown.includes("SO 8812"), false);
});

test("a unit the stored act shows does not govern is still withheld", async () => {
  const citations = governingCitations({ action: "move a motion", verb: "move", object: "motion" }, MOVE);
  assert.ok(citations.length > 0);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-50" }, { action: "move a motion", verb: "move", object: "motion" }, MOVE), false);
  const wrong = row("so-50", "SO 50", "A member may move a motion to suspend Standing Orders.");
  const run = await runRoute({
    slate: "1", question: MOVE, pack: [], retrieved: [wrong],
    verb: "move", object: "motion", action: "move a motion", cite: ["SO 50"],
  });
  assert.deepEqual(run.shown, []);
});

test("a generic clause pair does not confirm a unit that does not share the object's modifier", () => {
  const saved = process.env.OPEN_ORDER_DEPENDENCY_PARSER;
  process.env.OPEN_ORDER_DEPENDENCY_PARSER = "false";
  try {
    const generic = {
      sectionId: "constructed-generic",
      citationLabel: "SO 9101",
      heading: "Arrangement of the order paper",
      operativeProvisions: [{ act_id: "pa-18", deontic: "may", decides: "a member may lodge the petition" }],
    };
    const shared = {
      sectionId: "constructed-shared",
      citationLabel: "SO 9102",
      heading: "Petition without delay",
      operativeProvisions: [{ act_id: "pa-18", deontic: "may", decides: "a member may lodge the petition without delay" }],
    };
    const question = "Can a member lodge a petition without delay?";
    assert.equal(unitStoresAskedAct(generic, question), false);
    assert.equal(unitStoresAskedAct(shared, question), true);
    const plain = "Can a member lodge a petition?";
    assert.equal(unitStoresAskedAct(generic, plain), true);
  } finally {
    if (saved === undefined) delete process.env.OPEN_ORDER_DEPENDENCY_PARSER;
    else process.env.OPEN_ORDER_DEPENDENCY_PARSER = saved;
  }
});

test("an inventory term inside a prepositional complement does not confirm the unit", () => {
  const saved = process.env.OPEN_ORDER_DEPENDENCY_PARSER;
  process.env.OPEN_ORDER_DEPENDENCY_PARSER = "false";
  try {
    const complement = {
      sectionId: "constructed-complement",
      citationLabel: "SO 9103",
      heading: "Treatment of amendments",
      operativeProvisions: [{ act_id: "pa-513", deontic: "may", decides: "an amendment may be referred to in debate" }],
    };
    const own = {
      sectionId: "constructed-own",
      citationLabel: "9103/1",
      heading: "Advice received",
      operativeProvisions: [{ act_id: "pa-292", deontic: "may", decides: "committees consider the advice they receive" }],
    };
    const question = "Can a committee consider the Clerk's advice on an amendment?";
    assert.equal(unitStoresAskedAct(complement, question), false);
    assert.equal(unitStoresAskedAct(own, question), true);
  } finally {
    if (saved === undefined) delete process.env.OPEN_ORDER_DEPENDENCY_PARSER;
    else process.env.OPEN_ORDER_DEPENDENCY_PARSER = saved;
  }
});

test("an inventory term only inside a circumstance does not confirm the unit", () => {
  const saved = process.env.OPEN_ORDER_DEPENDENCY_PARSER;
  process.env.OPEN_ORDER_DEPENDENCY_PARSER = "false";
  try {
    const circumstance = {
      sectionId: "constructed-circumstance",
      citationLabel: "SO 9104",
      heading: "Swearing in",
      operativeProvisions: [{ act_id: "pa-40", deontic: "must", decides: "must use the required words" }],
    };
    const question = "be listed as present before taking the oath";
    assert.equal(unitStoresAskedAct(circumstance, question), false);
    const asked = "May a member take the oath?";
    assert.equal(unitStoresAskedAct(circumstance, asked), true);
  } finally {
    if (saved === undefined) delete process.env.OPEN_ORDER_DEPENDENCY_PARSER;
    else process.env.OPEN_ORDER_DEPENDENCY_PARSER = saved;
  }
});

test("a one-word heading yields when the question's own predicate is another act", () => {
  const unit = {
    sectionId: "constructed-oneword",
    citationLabel: "SO 9105",
    operativeProvisions: [{ act_id: "pa-154", deontic: "must", decides: "reports them to the House" }],
  };
  assert.equal(questionNamesHeading("Can a member circulate the report?", "Report", [], unit), false);
  assert.equal(questionNamesHeading("What is the rule on amendments?", "Amendments", [], unit), true);
  assert.equal(questionNamesHeading("On Monday what is the rule on amendments?", "Amendments", [], unit), true);
  const stores = {
    sectionId: "constructed-oneword-stores",
    citationLabel: "SO 9106",
    operativeProvisions: [{ act_id: "pa-154", deontic: "must", decides: "may circulate it to the House" }],
  };
  assert.equal(questionNamesHeading("Can a member circulate the report?", "Report", [], stores), true);
});

test("a same-act stored unit is not omitted for a longer heading", () => {
  const kept = {
    sectionId: "constructed-short",
    citationLabel: "SO 9107",
    heading: "Private evidence",
    path: ["Chapter 9"],
    operativeProvisions: [{ act_id: "pa-449", deontic: "may", decides: "evidence may be heard in private" }],
  };
  const longer = {
    sectionId: "constructed-long",
    citationLabel: "SO 9108",
    heading: "Evidence containing allegations",
    path: ["Chapter 9"],
    operativeProvisions: [{ act_id: "pa-449", deontic: "may", decides: "the committee may hear in private evidence" }],
  };
  const handed = handSlateAuthorities({
    units: [kept, longer],
    preference: ["constructed-short", "constructed-long"],
    governs: () => true,
    qualifies: () => true,
    stored: () => true,
    question: "Can the committee hear evidence in private?",
  });
  assert.equal(handed.some((unit) => unit.citationLabel === "SO 9108"), true);
});

test("subject to is not a purpose that makes a stored unit weaker", () => {
  const first = {
    sectionId: "constructed-first",
    citationLabel: "Appendix D cl 1",
    heading: "Permission to make images",
    operativeProvisions: [{ act_id: "pa-622", deontic: "may", decides: "may make images of the proceedings" }],
  };
  const second = {
    sectionId: "constructed-second",
    citationLabel: "Appendix D cl 3",
    heading: "How images may be made",
    operativeProvisions: [{ act_id: "pa-622", deontic: "must", decides: "must only make images, subject to direction from the chair" }],
  };
  const handed = handSlateAuthorities({
    units: [first, second],
    preference: ["constructed-first", "constructed-second"],
    governs: () => true,
    qualifies: () => true,
    stored: () => true,
    question: "Can a visitor make an image of proceedings?",
  });
  assert.equal(handed.some((unit) => unit.citationLabel === "Appendix D cl 3"), true);
});

test("a same-act unit whose stored actor is named by the question stays handed", () => {
  const witness = {
    sectionId: "constructed-witness",
    citationLabel: "9111/1",
    heading: "Obligation to answer",
    operativeProvisions: [{ act_id: "pa-182", deontic: "cannot", decides: "cannot refuse to give an answer" }],
  };
  const silent = {
    sectionId: "constructed-silent",
    citationLabel: "9112/1",
    heading: "Petitioners",
    operativeProvisions: [{ act_id: "pa-182", deontic: "may_not", decides: "will not be permitted", actor: "petitioners" }],
  };
  const handed = handSlateAuthorities({
    units: [witness, silent],
    preference: ["constructed-witness", "constructed-silent"],
    governs: () => true,
    qualifies: () => true,
    stored: () => true,
    question: "May petitioners give an answer?",
  });
  assert.ok(handed.map((unit) => unit.citationLabel).includes("9112/1"));
});

test("a same-act unit whose decision does not state the term yields to one whose decision does", () => {
  const witness = {
    sectionId: "constructed-witness",
    citationLabel: "9109/1",
    heading: "Obligation to answer",
    operativeProvisions: [{ act_id: "pa-182", deontic: "cannot", decides: "cannot refuse to give an answer" }],
  };
  const silent = {
    sectionId: "constructed-silent",
    citationLabel: "9110/1",
    heading: "Accountability",
    operativeProvisions: [{ act_id: "pa-182", deontic: "are", decides: "are obliged to account for their policies" }],
  };
  const handed = handSlateAuthorities({
    units: [witness, silent],
    preference: ["constructed-witness", "constructed-silent"],
    governs: () => true,
    qualifies: () => true,
    stored: () => true,
    question: "May a Minister give an answer?",
  });
  assert.deepEqual(handed.map((unit) => unit.citationLabel), ["9109/1"]);
});

test("a qualified subject is not confirmed by a unit that stores only the bare subject", () => {
  const saved = process.env.OPEN_ORDER_DEPENDENCY_PARSER;
  process.env.OPEN_ORDER_DEPENDENCY_PARSER = "false";
  try {
    const question = "Can observers of the public attend a select committee while they are hearing evidence?";
    const bare = {
      sectionId: "constructed-bare",
      citationLabel: "SO 9113",
      heading: "Participation of other observers",
      operativeProvisions: [{ act_id: "pa-443", deontic: "may", decides: "may attend any meeting of a select committee", actor: "any observer" }],
    };
    const qualified = {
      sectionId: "constructed-qualified",
      citationLabel: "SO 9114",
      heading: "Open sittings",
      operativeProvisions: [{ act_id: "pa-453", deontic: "is", decides: "The proceedings of a committee during the hearing of evidence are open to the public" }],
    };
    assert.equal(unitStoresAskedAct(bare, question), false);
    assert.equal(unitStoresAskedAct(qualified, question), true);
    assert.equal(slateMissesSubjectQualifier(bare, question), true);
    assert.equal(slateMissesSubjectQualifier(qualified, question), false);
  } finally {
    if (saved === undefined) delete process.env.OPEN_ORDER_DEPENDENCY_PARSER;
    else process.env.OPEN_ORDER_DEPENDENCY_PARSER = saved;
  }
});

test("with recovery off, a stored-act unit is kept and an unconfirmed text match is not", async () => {
  const question = "May a member move a closure motion?";
  const stored = {
    ...row("so-137", "SO 137", "After a question has been proposed, any member may ask that the debate now finish."),
    heading: "Closure motion",
  };
  const loose = {
    ...row("sec-loose", "SO 9115", "A member may move a closure motion only after the Speaker has called the House."),
    heading: "Calling the House",
    operativeProvisions: [{ act_id: "pa-300", deontic: "is", decides: "is not the role of the Chairperson", actor: "It" }],
  };
  const run = await runRoute({
    slate: "1", recovery: "off", question, pack: [loose], retrieved: [loose, stored],
    verb: "move", object: "closure motion", action: "move a closure motion", cite: ["SO 137", "SO 9115"],
  });
  assert.deepEqual(run.shown, ["SO 137"]);
});

test("a carried heading named only by an object circumstance does not displace an admitted text match", () => {
  const question = "May visitors observe a committee examining petitions?";
  const admitted = {
    sectionId: "constructed-admitted",
    citationLabel: "SO 9120",
    heading: "Visitors at committee sittings",
    sectionContent: "Visitors may remain while a committee sits, unless the sitting is closed.",
  };
  const circumstance = {
    sectionId: "constructed-circumstance",
    citationLabel: "9121/1",
    heading: "Examining petitions",
    sectionContent: "Remarks on petitions should be brief.",
  };
  const asked = {
    sectionId: "constructed-asked",
    citationLabel: "SO 9122",
    heading: "Observe a committee",
    sectionContent: "A committee may be observed.",
  };
  assert.equal(headingOnlyInObjectCircumstance(question, circumstance.heading, circumstance), true);
  assert.equal(headingOnlyInObjectCircumstance(question, asked.heading, asked), false);
  assert.equal(admittedUnitAttestsAskedAct(admitted, question), true);
  assert.equal(admittedUnitAttestsAskedAct({ sectionContent: "" }, question), false);
  assert.equal(admittedUnitAttestsAskedAct(circumstance, question), false);
  const carried = new Set([circumstance.sectionId]);
  const named = (unit: { heading?: string | null }) => questionNamesHeading(question, unit.heading);
  assert.deepEqual([...retainedAdmittedUnits([admitted, circumstance], carried, question, named)], [admitted.sectionId]);
  const topic = "What is the rule on examining petitions?";
  assert.equal(headingOnlyInObjectCircumstance(topic, circumstance.heading, circumstance), false);
  const askedQuestion = "May visitors observe a committee?";
  assert.equal(headingOnlyInObjectCircumstance(askedQuestion, asked.heading, asked), false);
  assert.equal(retainedAdmittedUnits([admitted, asked], new Set([asked.sectionId]), askedQuestion, (unit) => questionNamesHeading(askedQuestion, unit.heading)).size, 0);
});

test("an admitted unit kept against an object circumstance leads the handed pack", () => {
  const question = "May visitors observe a committee examining petitions?";
  const admitted = {
    sectionId: "constructed-admitted",
    citationLabel: "SO 9120",
    heading: "Visitors at committee sittings",
    sectionContent: "Visitors may remain while a committee sits, unless the sitting is closed.",
  };
  const circumstance = {
    sectionId: "constructed-circumstance",
    citationLabel: "9121/1",
    heading: "Examining petitions",
    sectionContent: "Remarks on petitions should be brief.",
  };
  const sibling = {
    sectionId: "constructed-sibling",
    citationLabel: "9121/2",
    heading: "Examining petitions",
    sectionContent: "Further remarks on petitions are limited.",
  };
  const units = [admitted, circumstance, sibling];
  const carried = new Set([circumstance.sectionId, sibling.sectionId]);
  const retained = retainedAdmittedUnits(units, carried, question, (unit) => questionNamesHeading(question, unit.heading));
  const handed = handSlateAuthorities({
    units,
    preference: [circumstance.sectionId, sibling.sectionId, admitted.sectionId],
    carried,
    retained,
    question,
    governs: (unit) => questionNamesHeading(question, unit.heading),
    qualifies: () => false,
    stored: () => false,
  });
  assert.deepEqual(handed.map((unit) => unit.citationLabel), ["SO 9120", "9121/1"]);
});

test("with the slate on, an admitted text match stays beside a carried object-circumstance heading", async () => {
  const question = "May the House note the marker recording minutes?";
  const admitted = { ...row("constructed-admitted-route", "SO 9123", ATTEST), heading: "House business" };
  const circumstance = { ...row("constructed-circumstance-route", "SO 9124", OTHER), heading: "Recording minutes" };
  for (const recovery of ["1", "off"] as const) {
    const run = await runRoute({
      slate: "1", recovery, question, pack: [admitted], retrieved: [admitted, circumstance],
      verb: "", object: "", action: "", cite: ["SO 9123", "SO 9124"],
    });
    assert.equal(run.shown.includes("SO 9123"), true, recovery);
  }
  const asked = "May the House note the marker?";
  const named = { ...row("constructed-named-route", "SO 9125", OTHER), heading: "Note the marker" };
  const loose = { ...row("constructed-loose-route", "SO 9126", ATTEST), heading: "House record" };
  for (const recovery of ["1", "off"] as const) {
    const run = await runRoute({
      slate: "1", recovery, question: asked, pack: [loose], retrieved: [loose, named],
      verb: "", object: "", action: "", cite: ["SO 9125", "SO 9126"],
    });
    assert.equal(run.shown.includes("SO 9126"), false, recovery);
  }
});

test("a discovered unit that meets the gate is carried before an unconfirmed grantee-scope mark", () => {
  const units = ["p", "q", "r", "s"].map((id, index) => row(id, "SO 940" + index, ATTEST));
  const [first, second, gate, attested] = units;
  const carried = carryRetrievalSlate({
    admittedIds: new Set(),
    slate: [first, second, gate, attested],
    granteeScope: [first, second],
    confirmed: (unit) => unit.sectionId === "r" || unit.sectionId === "s",
    attested: (unit) => unit.sectionId === "s",
  });
  assert.equal(RETRIEVAL_SLATE_BOUND, 2);
  assert.deepEqual(carried.map((unit) => unit.sectionId), ["s", "r"]);
  const marked = carryRetrievalSlate({
    admittedIds: new Set(),
    slate: [first, second, gate],
    granteeScope: [gate, first],
    confirmed: (unit) => unit.sectionId === "r",
  });
  assert.deepEqual(marked.map((unit) => unit.sectionId), ["r", "p"]);
});

test("the slate gate is the unit's own heading or attestation of the asked act", () => {
  assert.equal(slateMeetsGate({ headingNamed: true, actAttested: false }), true);
  assert.equal(slateMeetsGate({ headingNamed: false, actAttested: true }), true);
  assert.equal(slateMeetsGate({ headingNamed: false, actAttested: false }), false);
  assert.equal(legacyChoiceStays({ actIdentified: false, meetsGate: false, retained: false }), false);
  assert.equal(legacyChoiceStays({ actIdentified: false, meetsGate: true, retained: false }), true);
  assert.equal(legacyChoiceStays({ actIdentified: false, meetsGate: false, retained: true }), true);
  assert.equal(legacyChoiceStays({ actIdentified: true, meetsGate: false, retained: false }), false);
  assert.equal(legacyChoiceStays({ actIdentified: true, meetsGate: true, retained: false }), true);
  assert.equal(legacyChoiceStays({ actIdentified: true, meetsGate: false, retained: true }), true);
});

test("a conferring carried unit that does not meet the gate is not appended", async () => {
  const conferring = { ...row("sec-confer", "SO 9410", "A member may note the constructed slate marker."), heading: "House record" };
  const named = { ...row("sec-named-gate", "SO 9411", OTHER), heading: "constructed slate marker" };
  for (const recovery of ["1", "off"] as const) {
    const alone = await runRoute({
      slate: "1", recovery, question: MARKER, pack: [], retrieved: [conferring],
      verb: "", object: "", action: "", cite: ["SO 9410"],
    });
    assert.deepEqual(alone.shown, [], recovery);
    const beside = await runRoute({
      slate: "1", recovery, question: MARKER, pack: [], retrieved: [conferring, named],
      silent: [{ sectionId: conferring.sectionId, citationLabel: conferring.citationLabel, documentCorpus: conferring.documentCorpus, reason: "grantee-scope" }],
      verb: "", object: "", action: "", cite: ["SO 9410", "SO 9411"],
    });
    assert.equal(beside.shown.includes("SO 9410"), false, recovery);
    assert.equal(beside.shown.includes("SO 9411"), true, recovery);
  }
});

test("a grantee-scope unit that meets the gate is carried and handed", async () => {
  const named = { ...row("sec-grantee-gate", "SO 9420", ATTEST), heading: "constructed slate marker" };
  const other = { ...row("sec-grantee-other", "SO 9421", OTHER), heading: "House record" };
  for (const recovery of ["1", "off"] as const) {
    const run = await runRoute({
      slate: "1", recovery, question: MARKER, pack: [], retrieved: [other, named],
      silent: [
        { sectionId: other.sectionId, citationLabel: other.citationLabel, documentCorpus: other.documentCorpus, reason: "grantee-scope" },
        { sectionId: named.sectionId, citationLabel: named.citationLabel, documentCorpus: named.documentCorpus, reason: "grantee-scope" },
      ],
      verb: "", object: "", action: "", cite: ["SO 9420", "SO 9421"],
    });
    assert.deepEqual(run.shown, ["SO 9420"], recovery);
  }
});

test("a legacy choice with no identified act is not handed unless it meets the gate", async () => {
  const loose = { ...row("sec-legacy-loose", "SO 9430", ATTEST), heading: "House record" };
  const named = { ...row("sec-legacy-named", "SO 9431", ATTEST), heading: "constructed slate marker" };
  for (const recovery of ["1", "off"] as const) {
    const dropped = await runRoute({
      slate: "1", recovery, intent: "admissibility", question: MARKER, pack: [loose], retrieved: [loose],
      verb: "", object: "", action: "", cite: ["SO 9430"],
    });
    assert.equal(dropped.shown.includes("SO 9430"), false, recovery);
    const kept = await runRoute({
      slate: "1", recovery, intent: "admissibility", question: MARKER, pack: [named], retrieved: [named],
      verb: "", object: "", action: "", cite: ["SO 9431"],
    });
    assert.deepEqual(kept.shown, ["SO 9431"], recovery);
  }
});

test("the hand does not drop a gate-meeting unit when no other gate-meeting unit remains", () => {
  const loose = { sectionId: "loose", citationLabel: "SO 9440", heading: "House record", documentCorpus: "standing_orders" };
  const gate = { sectionId: "gate", citationLabel: "SO 9441", heading: "constructed slate marker", documentCorpus: "standing_orders" };
  const handed = handSlateAuthorities({
    units: [loose, gate],
    preference: ["loose", "gate"],
    governs: (unit) => unit.sectionId === "loose",
    qualifies: () => false,
    stored: () => false,
    carried: new Set(["gate"]),
    gate: (unit) => unit.sectionId === "gate",
  });
  assert.equal(handed[0]?.citationLabel, "SO 9441");
  const neighbour = { sectionId: "near", citationLabel: "SO 9442", heading: "constructed slate marker", documentCorpus: "standing_orders" };
  const omitted = handSlateAuthorities({
    units: [gate, neighbour],
    preference: ["gate", "near"],
    governs: () => true,
    qualifies: () => false,
    stored: () => false,
    carried: new Set(["near"]),
    gate: () => true,
  });
  assert.deepEqual(omitted.map((unit) => unit.citationLabel), ["SO 9441"]);
});

test("a relative clause opened by that or which after the object is an object circumstance", () => {
  const admitted = {
    sectionId: "constructed-rel-admitted",
    citationLabel: "SO 9450",
    heading: "House business",
    sectionContent: ATTEST,
  };
  for (const question of ["May the House note the marker that records minutes?", "May the House note the marker which records minutes?"]) {
    const circumstance = { sectionId: "constructed-rel-carried", citationLabel: "9451/1", heading: "Records minutes", sectionContent: OTHER };
    assert.equal(headingOnlyInObjectCircumstance(question, circumstance.heading, circumstance), true, question);
    assert.equal(admittedUnitAttestsAskedAct(admitted, question), true, question);
    const retained = retainedAdmittedUnits([admitted, circumstance], new Set([circumstance.sectionId]), question, (unit) => questionNamesHeading(question, unit.heading));
    assert.deepEqual([...retained], [admitted.sectionId], question);
  }
  const determiner = "May the House note the marker that day?";
  assert.equal(headingOnlyInObjectCircumstance(determiner, "Day", { sectionId: "d", citationLabel: "SO 9452" }), false);
  const complement = "May the House tell the Speaker that the clerk records minutes?";
  assert.equal(headingOnlyInObjectCircumstance(complement, "Clerk records minutes", { sectionId: "c", citationLabel: "SO 9453" }), false);
  const whichDeterminer = "May the House note which marker records minutes?";
  assert.equal(headingOnlyInObjectCircumstance(whichDeterminer, "Records minutes", { sectionId: "w", citationLabel: "SO 9454" }), false);
});

test("with the slate on, an admitted text match stays beside a that or which object circumstance", async () => {
  const admitted = { ...row("constructed-rel-route-admitted", "SO 9460", ATTEST), heading: "House business" };
  const circumstance = { ...row("constructed-rel-route-carried", "SO 9461", OTHER), heading: "Records minutes" };
  for (const question of ["May the House note the marker that records minutes?", "May the House note the marker which records minutes?"]) {
    for (const recovery of ["1", "off"] as const) {
      const run = await runRoute({
        slate: "1", recovery, question, pack: [admitted], retrieved: [admitted, circumstance],
        verb: "", object: "", action: "", cite: ["SO 9460", "SO 9461"],
      });
      assert.equal(run.shown.includes("SO 9460"), true, question + " " + recovery);
    }
  }
});

test("a later grantee-scope unit does not go ahead of an earlier discovery-slate unit with the same evidence", () => {
  const units = ["e1", "e2", "e3", "e4"].map((id, index) => row(id, "SO 960" + index, ATTEST));
  const [early, later, marked, outside] = units;
  const carried = carryRetrievalSlate({
    admittedIds: new Set(),
    slate: [early, later, marked],
    granteeScope: [marked, outside],
    confirmed: () => true,
    attested: () => true,
  });
  assert.equal(RETRIEVAL_SLATE_BOUND, 2);
  assert.deepEqual(carried.map((unit) => unit.sectionId), ["e1", "e2"]);
  const stronger = carryRetrievalSlate({
    admittedIds: new Set(),
    slate: [early, later, marked],
    granteeScope: [marked],
    confirmed: () => true,
    attested: (unit) => unit.sectionId === "e3",
  });
  assert.deepEqual(stronger.map((unit) => unit.sectionId), ["e3", "e1"]);
  const granteeFirst = carryRetrievalSlate({
    admittedIds: new Set(),
    slate: [marked, early],
    granteeScope: [marked],
    confirmed: () => true,
    attested: () => true,
  });
  assert.deepEqual(granteeFirst.map((unit) => unit.sectionId), ["e3", "e1"]);
});

test("an identified act does not keep a legacy choice that fails the gate", async () => {
  assert.equal(legacyChoiceStays({ actIdentified: true, meetsGate: false, retained: false }), false);
  const loose = { ...row("sec-legacy-act-loose", "SO 9610", ATTEST), heading: "House record" };
  const named = { ...row("sec-legacy-act-named", "SO 9611", ATTEST), heading: "constructed slate marker" };
  for (const recovery of ["1", "off"] as const) {
    const dropped = await runRoute({
      slate: "1", recovery, intent: "admissibility", question: MARKER, pack: [loose], retrieved: [loose],
      verb: "note", object: "marker", action: "note the marker", cite: ["SO 9610"],
    });
    assert.equal(dropped.shown.includes("SO 9610"), false, recovery);
    const kept = await runRoute({
      slate: "1", recovery, intent: "admissibility", question: MARKER, pack: [named], retrieved: [named],
      verb: "note", object: "marker", action: "note the marker", cite: ["SO 9611"],
    });
    assert.deepEqual(kept.shown, ["SO 9611"], recovery);
  }
});

test("the hand keeps a legacy choice only when it meets the gate or is retained", () => {
  const loose = { sectionId: "loose-hand", citationLabel: "SO 9620", heading: "House record", documentCorpus: "standing_orders" };
  const gate = { sectionId: "gate-hand", citationLabel: "SO 9625", heading: "constructed slate marker", documentCorpus: "standing_orders" };
  const retained = { sectionId: "kept-hand", citationLabel: "SO 9630", heading: "House business", documentCorpus: "standing_orders" };
  const handed = handSlateAuthorities({
    units: [gate, loose, retained],
    preference: ["gate-hand", "loose-hand", "kept-hand"],
    governs: (unit) => unit.sectionId === "gate-hand",
    qualifies: () => false,
    stored: () => false,
    carried: new Set(["gate-hand"]),
    retained: new Set(["kept-hand"]),
    gate: (unit) => unit.sectionId === "gate-hand" || unit.sectionId === "kept-hand",
  });
  assert.deepEqual(handed.map((unit) => unit.citationLabel), ["SO 9625", "SO 9630"]);
  const none = handSlateAuthorities({
    units: [loose],
    preference: ["loose-hand"],
    governs: () => false,
    qualifies: () => false,
    stored: () => false,
    carried: new Set(),
    gate: () => false,
  });
  assert.deepEqual(none, []);
});

test("a decision that only mentions another act's pair does not attest", () => {
  const saved = process.env.OPEN_ORDER_DEPENDENCY_PARSER;
  process.env.OPEN_ORDER_DEPENDENCY_PARSER = "false";
  try {
    const question = "May a permitted person make an image of proceedings?";
    const own = {
      sectionId: "constructed-own-image",
      citationLabel: "SO 9640",
      heading: "House record",
      operativeProvisions: [{ act_id: "pa-622", deontic: "may", decides: "may make images of proceedings" }],
    };
    const other = {
      sectionId: "constructed-other-image",
      citationLabel: "SO 9641",
      heading: "House record",
      operativeProvisions: [{ act_id: "pa-623", deontic: "may", decides: "may revoke permission to make images of proceedings" }],
    };
    const headingOnly = {
      sectionId: "constructed-heading-image",
      citationLabel: "SO 9642",
      heading: "Make image",
      operativeProvisions: [{ act_id: "pa-623", deontic: "may", decides: "permission may be revoked" }],
    };
    assert.equal(unitStoresAskedAct(own, question), true);
    assert.equal(unitStoresAskedAct(other, question), false);
    assert.equal(unitStoresAskedAct(headingOnly, question), false);
  } finally {
    if (saved === undefined) delete process.env.OPEN_ORDER_DEPENDENCY_PARSER;
    else process.env.OPEN_ORDER_DEPENDENCY_PARSER = saved;
  }
});

test("a comma-separated relative opened by that or which is an object circumstance", () => {
  const admitted = {
    sectionId: "constructed-comma-admitted",
    citationLabel: "SO 9650",
    heading: "House business",
    sectionContent: ATTEST,
  };
  for (const question of ["May the House note the marker, that records minutes?", "May the House note the marker, which records minutes?"]) {
    const circumstance = { sectionId: "constructed-comma-carried", citationLabel: "9651/1", heading: "Records minutes", sectionContent: OTHER };
    assert.equal(headingOnlyInObjectCircumstance(question, circumstance.heading, circumstance), true, question);
    assert.equal(admittedUnitAttestsAskedAct(admitted, question), true, question);
    const retained = retainedAdmittedUnits([admitted, circumstance], new Set([circumstance.sectionId]), question, (unit) => questionNamesHeading(question, unit.heading));
    assert.deepEqual([...retained], [admitted.sectionId], question);
  }
  const determiner = "May the House note the marker, that day?";
  assert.equal(headingOnlyInObjectCircumstance(determiner, "Day", { sectionId: "cd", citationLabel: "SO 9652" }), false);
  const complement = "May the House tell the Speaker, that the clerk records minutes?";
  assert.equal(headingOnlyInObjectCircumstance(complement, "Clerk records minutes", { sectionId: "cc", citationLabel: "SO 9653" }), false);
});

test("a dependency tree that buries the stored predicate still records the stored act", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "slate-parser-"));
  const parser = path.join(dir, "parser.py");
  const question = "May the member of a committee move a closure motion?";
  const words = ["May", "the", "member", "of", "a", "committee", "move", "a", "closure", "motion", "?"];
  const lemmas = ["may", "the", "member", "of", "a", "committee", "move", "a", "closure", "motion", "?"];
  const tokens = words.map((text, i) => ({
    i,
    text,
    lemma: lemmas[i],
    pos: i === 0 ? "AUX" : i === 10 ? "PUNCT" : i === 1 || i === 4 || i === 7 ? "DET" : i === 3 ? "ADP" : "NOUN",
    tag: i === 0 ? "MD" : "NN",
    dep: i === 0 ? "ROOT" : i === 10 ? "punct" : i === 2 ? "nsubj" : i === 3 ? "prep" : "compound",
    head: i === 0 ? 0 : i === 2 ? 0 : i === 3 ? 2 : i === 9 ? 3 : 9,
    morph: "",
  }));
  fs.writeFileSync(parser, "#!/usr/bin/env python3\nimport sys\nsys.stdin.read()\nsys.stdout.write(" + JSON.stringify(JSON.stringify({ tokens })) + ")\n");
  fs.chmodSync(parser, 0o755);
  const saved = process.env.OPEN_ORDER_DEPENDENCY_PARSER;
  try {
    process.env.OPEN_ORDER_DEPENDENCY_PARSER = parser;
    const parsed = askedTokens(question);
    assert.ok(parsed);
    assert.equal(parsed!.some((token) => token.pos === "VERB"), false);
    const stored = {
      sectionId: "constructed-buried",
      citationLabel: "SO 9660",
      heading: "House record",
      operativeProvisions: [{ act_id: "pa-06", deontic: "may", decides: "may end the debate" }],
    };
    const unrelated = {
      sectionId: "constructed-buried-other",
      citationLabel: "SO 9661",
      heading: "House record",
      operativeProvisions: [{ act_id: "pa-40", deontic: "must", decides: "must use the required words" }],
    };
    assert.equal(unitStoresAskedAct(stored, question), true);
    assert.equal(unitStoresAskedAct(unrelated, question), false);
  } finally {
    if (saved === undefined) delete process.env.OPEN_ORDER_DEPENDENCY_PARSER;
    else process.env.OPEN_ORDER_DEPENDENCY_PARSER = saved;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a stored circumstance act still attests when another act is identified", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "slate-circumstance-"));
  const parser = path.join(dir, "parser.py");
  const question = "Can visitors of the public attend a select committee while they are hearing evidence?";
  const spec: Array<[string, string, string, string, number]> = [
    ["Can", "can", "AUX", "aux", 5],
    ["visitors", "visitor", "NOUN", "nsubj", 5],
    ["of", "of", "ADP", "prep", 1],
    ["the", "the", "DET", "det", 4],
    ["public", "public", "NOUN", "pobj", 2],
    ["attend", "attend", "VERB", "ROOT", 5],
    ["a", "a", "DET", "det", 8],
    ["select", "select", "ADJ", "amod", 8],
    ["committee", "committee", "NOUN", "dobj", 5],
    ["while", "while", "SCONJ", "mark", 12],
    ["they", "they", "PRON", "nsubj", 12],
    ["are", "be", "AUX", "aux", 12],
    ["hearing", "hear", "VERB", "advcl", 5],
    ["evidence", "evidence", "NOUN", "dobj", 12],
    ["?", "?", "PUNCT", "punct", 5],
  ];
  const tokens = spec.map(([text, lemma, pos, dep, head], i) => ({ i, text, lemma, pos, tag: pos, dep, head, morph: "" }));
  fs.writeFileSync(parser, "#!/usr/bin/env python3\nimport sys\nsys.stdin.read()\nsys.stdout.write(" + JSON.stringify(JSON.stringify({ tokens })) + ")\n");
  fs.chmodSync(parser, 0o755);
  const savedParser = process.env.OPEN_ORDER_DEPENDENCY_PARSER;
  const savedRecovery = process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
  try {
    process.env.OPEN_ORDER_DEPENDENCY_PARSER = parser;
    process.env.OPEN_ORDER_AUTHORITY_RECOVERY = "1";
    const qualified = {
      sectionId: "constructed-qualified-circumstance",
      citationLabel: "SO 9750",
      heading: "Open sittings",
      operativeProvisions: [{ act_id: "pa-453", deontic: "is", decides: "The proceedings of a committee during the hearing of evidence are open to the public" }],
    };
    const other = {
      sectionId: "constructed-other-circumstance",
      citationLabel: "SO 9751",
      heading: "House record",
      operativeProvisions: [{ act_id: "pa-04", deontic: "may", decides: "may be moved without notice only if more than half of all members of the House are present" }],
    };
    assert.equal(unitStoresAskedAct(qualified, question), true);
    assert.equal(unitStoresAskedAct(other, question), false);
  } finally {
    if (savedParser === undefined) delete process.env.OPEN_ORDER_DEPENDENCY_PARSER;
    else process.env.OPEN_ORDER_DEPENDENCY_PARSER = savedParser;
    if (savedRecovery === undefined) delete process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
    else process.env.OPEN_ORDER_AUTHORITY_RECOVERY = savedRecovery;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a complement clause of the unit's own stored predicate attests when another act is identified", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { structuredAskedActs } = await import("../lib/ai/structured-authority");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "slate-complement-"));
  const parser = path.join(dir, "parser.py");
  const question = "If a member proposes to close the debate, can the Speaker refuse?";
  const spec: Array<[string, string, string, string, string, number]> = [
    ["If", "if", "SCONJ", "IN", "mark", 3],
    ["a", "a", "DET", "DT", "det", 2],
    ["member", "member", "NOUN", "NN", "nsubj", 3],
    ["proposes", "propose", "VERB", "VBZ", "advcl", 12],
    ["to", "to", "PART", "TO", "aux", 5],
    ["close", "close", "VERB", "VB", "xcomp", 3],
    ["the", "the", "DET", "DT", "det", 7],
    ["debate", "debate", "NOUN", "NN", "dobj", 5],
    [",", ",", "PUNCT", ",", "punct", 12],
    ["can", "can", "AUX", "MD", "aux", 12],
    ["the", "the", "DET", "DT", "det", 11],
    ["Speaker", "Speaker", "PROPN", "NNP", "nsubj", 12],
    ["refuse", "refuse", "VERB", "VB", "ROOT", 12],
    ["?", "?", "PUNCT", ".", "punct", 12],
  ];
  const tokens = spec.map(([text, lemma, pos, tag, dep, head], i) => ({ i, text, lemma, pos, tag, dep, head, morph: "" }));
  fs.writeFileSync(parser, "#!/usr/bin/env python3\nimport sys\nsys.stdin.read()\nsys.stdout.write(" + JSON.stringify(JSON.stringify({ tokens })) + ")\n");
  fs.chmodSync(parser, 0o755);
  const savedParser = process.env.OPEN_ORDER_DEPENDENCY_PARSER;
  const savedRecovery = process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
  try {
    process.env.OPEN_ORDER_DEPENDENCY_PARSER = parser;
    process.env.OPEN_ORDER_AUTHORITY_RECOVERY = "1";
    const identified = structuredAskedActs(question);
    assert.ok(identified.length > 0);
    assert.equal(identified.includes("pa-06"), false);
    const complement = {
      sectionId: "constructed-own-complement",
      citationLabel: "SO 9760",
      heading: "House business",
      operativeProvisions: [{ act_id: "pa-06", deontic: "may", decides: "may move “That the debate now close”" }],
    };
    const ownPredicate = {
      sectionId: "constructed-own-predicate",
      citationLabel: "SO 9766",
      heading: "House business",
      operativeProvisions: [{ act_id: "pa-320", deontic: "may", decides: "may close the debate" }],
    };
    const later = {
      sectionId: "constructed-later-mention",
      citationLabel: "SO 9761",
      heading: "House business",
      operativeProvisions: [{ act_id: "pa-40", deontic: "must", decides: "must take the oath before the Speaker closes the debate" }],
    };
    const headingOnly = {
      sectionId: "constructed-heading-complement",
      citationLabel: "SO 9762",
      heading: "Close the debate",
      operativeProvisions: [{ act_id: "pa-40", deontic: "must", decides: "must take the oath" }],
    };
    const emptyTerms = {
      sectionId: "constructed-empty-terms",
      citationLabel: "SO 9765",
      heading: "House business",
      operativeProvisions: [{ act_id: "pa-constructed-none", deontic: "may", decides: "may close the debate" }],
    };
    assert.equal(identified.includes("pa-320"), false);
    assert.equal(unitStoresAskedAct(complement, question), true);
    assert.equal(unitStoresAskedAct(ownPredicate, question), true);
    assert.equal(unitStoresAskedAct(later, question), false);
    assert.equal(unitStoresAskedAct(headingOnly, question), false);
    assert.equal(unitStoresAskedAct(emptyTerms, question), false);
  } finally {
    if (savedParser === undefined) delete process.env.OPEN_ORDER_DEPENDENCY_PARSER;
    else process.env.OPEN_ORDER_DEPENDENCY_PARSER = savedParser;
    if (savedRecovery === undefined) delete process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
    else process.env.OPEN_ORDER_AUTHORITY_RECOVERY = savedRecovery;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a heading split across separate phrases does not identify the asked unit", () => {
  const question = "May the Registrar table the annual summary?";
  assert.equal(questionNamesHeading(question, "Registrar table"), false);
  assert.equal(questionNamesHeading("What is the rule on annual summary?", "Annual summary"), true);
});

test("a heading only inside an adjunct or circumstance does not identify the asked unit", () => {
  assert.equal(questionNamesHeading("Before the annual summary, may the Registrar adjourn the sitting?", "Annual summary"), false);
  assert.equal(questionNamesHeading("May the Registrar adjourn the sitting while the annual summary is read?", "Annual summary"), false);
  assert.equal(questionNamesHeading("May the Registrar adjourn the sitting that follows the annual summary?", "Annual summary"), false);
  assert.equal(questionNamesHeading("What is the rule on annual summary?", "Annual summary"), true);
});

test("a longer heading yields when the asking predicate is a different act the unit does not store", () => {
  const other = {
    sectionId: "constructed-longer-other",
    citationLabel: "SO 9801",
    operativeProvisions: [{ act_id: "pa-01", deontic: "may", decides: "may adjourn the sitting" }],
  };
  const own = {
    sectionId: "constructed-longer-own",
    citationLabel: "SO 9802",
    operativeProvisions: [{ act_id: "pa-73", deontic: "may", decides: "may present a petition" }],
  };
  const question = "Can a member present the petition register?";
  assert.equal(questionNamesHeading(question, "Petition register", [], other), false);
  assert.equal(questionNamesHeading(question, "Petition register", [], own), true);
});

test("a stored term whose words are only in order across separate phrases does not attest", () => {
  const saved = process.env.OPEN_ORDER_DEPENDENCY_PARSER;
  process.env.OPEN_ORDER_DEPENDENCY_PARSER = "false";
  try {
    const unit = {
      sectionId: "constructed-split-term",
      citationLabel: "SO 9803",
      heading: "House business",
      operativeProvisions: [{ act_id: "pa-01", deontic: "may", decides: "may adjourn the sitting" }],
    };
    assert.equal(unitStoresAskedAct(unit, "May the Registrar adjourn, and then the sitting resume?"), false);
    assert.equal(unitStoresAskedAct(unit, "May the Registrar adjourn the sitting?"), true);
  } finally {
    if (saved === undefined) delete process.env.OPEN_ORDER_DEPENDENCY_PARSER;
    else process.env.OPEN_ORDER_DEPENDENCY_PARSER = saved;
  }
});

test("a stored term does not attest when the unit's own stored predicate names a different act", () => {
  const saved = process.env.OPEN_ORDER_DEPENDENCY_PARSER;
  process.env.OPEN_ORDER_DEPENDENCY_PARSER = "false";
  try {
    const different = {
      sectionId: "constructed-different-predicate",
      citationLabel: "SO 9804",
      heading: "House business",
      operativeProvisions: [{ act_id: "pa-01", deontic: "may", decides: "may present a petition" }],
    };
    const same = {
      sectionId: "constructed-same-predicate",
      citationLabel: "SO 9805",
      heading: "House business",
      operativeProvisions: [{ act_id: "pa-01", deontic: "may", decides: "may adjourn the sitting" }],
    };
    const question = "May the Registrar adjourn the sitting?";
    assert.equal(unitStoresAskedAct(different, question), false);
    assert.equal(unitStoresAskedAct(same, question), true);
  } finally {
    if (saved === undefined) delete process.env.OPEN_ORDER_DEPENDENCY_PARSER;
    else process.env.OPEN_ORDER_DEPENDENCY_PARSER = saved;
  }
});

test("an empty inventory is not evidence of the stored act", () => {
  const saved = process.env.OPEN_ORDER_DEPENDENCY_PARSER;
  process.env.OPEN_ORDER_DEPENDENCY_PARSER = "false";
  try {
    const empty = {
      sectionId: "constructed-empty-inventory",
      citationLabel: "SO 9806",
      heading: "House business",
      operativeProvisions: [{ act_id: "pa-constructed-empty", deontic: "may", decides: "may adjourn the sitting" }],
    };
    const stored = {
      sectionId: "constructed-filled-inventory",
      citationLabel: "SO 9807",
      heading: "House business",
      operativeProvisions: [{ act_id: "pa-01", deontic: "may", decides: "may adjourn the sitting" }],
    };
    const question = "May the Registrar adjourn the sitting?";
    assert.equal(unitStoresAskedAct(empty, question), false);
    assert.equal(unitStoresAskedAct(stored, question), true);
  } finally {
    if (saved === undefined) delete process.env.OPEN_ORDER_DEPENDENCY_PARSER;
    else process.env.OPEN_ORDER_DEPENDENCY_PARSER = saved;
  }
});

test("a neighbouring stored mark that fails the stored-act reading does not omit a heading-identified unit", () => {
  const saved = process.env.OPEN_ORDER_DEPENDENCY_PARSER;
  process.env.OPEN_ORDER_DEPENDENCY_PARSER = "false";
  try {
    const question = "What is the rule on annual summary?";
    const asked = {
      sectionId: "constructed-asked-summary",
      citationLabel: "SO 9810",
      heading: "Annual summary",
      sectionContent: "The annual summary is tabled each year.",
    };
    const neighbour = {
      sectionId: "constructed-neighbour-mark",
      citationLabel: "SO 9811",
      heading: "House business",
      sectionContent: "Other business of the House.",
      operativeProvisions: [{ act_id: "pa-01", deontic: "may", decides: "may adjourn the sitting" }],
    };
    assert.equal(questionNamesHeading(question, asked.heading, [], asked), true);
    assert.equal(unitStoresAskedAct(neighbour, question), false);
    const handed = handSlateAuthorities({
      units: [neighbour, asked],
      preference: [neighbour.sectionId, asked.sectionId],
      slate: [neighbour],
      carried: new Set([asked.sectionId, neighbour.sectionId]),
      question,
      governs: () => true,
      qualifies: () => false,
      stored: (unit) => unit.sectionId === neighbour.sectionId,
    });
    assert.equal(handed.some((unit) => unit.sectionId === asked.sectionId), true);
  } finally {
    if (saved === undefined) delete process.env.OPEN_ORDER_DEPENDENCY_PARSER;
    else process.env.OPEN_ORDER_DEPENDENCY_PARSER = saved;
  }
});

const FRONTED = "Before the annual summary, may the Registrar adjourn the sitting?";
const YIELDING = "Can a member present the petition register?";
const SPLIT = "May the Registrar present the annual table?";

function legacyUnit(id: string, label: string, heading: string) {
  return { ...row(id, label, OTHER), heading };
}

function handUnit(id: string, label: string, heading: string, extra: Record<string, unknown> = {}) {
  return { sectionId: id, citationLabel: label, heading, documentCorpus: "standing_orders", ...extra };
}

test("the act-check filter keeps a legacy choice whose heading words are named together", async () => {
  const legacy = legacyUnit("sec-legacy-together", "SO 9901", "Annual summary");
  assert.equal(questionNamesHeading(FRONTED, legacy.heading, [], legacy), false);
  for (const recovery of ["1", "off"] as const) {
    const run = await runRoute({
      slate: "1", recovery, intent: "explain_rule", question: FRONTED, pack: [legacy], retrieved: [legacy],
      verb: "adjourn", object: "sitting", action: "adjourn the sitting", cite: ["SO 9901"],
    });
    assert.deepEqual(run.shown, ["SO 9901"], recovery);
  }
});

test("a legacy choice whose heading yields to the asking predicate is kept", async () => {
  const legacy = {
    ...legacyUnit("sec-legacy-yields", "SO 9911", "Annual summary"),
    operativeProvisions: [{ act_id: "pa-73", deontic: "may", decides: "may present a petition" }],
  };
  assert.equal(questionNamesHeading(FRONTED, legacy.heading, [], legacy), false);
  for (const recovery of ["1", "off"] as const) {
    const run = await runRoute({
      slate: "1", recovery, intent: "explain_rule", question: FRONTED, pack: [legacy], retrieved: [legacy],
      verb: "adjourn", object: "sitting", action: "adjourn the sitting", cite: ["SO 9911"],
    });
    assert.deepEqual(run.shown, ["SO 9911"], recovery);
  }
});

test("a legacy choice on a route that skips the act check is kept", async () => {
  const legacy = legacyUnit("sec-legacy-skip", "SO 9921", "Annual summary");
  for (const recovery of ["1", "off"] as const) {
    const run = await runRoute({
      slate: "1", recovery, intent: "admissibility", question: FRONTED, pack: [legacy], retrieved: [legacy],
      verb: "adjourn", object: "sitting", action: "adjourn the sitting", cite: ["SO 9921"],
    });
    assert.deepEqual(run.shown, ["SO 9921"], recovery);
  }
});

test("the no-primary open filter keeps a legacy choice whose heading words are named together", () => {
  const legacy = handUnit("legacy-open", "SO 9931", "Annual summary");
  const handed = handSlateAuthorities({
    units: [legacy],
    preference: [legacy.sectionId],
    governs: () => false,
    qualifies: () => false,
    stored: () => false,
    carried: new Set(),
    question: FRONTED,
    gate: () => false,
    legacy: new Set([legacy.sectionId]),
    legacyHeadings: [{ heading: legacy.heading, kept: false }],
    v12Gate: () => false,
  });
  assert.deepEqual(handed.map((unit) => unit.citationLabel), ["SO 9931"]);
  const yielding = handUnit("legacy-open-yields", "SO 9932", "Petition register", {
    operativeProvisions: [{ act_id: "pa-01", deontic: "may", decides: "may adjourn the sitting" }],
  });
  const kept = handSlateAuthorities({
    units: [yielding],
    preference: [yielding.sectionId],
    governs: () => false,
    qualifies: () => false,
    stored: () => false,
    carried: new Set(),
    question: YIELDING,
    gate: () => false,
    legacy: new Set([yielding.sectionId]),
    legacyHeadings: [{ heading: yielding.heading, kept: false }],
    v12Gate: () => false,
  });
  assert.deepEqual(kept.map((unit) => unit.citationLabel), ["SO 9932"]);
});

test("the later gate filter keeps a legacy choice whose heading words are named together", () => {
  const legacy = handUnit("legacy-stays", "SO 9941", "Annual summary");
  const handed = handSlateAuthorities({
    units: [legacy],
    preference: [legacy.sectionId],
    governs: (unit) => unit.sectionId === legacy.sectionId,
    qualifies: () => false,
    stored: () => false,
    carried: new Set(),
    question: FRONTED,
    gate: () => false,
    legacy: new Set([legacy.sectionId]),
    legacyHeadings: [{ heading: legacy.heading, kept: false }],
    v12Gate: () => false,
  });
  assert.deepEqual(handed.map((unit) => unit.citationLabel), ["SO 9941"]);
  const yielding = handUnit("legacy-stays-yields", "SO 9942", "Petition register", {
    operativeProvisions: [{ act_id: "pa-01", deontic: "may", decides: "may adjourn the sitting" }],
  });
  const kept = handSlateAuthorities({
    units: [yielding],
    preference: [yielding.sectionId],
    governs: (unit) => unit.sectionId === yielding.sectionId,
    qualifies: () => false,
    stored: () => false,
    carried: new Set(),
    question: YIELDING,
    gate: () => false,
    legacy: new Set([yielding.sectionId]),
    legacyHeadings: [{ heading: yielding.heading, kept: false }],
    v12Gate: () => false,
  });
  assert.deepEqual(kept.map((unit) => unit.citationLabel), ["SO 9942"]);
});

test("legacyChoiceStays keeps a legacy choice whose heading words are named together", async () => {
  assert.equal(legacyChoiceStays({ actIdentified: true, meetsGate: false, retained: false, legacyKeep: true }), true);
  assert.equal(legacyChoiceStays({ actIdentified: false, meetsGate: false, retained: false, legacyKeep: true }), true);
  assert.equal(legacyChoiceStays({ actIdentified: true, meetsGate: false, retained: false, legacyKeep: false }), false);
  const legacy = legacyUnit("sec-legacy-choice", "SO 9951", "Annual summary");
  const yielding = {
    ...legacyUnit("sec-legacy-choice-yields", "SO 9952", "Annual summary"),
    operativeProvisions: [{ act_id: "pa-73", deontic: "may", decides: "may present a petition" }],
  };
  for (const unit of [legacy, yielding]) {
    for (const recovery of ["1", "off"] as const) {
      const run = await runRoute({
        slate: "1", recovery, intent: "admissibility", question: FRONTED, pack: [unit], retrieved: [unit],
        verb: "adjourn", object: "sitting", action: "adjourn the sitting", cite: [unit.citationLabel],
      });
      assert.deepEqual(run.shown, [unit.citationLabel], unit.citationLabel + " " + recovery);
    }
  }
});

test("a legacy choice whose heading words are split stays dropped", async () => {
  const legacy = legacyUnit("sec-legacy-split", "SO 9961", "Registrar table");
  for (const recovery of ["1", "off"] as const) {
    const run = await runRoute({
      slate: "1", recovery, intent: "explain_rule", question: SPLIT, pack: [legacy], retrieved: [legacy],
      verb: "present", object: "table", action: "present the annual table", cite: ["SO 9961"],
    });
    assert.equal(run.shown.includes("SO 9961"), false, recovery);
  }
  const unit = handUnit("legacy-split", "SO 9962", "Registrar table");
  for (const governs of [false, true]) {
    const handed = handSlateAuthorities({
      units: [unit],
      preference: [unit.sectionId],
      governs: () => governs,
      qualifies: () => false,
      stored: () => false,
      carried: new Set(),
      question: SPLIT,
      gate: () => false,
      legacy: new Set([unit.sectionId]),
      legacyHeadings: [{ heading: unit.heading, kept: false }],
      v12Gate: () => false,
    });
    assert.deepEqual(handed, []);
  }
});

test("a carried unit whose heading words are named together is not kept", async () => {
  const carried = legacyUnit("sec-carried-together", "SO 9971", "Annual summary");
  assert.equal(questionNamesHeading(FRONTED, carried.heading, [], carried), false);
  for (const recovery of ["1", "off"] as const) {
    const run = await runRoute({
      slate: "1", recovery, intent: "explain_rule", question: FRONTED, pack: [], retrieved: [carried],
      verb: "adjourn", object: "sitting", action: "adjourn the sitting", cite: ["SO 9971"],
    });
    assert.equal(run.shown.includes("SO 9971"), false, recovery);
  }
  const unit = handUnit("carried-together", "SO 9972", "Annual summary");
  for (const governs of [false, true]) {
    const handed = handSlateAuthorities({
      units: [unit],
      preference: [unit.sectionId],
      governs: () => governs,
      qualifies: () => false,
      stored: () => false,
      carried: new Set([unit.sectionId]),
      question: FRONTED,
      gate: () => false,
      legacy: new Set([unit.sectionId]),
      legacyHeadings: [{ heading: unit.heading, kept: false }],
      v12Gate: () => false,
    });
    assert.deepEqual(handed, []);
  }
});

test("a legacy choice beside another unit that meets the v12 gate stays dropped", async () => {
  const legacy = legacyUnit("sec-legacy-beside-gate", "SO 9981", "Annual summary");
  const gate = { ...row("sec-beside-gate", "SO 9988", "The House may adjourn the sitting."), heading: "sitting" };
  assert.equal(questionNamesHeading(FRONTED, gate.heading, [], gate), true);
  for (const recovery of ["1", "off"] as const) {
    const run = await runRoute({
      slate: "1", recovery, intent: "explain_rule", question: FRONTED, pack: [legacy, gate], retrieved: [legacy, gate],
      verb: "adjourn", object: "sitting", action: "adjourn the sitting", cite: ["SO 9981", "SO 9988"],
    });
    assert.equal(run.shown.includes("SO 9981"), false, recovery);
    assert.equal(run.shown.includes("SO 9988"), true, recovery);
  }
  const unit = handUnit("legacy-beside", "SO 9982", "Annual summary");
  const other = handUnit("other-gate", "SO 9989", "sitting");
  for (const governs of [false, true]) {
    const handed = handSlateAuthorities({
      units: [unit, other],
      preference: [other.sectionId, unit.sectionId],
      governs: (item) => governs && item.sectionId === other.sectionId,
      qualifies: () => false,
      stored: () => false,
      carried: new Set(),
      question: FRONTED,
      gate: (item) => item.sectionId === other.sectionId,
      legacy: new Set([unit.sectionId, other.sectionId]),
      legacyHeadings: [{ heading: unit.heading, kept: false }, { heading: other.heading, kept: true }],
      v12Gate: (item) => item.sectionId === other.sectionId,
    });
    assert.deepEqual(handed.map((item) => item.citationLabel), ["SO 9989"]);
  }
  assert.equal(legacyChoiceStays({ meetsGate: false, retained: false, legacyKeep: false }), false);
});

test("the neighbour omissions still drop a legacy choice", () => {
  const legacy = handUnit("legacy-neighbour", "SO 9991", "Annual summary");
  const base = {
    carried: new Set<string>(),
    question: FRONTED,
    gate: () => false,
    legacy: new Set([legacy.sectionId]),
    legacyHeadings: [{ heading: legacy.heading, kept: false }],
    v12Gate: () => false,
  };
  // The final beside-and-not-qualifies clause.
  const plain = handUnit("plain-primary", "SO 9990", "House business");
  const finalBeside = handSlateAuthorities({
    ...base,
    units: [plain, legacy],
    preference: [plain.sectionId, legacy.sectionId],
    governs: (unit) => unit.sectionId === plain.sectionId,
    qualifies: () => false,
    stored: () => false,
  });
  assert.equal(finalBeside.some((unit) => unit.sectionId === legacy.sectionId), false);
  // The beside-primary clause: a carried heading-identified primary is strict.
  const strict = handUnit("strict-primary", "SO 9990", "House business");
  const besidePrimary = handSlateAuthorities({
    ...base,
    carried: new Set([strict.sectionId]),
    units: [strict, legacy],
    preference: [strict.sectionId, legacy.sectionId],
    governs: (unit) => unit.sectionId === strict.sectionId,
    qualifies: () => false,
    stored: () => false,
  });
  assert.equal(besidePrimary.some((unit) => unit.sectionId === legacy.sectionId), false);
  // headingOnlyNeighbour: a stored mark on a neighbouring slate unit.
  const far = handUnit("far-primary", "SO 9910", "House business");
  const mark = handUnit("stored-mark", "SO 9992", "House record", {
    operativeProvisions: [{ act_id: "pa-01", deontic: "may", decides: "may adjourn the sitting" }],
  });
  const headingOnly = handSlateAuthorities({
    ...base,
    units: [far, legacy],
    preference: [far.sectionId, legacy.sectionId],
    slate: [mark],
    governs: (unit) => unit.sectionId === far.sectionId,
    qualifies: () => false,
    stored: (unit) => unit.sectionId === mark.sectionId,
  });
  assert.equal(headingOnly.some((unit) => unit.sectionId === legacy.sectionId), false);
  // weakerStored: the legacy choice stores an act and is the weaker stored mark.
  const storedLegacy = handUnit("legacy-weaker", "Appendix A cl 3", "Annual summary", {
    operativeProvisions: [{ act_id: "pa-01", deontic: "may", decides: "may adjourn the sitting" }],
  });
  const stronger = handUnit("stronger-stored", "SO 9994", "House summary");
  assert.equal(unitStoresAskedAct(storedLegacy, FRONTED), true);
  const weaker = handSlateAuthorities({
    ...base,
    legacy: new Set([storedLegacy.sectionId]),
    units: [stronger, storedLegacy],
    preference: [stronger.sectionId, storedLegacy.sectionId],
    governs: (unit) => unit.sectionId === stronger.sectionId,
    qualifies: () => false,
    stored: (unit) => unit.sectionId === storedLegacy.sectionId,
  });
  assert.equal(weaker.some((unit) => unit.sectionId === storedLegacy.sectionId), false);
  // formerPrimary: a carried circumstance witness led, and a retained unit took its place.
  const circumstance = "May visitors observe a committee examining petitions?";
  const witness = handUnit("circumstance-witness", "SO 9995", "examining petitions");
  const lead = handUnit("retained-lead", "SO 9920", "House business");
  const besideFormer = handUnit("legacy-former", "SO 9996", "examining petitions");
  const former = handSlateAuthorities({
    ...base,
    question: circumstance,
    carried: new Set([witness.sectionId]),
    retained: new Set([lead.sectionId]),
    legacy: new Set([besideFormer.sectionId, lead.sectionId]),
    units: [witness, lead, besideFormer],
    preference: [witness.sectionId, lead.sectionId, besideFormer.sectionId],
    governs: (unit) => unit.sectionId === witness.sectionId,
    qualifies: () => false,
    stored: () => false,
    legacyHeadings: [],
  });
  assert.equal(former.some((unit) => unit.sectionId === besideFormer.sectionId), false);
});

test("a shorter legacy heading that a longer intended heading suppresses stays dropped", async () => {
  const question = "Before the annual summary register, may the Registrar adjourn the sitting?";
  const shorter = legacyUnit("sec-legacy-shorter", "SO 9891", "Annual summary");
  const longer = { ...row("sec-legacy-longer", "SO 9898", "The House may note the marker before the record is closed."), heading: "Annual summary register" };
  const unit = handUnit("legacy-shorter", "SO 9892", "Annual summary");
  const longUnit = handUnit("legacy-longer", "SO 9899", "Annual summary register");
  for (const governs of [false, true]) {
    const handed = handSlateAuthorities({
      units: [unit, longUnit],
      preference: [unit.sectionId, longUnit.sectionId],
      governs: (item) => governs && item.sectionId === unit.sectionId,
      qualifies: () => false,
      stored: () => false,
      carried: new Set(),
      question,
      gate: () => false,
      legacy: new Set([unit.sectionId]),
      legacyHeadings: [{ heading: unit.heading, kept: false }, { heading: longUnit.heading, kept: true }],
      v12Gate: () => false,
    });
    assert.equal(handed.some((item) => item.sectionId === unit.sectionId), false);
  }
  // On the route the longer heading is kept and is the intended one, so the shorter legacy heading stays dropped.
  const asked = "What is the rule on annual summary register?";
  assert.equal(questionNamesHeading(asked, longer.heading, [], longer), true);
  for (const recovery of ["1", "off"] as const) {
    const run = await runRoute({
      slate: "1", recovery, intent: "explain_rule", question: asked, pack: [shorter, longer], retrieved: [shorter, longer],
      verb: "note", object: "marker", action: "note the marker", cite: ["SO 9891", "SO 9898"],
    });
    assert.equal(run.shown.includes("SO 9891"), false, recovery);
    assert.equal(run.shown.includes("SO 9898"), true, recovery);
  }
});
