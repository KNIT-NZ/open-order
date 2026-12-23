import { conditionDataCalls } from "@/lib/condition-data/flag";
import { covers, type ScopeMode } from "@/lib/condition-data/keys";
import type { Claim, PlanInput, Sentence } from "@/lib/condition-data/declaration";
import type {
  Condition,
  Deontic,
  ExceptionRecord,
  FieldSet,
  ItemRole,
  PointerBlock,
  Provision,
  Qualifier,
} from "@/lib/condition-data/schema";
import type { LoadResult, UnsealedReason } from "@/lib/condition-data/loader";

export type FailCode =
  | "CF-FIELDS-UNSEALED"
  | "CF-PIN-AMBIG"
  | "CF-LIMB-AS-PROVISION"
  | "CF-WRONG-UNIT"
  | "CF-HOLDER"
  | "CF-DECL-MISSING"
  | "CF-DECL-INVALID"
  | "CF-NO-CARRY"
  | "CF-LIMB-DROP"
  | "CF-CONN-FLIP"
  | "CF-OPINION-DROP"
  | "CF-DECL-UNANCHORED"
  | "CF-POLARITY"
  | "CF-EXC-DROP"
  | "CF-RO1";

export type TraceReason =
  | "ok"
  | "unit_unsealed"
  | "provision_absent_from_sealed_set"
  | "section_sha_mismatch"
  | "unknown_polarity"
  | "invalid_decl_id"
  | "pin_ambiguous"
  | "limb_as_provision"
  | "cite_mismatch"
  | "wrong_unit"
  | "holder_conflict"
  | "holder_mismatch"
  | "decl_missing"
  | "no_carry"
  | "limb_drop"
  | "conn_flip"
  | "opinion_drop"
  | "unanchored"
  | "exc_drop"
  | "ro1";

export type TraceNote = {
  unit_key: string;
  pin_key: string | null;
  pack_section_sha256: string | null;
  field_set_sha256: string | null;
  primary_code: FailCode | null;
  recorded_codes: FailCode[];
  reason: TraceReason;
};

export type VerifyInput = {
  load: LoadResult;
  unitText: string;
  claim: Claim | null;
  sentences: Sentence[];
  plan: PlanInput;
  /** Served answer, used when no claim is declared for a holder provision. */
  answerText?: string;
};

export type VerifyResult = {
  outcome: "pass" | "withhold";
  primary_code: FailCode | null;
  recorded_codes: FailCode[];
  trace: TraceNote;
};

const MAIN_CLAUSE = new Set<Deontic>(["must", "must_not", "may", "may_not", "nothing_requires"]);

const POLARITY: Record<Deontic, "yes" | "no"> = {
  must: "yes",
  may: "yes",
  is: "yes",
  must_not: "no",
  may_not: "no",
  nothing_requires: "no",
  is_not: "no",
};

function unsealedReason(reason: UnsealedReason): TraceReason {
  if (reason === "section_sha_mismatch") return "section_sha_mismatch";
  return "unit_unsealed";
}

function result(input: {
  unitKey: string;
  pin: string | null;
  sectionSha: string | null;
  fieldSha: string | null;
  codes: FailCode[];
  reason: TraceReason;
}): VerifyResult {
  const primary = input.codes[0] ?? null;
  const trace: TraceNote = {
    unit_key: input.unitKey,
    pin_key: input.pin,
    pack_section_sha256: input.sectionSha,
    field_set_sha256: input.fieldSha,
    primary_code: primary,
    recorded_codes: input.codes,
    reason: primary === null ? "ok" : input.reason,
  };
  return {
    outcome: primary === null ? "pass" : "withhold",
    primary_code: primary,
    recorded_codes: input.codes,
    trace,
  };
}

function roleOf(fieldSet: FieldSet, key: string): ItemRole | null {
  for (const lead of fieldSet.lead_ins) {
    const role = lead.item_roles[key];
    if (role) return role;
  }
  return null;
}

function coversTarget(record: PointerBlock, target: string): boolean {
  return record.attaches_to.some((key) => covers(key, record.scope_mode as ScopeMode, target));
}

function attachedTo(record: PointerBlock, provision: Provision): boolean {
  return coversTarget(record, provision.pin_key) || coversTarget(record, provision.host);
}

function exceptionApplies(exception: ExceptionRecord, provision: Provision): boolean {
  if (provision.exceptions.includes(exception.id)) return true;
  if (attachedTo(exception, provision)) return true;
  return exception.targets.some((key) => covers(key, "subtree", provision.pin_key) || covers(key, "subtree", provision.host));
}

function attachedConditions(fieldSet: FieldSet, provision: Provision): Condition[] {
  return fieldSet.conditions.filter((condition) => attachedTo(condition, provision));
}

function attachedQualifiers(fieldSet: FieldSet, provision: Provision): Qualifier[] {
  const conditions = attachedConditions(fieldSet, provision);
  const conditionIds = new Set(conditions.map((condition) => condition.id));
  return fieldSet.qualifiers.filter((qualifier) =>
    attachedTo(qualifier, provision)
    || (qualifier.attaches_to_cond !== null && conditionIds.has(qualifier.attaches_to_cond)));
}

/** The bottom-line paragraph only: later sections are not the act assignment. */
function bottomLineBody(answerText: string): string {
  const text = String(answerText ?? "").replace(/\r\n/g, "\n");
  const header = /bottom line:[ \t]*/i.exec(text);
  const rest = (header ? text.slice(header.index + header[0].length) : text).split("\n").map((line) => line.trim());
  let start = 0;
  while (start < rest.length && rest[start].length === 0) start += 1;
  const lines: string[] = [];
  for (let index = start; index < rest.length; index += 1) {
    const line = rest[index];
    if (line.length === 0 || (index > start && /^[A-Z][A-Za-z ]{0,40}:(?:\s|$)/.test(line))) break;
    lines.push(line);
  }
  return lines.join("\n");
}

function stripCitationBrackets(text: string): string {
  return text.replace(/\[[^\]]*\]/g, " ");
}

/** Yes. or No. A question mark does not decide polarity. */
function polarityOpeners(body: string): Array<"yes" | "no"> {
  const openers: Array<"yes" | "no"> = [];
  for (const sentence of body.split(/(?<=[.!?])\s+|\n+/)) {
    const match = /^(yes|no)(?=[.,]|$)/i.exec(sentence.trim());
    if (match) openers.push(match[1].toLowerCase() === "yes" ? "yes" : "no");
  }
  return openers;
}

const MODAL_SOURCE = "\\b(?:cannot|can not|(?:may|must|shall|can)\\s+not|may|must|shall|can)\\b";

function modalPattern(): RegExp {
  return new RegExp(MODAL_SOURCE, "gi");
}

function modalDirections(body: string): Array<"yes" | "no"> {
  const directions: Array<"yes" | "no"> = [];
  for (const match of body.matchAll(modalPattern())) {
    directions.push(/\bnot\b|cannot/i.test(match[0]) ? "no" : "yes");
  }
  return directions;
}

/** The whole bottom line, not only its first word, agrees with the sealed polarity. */
function polarityAgrees(body: string, sealed: "yes" | "no"): boolean {
  const openers = polarityOpeners(body);
  if (openers.length === 0 || openers.some((item) => item !== sealed)) return false;
  return modalDirections(body).every((item) => item === sealed);
}

const ACTOR_SKIP = new Set(["the", "a", "an", "yes", "no"]);

/** The head of the noun phrase immediately before one modal. Possessives and compounds stay whole. */
function clauseActor(before: string): string | null {
  const text = before.replace(/^(?:yes|no)[.,]?\s*/i, "").trim();
  if (!text) return null;
  const tokens = text.split(/\s+/).map((token) => token.replace(/^[("]+|[)",:;.]+$/g, "").replace(/['\u2019]/g, "'")).filter(Boolean);
  const content = tokens.filter((token) => !ACTOR_SKIP.has(token.toLowerCase()));
  if (content.length === 0 || content.some((token) => token.toLowerCase() === "not")) return null;
  const actor = content.map((token) => token.toLowerCase()).join(" ");
  if (actor.includes("'") || actor.includes("-")) return null;
  return actor;
}

/**
 * Actors of the bottom line's modal clauses. Ambiguous when a clause has several modals,
 * no recoverable actor, or more than one distinct actor.
 */
function bottomLineActors(body: string): { actors: string[]; ambiguous: boolean } {
  const actors: string[] = [];
  for (const sentence of stripCitationBrackets(body).split(/(?<=[.!?])\s+|\n+/)) {
    const matches = [...sentence.matchAll(modalPattern())];
    if (matches.length === 0) continue;
    if (matches.length > 1) return { actors, ambiguous: true };
    const actor = clauseActor(sentence.slice(0, matches[0].index ?? 0));
    if (!actor) return { actors, ambiguous: true };
    actors.push(actor);
  }
  if (actors.length === 0) return { actors, ambiguous: true };
  const distinct = new Set(actors);
  return { actors, ambiguous: distinct.size > 1 };
}

function holderIsActor(body: string, holderId: string): boolean {
  const found = bottomLineActors(body);
  if (found.ambiguous) return false;
  const wanted = holderId.toLowerCase();
  return found.actors.every((actor) => actor === wanted);
}

function hasAttachedRecord(fieldSet: FieldSet, provision: Provision): boolean {
  if (attachedConditions(fieldSet, provision).length > 0) return true;
  if (attachedQualifiers(fieldSet, provision).length > 0) return true;
  return fieldSet.exceptions.some((exception) => exceptionApplies(exception, provision));
}

function typeBLead(fieldSet: FieldSet, condition: Condition): boolean {
  return fieldSet.lead_ins.some((lead) =>
    lead.lead_in_type === "provision" && (lead.key === condition.host || condition.attaches_to.includes(lead.key)));
}

function nearestProvision(fieldSet: FieldSet, key: string): Provision | null {
  let current: string | null = key;
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    seen.add(current);
    const found = fieldSet.provisions.find((provision) => provision.pin_key === current);
    if (found) return found;
    const node = fieldSet.nodes.find((item) => item.key === current);
    current = node?.parent ?? null;
  }
  return null;
}

function holdersOf(fieldSet: FieldSet, provision: Provision): string[] {
  const found = new Set<string>();
  for (const condition of fieldSet.conditions) {
    if (attachedTo(condition, provision) && condition.opinion_holder) found.add(condition.opinion_holder);
  }
  for (const qualifier of fieldSet.qualifiers) {
    if (attachedTo(qualifier, provision) && qualifier.holder_id) found.add(qualifier.holder_id);
  }
  for (const exception of fieldSet.exceptions) {
    if (attachedTo(exception, provision) && exception.opinion_holder) found.add(exception.opinion_holder);
  }
  return [...found];
}

/**
 * Structural check of one claim against one sealed or unsealed unit.
 * It reads structured fields only. A failure withholds; a pass adds nothing.
 */
export function verifyConditionClaim(input: VerifyInput): VerifyResult {
  conditionDataCalls.verify += 1;
  const codes: FailCode[] = [];
  const add = (code: FailCode) => {
    if (!codes.includes(code)) codes.push(code);
  };
  let reason: TraceReason = "ok";
  const setReason = (next: TraceReason) => {
    if (reason === "ok") reason = next;
  };
  const unitKey = input.load.status === "sealed" ? input.load.fieldSet.unit_key : input.load.unit_key;
  if (input.load.status !== "sealed") {
    add("CF-FIELDS-UNSEALED");
    setReason(unsealedReason(input.load.reason));
    return result({
      unitKey,
      pin: null,
      sectionSha: null,
      fieldSha: null,
      codes,
      reason,
    });
  }
  const fieldSet = input.load.fieldSet;
  const claim = input.claim;
  if (!claim) {
    if (fieldSet.provisions.some((provision) => hasAttachedRecord(fieldSet, provision))) {
      add("CF-DECL-MISSING");
      setReason("decl_missing");
    }
    const body = bottomLineBody(input.answerText ?? "");
    for (const provision of fieldSet.provisions) {
      const attachedHolders = holdersOf(fieldSet, provision);
      if (attachedHolders.length >= 2) {
        add("CF-HOLDER");
        setReason("holder_conflict");
      }
      const holder = provision.holder_id ?? (attachedHolders.length === 1 ? attachedHolders[0] : null);
      if (holder !== null && !holderIsActor(body, holder)) {
        add("CF-HOLDER");
        setReason("holder_mismatch");
      }
      if (!polarityAgrees(body, POLARITY[provision.deontic])) {
        add("CF-POLARITY");
        setReason("unknown_polarity");
      }
    }
    return result({
      unitKey,
      pin: null,
      sectionSha: fieldSet.section_sha256,
      fieldSha: fieldSet.field_set_sha256,
      codes,
      reason,
    });
  }

  const sentence = input.sentences.find((item) => item.idx === claim.claim_sentence_idx);
  if (!sentence || sentence.role !== "rule" || !sentence.in_bottom_line || sentence.cited_cpk !== claim.cited_cpk) {
    add("CF-DECL-INVALID");
    setReason("cite_mismatch");
  }

  let provision: Provision | null = null;
  const cited = claim.cited_cpk;
  const inNodes = fieldSet.nodes.some((node) => node.key === cited);
  const role = roleOf(fieldSet, cited);
  if (role === "limb") {
    add("CF-LIMB-AS-PROVISION");
    setReason("limb_as_provision");
  } else if (role === "act_part") {
    const matches = fieldSet.provisions.filter((item) => item.act_terms.includes(cited));
    if (matches.length !== 1) {
      add("CF-PIN-AMBIG");
      setReason("pin_ambiguous");
    } else provision = matches[0];
  } else if (role === "record" || role === "term") {
    provision = nearestProvision(fieldSet, cited);
    if (!provision) {
      add("CF-FIELDS-UNSEALED");
      setReason("provision_absent_from_sealed_set");
    }
  } else if (cited === fieldSet.unit_key) {
    const matches = fieldSet.provisions.filter((item) => item.act_id === input.plan.act_id);
    if (matches.length !== 1) {
      add("CF-PIN-AMBIG");
      setReason("pin_ambiguous");
    } else provision = matches[0];
  } else if (!inNodes) {
    add("CF-PIN-AMBIG");
    setReason("pin_ambiguous");
  } else {
    provision = fieldSet.provisions.find((item) => item.pin_key === cited) ?? null;
    if (!provision) {
      add("CF-FIELDS-UNSEALED");
      setReason("provision_absent_from_sealed_set");
    }
  }

  const knownIds = new Set<string>();
  for (const condition of fieldSet.conditions) {
    knownIds.add(condition.id);
    for (const limb of condition.limbs) knownIds.add(limb.id);
    for (const pair of condition.entailed_by) knownIds.add(pair.id);
  }
  for (const exception of fieldSet.exceptions) {
    knownIds.add(exception.id);
    for (const limb of exception.limbs) knownIds.add(limb.id);
  }
  for (const qualifier of fieldSet.qualifiers) knownIds.add(qualifier.id);

  const conditionById = (id: string) => fieldSet.conditions.find((condition) => condition.id === id) ?? null;
  const fixedOk = (entry: Claim["fixed_by_question"][number]) => input.plan.fixed_conditions.some((item) =>
    item.cond_id === entry.cond_id && item.sense === "met" && entry.limb_ids.every((limb) => item.limb_ids.includes(limb)));
  const pairOf = (condId: string, entailedId: string) => {
    const condition = conditionById(condId);
    return condition?.entailed_by.find((pair) => pair.id === entailedId) ?? null;
  };
  const limbDeclared = (condId: string, limbId: string) =>
    claim.carried.some((entry) => entry.cond_id === condId && entry.condition_sense === "affirmed" && entry.limb_ids.includes(limbId))
    || claim.fixed_by_question.some((entry) => entry.cond_id === condId && entry.sense === "met" && fixedOk(entry) && entry.limb_ids.includes(limbId));
  const conditionCovered = (condId: string) =>
    claim.carried.some((entry) => entry.cond_id === condId && entry.condition_sense === "affirmed")
    || claim.entailed.some((entry) => entry.cond_id === condId && entry.condition_sense === "affirmed" && pairOf(condId, entry.entailed_by_id))
    || claim.fixed_by_question.some((entry) => entry.cond_id === condId && entry.sense === "met" && fixedOk(entry));
  const qualDeclared = (qualId: string) =>
    claim.carried.some((entry) => entry.condition_sense === "affirmed" && entry.qual_ids.includes(qualId))
    || claim.fixed_by_question.some((entry) => entry.sense === "met" && fixedOk(entry) && entry.qual_ids.includes(qualId));

  const declaredSomething = claim.carried.length + claim.fixed_by_question.length + claim.entailed.length + claim.exceptions_addressed.length > 0;

  if (provision) {
    if (claim.act.act_id !== provision.act_id || claim.act.act_id !== input.plan.act_id) {
      add("CF-WRONG-UNIT");
      setReason("wrong_unit");
    }
    const attachedHolders = holdersOf(fieldSet, provision);
    if (attachedHolders.length >= 2) {
      add("CF-HOLDER");
      setReason("holder_conflict");
    }
    const holder = provision.holder_id ?? (attachedHolders.length === 1 ? attachedHolders[0] : null);
    if (holder !== null) {
      if (claim.holder_id === null) {
        add("CF-DECL-MISSING");
        setReason("decl_missing");
      } else if (claim.holder_id !== holder || claim.holder_id !== input.plan.actor_id) {
        add("CF-HOLDER");
        setReason("holder_mismatch");
      }
    } else if (claim.holder_id !== null) {
      add("CF-HOLDER");
      setReason("holder_mismatch");
    }
  }

  const checkDeclaredId = (id: string) => {
    if (!knownIds.has(id)) {
      add("CF-DECL-INVALID");
      setReason("invalid_decl_id");
    }
  };
  for (const entry of claim.carried) {
    checkDeclaredId(entry.cond_id);
    const condition = conditionById(entry.cond_id);
    for (const limbId of entry.limb_ids) {
      checkDeclaredId(limbId);
      if (condition && !condition.limbs.some((limb) => limb.id === limbId)) {
        add("CF-DECL-INVALID");
        setReason("invalid_decl_id");
      }
    }
    for (const qualId of entry.qual_ids) {
      checkDeclaredId(qualId);
      const qualifier = fieldSet.qualifiers.find((item) => item.id === qualId);
      if (!qualifier || (qualifier.attaches_to_cond !== null && qualifier.attaches_to_cond !== entry.cond_id)) {
        add("CF-DECL-INVALID");
        setReason("invalid_decl_id");
      }
    }
    if (provision && condition && !attachedTo(condition, provision)) {
      add("CF-DECL-INVALID");
      setReason("invalid_decl_id");
    }
  }
  for (const entry of claim.fixed_by_question) {
    checkDeclaredId(entry.cond_id);
    const condition = conditionById(entry.cond_id);
    for (const limbId of entry.limb_ids) {
      checkDeclaredId(limbId);
      if (condition && !condition.limbs.some((limb) => limb.id === limbId)) {
        add("CF-DECL-INVALID");
        setReason("invalid_decl_id");
      }
    }
    for (const qualId of entry.qual_ids) {
      checkDeclaredId(qualId);
      const qualifier = fieldSet.qualifiers.find((item) => item.id === qualId);
      if (!qualifier || (qualifier.attaches_to_cond !== null && qualifier.attaches_to_cond !== entry.cond_id)) {
        add("CF-DECL-INVALID");
        setReason("invalid_decl_id");
      }
    }
    if (entry.sense === "met" && !fixedOk(entry)) {
      add("CF-DECL-INVALID");
      setReason("invalid_decl_id");
    }
    if (provision && condition && !attachedTo(condition, provision)) {
      add("CF-DECL-INVALID");
      setReason("invalid_decl_id");
    }
  }
  for (const entry of claim.entailed) {
    checkDeclaredId(entry.cond_id);
    checkDeclaredId(entry.entailed_by_id);
    const condition = conditionById(entry.cond_id);
    if (condition && !condition.entailed_by.some((pair) => pair.id === entry.entailed_by_id)) {
      add("CF-DECL-INVALID");
      setReason("invalid_decl_id");
    }
    if (provision && condition && !attachedTo(condition, provision)) {
      add("CF-DECL-INVALID");
      setReason("invalid_decl_id");
    }
  }
  for (const entry of claim.exceptions_addressed) checkDeclaredId(entry.exc_id);

  const runRecords = Boolean(provision && (hasAttachedRecord(fieldSet, provision) || declaredSomething));
  if (provision && runRecords) {
    const conditions = attachedConditions(fieldSet, provision);
    for (const entry of [...claim.carried, ...claim.entailed]) {
      if (entry.condition_sense !== "affirmed") {
        add("CF-NO-CARRY");
        setReason("no_carry");
      }
    }
    for (const entry of claim.fixed_by_question) {
      if (entry.sense === "not_met") {
        add("CF-NO-CARRY");
        setReason("no_carry");
      }
    }
    for (const condition of conditions) {
      if (!conditionCovered(condition.id)) {
        add("CF-NO-CARRY");
        setReason("no_carry");
      }
      const carried = claim.carried.filter((entry) => entry.cond_id === condition.id);
      const fixed = claim.fixed_by_question.filter((entry) => entry.cond_id === condition.id && entry.sense === "met" && fixedOk(entry));
      const entailedOnly = carried.length === 0 && fixed.length === 0
        && claim.entailed.some((entry) => entry.cond_id === condition.id && entry.condition_sense === "affirmed" && pairOf(condition.id, entry.entailed_by_id));
      for (const entry of carried) {
        if (entry.connective !== condition.connective) {
          add("CF-CONN-FLIP");
          setReason("conn_flip");
        }
      }
      if (!(entailedOnly && !typeBLead(fieldSet, condition))) {
        if (condition.connective === "all") {
          if (condition.limbs.some((limb) => !limbDeclared(condition.id, limb.id))) {
            add("CF-LIMB-DROP");
            setReason("limb_drop");
          }
        } else if (condition.connective === "any") {
          if (!condition.limbs.some((limb) => limbDeclared(condition.id, limb.id))) {
            add("CF-LIMB-DROP");
            setReason("limb_drop");
          }
        }
      }
    }
    for (const qualifier of attachedQualifiers(fieldSet, provision)) {
      if (!qualDeclared(qualifier.id)) {
        if (qualifier.type === "opinion") {
          add("CF-OPINION-DROP");
          setReason("opinion_drop");
        } else {
          add("CF-NO-CARRY");
          setReason("no_carry");
        }
      }
    }
    for (const entry of claim.entailed) {
      const pair = pairOf(entry.cond_id, entry.entailed_by_id);
      const condition = conditionById(entry.cond_id);
      const refTargets = condition?.refs.map((ref) => ref.target).filter((target): target is string => target !== null) ?? [];
      if (!pair || (refTargets.length > 0 && !refTargets.includes(pair.form_ref))) {
        add("CF-NO-CARRY");
        setReason("no_carry");
        continue;
      }
      for (const required of pair.requires) {
        const asCondition = conditionById(required);
        const asLimb = fieldSet.conditions.some((condition) => condition.limbs.some((limb) => limb.id === required));
        if (asCondition && !conditionCovered(required)) {
          add("CF-NO-CARRY");
          setReason("no_carry");
        } else if (asLimb && !fieldSet.conditions.some((condition) => condition.limbs.some((limb) => limb.id === required) && limbDeclared(condition.id, required))) {
          add("CF-NO-CARRY");
          setReason("no_carry");
        } else if (!asCondition && !asLimb) {
          add("CF-NO-CARRY");
          setReason("no_carry");
        }
      }
    }
    const window = new Set<number>();
    const claimSentence = input.sentences.find((item) => item.idx === claim.claim_sentence_idx);
    if (claimSentence) {
      window.add(claimSentence.idx);
      for (const neighbor of input.sentences) {
        if (neighbor.idx !== claim.claim_sentence_idx - 1 && neighbor.idx !== claim.claim_sentence_idx + 1) continue;
        if (neighbor.paragraph_idx !== claimSentence.paragraph_idx || !neighbor.in_bottom_line) continue;
        if (neighbor.role === "conditional" || neighbor.role === "consequence") window.add(neighbor.idx);
      }
    }
    const sentenceAt = (idx: number) => input.sentences.find((item) => item.idx === idx) ?? null;
    for (const entry of claim.carried) {
      const anchored = sentenceAt(entry.sentence_idx);
      if (!anchored || !window.has(entry.sentence_idx) || !anchored.in_bottom_line || (anchored.role !== "conditional" && anchored.role !== "consequence")) {
        add("CF-DECL-UNANCHORED");
        setReason("unanchored");
      }
    }
    for (const entry of claim.entailed) {
      const anchored = sentenceAt(entry.sentence_idx);
      const pair = pairOf(entry.cond_id, entry.entailed_by_id);
      const inWindow = Boolean(anchored && window.has(entry.sentence_idx) && anchored.in_bottom_line);
      let roleOk = false;
      if (anchored && pair) {
        if (pair.basis === "carried_by_consequence") roleOk = anchored.role === "consequence" && anchored.cited_cpk === pair.form_ref;
        else roleOk = (anchored.role === "conditional" || anchored.role === "consequence") && anchored.cited_cpk === pair.form_ref;
      }
      if (!inWindow || !roleOk) {
        add("CF-DECL-UNANCHORED");
        setReason("unanchored");
      }
    }
    for (const exception of fieldSet.exceptions) {
      if (!exceptionApplies(exception, provision)) continue;
      const addressed = claim.exceptions_addressed.find((item) => item.exc_id === exception.id);
      if (!addressed || addressed.sense !== "not_applicable") {
        add("CF-EXC-DROP");
        setReason("exc_drop");
      }
    }
  }

  if (provision) {
    if (claim.polarity !== POLARITY[provision.deontic]) {
      add("CF-POLARITY");
      setReason("unknown_polarity");
    }
    if (provision.source === "ruling" && !MAIN_CLAUSE.has(provision.deontic)) {
      add("CF-RO1");
      setReason("ro1");
    }
  }

  return result({
    unitKey,
    pin: provision?.pin_key ?? null,
    sectionSha: fieldSet.section_sha256,
    fieldSha: fieldSet.field_set_sha256,
    codes,
    reason,
  });
}
