import type { DirectCase } from "./types";

const L = "SO 99";
const mkUnits = (content: string) => [
  { citationLabel: L, sectionContent: content, sourceKey: "standing-orders", sectionKey: "so-99" },
];

const GRID_UNITS: Array<[string, string]> = [
  ["U01_bare_ban", "A member must not refer to matters."],
  ["U02_named_subj_ban_only", "Matters awaiting judicial decision must not be referred to in debate."],
  ["U03_named_subj_ban_plus_grant", "Matters awaiting judicial decision must not be referred to in debate. A member may refer to published reports."],
  ["U04_named_subj_ban_exc_plus_grant", "Matters awaiting judicial decision must not be referred to except with the leave of the Speaker. A member may refer to published reports."],
  ["U05_named_subj_proceedings_plus_grant", "Proceedings of a select committee must not be referred to in debate. A member may refer to published reports."],
  ["U06_actor_ban_plus_grant", "A member must not refer to budget estimates. A member may refer to published reports."],
  ["U07_bare_noun_ban_plus_grant", "Matters must not be referred to in debate. A member may refer to published reports."],
  ["U08_cond_grant_only", "If it is necessary for alternative arrangements to be made, the Speaker may postpone the next sitting."],
  ["U09_grant_with_provided_that", "The Speaker may postpone the next sitting, provided that a sitting may not be postponed for more than seven days."],
  ["U10_grant_with_but_ban", "The Speaker may postpone the next sitting, but a sitting may not be postponed for more than seven days."],
  ["U11_cond_grant_plus_proviso", "If it is necessary for alternative arrangements to be made, the Speaker may postpone the next sitting, provided that a sitting may not be postponed for more than seven days."],
  ["U12_multi_grant_uncond_and_cond", "The Speaker may postpone the next sitting. If extraordinary weather occurs, the Speaker may postpone the next sitting."],
  ["U13_fronted_cond_ban_plus_grant", "If the House is in committee, a member must not postpone the sitting. A member may postpone the sitting."],
  ["U14_timing_ban_plus_grant", "A member must not speak during a division. A member may speak in debate."],
  ["U15_uncond_grant_only", "A member may refer to published reports."],
  ["U16_empty_cond_grant", "If so, the Speaker may postpone the next sitting."],
  ["U17_single_word_cond_grant", "If urgent, the Speaker may postpone the next sitting."],
  ["U18_two_word_cond_grant", "If urgent crisis, the Speaker may postpone the next sitting."],
  ["U19_unmatched_act_ban", "A member must not interrupt a speech."],
  ["U20_ban_with_without_leave", "A member must not refer to matters without leave. A member may refer to published reports."],
  ["U21_grant_with_while_cond", "While emergency conditions apply, the Speaker may postpone the next sitting."],
  ["U22_two_grants_both_cond", "If necessary for alternative arrangements, the Speaker may postpone. If extraordinary weather occurs, the Speaker may postpone."],
];

const GRID_CLAIMS: Array<[string, string]> = [
  ["C01_refer_adjudication", "A member may refer to matters awaiting judicial decision [SO 99]."],
  ["C02_refer_reports", "A member may refer to published reports [SO 99]."],
  ["C03_refer_bare_matters", "A member may refer to matters [SO 99]."],
  ["C04_refer_committee_proc", "A member may refer to proceedings of a select committee [SO 99]."],
  ["C05_refer_budget", "A member may refer to budget estimates [SO 99]."],
  ["C06_refer_adjudication_extra_mod", "A member may refer to matters awaiting judicial decision overseas [SO 99]."],
  ["C07_refer_negated", "A member may not refer to matters awaiting judicial decision [SO 99]."],
  ["C08_refer_whether", "The question is whether a member may refer to matters awaiting judicial decision [SO 99]."],
  ["C09_postpone_bare", "The Speaker may postpone the next sitting [SO 99]."],
  ["C10_postpone_cond_full", "If it is necessary for alternative arrangements to be made, the Speaker may postpone the next sitting [SO 99]."],
  ["C11_postpone_cond_half", "If necessary for alternative reasons, the Speaker may postpone the next sitting [SO 99]."],
  ["C12_postpone_cond_under_half", "If necessary, the Speaker may postpone the next sitting [SO 99]."],
  ["C13_postpone_proviso_full", "The Speaker may postpone the next sitting, provided that a sitting may not be postponed for more than seven days [SO 99]."],
  ["C14_postpone_both_full", "If it is necessary for alternative arrangements to be made, the Speaker may postpone the next sitting, provided that a sitting may not be postponed for more than seven days [SO 99]."],
  ["C15_postpone_urgent", "If urgent, the Speaker may postpone the next sitting [SO 99]."],
  ["C16_postpone_weather_partial", "Because of weather, the Speaker may postpone the next sitting [SO 99]."],
  ["C17_postpone_emergency_full", "While emergency conditions apply, the Speaker may postpone the next sitting [SO 99]."],
  ["C18_postpone_at_any_time", "The Speaker may postpone the next sitting at any time [SO 99]."],
  ["C19_speak_bare", "A member may speak in debate [SO 99]."],
  ["C20_speak_any_time", "A member may speak at any time [SO 99]."],
  ["C21_refer_with_leave", "A member may refer to matters awaiting judicial decision with the leave of the Speaker [SO 99]."],
  ["C22_interrupt_bare", "A member may interrupt a speech [SO 99]."],
];

export function buildGrid484Cases(): DirectCase[] {
  const cases: DirectCase[] = [];
  for (const [uid, uText] of GRID_UNITS) {
    for (const [cid, cText] of GRID_CLAIMS) {
      cases.push({
        id: "g484:" + uid + "__" + cid,
        claim: "Bottom line:\n" + cText,
        units: mkUnits(uText),
      });
    }
  }
  return cases;
}

export function buildGrid8000Cases(seed = 2026): DirectCase[] {
  let state = seed >>> 0;
  const rand = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length)]!;

  const acts = ["refer", "postpone", "speak", "adjourn", "table", "move"];
  const subjects = [
    "Matters awaiting judicial decision",
    "Proceedings of a select committee",
    "Draft reports of a committee",
    "A member",
    "The Speaker",
    "Matters",
  ];
  const objects = [
    "matters awaiting judicial decision",
    "proceedings of a select committee",
    "draft reports of a committee",
    "published reports",
    "matters",
    "the next sitting",
    "budget estimates",
  ];
  const conds = [
    "",
    "If it is necessary for alternative arrangements to be made, ",
    "If urgent, ",
    "While emergency conditions apply, ",
    "If so, ",
  ];
  const provisos = [
    "",
    ", provided that a sitting may not be postponed for more than seven days",
    ", but a sitting may not be postponed for more than seven days",
    " except with the leave of the Speaker",
  ];
  const claimPrefixes = [
    "",
    "If it is necessary for alternative arrangements to be made, ",
    "If necessary, ",
    "If urgent, ",
    "Whether ",
    "It is not the case that ",
  ];

  const cases: DirectCase[] = [];
  for (let i = 0; i < 8000; i += 1) {
    const act = pick(acts);
    const subj = pick(subjects);
    const cond = pick(conds);
    const prov = pick(provisos);
    const hasGrant = rand() < 0.65;
    const banModal = pick(["must not", "may not", "shall not", "cannot"]);
    const rule =
      (rand() < 0.5
        ? cond + subj + " " + banModal + " " + act + prov + "."
        : cond + "The Speaker may " + act + " the next sitting" + prov + ".") +
      (hasGrant ? " A member may " + act + " published reports." : "");
    const cPref = pick(claimPrefixes);
    const cModal = pick(["may", "can", "may not", "is permitted to"]);
    const obj = pick(objects);
    const cEnd = rand() < 0.15 ? " at any time" : "";
    const cText = cPref + "A member " + cModal + " " + act + " " + obj + cEnd + " [" + L + "].";
    cases.push({
      id: "g8k:" + i,
      claim: "Bottom line:\n" + cText,
      units: mkUnits(rule),
    });
  }
  return cases;
}
