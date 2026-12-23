// Withhold-only route guards: a decision rule as the only ground, a debate occasion matched only as a word inside a
// longer phrase, and a pack or path that skipped a check. All units, labels and questions are SYNTHETIC (SO 95x, 96x).
// Search and models are not called: search returns the synthetic units, and the planner, adjudicator, recovery, drafter
// and validator replies are scripted, with the validator supporting every claim, so the route guards alone decide.
//
// Modes: rule (procedure, explain_rule); options (procedure, options); adjudicated (incident; the adjudicator nominates
// the unit as governing); recovery (the adjudicator nominates nothing, recovery nominates the unit as governing);
// qualification (the adjudicator nominates the unit as qualification only, recovery nominates nothing).
import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { selectV517ProductionAuthorities } from "../lib/procedural-reasoning";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResult } from "../lib/procedural-search";

if (!process.env.DATABASE_URL) process.env.DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";

function so(citationLabel: string, heading: string, sectionContent: string, path = ["SYNTHETIC chapter"]): ProceduralSearchResult {
  const sectionId = `sec-${citationLabel.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return {
    sectionId, sectionKey: sectionId, citationLabel, heading, path, pathText: path.join(" > "),
    documentSlug: "standing-orders", documentTitle: "Standing Orders", documentCorpus: "standing_orders",
    sourceUrl: null, sourceAnchor: null, rank: 0.9, sectionRank: 0.9, pathRank: 0, bodyRank: 0, chunkRank: null,
    clusterSupportCount: 1, sectionContent,
    matchSignals: { exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false, headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false },
  };
}
const bottom = (line: string) => ["Bottom line:", line, "", "Settlement: supported"].join("\n");

// Decision rules for a synthetic panel, and a neighbour unit for the same panel.
const SO_958 = so("SO 958", "Basis of decisions in synthetic panel",
  "(1) The synthetic panel reaches decisions on the basis of unanimity or, if this is not possible, near-unanimity.\nNear-unanimity means agreement on behalf of the overwhelming majority of members.\n(2) The Chair is the judge of whether unanimity is possible and whether near-unanimity has been reached.\n(3) Before determining that near-unanimity has been reached, the Chair must be satisfied that the proposed determination is fair to all parties.");
const SO_957 = so("SO 957", "Synthetic panel", "(1) The Chair convenes a synthetic panel.\n(2) The synthetic panel may meet, and make determinations, by electronic means.");
const SO_955 = so("SO 955", "Basis of decisions in synthetic review panel",
  "(1) The synthetic review panel reaches decisions on the basis of an overwhelming majority of members.\n(2) The Chair is the judge of whether an overwhelming majority has been reached.");
// Occasion shapes. The scoped exclusion is (3) in each; only the text naming the occasion differs.
const EXCLUSION = "(3) A proposed change to the main motion of the measure may touch on any synthetic subject and is not required to keep closely to the subject.";
const SO_969 = so("SO 969", "Synthetic Estimates policy statement",
  `(1) The Synthetic Estimates policy statement is presented before other synthetic orders.\n(2) A debate on the Synthetic Estimates policy statement is held, and any member may move a motion relevant to the report.\n${EXCLUSION}`);
const SO_966 = so("SO 966", "Synthetic Estimates debate",
  `(1) The synthetic report is presented before other synthetic orders.\n(2) Any member may move a motion relevant to the report.\n${EXCLUSION}`, ["SYNTHETIC chapter", "Synthetic Estimates debate"]);
const SO_965 = so("SO 965", "Synthetic report",
  `(1) The Synthetic Estimates are presented before other synthetic orders.\n(2) A debate is then held, and any member may move a motion relevant to the report.\n${EXCLUSION}`);
const SO_964 = so("SO 964", "Synthetic report",
  `(1) If the Synthetic Estimates debate is adjourned, the Chair fixes a later day.\n(2) Any member may move a motion relevant to the report.\n${EXCLUSION}`);
const SO_968 = so("SO 968", "Synthetic Estimates debate",
  `(1) The debate on the Synthetic Estimates is held before other synthetic orders.\n(2) In the Synthetic Estimates debate, any member may move a motion relevant to the report.\n${EXCLUSION}`);
const SO_967 = so("SO 967", "Synthetic Budget",
  `(1) The debate on the Synthetic Budget is held before other synthetic orders.\n(2) Any member may move a motion relevant to the report.\n${EXCLUSION}`);

type Mode = "rule" | "options" | "adjudicated" | "recovery" | "qualification";
type Case = {
  question: string; rows: ProceduralSearchResult[]; target: string; draft: string; action: string; actor: string; relations?: string[];
  /** The code-admitted pack a scripted selector returns; the real selector when absent. */
  admitted?: ProceduralSearchResult[];
};
type Done = { abstained?: boolean; answerText?: string; fallbackCode?: string | null; trace?: { claimRemovalCounts?: Record<string, number>; actorAttribution?: { code?: string } } };
const words = (text: string) => String(text).toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((word) => word.length > 2);

/** A selector that admits exactly the given units. */
function scriptedSelector(units: ProceduralSearchResult[], candidates: number): typeof selectV517ProductionAuthorities {
  return (async () => ({
    finalAuthorities: units, prePruneLabels: [], selectedLabels: [], prunedRedundant: [], minObligationCoverage: 1, allObligationsComplete: true,
    obligationDetails: [{ coverage: 1, complete: true }], candidateCount: candidates, evidenceAdmission: "synthetic", rejectedAuthorities: [],
  })) as unknown as typeof selectV517ProductionAuthorities;
}

async function ask(c: Case, mode: Mode) {
  const { runAnswerRoute } = await import("../lib/open-order/answer-route");
  const incident = mode === "adjudicated" || mode === "recovery" || mode === "qualification";
  const plan = {
    intent: mode === "options" ? "options" : "explain_rule", preferredCorpus: null, searchQueries: [c.question], salientTerms: ["synthetic"], notes: "fixture",
    situation: {
      kind: incident ? "incident" : "procedure", actor: c.actor, setting: "Chamber", action: c.action, affectedPerson: "", proceduralMoment: "debate",
      decisionQuestion: c.question, materialFacts: incident ? ["A synthetic motion was put to the vote."] : [], evidenceQueries: [],
      ...(c.relations ? { relations: c.relations } : {}),
    },
  };
  const asked = new Set(words(`${c.action} ${c.question}`));
  const pick = (sources: Array<{ citationLabel: string; text: string }>, role: string) => {
    const chosen = sources.find((source) => source.citationLabel === c.target);
    if (!chosen) return [];
    const quote = String(chosen.text).split(/(?<=\.)\s+|\n+/).map((s) => s.trim()).filter(Boolean)
      .map((s): [number, string] => [words(s).filter((w) => asked.has(w)).length, s]).sort((a, b) => b[0] - a[0])[0]?.[1] ?? "";
    return [{ citationLabel: chosen.citationLabel, role, exactQuote: quote, actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "scripted" }];
  };
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("scripted");
    const ok = (value: unknown): T => { request.validate?.(value); request.onProviderAttempt?.({ model: "scripted", outcome: "ok" }); return value as T; };
    if (request.task === "query.plan") return ok(plan);
    if (request.task === "scenario.adjudication" || request.task === "source.recovery") {
      let sources: Array<{ citationLabel: string; text: string }> = [];
      try { sources = (JSON.parse(request.prompt) as { sources?: typeof sources }).sources ?? []; } catch { sources = []; }
      const selected = request.task === "scenario.adjudication"
        ? (mode === "adjudicated" ? pick(sources, "governing") : mode === "qualification" ? pick(sources, "qualification") : [])
        : (mode === "recovery" ? pick(sources, "governing") : []);
      return ok({ selected, remainingUncertainties: [], explanation: "scripted" });
    }
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    return ok({ claims: found.map((match) => ({ id: match[1], supported: true, reason: "checked" })),
      responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] } });
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    request.onProviderAttemptStart?.("scripted");
    request.onProviderAttempt?.({ model: "scripted", outcome: "ok" });
    return c.draft;
  };
  const response = await runAnswerRoute(
    new NextRequest("http://localhost/api/ai/answer", { method: "POST", body: JSON.stringify({ question: c.question }) }),
    {
      generateJson, streamText,
      searchProceduralAuthorities: async () => ({ query: "q", corpus: null, limit: 10, offset: 0, total: c.rows.length, hasMore: false, results: c.rows }),
      loadHeadings: async () => [],
      loadEditionFacts: async () => ({ ok: true, edition: "2026", inForce: "2 Oct 2026", asAt: "29 Nov 2026", corpusId: "34b59245" }),
      selectV517ProductionAuthorities: c.admitted ? scriptedSelector(c.admitted, c.rows.length) : selectV517ProductionAuthorities,
    },
  );
  let done = null as Done | null;
  for (const block of (await response.text()).split("\n\n")) {
    let event = "";
    let data = "";
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) event = line.slice(7).trim();
      else if (line.startsWith("data: ")) data += line.slice(6);
    }
    if (event === "done") done = JSON.parse(data) as Done;
  }
  const answer = String(done?.answerText ?? "");
  return {
    served: done !== null && done.abstained === false && answer.length > 0 && answer.includes(c.target),
    code: done?.fallbackCode ?? null,
    removals: Object.keys(done?.trace?.claimRemovalCounts ?? {}).sort(),
    attribution: done?.trace?.actorAttribution?.code ?? null,
  };
}

const withheld = async (c: Case, mode: Mode) => {
  const result = await ask(c, mode);
  assert.equal(result.served, false, JSON.stringify(result));
  return result;
};
const served = async (c: Case, mode: Mode) => {
  const result = await ask(c, mode);
  assert.equal(result.served, true, JSON.stringify(result));
  return result;
};

// Shape A: a decision rule for the synthetic panel, asked about the synthetic board. Not actor-power wordings.
const BOARD_DRAFT = bottom("No. The synthetic board reaches decisions on the basis of unanimity or near-unanimity, not by ordinary majority [SO 958(1)].");
const ASKS = [
  ["majority wording", "What majority does the synthetic board need to make a determination?"],
  ["passive permission wording", "Can a determination of the synthetic board be made by ordinary majority?"],
] as const;
const board = (question: string, rows: ProceduralSearchResult[], relations?: string[]): Case =>
  ({ question, rows, target: "SO 958", draft: BOARD_DRAFT, action: "make a determination by ordinary majority", actor: "synthetic board", relations });

for (const [name, question] of ASKS) {
  for (const relations of [["permission"], undefined]) {
    const tag = relations ? "relation as asked" : "no relation";
    test(`decision rule for another body withholds on options: ${name}, ${tag}, lone unit`, async () => {
      const result = await withheld(board(question, [SO_958], relations), "options");
      assert.deepEqual(result.removals, ["verify_holder_mismatch"]);
    });
    test(`decision rule for another body withholds on options: ${name}, ${tag}, neighbour retrieved`, async () => {
      await withheld(board(question, [SO_958, SO_957], relations), "options");
    });
  }
  for (const mode of ["rule", "adjudicated", "qualification", "recovery"] as const) {
    test(`decision rule for another body withholds on ${mode}: ${name} (lock-in)`, async () => {
      await withheld(board(question, [SO_958], ["permission"]), mode);
    });
  }
}

// Shape A, same body: the stated basis drops the modifier the rule gives it.
const REVIEW_QUESTION = "What majority does the synthetic review panel need to make a determination?";
const review = (draft: string): Case =>
  ({ question: REVIEW_QUESTION, rows: [SO_955], target: "SO 955", draft, action: "make a determination by ordinary majority", actor: "synthetic review panel", relations: ["permission"] });
const DROPPED_MODIFIER = bottom("No. The synthetic review panel reaches decisions on the basis of a majority of members, not by ordinary majority [SO 955(1)].");
const YES_ON_RULE = bottom("Yes. The synthetic review panel reaches decisions on the basis of an overwhelming majority of members [SO 955(1)].");
test("decision rule basis without its modifier withholds (options)", async () => {
  const result = await withheld(review(DROPPED_MODIFIER), "options");
  assert.deepEqual(result.removals, ["verify_no_ground"]);
});
test("decision rule ground with a Yes bottom line withholds (options)", async () => {
  const result = await withheld(review(YES_ON_RULE), "options");
  assert.deepEqual(result.removals, ["verify_no_ground"]);
});
for (const mode of ["rule", "adjudicated"] as const) {
  test(`decision rule basis without its modifier stays withheld (${mode}, lock-in)`, async () => {
    await withheld(review(DROPPED_MODIFIER), mode);
  });
}
// The same body asked about its own decisions, with the closed rule stated whole: served as before. The answer is
// labelled partial by the selector coverage facet, which does not depend on the draft.
const PANEL_WHOLE = bottom("No. The synthetic panel reaches decisions on the basis of unanimity or, if this is not possible, near-unanimity [SO 958(1)]. Near-unanimity means agreement on behalf of the overwhelming majority of members, and the Chair is the judge of whether it has been reached [SO 958(1)-(2)].");
for (const [name, question] of [
  ["majority wording", "What majority does the synthetic panel need to make a determination?"],
  ["passive permission wording", "Can a determination of the synthetic panel be made by ordinary majority?"],
] as const) {
  test(`control: a closed decision rule asked of its own body is served (${name})`, async () => {
    await served({ question, rows: [SO_958], target: "SO 958", draft: PANEL_WHOLE, action: "make a determination by ordinary majority", actor: "synthetic panel", relations: ["permission"] }, "options");
  });
}
// The same pack and question with a Yes bottom line. The pack passes the decision rule pack check (the control above is
// served), and the closed rule is stated whole, so only the plain No reading of the bottom line withholds it.
const PANEL_WHOLE_YES = bottom(PANEL_WHOLE.split("\n")[1].replace(/^No\. /, "Yes. "));
for (const [name, question] of [
  ["majority wording", "What majority does the synthetic panel need to make a determination?"],
  ["passive permission wording", "Can a determination of the synthetic panel be made by ordinary majority?"],
] as const) {
  test(`a closed decision rule asked of its own body withholds a Yes bottom line (${name})`, async () => {
    const result = await withheld({ question, rows: [SO_958], target: "SO 958", draft: PANEL_WHOLE_YES, action: "make a determination by ordinary majority", actor: "synthetic panel", relations: ["permission"] }, "options");
    assert.deepEqual(result.removals, ["verify_no_ground"]);
  });
}

// Shape B: a scoped No whose occasion the cited unit does not name as one whole phrase.
const scoped = (label: string, rows: ProceduralSearchResult[], lead = "In the Synthetic Estimates debate"): Case => ({
  question: "Must a proposed change to the main motion of the Synthetic Estimates measure keep closely to the subject?", rows, target: label,
  draft: bottom(`No. ${lead}, a proposed change to the main motion of the measure is not required to keep closely to the subject [${label}(3)].`),
  action: "move a change to the main motion", actor: "member", relations: ["requirement"],
});
for (const mode of ["rule", "options"] as const) {
  test(`occasion word inside a longer phrase withholds a scoped No (${mode})`, async () => {
    const result = await withheld(scoped("SO 969", [SO_969]), mode);
    assert.equal(result.code, "validation_rejected");
    assert.deepEqual(result.removals, ["scope_other", "verify_broadening"]);
  });
  test(`occasion named only in the heading and path withholds a scoped No (${mode})`, async () => {
    const result = await withheld(scoped("SO 966", [SO_966]), mode);
    assert.deepEqual(result.removals, ["verify_key_term_absent"]);
  });
  test(`occasion split across two clauses withholds a scoped No (${mode})`, async () => {
    const result = await withheld(scoped("SO 965", [SO_965]), mode);
    assert.deepEqual(result.removals, ["verify_key_term_absent"]);
  });
  test(`occasion named only in an if-clause withholds a scoped No (${mode})`, async () => {
    const result = await withheld(scoped("SO 964", [SO_964]), mode);
    assert.deepEqual(result.removals, ["verify_key_term_absent"]);
  });
}
// On the adjudicated path these shapes are already withheld before the answer is drafted; they stay withheld.
for (const [name, label, rows] of [["a word inside a longer phrase", "SO 969", [SO_969]], ["heading and path only", "SO 966", [SO_966]],
  ["split across two clauses", "SO 965", [SO_965]], ["an if-clause only", "SO 964", [SO_964]]] as const) {
  test(`occasion in ${name} stays withheld (adjudicated, lock-in)`, async () => {
    await withheld(scoped(label, [...rows]), "adjudicated");
  });
}

// Shape C: a qualification-only pack grounds no scope or exclusion; a recovery serve runs the cite target rule.
test("shape B on the qualification-only pack withholds", async () => {
  const result = await withheld(scoped("SO 969", [SO_969]), "qualification");
  assert.deepEqual(result.removals, ["withheld_no_primary"]);
});
// An exclusion the qualification unit does not state itself would need a governing witness to resolve it.
const SO_961 = so("SO 961", "Synthetic reports", "(1) A synthetic report is presented by the Chair.\n(2) The report is printed for the House.");
test("an exclusion on the qualification-only pack withholds when the cited unit states no exclusion", async () => {
  const result = await withheld({ question: "Must a synthetic report be printed?", rows: [SO_961], target: "SO 961",
    draft: bottom("No, a synthetic report need not be printed [SO 961(2)]."), action: "print a synthetic report", actor: "Chair", relations: ["requirement"] }, "qualification");
  assert.deepEqual(result.removals, ["withheld_no_primary"]);
});
test("control: a scoped No on the qualification-only pack is served when the cited unit names the occasion whole", async () => {
  await served(scoped("SO 968", [SO_968]), "qualification");
});
test("shape B on a recovery serve stays withheld (lock-in)", async () => {
  await withheld(scoped("SO 969", [SO_969]), "recovery");
});

// A recovery serve skipped the cite target rule; the rule now runs on it. A prohibition does not confer the asked act,
// and a bottom line granting the act a cited unit only prohibits is withheld on every path.
const SO_963 = so("SO 963", "Synthetic matters awaiting decision", "A member may not refer to a synthetic matter awaiting decision.");
const PROHIBITION: Case = { question: "May a member refer to a synthetic matter awaiting decision?", rows: [SO_963], target: "SO 963",
  draft: bottom("Yes. A member may refer to a synthetic matter awaiting decision [SO 963]."), action: "refer to a synthetic matter awaiting decision", actor: "member", relations: ["permission"] };
test("a Yes over a prohibition on a recovery serve withholds", async () => {
  const result = await withheld(PROHIBITION, "recovery");
  assert.deepEqual(result.removals, ["verify_prohibited_act"]);
});
test("control: a plain No on the same recovery serve claims no power and is served as before", async () => {
  await served({ ...PROHIBITION, draft: bottom("No. A member may not refer to a synthetic matter awaiting decision [SO 963].") }, "recovery");
});
test("the same answer is withheld on the adjudicated path, where the cite target rule already runs (lock-in)", async () => {
  await withheld(PROHIBITION, "adjudicated");
});

// Controls that must stay served.
// RESIDUAL (main behaviour, not a must-serve): a power claim on the qualification-only pack, which has no governing
// witness, is served as on main. It is pinned here so a change to it is seen; it is not evidence that it is right.
test("residual: a qualification-only answer with no scope or exclusion is served as on main", async () => {
  await served({ ...scoped("SO 968", [SO_968]), draft: bottom("Any member may move a motion relevant to the report [SO 968(2)].") }, "qualification");
});
// One line holds an if-clause sentence and then the occasion; the occasion sentence is read on its own.
const SO_962 = so("SO 962", "Synthetic report",
  `(1) If the report is late the Chair may fix a later day. In the Synthetic Estimates debate, any member may move a motion relevant to the report.\n${EXCLUSION}`);
for (const mode of ["rule", "options"] as const) {
  test(`control: an occasion after an if-clause sentence on the same line serves the scoped No (${mode})`, async () => {
    await served(scoped("SO 962", [SO_962]), mode);
  });
}
// A permission question answered by a unit that confers the power is not a decision-rule ground.
const SO_954 = so("SO 954", "Synthetic panel determinations", "(1) The synthetic panel may make a determination by ordinary majority of the members present.");
test("control: a permission conferred by the unit is served as before", async () => {
  await served({ question: "Can the synthetic panel make a determination by ordinary majority?", rows: [SO_954], target: "SO 954",
    draft: bottom("Yes. The synthetic panel may make a determination by ordinary majority of the members present [SO 954(1)]."),
    action: "make a determination by ordinary majority", actor: "synthetic panel", relations: ["permission"] }, "options");
});
for (const mode of ["rule", "options"] as const) {
  test(`control: a scope named whole in a preceding subclause serves the scoped No (${mode})`, async () => {
    await served(scoped("SO 968", [SO_968]), mode);
  });
  test(`control: a scope named as the debate on a whole noun phrase serves the scoped No (${mode})`, async () => {
    await served(scoped("SO 967", [SO_967], "During the debate on the Synthetic Budget"), mode);
  });
  test(`control: an unscoped No is not read for an occasion (${mode})`, async () => {
    await served({ ...scoped("SO 969", [SO_969]), draft: bottom("No. A proposed change to the main motion of the measure is not required to keep closely to the subject [SO 969(3)].") }, mode);
  });
}

// ---- Second round: further serving shapes, each a fail-before fixture unless labelled lock-in or control. ----

// Cite target rule on skipped paths. A unit that prohibits the act for a member and permits it with no grantee: no
// unit confers the act on a member, and the act is not only prohibited.
const SO_960 = so("SO 960", "Synthetic matters awaiting decision",
  "(1) A member may not refer to a synthetic matter awaiting decision.\n(2) A synthetic matter awaiting decision may be referred to with the leave of the Chair.");
const SO_938 = so("SO 938", "Synthetic matters referred to", "(1) A member may refer to a synthetic matter awaiting decision with the leave of the Chair.");
const NEUTRAL: Case = { ...PROHIBITION, rows: [SO_960], target: "SO 960",
  draft: bottom("Yes. A member may refer to a synthetic matter awaiting decision [SO 960(1)].") };
test("a Yes on a recovery serve withholds when the cite target rule finds no conferring unit", async () => {
  const result = await withheld(NEUTRAL, "recovery");
  assert.deepEqual(result.removals, ["cite_target_no_conferring"]);
});
test("the recovery recheck does not swap in a conferring unit from outside the served pack (lock-in)", async () => {
  await withheld({ ...NEUTRAL, rows: [SO_960, SO_938] }, "recovery");
});
test("a qualified non-No on a recovery serve withholds when the cite target rule finds no conferring unit", async () => {
  await withheld({ ...NEUTRAL, draft: bottom("Only with leave: a member may refer to a synthetic matter awaiting decision [SO 960(1)].") }, "recovery");
});
test("a No whose instead-leg grants the asked act withholds on a recovery serve", async () => {
  const result = await withheld({ ...NEUTRAL, draft: bottom("No, but a member may refer to a synthetic matter awaiting decision with leave [SO 960(1)].") }, "recovery");
  assert.deepEqual(result.removals, ["cite_target_no_conferring"]);
});
test("a Yes on the qualification-only pack withholds when the cite target rule finds no conferring unit", async () => {
  const result = await withheld(NEUTRAL, "qualification");
  assert.deepEqual(result.removals, ["cite_target_no_conferring"]);
});
for (const mode of ["recovery", "qualification"] as const) {
  test(`a No; however leg granting the prohibited act withholds (${mode})`, async () => {
    await withheld({ ...PROHIBITION, draft: bottom("No; however, a member may refer to a synthetic matter awaiting decision once the Chair agrees [SO 963].") }, mode);
  });
  test(`a No, but leg granting the prohibited act withholds (${mode})`, async () => {
    await withheld({ ...PROHIBITION, draft: bottom("No, but a member may refer to a synthetic matter awaiting decision with the leave of the Chair [SO 963].") }, mode);
  });
  test(`control: a plain No over a prohibition is served (${mode})`, async () => {
    await served({ ...PROHIBITION, draft: bottom("No. A member may not refer to a synthetic matter awaiting decision [SO 963].") }, mode);
  });
}
// A passive Yes over a prohibition: no actor, so the cite target rule does not apply; withheld on every path.
const PASSIVE_YES: Case = { question: "Can a synthetic matter awaiting decision be referred to in debate?", rows: [SO_963], target: "SO 963",
  draft: bottom("Yes. A synthetic matter awaiting decision may be referred to in debate [SO 963]."), action: "refer to a synthetic matter awaiting decision", actor: "", relations: ["permission"] };
for (const mode of ["rule", "options", "adjudicated", "recovery", "qualification"] as const) {
  test(`a passive Yes over a prohibition withholds (${mode})`, async () => {
    const result = await withheld(PASSIVE_YES, mode);
    assert.deepEqual(result.removals, ["verify_prohibited_act"]);
  });
}
const SO_937 = so("SO 937", "Synthetic matters awaiting decision",
  "(1) A member may not refer to a synthetic matter awaiting decision.\n(2) A synthetic matter awaiting decision may be referred to in debate with the leave of the Chair.");
test("control: a Yes over a unit that also permits the act is served", async () => {
  await served({ ...PASSIVE_YES, rows: [SO_937], target: "SO 937",
    draft: bottom("Yes. A synthetic matter awaiting decision may be referred to in debate with the leave of the Chair [SO 937(2)].") }, "options");
});

// Shape A, further shapes.
const SO_953 = so("SO 953", "Basis of determinations in synthetic review panel",
  "(1) The synthetic review panel reaches determinations on the basis of an overwhelming majority of members.\n(2) The Chair is the judge of whether an overwhelming majority has been reached.");
const reviewOwn = (draft: string, question = REVIEW_QUESTION, rows = [SO_953]): Case =>
  ({ question, rows, target: "SO 953", draft, action: "make a determination by ordinary majority", actor: "synthetic review panel", relations: ["permission"] });
test("a No, but leg asserting the asked act withholds a decision-rule answer (options)", async () => {
  const result = await withheld(review(bottom("No, but the synthetic review panel may make a determination by ordinary majority [SO 955(1)].")), "options");
  assert.deepEqual(result.removals, ["verify_no_ground"]);
});
test("a basis that drops its modifier withholds, in the decides-by form (options)", async () => {
  const result = await withheld(reviewOwn(bottom("No. The synthetic review panel decides by a majority of members, not by ordinary majority [SO 953(1)].")), "options");
  assert.deepEqual(result.removals, ["verify_no_ground"]);
});
test("a bare denied value withholds: an overwhelming majority is a majority (options)", async () => {
  const result = await withheld(reviewOwn(bottom("No. The synthetic review panel reaches determinations on the basis of an overwhelming majority of members, not by majority [SO 953(1)].")), "options");
  assert.deepEqual(result.removals, ["verify_no_ground"]);
});
test("control: the whole basis with a modified denied value is served (options)", async () => {
  await served(reviewOwn(bottom("No. The synthetic review panel reaches determinations on the basis of an overwhelming majority of members, not by ordinary majority [SO 953(1)].")), "options");
});
test("a decision rule for another act or object withholds (options)", async () => {
  const result = await withheld(reviewOwn(bottom("No. The synthetic review panel reaches determinations on the basis of an overwhelming majority of members [SO 953(1)]."),
    "What majority does the synthetic review panel need to adjourn a sitting?"), "options");
  assert.deepEqual(result.removals, ["verify_no_ground"]);
});
// A generic holder ("the panel", defined as another panel) and an of-phrase actor do not stand for the asked body.
const SO_948 = so("SO 948", "Synthetic appeals panel",
  "(1) In this Part, panel means the synthetic appeals panel.\n(2) The panel reaches decisions on the basis of unanimity.\n(3) Before determining that unanimity has been reached, the Chair must be satisfied that the proposed determination is fair to all parties.");
test("a generic panel rule does not stand for the review panel (options)", async () => {
  const result = await withheld({ question: REVIEW_QUESTION, rows: [SO_948], target: "SO 948",
    draft: bottom("No. The synthetic review panel reaches decisions on the basis of unanimity, not by ordinary majority [SO 948(2)]."),
    action: "make a determination by ordinary majority", actor: "synthetic review panel", relations: ["permission"] }, "options");
  assert.deepEqual(result.removals, ["verify_holder_mismatch"]);
});
test("a committee of the panel is not the panel (options)", async () => {
  const result = await withheld({ question: "What majority does a committee of the synthetic panel need to make a determination?", rows: [SO_958], target: "SO 958",
    draft: bottom("No. A committee of the synthetic panel reaches decisions on the basis of unanimity or, if this is not possible, near-unanimity [SO 958(1)]."),
    action: "make a determination by ordinary majority", actor: "committee", relations: ["permission"] }, "options");
  assert.deepEqual(result.removals, ["verify_holder_mismatch"]);
});
// No body named in the question: the answer must name the holder the cited rule names.
const NO_BODY = "Can a synthetic determination be made by ordinary majority?";
test("a decision rule answer that names no holder, to a question naming no body, withholds (options)", async () => {
  const result = await withheld({ question: NO_BODY, rows: [SO_958], target: "SO 958",
    draft: bottom("No. Determinations are made on the basis of unanimity or, if this is not possible, near-unanimity [SO 958(1)]."),
    action: "make a determination by ordinary majority", actor: "", relations: ["permission"] }, "options");
  assert.deepEqual(result.removals, ["verify_no_ground"]);
});
test("control: the same answer naming the cited holder is served (options)", async () => {
  await served({ question: NO_BODY, rows: [SO_958], target: "SO 958",
    draft: bottom("No. The synthetic panel reaches decisions on the basis of unanimity or, if this is not possible, near-unanimity [SO 958(1)]."),
    action: "make a determination by ordinary majority", actor: "", relations: ["permission"] }, "options");
});
// Trigger and pack shapes.
const BOARD_NO_MODE = "Can the synthetic board make a determination by electronic means?";
for (const relations of [["permission"], undefined]) {
  test(`a decision rule for another body withholds with no mode word (${relations ? "permission relation" : "no relation"}, lock-in)`, async () => {
    await withheld({ ...board(BOARD_NO_MODE, [SO_958], relations),
      draft: bottom("No. The synthetic board reaches decisions on the basis of unanimity or near-unanimity [SO 958(1)].") }, "options");
  });
}
const SO_951 = so("SO 951", "Synthetic board meetings", "(1) The synthetic board may not meet in private.");
const SO_950 = so("SO 950", "Synthetic panel decisions", "(1) The synthetic panel decides by a majority of members present.");
const SO_949 = so("SO 949", "Synthetic panel meetings", "(1) The synthetic panel meets in the Chamber.");
test("a decision rule paired with a negative may clause withholds (options, lock-in)", async () => {
  await withheld(board(ASKS[0][1], [SO_958, SO_951], ["permission"]), "options");
});
test("a decision rule with a non-rule neighbour withholds (options)", async () => {
  await withheld(board(ASKS[0][1], [SO_958, SO_949], ["permission"]), "options");
});
test("a decides-by rule for another body withholds (options, lock-in)", async () => {
  await withheld({ ...board(ASKS[0][1], [SO_950], ["permission"]), target: "SO 950",
    draft: bottom("No. The synthetic board decides by a majority of members present [SO 950(1)].") }, "options");
});
test("two decision rules for other bodies withhold (options)", async () => {
  await withheld(board(ASKS[0][1], [SO_958, SO_955], ["permission"]), "options");
});

// Shape B, further shapes: the answer side reads the occasion by the same phrase rule as the body side.
for (const mode of ["rule", "options", "qualification"] as const) {
  for (const [name, lead] of [["a lower-case occasion", "In the synthetic estimates debate"], ["an At the lead", "At the Synthetic Estimates debate"],
    ["an On the lead", "On the Synthetic Estimates debate"], ["a For the lead with no debate word", "For the Synthetic Estimates"]] as const) {
    test(`${name} is read and withholds a scoped No (${mode})`, async () => {
      await withheld(scoped("SO 969", [SO_969], lead), mode);
    });
  }
}
test("an occasion longer than the one the unit names withholds a scoped No (options)", async () => {
  await withheld(scoped("SO 967", [SO_967], "During the debate on the Synthetic Budget policy statement"), "options");
});
const SO_945 = so("SO 945", "Synthetic report",
  "(1) In the debate on the Synthetic Estimates policy statement, a proposed change to the main motion of the measure is not required to keep closely to the subject. (2) The Synthetic Estimates debate is held later.");
for (const mode of ["rule", "options"] as const) {
  test(`inline subclauses: a later subclause does not ground the cited one (${mode}${mode === "rule" ? ", lock-in" : ""})`, async () => {
    const draft = bottom("No. In the Synthetic Estimates debate, a proposed change to the main motion of the measure is not required to keep closely to the subject [SO 945(1)].");
    await withheld({ ...scoped("SO 945", [SO_945]), draft }, mode);
  });
}
const SO_943 = so("SO 943", "Synthetic report", `(1) When the Synthetic Estimates debate is adjourned, the Chair fixes a later day.\n(2) Any member may move a motion relevant to the report.\n${EXCLUSION}`);
test("an occasion named only in a when-clause withholds a scoped No (options)", async () => {
  await withheld(scoped("SO 943", [SO_943]), "options");
});
const SO_942 = so("SO 942", "Synthetic general debate", `(1) In the general debate, any member may move a motion relevant to the report.\n(2) Any member may speak once.\n${EXCLUSION}`);
test("control: a lower-case occasion the unit names whole is served (options)", async () => {
  await served(scoped("SO 942", [SO_942], "In the general debate"), "options");
});
test("control: a For the lead the unit names whole is served (options)", async () => {
  await served(scoped("SO 968", [SO_968], "For the Synthetic Estimates"), "options");
});

// Exclusion terms, on every serve path: the cited text must state one, note lines aside.
const SO_944 = so("SO 944", "Synthetic reports", "(1) A synthetic report is presented by the Chair.\n(2) The report is printed for the House.\nNote: a summary is not required.");
const SO_941 = so("SO 941", "Synthetic reports not required to be printed", "(1) A synthetic report is presented by the Chair.\n(2) The report is printed for the House.");
const SO_940 = so("SO 940", "Synthetic reports", "(1) A synthetic report is presented by the Chair.\n(2) A synthetic report need not be printed for the House.");
const printed = (rows: ProceduralSearchResult[], target: string, draft: string): Case =>
  ({ question: "Must a synthetic report be printed?", rows, target, draft, action: "print a synthetic report", actor: "Chair", relations: ["requirement"] });
for (const mode of ["rule", "options", "qualification"] as const) {
  test(`an exclusion stated only in a note line withholds (${mode})`, async () => {
    await withheld(printed([SO_944], "SO 944", bottom("No, a synthetic report need not be printed [SO 944(2)].")), mode);
  });
  test(`an exclusion on the second bottom-line line withholds (${mode})`, async () => {
    await withheld(printed([SO_961], "SO 961", ["Bottom line:", "The Chair presents the synthetic report [SO 961(1)].",
      "No, the synthetic report need not be printed [SO 961(2)].", "", "Settlement: supported"].join("\n")), mode);
  });
  test(`an exclusion stated only in the unit heading withholds (${mode})`, async () => {
    await withheld(printed([SO_941], "SO 941", bottom("No, a synthetic report is not required to be printed [SO 941(2)].")), mode);
  });
}
test("a not-required exclusion with no scope on the qualification-only pack withholds", async () => {
  const result = await withheld(printed([SO_961], "SO 961", bottom("No, a synthetic report is not required to be printed [SO 961(2)].")), "qualification");
  assert.deepEqual(result.removals, ["withheld_no_primary"]);
});
test("control: an exclusion the cited subclause states is served (options)", async () => {
  await served(printed([SO_940], "SO 940", bottom("No, a synthetic report need not be printed for the House [SO 940(2)].")), "options");
});

// ---- Third round. A negator hides a grant only when it governs the modal: an exceptive, a negator inside a
// comma-less conditional and a negator on another noun phrase each leave a grant, withheld on the skipped paths. ----
const GOVERNED = [
  ["an exceptive after the negator", "No. No member other than the Chair may refer to a synthetic matter awaiting decision"],
  ["a negator inside a comma-less conditional", "No. Where no member objects a member may refer to a synthetic matter awaiting decision"],
  ["a negator on another noun phrase", "No. Not the member but the Chair may refer to a synthetic matter awaiting decision"],
] as const;
for (const mode of ["recovery", "qualification"] as const) {
  for (const [name, line] of GOVERNED) {
    test(`a No with ${name} grants the prohibited act and withholds (${mode})`, async () => {
      const result = await withheld({ ...PROHIBITION, draft: bottom(`${line} [SO 963].`) }, mode);
      assert.deepEqual(result.removals, ["verify_prohibited_act"]);
    });
    test(`a No with ${name} is not a plain No when no unit confers the act (${mode})`, async () => {
      const result = await withheld({ ...NEUTRAL, draft: bottom(`${line} [SO 960(1)].`) }, mode);
      assert.deepEqual(result.removals, ["cite_target_no_conferring"]);
    });
  }
  test(`control: a negator that governs the modal is a plain No and is served (${mode})`, async () => {
    await served({ ...PROHIBITION, draft: bottom("No. No member may refer to a synthetic matter awaiting decision [SO 963].") }, mode);
  });
}

// Decision rule shapes the selector or prune keep from the route today: withheld in every mode (lock-in), so a
// selector change that lets one through is seen.
const SO_927 = so("SO 927", "Synthetic panel", "(1) The synthetic panel reaches decisions on the basis of unanimity.\n(2) Before determining that unanimity has been reached, the Chair must be satisfied that the proposed determination is fair to all parties.\n(3) The synthetic panel may meet by electronic means.");
const SO_926 = so("SO 926", "Synthetic panel", "(1) The synthetic panel reaches decisions on the basis of unanimity.\n(2) Before determining that unanimity has been reached, the Chair must be satisfied that the proposed determination is fair to all parties.\n(3) The Chair may convene the synthetic panel.");
const SO_925 = so("SO 925", "Synthetic board meetings", "(1) The synthetic board may meet by electronic means.");
const SO_924 = so("SO 924", "Synthetic panel", "(1) The synthetic panel reaches decisions on the basis of unanimity, and not by a simple majority of members.\n(2) Before determining that unanimity has been reached, the Chair must be satisfied that the proposed determination is fair to all parties.\n(3) The synthetic panel may meet by electronic means.");
const SO_923 = so("SO 923", "Synthetic panel", "(1) The synthetic panel reaches decisions on the basis of unanimity, and not by a simple majority of members.\n(2) Before determining that unanimity has been reached, the Chair must be satisfied that the proposed determination is fair to all parties.\n(3) The Chair may convene the synthetic panel.");
const SO_922 = so("SO 922", "Synthetic board determinations", "(1) The synthetic board may meet by electronic means to make a determination, and a majority of members is a quorum.");
const SO_921 = so("SO 921", "Synthetic board determinations", "(1) The Chair convenes the synthetic board to make a determination, and a majority of members is a quorum.");
const SO_920 = so("SO 920", "Definitions", "(1) In this Part, determination means a decision of the synthetic board, and majority means a majority of members present.");
const BOARD_Q = "What majority does the synthetic board need to make a determination?";
const lone = (label: string) => `No. The synthetic board reaches decisions on the basis of unanimity, not by ordinary majority [${label}(1)].`;
const PANEL_LINE = "No. The synthetic board reaches decisions on the basis of unanimity or near-unanimity, not by ordinary majority [SO 958(1)].";
const UNREACHED: Array<[string, ProceduralSearchResult[], string, string]> = [
  ["a rule with a may clause for another act", [SO_927], "SO 927", lone("SO 927")],
  ["a rule with a may clause for another body", [SO_926], "SO 926", lone("SO 926")],
  ["a rule beside a unit with a may clause for another act", [SO_958, SO_925], "SO 958", PANEL_LINE],
  ["a rule with its own denial and a may clause for another act", [SO_924], "SO 924", lone("SO 924")],
  ["a rule with its own denial and a may clause for another body", [SO_923], "SO 923", lone("SO 923")],
  ["a rule beside a may clause joined to a quorum", [SO_958, SO_922], "SO 958", PANEL_LINE],
  ["a rule beside a may clause joined to a quorum, both cited", [SO_958, SO_922], "SO 958",
    `${PANEL_LINE} The synthetic board may meet by electronic means to make a determination [SO 922(1)].`],
  ["a rule beside a non-rule companion", [SO_958, SO_921], "SO 958", PANEL_LINE],
  ["a rule beside a non-rule companion, both cited", [SO_958, SO_921], "SO 958",
    `${PANEL_LINE} The Chair convenes the synthetic board to make a determination [SO 921(1)].`],
  ["a rule beside a definition, both cited", [SO_958, SO_920], "SO 958",
    `${PANEL_LINE} A determination means a decision of the synthetic board [SO 920(1)].`],
];
for (const [name, rows, target, line] of UNREACHED) {
  test(`decision rule shape stays withheld in every mode: ${name} (lock-in)`, async () => {
    for (const mode of ["rule", "options", "adjudicated", "recovery", "qualification"] as const) {
      await withheld({ question: BOARD_Q, rows, target, draft: bottom(line), action: "make a determination by ordinary majority",
        actor: "synthetic board", relations: ["permission"] }, mode);
    }
  });
}

// A permission question with no mode word, no decision word and no planner relation still reads a decision rule. The
// selector admits no unit for it today, so the route test is a lock-in; the trigger itself is pinned by the unit test.
const SHOW_OF_HANDS: Case = { question: "May the synthetic board settle the matter by a show of hands?", rows: [SO_958], target: "SO 958",
  draft: bottom("No. The synthetic board settles matters on the basis of unanimity or, if this is not possible, near-unanimity [SO 958(1)]."),
  action: "settle the matter by a show of hands", actor: "synthetic board" };
for (const mode of ["rule", "options"] as const) {
  test(`a permission question with no mode or decision word stays withheld (${mode}, lock-in)`, async () => {
    await withheld(SHOW_OF_HANDS, mode);
  });
}

// A conferral is read only from a positive, non-copula may clause: a copula or a universal negative carrying the mode
// word does not exempt a rule for another body.
const SO_934 = so("SO 934", "Basis of decisions in synthetic panel",
  "(1) The synthetic panel reaches decisions on the basis of unanimity.\n(2) A determination by ordinary majority may be valid for the synthetic panel only.");
const SO_932 = so("SO 932", "Basis of decisions in synthetic panel",
  "(1) The synthetic panel reaches decisions on the basis of unanimity.\n(2) No member may vote by ordinary majority on a determination of the synthetic panel.");
for (const [name, unit] of [["a copula may clause", SO_934], ["a universal negative may clause", SO_932]] as const) {
  test(`a decision rule for another body withholds beside ${name} carrying the mode word (options)`, async () => {
    await withheld({ question: BOARD_Q, rows: [unit], target: unit.citationLabel, draft: bottom(lone(unit.citationLabel)),
      action: "make a determination by ordinary majority", actor: "synthetic board", relations: ["permission"] }, "options");
  });
}

// The occasion backstop also runs on the qualification-only pack: a scope stated outside the bottom-line paragraph.
test("an occasion asserted after the bottom line withholds on the qualification-only pack", async () => {
  const result = await withheld({ ...scoped("SO 969", [SO_969]), draft: ["Bottom line:",
    "No, a proposed change to the main motion of the measure is not required to keep closely to the subject [SO 969(3)].", "",
    "In the Synthetic Estimates debate, the amendment is not required to be strictly relevant [SO 969(3)].", "", "Settlement: supported"].join("\n") }, "qualification");
  assert.deepEqual(result.removals, ["scope_other", "verify_broadening"]);
});

// ---- Fourth round, each a fail-before fixture unless labelled lock-in or control. ----

// A negator does not govern the modal after a closed exceptive or contrast word, or an absolute phrase with a new
// subject: each leaves a grant, withheld on the skipped paths.
const GOVERNED_CLOSED = [
  ["an exceptive with the exception of", "No. No member with the exception of the Chair may refer to a synthetic matter awaiting decision"],
  ["an exceptive bar", "No. No member bar the Chair may refer to a synthetic matter awaiting decision"],
  ["an exceptive aside from", "No. No member aside from the Chair may refer to a synthetic matter awaiting decision"],
  ["an absolute phrase before a new subject", "No. No objection being taken the Chair may refer to a synthetic matter awaiting decision"],
  ["a contrast yet", "No. Not the member yet the Chair may refer to a synthetic matter awaiting decision"],
] as const;
// An exception after a governed modal grants the act on that exception; a negative verb after it grants an entitlement.
const AFTER_MODAL = [
  ["an exception unless after the modal", "No. No member may refer to a synthetic matter awaiting decision unless the Chair agrees"],
  ["an exception except after the modal", "No. No member may refer to a synthetic matter awaiting decision except in a written question"],
  ["an exception without leave after the modal", "No. No member may refer to a synthetic matter awaiting decision without the leave of the Chair"],
  ["a negative verb prevented from after the modal", "No. No member may be prevented from referring to a synthetic matter awaiting decision"],
  ["a negative verb denied after the modal", "No. No member may be denied the right to refer to a synthetic matter awaiting decision"],
] as const;
for (const mode of ["recovery", "qualification"] as const) {
  for (const [name, line] of [...GOVERNED_CLOSED, ...AFTER_MODAL]) {
    // "may be prevented from" / "may be denied" prohibit that verb, which the cited unit does not.
    // The attribution check removes the sentence before the later backstop.
    const attribution = name.startsWith("a negative verb ");
    test(`a No with ${name} grants the prohibited act and withholds (${mode})`, async () => {
      const result = await withheld({ ...PROHIBITION, draft: bottom(`${line} [SO 963].`) }, mode);
      assert.deepEqual(result.removals, [attribution ? "unattributed_prohibition" : "verify_prohibited_act"]);
    });
    test(`a No with ${name} is not a plain No when no unit confers the act (${mode})`, async () => {
      const result = await withheld({ ...NEUTRAL, draft: bottom(`${line} [SO 960(1)].`) }, mode);
      assert.deepEqual(result.removals, [attribution ? "unattributed_prohibition" : "cite_target_no_conferring"]);
    });
  }
  test(`control: an exception after the modal that the cited clause states whole is a plain No and is served (${mode})`, async () => {
    await served({ ...PROHIBITION, rows: [SO_936], target: "SO 936",
      draft: bottom("No. No member may refer to a synthetic matter awaiting decision unless the Chair agrees [SO 936].") }, mode);
  });
  test(`control: a negator on a subject with a participle phrase still governs the modal (${mode})`, async () => {
    await served({ ...PROHIBITION, draft: bottom("No. No member having been named by the Chair may refer to a synthetic matter awaiting decision [SO 963].") }, mode);
  });
}
const SO_936 = so("SO 936", "Synthetic matters awaiting decision", "A member may not refer to a synthetic matter awaiting decision unless the Chair agrees.");

// A restatement of a cited restriction that drops a limiter from the closed list the clause states is withheld on
// every path; the same restatement carrying the limiter is served.
const SO_935 = so("SO 935", "Synthetic motions to adjourn the debate",
  "(1) A synthetic motion to adjourn the debate having been defeated, a further such motion may not be moved while the debate continues on the same question.");
const ADJOURN_AGAIN: Case = { question: "May a further synthetic motion to adjourn the debate be moved?", rows: [SO_935], target: "SO 935",
  draft: bottom("No. Once a synthetic motion to adjourn the debate has been defeated, no further such motion may be moved [SO 935(1)]."),
  action: "move a synthetic motion to adjourn the debate", actor: "" };
const SO_939 = so("SO 939", "Synthetic speeches", "(1) A member may not speak twice to a synthetic question if the Chair has called the next item.");
const SPEAK_TWICE: Case = { question: "May a member speak twice to a synthetic question?", rows: [SO_939], target: "SO 939",
  draft: bottom("No. A member may not speak twice to a synthetic question [SO 939(1)]."), action: "speak twice to a synthetic question", actor: "member" };
const ADJOURN_PASS = bottom("No. Once a synthetic motion to adjourn the debate has been defeated, no further such motion may be moved while the debate continues on the same question [SO 935(1)].");
const SPEAK_PASS = bottom("No. Once the Chair has called the next item, a member may not speak twice to a synthetic question [SO 939(1)].");
// Reached paths: options for the agentless restriction, the qualification-only pack for the member restriction.
test("a restatement that drops a time limit the cited clause states withholds (options)", async () => {
  const result = await withheld(ADJOURN_AGAIN, "options");
  assert.deepEqual(result.removals, ["verify_qual_dropped"]);
});
test("control: the same restatement carrying the time limit is served (options)", async () => {
  await served({ ...ADJOURN_AGAIN, draft: ADJOURN_PASS }, "options");
});
test("a restatement that drops a condition the cited clause states withholds (qualification)", async () => {
  const result = await withheld(SPEAK_TWICE, "qualification");
  assert.deepEqual(result.removals, ["verify_qual_dropped"]);
});
test("control: a restatement that carries the condition in other words is served (qualification)", async () => {
  await served({ ...SPEAK_TWICE, draft: SPEAK_PASS }, "qualification");
});
// With the selector off these paths never reach the done check: the act check clears the prohibition first.
// With the selector on the prohibition governs the asked act, so the done check runs: a dropped limiter is
// withheld and the same restatement carrying the limiter is served.
test("a dropped limiter shape is withheld on the paths that do not reach the done check (lock-in)", async () => {
  const recovery = process.env.OPEN_ORDER_AUTHORITY_RECOVERY === "1";
  for (const mode of ["rule", "adjudicated", "recovery", "qualification"] as const) {
    const dropped = await ask(ADJOURN_AGAIN, mode);
    const carried = await ask({ ...ADJOURN_AGAIN, draft: ADJOURN_PASS }, mode);
    if (recovery) {
      assert.equal(dropped.served, false, mode);
      assert.deepEqual(dropped.removals, ["verify_qual_dropped"], mode);
      assert.equal(carried.served, true, mode);
    } else {
      assert.equal(dropped.served, false, mode);
      assert.equal(carried.served, false, mode);
    }
  }
  for (const mode of ["rule", "options", "adjudicated", "recovery"] as const) {
    const dropped = await ask(SPEAK_TWICE, mode);
    const carried = await ask({ ...SPEAK_TWICE, draft: SPEAK_PASS }, mode);
    if (recovery) {
      assert.equal(dropped.served, false, mode);
      assert.deepEqual(dropped.removals, ["verify_qual_dropped"], mode);
      assert.equal(carried.served, true, mode);
    } else {
      assert.equal(dropped.served, false, mode);
      assert.equal(carried.served, false, mode);
    }
  }
});

// The recovery recheck reads the served pack only: with a conferring unit admitted but not served, the finding stands.
test("the recovery recheck does not swap in an admitted conferring unit that is not served (lock-in)", async () => {
  const result = await withheld({ ...NEUTRAL, rows: [SO_960, SO_938], admitted: [SO_960, SO_938] }, "recovery");
  assert.deepEqual(result.removals, ["cite_target_no_conferring"]);
});

// One citation label on two units with different bodies. A retrieved unit outside the final pack is not read; two pack
// units under one label are each read alone, and the answer must pass the checks with either.
const SO_946 = so("SO 946", "Synthetic reports", "(1) A synthetic report is presented by the Chair.\n(2) The report is printed for the House.");
const SO_946_OTHER: ProceduralSearchResult = { ...so("SO 946", "Synthetic reports", "(1) A synthetic report is presented by the Chair.\n(2) A synthetic report need not be printed."),
  sectionId: "sec-so-946-other", sectionKey: "sec-so-946-other" };
const PRINTED_946: Case = { question: "Must a synthetic report be printed?", rows: [SO_946, SO_946_OTHER], target: "SO 946",
  draft: bottom("No, a synthetic report need not be printed [SO 946(2)]."), action: "print a synthetic report", actor: "Chair", relations: ["requirement"] };
for (const mode of ["rule", "options"] as const) {
  test(`an exclusion stated only in a retrieved unit outside the pack that shares the cited label withholds (${mode}, lock-in)`, async () => {
    await withheld({ ...PRINTED_946, admitted: [SO_946] }, mode);
  });
  test(`an exclusion stated in only one of two pack units that share the cited label withholds (${mode})`, async () => {
    const result = await withheld({ ...PRINTED_946, admitted: [SO_946, SO_946_OTHER] }, mode);
    assert.ok(result.removals.includes("verify_label_ambiguous"), JSON.stringify(result));
  });
  test(`control: an exclusion the one pack unit under the label states is served (${mode})`, async () => {
    await served({ ...PRINTED_946, rows: [SO_946_OTHER], admitted: [SO_946_OTHER] }, mode);
  });
}

// The planner relation alone triggers the decision-rule pack at the route: the planner reads a permission from the
// decision question (before it can settle), while the question has no mode word, decision word or permission wording.
const SETTLE: Case = { question: "What does the synthetic board need before it can settle a matter?", rows: [SO_958], target: "SO 958", admitted: [SO_958],
  draft: bottom("No. The synthetic board settles matters on the basis of unanimity or, if this is not possible, near-unanimity [SO 958(1)]."),
  action: "settle a matter", actor: "synthetic board" };
test("a decision rule for another body withholds when the planner relation is the only trigger (options, lock-in)", async () => {
  const result = await withheld(SETTLE, "options");
  assert.deepEqual(result.removals, ["verify_holder_mismatch"]);
});
test("control: the same rule with no trigger in the question or the planner relation is served (options)", async () => {
  await served({ ...SETTLE, question: "What does the synthetic board need to settle a matter?" }, "options");
});
test("the relation-only shape is withheld on the rule path, which does not reach the pack today (lock-in)", async () => {
  await withheld(SETTLE, "rule");
});
