/**
 * Question act: the act, its object and the actor a question asks about, read from the question text alone.
 *
 * Deterministic and model-free. It follows the cite-target question parser (parseActorPowerQuestion in
 * lib/ai/cite-target.ts) and reads the same two question shapes, with the same normalisation:
 * - the whether form, "May the House suspend the sitting?": act "suspend the sitting", object "the sitting",
 *   actor "the house", the actor the question names;
 * - the who form, "Who may suspend the sitting?" or "Which member can suspend the sitting?": the same act
 *   with an unknown actor (null). The actor is never assumed: the House is the actor only when the question
 *   names it.
 * A question parses here exactly when the cite-target parser reads an act from it, so the two never disagree
 * on whether an act is asked. Any other question (no parseable act) gives an empty act, an empty object and a
 * null actor. The result is lower case, as the cite-target parser reads the question. Nothing is logged or
 * stored.
 */
import { parseActorPowerQuestion } from "@/lib/ai/cite-target";

export type QuestionAct = {
  /** The asked act: its verb and the rest of the question as asked ("suspend the sitting"); empty when none. */
  act: string;
  /** The words after the verb ("the sitting"); empty when no act is asked. */
  object: string;
  /** The actor the question names ("the house"); null when it names none (a who question): unknown. */
  actor: string | null;
};

// The question shapes of the cite-target parser (lib/ai/cite-target.ts), read the same way. A pin test
// checks that the two parsers agree on every question in its list.
const ACTOR_NOUN = "(?:member|members|sponsor|sponsors|mover|chair|chairperson|speaker|deputy|minister|ministers|officer|officers|clerk|body|bodies|committee|committees|panel|panels|board|boards|house|assembly|chamber|government|leader|whip|party|parties|convener|president|secretary)";
const WHO_FORM = new RegExp(
  "(?:^|[\\s,;:])(?:who|which\\s+(?:[a-z-]+\\s+){0,2}?" + ACTOR_NOUN + ")\\s+"
  + "(?:(?:is entitled to|are entitled to|is able to|are able to|may|can|could|might|is|are|was|were)\\s+)?"
  + "([a-z-]+)\\b\\s*(.*)$",
);
const WHETHER_FORM = new RegExp(
  "^(?:can|may|could|might|does|do|did|is|are)\\s+((?:[a-z-]+\\s+){0,4}?" + ACTOR_NOUN + ")\\s+"
  + "(?:(?:be entitled to|be able to|entitled to|able to|permitted to|allowed to)\\s+)?"
  + "([a-z-]+)\\b\\s*(.*)$",
);

function normalise(text: string): string {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "\u0027")
    .replace(/\u0027s\b/g, "")
    .replace(/[^a-z0-9\s().,;:/-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const noAct = (): QuestionAct => ({ act: "", object: "", actor: null });

function build(actorPhrase: string | null, verb: string, rest: string): QuestionAct {
  const object = rest.trim();
  const actor = actorPhrase ? actorPhrase.trim() : "";
  return { act: `${verb} ${object}`.trim(), object, actor: actor.length > 0 ? actor : null };
}

/** The act, object and actor a question asks about; an empty act when the question asks no act. */
export function parseQuestionAct(question: string): QuestionAct {
  if (parseActorPowerQuestion(question) === null) return noAct();
  const q = normalise(question).replace(/[?.!]+$/, "").trim();
  const whether = WHETHER_FORM.exec(q);
  if (whether) return build(whether[1], whether[2], whether[3]);
  const who = WHO_FORM.exec(q);
  if (who) return build(null, who[1], who[2]);
  return noAct();
}
