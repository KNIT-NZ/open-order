import type { RouteScenario } from "./types";

const BASE = { action: "suspend a sitting", verb: "suspend", object: "sitting" };
const QN = "Explain the rule on suspending a sitting.";
const QA = "Can the Speaker suspend a sitting of the House?";
const QY = "May the House suspend the sitting?";
const YES = "Yes, the Speaker may suspend a sitting of the House [SO 901].";
const NEUTRAL = "The rules on sittings are set out in the Standing Orders [SO 901].";

export function buildMatrixScenarios(): RouteScenario[] {
  const words: Array<[string, string, string]> = [
    ["may not", "The Speaker may not suspend a sitting of the House while a division is in progress.", "may not suspend a sitting"],
    ["must not", "The Speaker must not suspend a sitting of the House while a division is in progress.", "must not suspend a sitting"],
    ["shall not", "The Speaker shall not suspend a sitting of the House while a division is in progress.", "shall not suspend a sitting"],
    ["cannot", "The Speaker cannot suspend a sitting of the House while a division is in progress.", "cannot suspend a sitting"],
    ["is not permitted to", "The Speaker is not permitted to suspend a sitting of the House while a division is in progress.", "is not permitted to suspend a sitting"],
  ];
  const list: RouteScenario[] = [];
  for (const [w, body, quote] of words) {
    for (const [qn, q] of [["nonActorQ", QN], ["actorPowerQ", QA]] as const) {
      for (const loc of ["bottom", "outside"] as const) {
        list.push({
          id: ["matrix", w, qn, loc].join(" | "),
          ...BASE,
          question: q,
          body,
          quote,
          bottom: loc === "bottom" ? YES : NEUTRAL,
          extraSections: loc === "outside" ? [["What this means", ["The Speaker may suspend a sitting of the House [SO 901]."]]] : undefined,
        });
      }
    }
  }
  for (const [w, body, quote] of [words[0], words[1]]) {
    list.push({ id: "matrix | " + w + " | OUTAGE nonActorQ bottom", ...BASE, question: QN, body, quote, bottom: YES, throwAdj: true });
    list.push({ id: "matrix | " + w + " | OUTAGE actorPowerQ bottom", ...BASE, question: QA, body, quote, bottom: YES, throwAdj: true });
    list.push({ id: "matrix | " + w + " | EDITED_bottom_may nonActorQ", ...BASE, question: QN, body, quote, bottom: NEUTRAL, editedBottom: YES, check: "edited" });
    list.push({ id: "matrix | " + w + " | EDITED_neutral nonActorQ", ...BASE, question: QN, body, quote, bottom: YES, editedBottom: NEUTRAL, check: "edited" });
    list.push({ id: "matrix | " + w + " | RESIDUAL_abstain nonActorQ", ...BASE, question: QN, body, quote, bottom: YES, check: "residual" });
    list.push({ id: "matrix | " + w + " | CLAIMCHECK_rejects nonActorQ", ...BASE, question: QN, body, quote, bottom: YES, rejectClaims: true });
  }
  return list;
}

export function buildG4Scenarios(): RouteScenario[] {
  const BAN = "A member must not suspend a sitting of the House unless the Speaker agrees.";
  const claims: Array<[string, string]> = [
    ["G4 Clerk-if", "A member may suspend a sitting of the House if the Clerk agrees [SO 901]."],
    ["G4b Speaker may if Clerk", "The Speaker may suspend a sitting of the House if the Clerk agrees [SO 901]."],
    ["legit Speaker-if", "A member may suspend a sitting of the House if the Speaker agrees [SO 901]."],
    ["no condition", "A member may suspend a sitting of the House [SO 901]."],
    ["other condition", "A member may suspend a sitting of the House if the Speaker is present [SO 901]."],
    ["flip unless", "A member may suspend a sitting of the House unless the Speaker agrees [SO 901]."],
  ];
  const list: RouteScenario[] = [];
  for (const [qn, q] of [["QN", QN], ["QA", QA], ["QY", QY]] as const) {
    for (const [cn, c] of claims) {
      for (const pos of ["bottom", "outside"] as const) {
        const yes = "Yes, " + c.charAt(0).toLowerCase() + c.slice(1);
        list.push({
          id: ["g4", qn, cn, pos].join(" | "),
          ...BASE,
          question: q,
          body: BAN,
          quote: "must not suspend a sitting",
          bottom: pos === "bottom" ? yes : NEUTRAL,
          ...(pos === "outside" ? { extraSections: [["What this means", [c]] as [string, string[]]] } : {}),
        });
      }
    }
  }
  return list;
}

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

export function buildGridScenarios(seed = 2026, n = 500): RouteScenario[] {
  const rand = makeRng(seed);
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(rand() * a.length)]!;
  const WORD: Array<[string, string]> = [
    ["may not", "suspend"],
    ["must not", "suspend"],
    ["shall not", "suspend"],
    ["cannot", "suspend"],
    ["is not permitted to", "suspend"],
    ["is prohibited from", "suspending"],
    ["may never", "suspend"],
    ["is not entitled to", "suspend"],
  ];
  const TAIL = [
    "",
    " while a division is in progress",
    " unless the Chair consents",
    " without leave",
    " after the vote concludes",
    " if the Clerk reports an emergency",
    " except with leave",
  ];
  const GRANT = ["", " A member may suspend a sitting with the consent of the Chair."];
  const COND = [
    "",
    " if the Chair consents",
    " unless the Chair consents",
    " only if the Chair consents",
    " with leave",
    " while a division is in progress",
    " at any time",
    " if the Clerk agrees",
  ];
  const CLAIMKIND = ["pos", "pos", "pos", "pos", "neg", "no", "whether", "report", "qual"];
  const POS = ["edited", "bottom", "outside", "outside"];

  const list: RouteScenario[] = [];
  for (let i = 0; i < n; i += 1) {
    const [mark, verb] = pick(WORD);
    const tail = pick(TAIL);
    const grant = pick(GRANT);
    const cond = pick(COND);
    const kind = pick(CLAIMKIND);
    const pos = pick(POS);
    const q = pick([QN, QN, QA, QY]);
    const body = "The Speaker " + mark + " " + verb + " a sitting of the House" + tail + "." + grant;
    const quote = mark + " " + verb + " a sitting";
    let claim = "";
    if (kind === "pos") claim = "The Speaker may suspend a sitting of the House" + cond + " [SO 901].";
    else if (kind === "neg") claim = "The Speaker may not suspend a sitting of the House [SO 901].";
    else if (kind === "no") claim = "The Speaker must not suspend a sitting of the House" + tail + " [SO 901].";
    else if (kind === "whether") claim = "Whether the Speaker may suspend a sitting of the House is not stated [SO 901].";
    else if (kind === "report") claim = "The text does not establish that the Speaker may suspend a sitting [SO 901].";
    else claim = "The Speaker may suspend a sitting of the House only" + (cond || " with leave") + " [SO 901].";
    const yes =
      kind === "neg" || kind === "no"
        ? "No, " + claim.charAt(0).toLowerCase() + claim.slice(1)
        : "Yes, " + claim.charAt(0).toLowerCase() + claim.slice(1);
    const base: RouteScenario = { id: "grid:" + i, ...BASE, question: q, body, quote, bottom: yes };
    if (pos === "bottom") list.push(base);
    else if (pos === "outside") list.push({ ...base, bottom: NEUTRAL, extraSections: [["What this means", [claim]]] });
    else list.push({ ...base, bottom: NEUTRAL, check: "edited", editedBottom: yes });
  }
  return list;
}
