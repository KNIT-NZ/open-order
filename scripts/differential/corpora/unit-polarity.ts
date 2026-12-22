import type { DirectCase } from "./types";

const L = "SO 901";
const mkUnit = (body: string, label = L) => ({ citationLabel: label, sectionContent: body });
const mkAnswer = (claim: string) => "Bottom line:\n" + claim;

export function buildUnitPolarityCases(): DirectCase[] {
  const cases: DirectCase[] = [];
  let seq = 0;
  const add = (name: string, claim: string, units: Array<{ citationLabel: string; sectionContent: string }>, note = "") => {
    cases.push({
      id: "unit:" + seq++ + ":" + name,
      claim: mkAnswer(claim),
      units,
      note,
    });
  };
  const addSingle = (name: string, claim: string, bans: string[], note = "") => {
    add(name, claim, bans.map((b) => mkUnit(b)), note);
  };

  type Lim = { l: string; arm: string; kind: string };
  const LIMS: Lim[] = [
    { l: "unless", arm: "the Chair consents", kind: "exception" },
    { l: "except", arm: "where the Chair consents", kind: "exception" },
    { l: "other than", arm: "by consent of the Chair", kind: "exception" },
    { l: "without leave", arm: "of the Chair", kind: "exception" },
    { l: "without the leave", arm: "of the Chair", kind: "exception" },
    { l: "with leave", arm: "of the Chair", kind: "exception" },
    { l: "with the leave", arm: "of the Chair", kind: "exception" },
    { l: "only with", arm: "the consent of the Chair", kind: "exception" },
    { l: "subject to", arm: "the consent of the Chair", kind: "exception" },
    { l: "if", arm: "the Chair consents", kind: "trigger" },
    { l: "within", arm: "seven days of the vote", kind: "trigger" },
    { l: "until", arm: "the vote concludes", kind: "trigger" },
    { l: "while", arm: "a division is in progress", kind: "trigger" },
    { l: "during", arm: "a division in progress", kind: "trigger" },
    { l: "after", arm: "the vote concludes", kind: "trigger" },
    { l: "before", arm: "the vote concludes", kind: "trigger" },
    { l: "where", arm: "the Chair consents", kind: "trigger" },
    { l: "when", arm: "the Chair consents", kind: "trigger" },
  ];
  for (const x of LIMS) {
    const ban = "A member must not table the paper " + x.l + " " + x.arm + ".";
    const c = (tail: string) => "A member may table the paper " + tail + " [" + L + "].";
    addSingle("LIM_" + x.l + "_same", c(x.l + " " + x.arm), [ban], x.kind);
    addSingle("LIM_" + x.l + "_if", c("if " + x.arm), [ban], x.kind);
    addSingle("LIM_" + x.l + "_only_if", c("only if " + x.arm), [ban], x.kind);
    addSingle("LIM_" + x.l + "_and", c("and " + x.arm), [ban], x.kind);
    addSingle("LIM_" + x.l + "_none", c(""), [ban], x.kind);
  }

  const BAN_U = "A member must not table the paper unless the Chair consents.";
  addSingle("PAIR_if_if", "A member may table the paper if the Chair consents [SO 901].", ["A member must not table the paper if the Chair consents."]);
  addSingle("PAIR_unless_unless", "A member may table the paper unless the Chair consents [SO 901].", [BAN_U]);
  addSingle("PAIR_unless_if", "A member may table the paper if the Chair consents [SO 901].", [BAN_U]);
  addSingle("PAIR_unless_only_if", "A member may table the paper only if the Chair consents [SO 901].", [BAN_U]);
  addSingle("PAIR_speaker_no_cond", "The Speaker may table the paper [SO 901].", ["A member must not table the paper unless the Speaker agrees."]);
  addSingle("PAIR_clerk_agrees", "A member may table the paper if the Clerk agrees [SO 901].", ["A member must not table the paper unless the Speaker agrees."]);
  addSingle("PAIR_speaker_agrees", "A member may table the paper if the Speaker agrees [SO 901].", ["A member must not table the paper unless the Speaker agrees."]);
  addSingle("PAIR_speaker_present", "A member may table the paper if the Speaker is present [SO 901].", ["A member must not table the paper unless the Speaker agrees."]);
  addSingle("PAIR_speaker_if_clerk", "The Speaker may table the paper if the Clerk agrees [SO 901].", ["A member must not table the paper unless the Speaker agrees."]);
  addSingle("PAIR_without_with_leave", "A member may table the paper with leave [SO 901].", ["A member must not table the paper without leave."]);
  addSingle("PAIR_without_without_leave", "A member may table the paper without leave [SO 901].", ["A member must not table the paper without leave."]);
  addSingle("PAIR_without_with_leave_chair", "A member may table the paper with leave of the Chair [SO 901].", ["A member must not table the paper without leave of the Chair."]);
  addSingle("PAIR_without_with_leave_house", "A member may table the paper with the leave of the House [SO 901].", ["A member must not table the paper without leave."]);

  addSingle("B_same_unit_cond_grant", "A member may table the paper [SO 901].", ["A member must not table the paper. A member may table the paper with the consent of the Chair."]);
  add("B_two_units", "A member may table the paper [SO 901] [SO 902].", [mkUnit("A member must not table the paper."), mkUnit("A member may table the paper while the House sits.", "SO 902")]);
  addSingle("B_limited_ban_plus_grant", "A member may table the paper [SO 901].", ["A member must not table the paper after the vote. A member may table the paper."]);

  const FORMS = [
    "No member may table the paper.",
    "No member shall table the paper.",
    "A member may never table the paper.",
    "A member must never table the paper.",
    "A member is prohibited from tabling the paper.",
    "A member is prohibited from table the paper.",
    "A member is not entitled to table the paper.",
    "A member is not to table the paper.",
    "A member is forbidden to table the paper.",
    "A member is forbidden from tabling the paper.",
    "A member must refrain from tabling the paper.",
    "A member shall not be permitted to table the paper.",
    "A member may not be permitted to table the paper.",
    "Tabling of the paper is prohibited.",
    "A member is not authorised to table the paper.",
    "A member is not at liberty to table the paper.",
    "A member is barred from tabling the paper.",
    "It is not permissible for a member to table the paper.",
    "A member does not have the right to table the paper.",
    "Members cannot table the paper.",
    "A member is unable to table the paper.",
    "No paper may be tabled by a member.",
    "Nobody may table the paper.",
    "No one may table the paper.",
    "Neither member may table the paper.",
  ];
  for (const f of FORMS) addSingle("C_form", "A member may table the paper [SO 901].", [f]);

  const SILENT = [
    "A member may, with leave, table the paper [SO 901].",
    "A member may (with leave) table the paper [SO 901].",
    "A member may - subject to the rules - table the paper [SO 901].",
    "A member may: table the paper [SO 901].",
    "A member may [SO 901] table the paper.",
    "A member may also table the paper [SO 901].",
    "A member may, however, table the paper [SO 901].",
    "A member may. Table the paper [SO 901].",
    "A member may; table the paper [SO 901].",
    "A member may then table the paper [SO 901].",
  ];
  for (const c of SILENT) addSingle("D_claim", c, ["A member must not table the paper."]);

  const REPORTS = [
    "The text does not establish that a member may table the paper [SO 901].",
    "Whether a member may table the paper is not stated [SO 901].",
    "It is unclear if a member may table the paper [SO 901].",
    "The text does not say a member may table the paper [SO 901].",
    "It is not stated that a member may table the paper [SO 901].",
    "No ruling says a member may table the paper [SO 901].",
    "A member may not claim that a member may table the paper [SO 901].",
  ];
  for (const c of REPORTS) addSingle("W_claim", c, ["A member must not table the paper."]);

  const u84 = mkUnit("A member must not table the paper.", "84/2");
  add("LABEL_184_2", "A member may table the paper [184/2].", [u84]);
  add("LABEL_84_2", "A member may table the paper [84/2].", [u84]);
  add("LABEL_ISO_1", "A member may table the paper [ISO 1].", [mkUnit("A member must not table the paper.", "SO 1")]);
  add("LABEL_SO_5A", "A member may table the paper [SO 5A].", [mkUnit("A member must not table the paper.", "SO 5")]);
  add("LABEL_SO_55", "A member may table the paper [SO 55].", [mkUnit("A member must not table the paper.", "SO 5")]);
  add("LABEL_SO_5_2", "A member may table the paper [SO 5(2)].", [mkUnit("A member must not table the paper.", "SO 5")]);
  add("LABEL_84_2_and_184_2", "A member may table the paper [184/2].", [u84, mkUnit("A member may table the paper.", "184/2")]);

  return cases;
}
