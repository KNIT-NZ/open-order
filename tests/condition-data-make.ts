import { reviewDigest, sealFieldSet, type FieldSet, type Limb, type PointerBlock, type Span } from "../lib/condition-data/schema";

export type FixtureFile = {
  synthetic: true;
  unit_key: string;
  unit_text: string;
  field_set: FieldSet;
  manifest_entry: {
    file: string;
    section_sha256: string;
    field_set_sha256: string;
    review_sha256: { doctrine: string; keys: string };
  };
};

const ZERO = "0".repeat(64);
const Z8 = "00000000";

function at(text: string, needle: string): Span {
  const start = text.indexOf(needle);
  if (start < 0) throw new Error(`missing span: ${needle}`);
  return [start, start + needle.length];
}

function pointer(host: string, ordinal: number, attaches: string[], mode: "node" | "subtree", kind: PointerBlock["scope_end"]["kind"], atKey: string): PointerBlock {
  const hostRole = host.endsWith("~lead") ? "lead" : host.endsWith("~close") ? "close" : "body";
  return {
    rec: `${host}|${ordinal}`,
    host,
    host_role: hostRole,
    attaches_to: attaches,
    scope_mode: mode,
    scope_end: { kind, at: atKey },
    narrowed: false,
    refs: [],
    revoked_hit: false,
  };
}

function limb(id: string, span: Span, key: string | null, forms: string[], lemmas: string[][] = []): Limb {
  return { id, key, span, span_sha: Z8, carry_forms: forms, fixed_forms: forms, lemmas };
}

function shell(unit: string, label: string, text: string, body: Omit<FieldSet, "schema_version" | "unit_key" | "citation_label" | "section_sha256" | "corpus_blob" | "field_set_sha256" | "provenance" | "review">): FixtureFile {
  const draft: FieldSet = {
    schema_version: "condition-data/1",
    unit_key: unit,
    citation_label: label,
    section_sha256: ZERO,
    corpus_blob: "synthetic-corpus",
    field_set_sha256: ZERO,
    ...body,
    provenance: { generator: "condition-data-fixture", corpus_blob: "synthetic-corpus", section_sha256: ZERO },
    review: [],
  };
  const fieldSet = sealFieldSet(draft, text);
  const [doctrine, keys] = fieldSet.review;
  return {
    synthetic: true,
    unit_key: unit,
    unit_text: text,
    field_set: fieldSet,
    manifest_entry: {
      file: `${unit}.json`,
      section_sha256: fieldSet.section_sha256,
      field_set_sha256: fieldSet.field_set_sha256,
      review_sha256: { doctrine: reviewDigest(doctrine), keys: reviewDigest(keys) },
    },
  };
}

export function fixtureA(): FixtureFile {
  const text = "(4) If the clerk has lodged the notice, or the chair has waived lodging,—\n(a) the committee must meet within five days:\n(b) the secretary may circulate the agenda.";
  const cond = at(text, "If the clerk has lodged the notice, or the chair has waived lodging");
  const a = "so-9001(4)(a)";
  const b = "so-9001(4)(b)";
  return shell("so-9001", "SO 9001", text, {
    nodes: [
      { key: "so-9001", ord: 0, parent: null },
      { key: "so-9001(4)", ord: 1, parent: "so-9001" },
      { key: "so-9001(4)~lead", ord: 2, parent: "so-9001(4)" },
      { key: a, ord: 3, parent: "so-9001(4)" },
      { key: b, ord: 4, parent: "so-9001(4)" },
    ],
    lead_ins: [{
      key: "so-9001(4)~lead",
      lead_in_type: "consequent_gate",
      close_key: null,
      close_role: null,
      item_roles: { [a]: "consequent", [b]: "consequent" },
    }],
    provisions: [
      provision(a, a, at(text, "(a) the committee must meet within five days:"), "duty", "must", "committee", "act-meet", ["C1"], [], []),
      provision(b, b, at(text, "(b) the secretary may circulate the agenda."), "permission", "may", "secretary", "act-circulate", ["C1"], [], []),
    ],
    conditions: [{
      ...pointer("so-9001(4)~lead", 1, [a, b], "subtree", "list_end", b),
      id: "C1",
      placement: "lead_in",
      polarity: "if",
      connective: "any",
      opinion_holder: null,
      span: cond,
      span_sha: Z8,
      limbs: [
        limb("C1.1", at(text, "the clerk has lodged the notice"), null, ["lodged the notice"]),
        limb("C1.2", at(text, "the chair has waived lodging"), null, ["waived lodging"]),
      ],
      entailed_by: [],
    }],
    exceptions: [],
    qualifiers: [],
  });
}

export function fixtureB(): FixtureFile {
  const text = "(2) The registrar may withhold a paper if, in the registrar's opinion,—\n(a) the paper is incomplete; and\n(b) the applicant has been told.";
  const lead = "so-9002(2)~lead";
  const a = "so-9002(2)(a)";
  const b = "so-9002(2)(b)";
  return shell("so-9002", "SO 9002", text, {
    nodes: [
      { key: "so-9002", ord: 0, parent: null },
      { key: "so-9002(2)", ord: 1, parent: "so-9002" },
      { key: lead, ord: 2, parent: "so-9002(2)" },
      { key: a, ord: 3, parent: "so-9002(2)" },
      { key: b, ord: 4, parent: "so-9002(2)" },
    ],
    lead_ins: [{
      key: lead,
      lead_in_type: "provision",
      close_key: null,
      close_role: null,
      item_roles: { [a]: "limb", [b]: "limb" },
    }],
    provisions: [
      provision("so-9002(2)", lead, at(text, "(2) The registrar may withhold a paper if, in the registrar's opinion,—"), "permission", "may", "registrar", "act-withhold", ["C2"], [], ["Q2o"]),
    ],
    conditions: [{
      ...pointer(lead, 1, [lead], "node", "node_end", lead),
      id: "C2",
      placement: "lead_in",
      polarity: "if",
      connective: "all",
      opinion_holder: "registrar",
      span: at(text, "(a) the paper is incomplete; and\n(b) the applicant has been told."),
      span_sha: Z8,
      limbs: [
        limb("C2.a", at(text, "the paper is incomplete"), a, ["incomplete"]),
        limb("C2.b", at(text, "the applicant has been told"), b, ["been told"]),
      ],
      entailed_by: [],
    }],
    exceptions: [],
    qualifiers: [{
      ...pointer(lead, 2, [lead], "node", "node_end", lead),
      id: "Q2o",
      attaches_to_cond: "C2",
      type: "opinion",
      holder_id: "registrar",
      span: at(text, "in the registrar's opinion"),
      span_sha: Z8,
      carry_forms: ["in the registrar's opinion"],
    }],
  });
}

export function fixtureC(): FixtureFile {
  const text = "(1) The secretary must table the return if the committee has sat, before the next sitting.";
  const pin = "so-9003(1)";
  const cond = at(text, "if the committee has sat");
  return shell("so-9003", "SO 9003", text, {
    nodes: [
      { key: "so-9003", ord: 0, parent: null },
      { key: pin, ord: 1, parent: "so-9003" },
    ],
    lead_ins: [],
    provisions: [
      provision(pin, pin, at(text, "(1) The secretary must table the return"), "duty", "must", "secretary", "act-table", ["C3"], [], ["Q3t"]),
    ],
    conditions: [{
      ...pointer(pin, 1, [pin], "node", "node_end", pin),
      id: "C3",
      placement: "inline",
      polarity: "if",
      connective: "single",
      opinion_holder: null,
      span: cond,
      span_sha: Z8,
      limbs: [limb("C3.1", cond, null, ["the committee has sat"], [["sit", "sits", "sat", "sitting"]])],
      entailed_by: [],
    }],
    exceptions: [],
    qualifiers: [{
      ...pointer(pin, 2, [pin], "node", "node_end", pin),
      id: "Q3t",
      attaches_to_cond: null,
      type: "time",
      holder_id: null,
      span: at(text, "before the next sitting"),
      span_sha: Z8,
      carry_forms: ["before the next sitting"],
    }],
  });
}

export function fixtureD(): FixtureFile {
  const text = "(1) A member may move a motion.\n(2) Despite paragraph (1), a member may not move a motion after the adjournment.\n(3) If a motion is moved, the clerk must record it.";
  const exc = at(text, "Despite paragraph (1), a member may not move a motion after the adjournment.");
  const cond = at(text, "If a motion is moved");
  return shell("so-9004", "SO 9004", text, {
    nodes: [
      { key: "so-9004", ord: 0, parent: null },
      { key: "so-9004(1)", ord: 1, parent: "so-9004" },
      { key: "so-9004(2)", ord: 2, parent: "so-9004" },
      { key: "so-9004(3)", ord: 3, parent: "so-9004" },
    ],
    lead_ins: [],
    provisions: [
      provision("so-9004(1)", "so-9004(1)", at(text, "(1) A member may move a motion."), "permission", "may", "member", "act-move", [], ["E4"], []),
      provision("so-9004(2)", "so-9004(2)", at(text, "(2) Despite paragraph (1), a member may not move a motion after the adjournment."), "prohibition", "may_not", "member", "act-move-late", [], [], []),
      provision("so-9004(3)", "so-9004(3)", at(text, "(3) If a motion is moved, the clerk must record it."), "duty", "must", "clerk", "act-record", ["C4"], [], []),
    ],
    conditions: [{
      ...pointer("so-9004(3)", 2, ["so-9004(3)"], "node", "node_end", "so-9004(3)"),
      id: "C4",
      placement: "inline",
      polarity: "if",
      connective: "single",
      opinion_holder: null,
      span: cond,
      span_sha: Z8,
      limbs: [limb("C4.1", cond, null, ["a motion is moved"])],
      entailed_by: [],
    }],
    exceptions: [{
      ...pointer("so-9004(2)", 1, ["so-9004(1)"], "node", "node_end", "so-9004(2)"),
      refs: [{ target: "so-9004(1)", relation: "sibling", form: "absolute" }],
      id: "E4",
      by_pin: "so-9004(2)",
      effect: "disapplies",
      targets: ["so-9004(1)"],
      polarity: "where",
      connective: "single",
      opinion_holder: null,
      span: exc,
      span_sha: Z8,
      limbs: [limb("E4.1", exc, null, ["after the adjournment"])],
    }],
    qualifiers: [],
  });
}

export function fixtureE(): FixtureFile {
  const text = "(1)(c) The sitting is suspended during an emergency.\n(2) The chair may adjourn the sitting under paragraph (1)(c).";
  const cond = at(text, "under paragraph (1)(c)");
  return shell("so-9005", "SO 9005", text, {
    nodes: [
      { key: "so-9005", ord: 0, parent: null },
      { key: "so-9005(1)", ord: 1, parent: "so-9005" },
      { key: "so-9005(1)(c)", ord: 2, parent: "so-9005(1)" },
      { key: "so-9005(2)", ord: 3, parent: "so-9005" },
    ],
    lead_ins: [],
    provisions: [
      provision("so-9005(1)(c)", "so-9005(1)(c)", at(text, "(1)(c) The sitting is suspended during an emergency."), "statement", "is", null, "act-suspend", [], [], []),
      provision("so-9005(2)", "so-9005(2)", at(text, "(2) The chair may adjourn the sitting under paragraph (1)(c)."), "permission", "may", "chair", "act-adjourn", ["C5"], [], []),
    ],
    conditions: [{
      ...pointer("so-9005(2)", 1, ["so-9005(2)"], "node", "node_end", "so-9005(2)"),
      refs: [{ target: "so-9005(1)(c)", relation: "in_unit", form: "absolute" }],
      id: "C5",
      placement: "cross_ref",
      polarity: "where",
      connective: "single",
      opinion_holder: null,
      span: cond,
      span_sha: Z8,
      limbs: [limb("C5.1", cond, null, ["during an emergency"])],
      entailed_by: [{
        id: "E5r",
        cond_id: "C5",
        basis: "fixed_by_reference",
        form_ref: "so-9005(1)(c)",
        establishes_all_limbs: true,
        requires: [],
        reviewed_by: ["doctrine", "keys"],
      }],
    }],
    exceptions: [],
    qualifiers: [],
  });
}

export function fixtureESibling(): FixtureFile {
  const text = "(1) The deputy may note the time.";
  return shell("so-9005a", "SO 9005A", text, {
    nodes: [
      { key: "so-9005a", ord: 0, parent: null },
      { key: "so-9005a(1)", ord: 1, parent: "so-9005a" },
    ],
    lead_ins: [],
    provisions: [
      provision("so-9005a(1)", "so-9005a(1)", at(text, "(1) The deputy may note the time."), "permission", "may", "deputy", "act-note", [], [], []),
    ],
    conditions: [],
    exceptions: [],
    qualifiers: [],
  });
}

export function fixtureF(deontic: "may" | "is"): FixtureFile {
  const text = deontic === "may"
    ? "The chair may accept a point of order during the count."
    : "The chair accepts a point of order during the count.";
  const kind = deontic === "may" ? "permission" : "statement";
  return shell("sr-901-1", deontic === "may" ? "SR 901/1" : "SR 901/1 copula", text, {
    nodes: [{ key: "sr-901-1", ord: 0, parent: null }],
    lead_ins: [],
    provisions: [
      provision("sr-901-1", "sr-901-1", at(text, text), kind, deontic, "chair", "act-accept", [], [], [], "ruling"),
    ],
    conditions: [],
    exceptions: [],
    qualifiers: [],
  });
}

function provision(
  pin: string,
  host: string,
  span: Span,
  kind: FieldSet["provisions"][number]["kind"],
  deontic: FieldSet["provisions"][number]["deontic"],
  holder: string | null,
  act: string,
  conditions: string[],
  exceptions: string[],
  qualifiers: string[],
  source: FieldSet["provisions"][number]["source"] = "so",
): FieldSet["provisions"][number] {
  return {
    pin_key: pin,
    host,
    span,
    span_sha: Z8,
    kind,
    holder_id: holder,
    act_id: act,
    act_terms: [],
    deontic,
    source,
    conditions,
    exceptions,
    qualifiers,
    complement: null,
  };
}

export function fixtureContentArm(): FixtureFile {
  const text = "(1) The clerk must note the paper.\n(2) A paper must state—\n(a) the date;\n(b) the title.";
  const lead = "so-9006(2)~lead";
  const cond = at(text, "the date");
  return shell("so-9006", "SO 9006", text, {
    nodes: [
      { key: "so-9006", ord: 0, parent: null },
      { key: "so-9006(1)", ord: 1, parent: "so-9006" },
      { key: "so-9006(2)", ord: 2, parent: "so-9006" },
      { key: lead, ord: 3, parent: "so-9006(2)" },
      { key: "so-9006(2)(a)", ord: 4, parent: "so-9006(2)" },
      { key: "so-9006(2)(b)", ord: 5, parent: "so-9006(2)" },
    ],
    lead_ins: [{
      key: lead,
      lead_in_type: "provision",
      close_key: null,
      close_role: null,
      item_roles: { "so-9006(2)(a)": "record", "so-9006(2)(b)": "record" },
    }],
    provisions: [
      provision("so-9006(1)", "so-9006(1)", at(text, "(1) The clerk must note the paper."), "duty", "must", "clerk", "act-note", [], [], []),
      provision("so-9006(2)", lead, at(text, "(2) A paper must state—"), "duty", "must", "clerk", "act-state", ["C6"], [], []),
    ],
    conditions: [{
      ...pointer(lead, 1, [lead], "node", "node_end", lead),
      id: "C6",
      placement: "lead_in",
      polarity: "if",
      connective: "single",
      opinion_holder: null,
      span: cond,
      span_sha: Z8,
      limbs: [limb("C6.1", cond, null, ["the date"])],
      entailed_by: [],
    }],
    exceptions: [],
    qualifiers: [],
  });
}

export function allFixtures(): FixtureFile[] {
  return [fixtureA(), fixtureB(), fixtureC(), fixtureD(), fixtureE(), fixtureESibling(), fixtureF("may"), fixtureF("is")];
}
