import type { RouteScenario, RouteUnit } from "./types";

export type GoverningRole = "governing" | "related" | "subordinate_sr";
export type GoverningDecision = "serve" | "withhold";
export type GoverningClause = "act_facet" | "absent_order" | "verify" | "verified_admission" | "verify_failed" | "nomination" | "recovery" | "overlooked" | "none";

export type GoverningRoleCase = RouteScenario & {
  expectedRole: GoverningRole;
  expectedDecision: GoverningDecision;
  clause: GoverningClause;
  note: string;
};

type Act = { verb: string; object: string; action: string };

const ACTS: Act[] = [
  { verb: "adjourn", object: "debate", action: "adjourn the debate" },
  { verb: "postpone", object: "division", action: "postpone the division" },
  { verb: "curtail", object: "speech", action: "curtail the speech" },
  { verb: "reprint", object: "petition", action: "reprint the petition" },
];

const HOLDERS = ["The Chair", "The Clerk", "A member"];
const OFF_ACT = "A member may reserve the gallery for visitors during the proceeding.";
const MINUTE = "A written minute of the proceeding is kept by the office.";
const OVERLOOKED_QUOTE = "A written minute of the proceeding is kept by the office for later inspection.";

function grant(holder: string, act: Act): string {
  return `${holder} may ${act.verb} the ${act.object}.`;
}

function descriptiveAttest(act: Act): string {
  return `The office does ${act.verb} the ${act.object} after written notice.`;
}

function explainQuestion(act: Act): string {
  return `Explain the rule on ${act.verb}ing the ${act.object}.`;
}

function cited(sentence: string, label: string): string {
  return `${sentence.replace(/\.$/, "")} [${label}].`;
}

function so(n: number): string {
  return `SO ${n}`;
}

function sr(n: number): string {
  return `SR ${n}/1`;
}

type Draft = Omit<GoverningRoleCase, "id">;

function base(act: Act, question: string, units: RouteUnit[], bottom: string, route: RouteScenario["adjudicationRoute"]): Omit<Draft, "expectedRole" | "expectedDecision" | "clause" | "note"> {
  const primary = units.find((unit) => unit.inPack !== false) ?? units[0]!;
  return {
    label: primary.citationLabel,
    body: primary.body,
    quote: primary.body.length >= 24 ? primary.body.slice(0, 240) : primary.body,
    action: act.action,
    verb: act.verb,
    object: act.object,
    question,
    bottom,
    units,
    adjudicationRoute: route,
    check: "clean",
  };
}

export function buildGoverningRoleCases(): GoverningRoleCase[] {
  const drafts: Draft[] = [];
  let n = 710;

  const take = () => {
    const value = n;
    n += 1;
    return value;
  };

  for (const act of ACTS) {
    for (const holder of HOLDERS) {
      const granted = grant(holder, act);
      const described = descriptiveAttest(act);
      const order = take();
      const other = take();
      const absent = order + 400;
      const question = explainQuestion(act);

      const push = (draft: Draft) => { drafts.push(draft); };

      push({
        ...base(act, question, [{ citationLabel: so(order), body: granted }], cited(granted, so(order)), "planner_explain_rule"),
        expectedRole: "governing",
        expectedDecision: "serve",
        clause: "none",
        note: "attesting order alone",
      });

      push({
        ...base(act, question, [
          { citationLabel: so(order), body: described },
          { citationLabel: so(other), body: OFF_ACT },
        ], cited(described, so(order)), "planner_explain_rule"),
        verification: { mode: "completed", admittedLabels: [] },
        expectedRole: "related",
        expectedDecision: "serve",
        clause: "act_facet",
        note: "attesting survivor beside a dropped unit",
      });

      push({
        ...base(act, question, [
          { citationLabel: so(order), body: granted },
          { citationLabel: so(other), body: OFF_ACT },
        ], cited(granted, so(order)), "planner_explain_rule"),
        expectedRole: "related",
        expectedDecision: "serve",
        clause: "act_facet",
        note: "grant-shaped survivor beside a dropped unit",
      });

      push({
        ...base(act, question, [{
          citationLabel: sr(order),
          body: `${granted} The note records ${so(absent)}.`,
          documentCorpus: "speakers_rulings",
        }], cited(granted, sr(order)), "planner_explain_rule"),
        expectedRole: "subordinate_sr",
        expectedDecision: "withhold",
        clause: "absent_order",
        note: "ruling cites an order that is not in the pack",
      });

      push({
        ...base(act, question, [
          {
            citationLabel: sr(order),
            body: `${granted} The note records ${so(order)}.`,
            documentCorpus: "speakers_rulings",
          },
          { citationLabel: so(order), body: granted },
        ], cited(granted, so(order)), "planner_explain_rule"),
        expectedRole: "governing",
        expectedDecision: "serve",
        clause: "none",
        note: "ruling cites an order that is co-served",
      });

      push({
        ...base(act, question, [{ citationLabel: so(order), body: MINUTE }], cited(MINUTE, so(order)), "planner_procedure"),
        expectedRole: "related",
        expectedDecision: "serve",
        clause: "none",
        note: "unattested order and no facet",
      });

      push({
        ...base(act, question, [{ citationLabel: so(order), body: MINUTE }], cited(MINUTE, so(order)), "planner_procedure"),
        verification: { mode: "completed", admittedLabels: [] },
        expectedRole: "related",
        expectedDecision: "serve",
        clause: "verify",
        note: "verify found no direct governing assessment",
      });

      push({
        ...base(act, question, [{ citationLabel: so(order), body: MINUTE }], cited(MINUTE, so(order)), "planner_procedure"),
        verifyDirect: true,
        expectedRole: "governing",
        expectedDecision: "serve",
        clause: "verify",
        note: "verify reported a direct governing assessment",
      });

      push({
        ...base(act, question, [{ citationLabel: so(order), body: granted }], cited(granted, so(order)), "planner_procedure"),
        verifyDirect: false,
        expectedRole: "governing",
        expectedDecision: "serve",
        clause: "verify",
        note: "verify was negative and a unit attests the act",
      });

      push({
        ...base(act, question, [
          { citationLabel: so(order), body: granted },
          { citationLabel: so(other), body: OFF_ACT },
        ], cited(granted, so(order)), "adjudicated"),
        expectedRole: "governing",
        expectedDecision: "serve",
        clause: "nomination",
        note: "adjudicated pack is left in place",
      });

      push({
        ...base(act, question, [{
          citationLabel: sr(order),
          body: granted,
          documentCorpus: "speakers_rulings",
        }], cited(granted, sr(order)), "planner_explain_rule"),
        expectedRole: "subordinate_sr",
        expectedDecision: "serve",
        clause: "none",
        note: "ruling alone does not cite an absent order",
      });

      push({
        ...base(act, question, [{ citationLabel: so(order), body: granted }], cited(granted, so(order)), "planner_procedure"),
        expectedRole: "governing",
        expectedDecision: "serve",
        clause: "none",
        note: "procedure route keeps an attesting order",
      });

      push({
        ...base(act, question, [
          { citationLabel: so(order), body: granted },
          { citationLabel: so(other), body: OFF_ACT },
        ], cited(granted, so(order)), "planner_procedure"),
        expectedRole: "related",
        expectedDecision: "serve",
        clause: "act_facet",
        note: "procedure route dropped a grant that misses the act",
      });
    }

    const order = take();
    const extra = take();
    const overlookedBody = `${grant("The Chair", act)} ${OVERLOOKED_QUOTE}`;
    drafts.push({
      ...base(act, explainQuestion(act), [
        { citationLabel: so(order), body: `${grant("The Chair", act)} The practice is subject to ${so(extra)}.` },
        { citationLabel: so(extra), body: overlookedBody, inPack: false },
      ], cited(grant("The Chair", act), so(order)), "planner_explain_rule"),
      overlookedQuote: OVERLOOKED_QUOTE,
      expectedRole: "related",
      expectedDecision: "serve",
      clause: "overlooked",
      note: "an overlooked candidate was unattested and nothing was added",
    });

    const kept = take();
    const recovered = take();
    const recoveredBody = `The office will ${act.verb} the ${act.object} after written notice is given.`;
    const chairGrant = grant("The Chair", act);
    drafts.push({
      ...base(
        act,
        `May the Chair ${act.verb} the ${act.object}?`,
        [
          { citationLabel: so(kept), body: `${chairGrant} The practice is subject to ${so(recovered)}.` },
          { citationLabel: so(recovered), body: recoveredBody },
        ],
        cited(chairGrant, so(kept)),
        "planner_procedure",
      ),
      overlookedQuote: recoveredBody,
      verification: { mode: "completed", admittedLabels: [so(order)] },
      expectedRole: "governing",
      expectedDecision: "serve",
      clause: "recovery",
      note: "a recovered unit leaves the pack in place",
    });

    const survivor = take();
    const verified = take();
    const survivorBody = grant("The Chair", act);
    drafts.push({
      ...base(act, explainQuestion(act), [{ citationLabel: so(survivor), body: survivorBody }], cited(survivorBody, so(survivor)), "planner_explain_rule"),
      verification: { mode: "completed", admittedLabels: [so(verified)] },
      expectedRole: "related",
      expectedDecision: "withhold",
      clause: "verified_admission",
      note: "verified unit is not among the survivors",
    });
    drafts.push({
      ...base(act, explainQuestion(act), [
        { citationLabel: so(survivor), body: survivorBody },
        { citationLabel: so(verified), body: OFF_ACT },
      ], cited(survivorBody, so(survivor)), "planner_explain_rule"),
      verification: { mode: "completed", admittedLabels: [so(survivor)] },
      expectedRole: "governing",
      expectedDecision: "serve",
      clause: "verified_admission",
      note: "a verified survivor remains",
    });
    drafts.push({
      ...base(act, explainQuestion(act), [
        { citationLabel: so(survivor), body: survivorBody },
        { citationLabel: so(verified), body: OFF_ACT },
      ], cited(survivorBody, so(survivor)), "planner_explain_rule"),
      verification: { mode: "skipped", skippedReason: "no_candidates" },
      expectedRole: "related",
      expectedDecision: "serve",
      clause: "verify",
      note: "verify was skipped and the act facet is set",
    });
    drafts.push({
      ...base(act, explainQuestion(act), [
        { citationLabel: so(survivor), body: survivorBody },
        { citationLabel: so(verified), body: OFF_ACT },
      ], cited(survivorBody, so(survivor)), "planner_explain_rule"),
      verification: { mode: "completed", admittedLabels: [] },
      expectedRole: "related",
      expectedDecision: "serve",
      clause: "verify",
      note: "verify completed with no admissions and the act facet is set",
    });
    drafts.push({
      ...base(act, explainQuestion(act), [
        { citationLabel: so(survivor), body: survivorBody },
        { citationLabel: so(verified), body: OFF_ACT },
      ], cited(survivorBody, so(survivor)), "planner_explain_rule"),
      verification: { mode: "failed" },
      expectedRole: "related",
      expectedDecision: "withhold",
      clause: "verify_failed",
      note: "verify failed after retry and the act facet is set",
    });
    drafts.push({
      ...base(act, explainQuestion(act), [{ citationLabel: so(survivor), body: survivorBody }], cited(survivorBody, so(survivor)), "planner_explain_rule"),
      verification: { mode: "failed" },
      expectedRole: "governing",
      expectedDecision: "serve",
      clause: "verify_failed",
      note: "verify failed after retry and the act facet is absent",
    });
    drafts.push({
      ...base(act, explainQuestion(act), [
        { citationLabel: so(survivor), body: survivorBody },
        { citationLabel: so(verified), body: OFF_ACT },
      ], cited(survivorBody, so(survivor)), "adjudicated"),
      verification: { mode: "completed", admittedLabels: [so(verified)] },
      expectedRole: "governing",
      expectedDecision: "serve",
      clause: "nomination",
      note: "a nominated pack is left in place",
    });
  }

  const quiet = take();
  const quietBody = "The Chair may adjourn the debate.";
  drafts.push({
    ...base(ACTS[0]!, explainQuestion(ACTS[0]!), [
      { citationLabel: so(quiet), body: quietBody },
      { citationLabel: so(quiet + 1), body: OFF_ACT },
    ], cited(quietBody, so(quiet)), "planner_explain_rule"),
    verification: { mode: "unavailable" },
    expectedRole: "related",
    expectedDecision: "serve",
    clause: "verify",
    note: "hybrid produced no report and the act facet is set",
  });

  return drafts.map((draft, index) => ({ ...draft, id: `role:${index}` }));
}

export function buildGoverningRoleScenarios(): RouteScenario[] {
  return buildGoverningRoleCases();
}
