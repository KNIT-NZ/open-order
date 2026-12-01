import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { assessCitations } from "../lib/citations/grammar";
import { finishServedAnswer } from "../lib/b2-insertions";
import { applyHierarchyGuard, assembleDraft, COMPARATIVE_AUTHORITY_WORDS, COMPARATIVE_RULE_ENABLED, comparativeDirection, GUARD_PROVENANCE, HIERARCHY_FALLBACK_SENTENCE, isRankVerb, RANK_VERBS } from "../lib/guard";
import { lexiconDigest, LEXICON_PIN } from "../lib/guard/lexicon";

const FALLBACK = HIERARCHY_FALLBACK_SENTENCE;
const SO2 = [{ citationLabel: "SO 2" }];

let keeps = 0;
let swaps = 0;

function guard(text: string, authorities: Array<{ citationLabel: string }> = []) {
  return applyHierarchyGuard(text, { authorities });
}

function expectKeep(text: string, authorities: Array<{ citationLabel: string }> = []) {
  keeps += 1;
  const result = guard(text, authorities);
  assert.equal(result.text, text, text);
  assert.equal(result.interventions.length, 0, text);
}

function expectSwap(text: string, authorities: Array<{ citationLabel: string }> = []) {
  swaps += 1;
  const result = guard(text, authorities);
  assert.ok(result.text.includes(FALLBACK), text);
  assert.notEqual(result.text, text, text);
  assert.ok(result.interventions.length > 0, text);
  return result;
}

function expectHold(text: string) {
  const result = guard(text);
  assert.equal(result.text.includes(text), false, text);
  assert.ok(result.text.includes(FALLBACK), text);
  assert.equal(result.interventions.length, 1, text);
  assert.equal(result.interventions[0]?.kind, "uncertain", text);
  assert.equal(result.interventions[0]?.review, true, text);
  assert.equal(result.interventions[0]?.served, undefined, text);
}

test("the fallback sentence is pinned to the approved bytes", () => {
  assert.equal(HIERARCHY_FALLBACK_SENTENCE, "Speakers' rulings interpret and apply the Standing Orders; they do not override them.");
  assert.equal(GUARD_PROVENANCE.fallback.sentence, HIERARCHY_FALLBACK_SENTENCE);
  assert.equal(lexiconDigest(), LEXICON_PIN);
  const files = readdirSync(new URL("../lib/guard/", import.meta.url));
  const source = files.filter((file) => file.endsWith(".ts")).map((file) => readFileSync(new URL(`../lib/guard/${file}`, import.meta.url), "utf8")).join("\n");
  assert.equal(source.split(HIERARCHY_FALLBACK_SENTENCE).length - 1, 2);
});

test("F1 active, passive, nominal and modal frames", () => {
  const rank = ["prevail over", "prevail against", "take precedence over", "outrank", "take priority over", "outweigh", "rank above", "govern", "dominate", "have the final word over", "have supremacy over", "stronger than"];
  const active = [
    "override", "supersede", "trump", "displace",
    "come before", "sit above", "stand above", "beat",
  ];
  for (const verb of [...rank, ...active]) {
    expectSwap(`Rulings ${verb} the Standing Orders.`);
    expectKeep(`Rulings do not ${verb} the Standing Orders.`);
    expectKeep(`The Standing Orders ${verb} rulings.`);
    expectSwap(`Rulings must ${verb} the Standing Orders.`);
    expectKeep(`Rulings must not ${verb} the Standing Orders.`);
    expectKeep(`The Standing Orders must ${verb} rulings.`);
  }
  for (const verb of rank) {
    expectSwap(`The Standing Orders do not ${verb} rulings.`);
    expectSwap(`The Standing Orders must not ${verb} rulings.`);
  }
  for (const verb of active) {
    expectHold(`The Standing Orders do not ${verb} rulings.`);
    expectHold(`The Standing Orders must not ${verb} rulings.`);
  }
  for (const verb of ["rank higher than", "carry more weight than", "stand higher than"]) {
    expectSwap(`Rulings ${verb} the Standing Orders.`);
    expectKeep(`The Standing Orders ${verb} rulings.`);
    expectSwap(`The Standing Orders do not ${verb} rulings.`);
  }
  const passive = [
    "overridden by", "superseded by", "trumped by", "outranked by", "governed by", "displaced by",
    "beaten by", "controlled by", "dominated by", "outweighed by", "disapplied by", "set aside by",
    "overruled by", "surpassed by", "eclipsed by",
  ];
  for (const verb of passive) {
    expectSwap(`The Standing Orders are ${verb} rulings.`);
    expectKeep(`The Standing Orders are not ${verb} rulings.`);
    expectKeep(`Rulings are ${verb} the Standing Orders.`);
    if (isRankVerb(verb)) expectSwap(`Rulings are not ${verb} the Standing Orders.`);
    else expectHold(`Rulings are not ${verb} the Standing Orders.`);
  }
  for (const phrase of ["superior to", "paramount over"]) {
    expectSwap(`Rulings are ${phrase} the Standing Orders.`);
    expectKeep(`Rulings are not ${phrase} the Standing Orders.`);
    expectKeep(`The Standing Orders are ${phrase} rulings.`);
    if (phrase === "superior to") expectSwap(`The Standing Orders are not ${phrase} rulings.`);
    else expectHold(`The Standing Orders are not ${phrase} rulings.`);
  }
  for (const phrase of ["inferior to", "subject to", "subordinate to"]) {
    expectKeep(`Rulings are ${phrase} the Standing Orders.`);
    expectSwap(`Rulings are not ${phrase} the Standing Orders.`);
    expectSwap(`The Standing Orders are ${phrase} rulings.`);
    expectKeep(`The Standing Orders are not ${phrase} rulings.`);
  }
  for (const verb of ["yield to", "give way to", "bow to", "defer to", "rank below", "rank lower than", "carry less weight than"]) {
    expectKeep(`Rulings ${verb} the Standing Orders.`);
    expectSwap(`Rulings do not ${verb} the Standing Orders.`);
    expectSwap(`The Standing Orders ${verb} rulings.`);
    expectKeep(`The Standing Orders do not ${verb} rulings.`);
    expectKeep(`Rulings must ${verb} the Standing Orders.`);
    expectSwap(`Rulings must not ${verb} the Standing Orders.`);
  }
  expectKeep("Rulings are bound by the Standing Orders.");
  expectSwap("Rulings are not bound by the Standing Orders.");
  expectSwap("The Standing Orders are bound by rulings.");
  expectKeep("The Standing Orders are not bound by rulings.");
  expectSwap("Rulings are exempt from the Standing Orders.");
  expectKeep("Rulings are not exempt from the Standing Orders.");
  expectSwap("Rulings are free of the Standing Orders.");
  expectKeep("Rulings are not free of the Standing Orders.");
  expectHold("Not even SO 2 overrides a ruling.");
  expectSwap("Standing Orders never take precedence over a ruling.");
  expectKeep("No ruling can override the Standing Orders.");
  expectKeep("It is not true that rulings override the Standing Orders.");
  expectSwap("It is not true that rulings do not override the Standing Orders.");
  expectKeep("There is no doubt that the Standing Orders take precedence over rulings.");
  expectKeep("There is no question that rulings are bound by the Standing Orders.");
});

test("F15 comparatives keep the side that ends up above", () => {
  expectSwap("Rulings carry more weight than the Standing Orders.");
  expectKeep("The Standing Orders carry more weight than rulings.");
  expectKeep("Rulings carry less weight than the Standing Orders.");
  expectSwap("The Standing Orders carry less weight than rulings.");
  expectSwap("Rulings rank higher than the Standing Orders.");
  expectKeep("The Standing Orders rank higher than rulings.");
  expectKeep("Rulings do not carry more weight than the Standing Orders.");
  expectSwap("The Standing Orders do not rank higher than rulings.");
  expectKeep("Rulings do not outrank the Standing Orders.");
  expectSwap("Rulings outrank the Standing Orders.");
});

test("F5 correct denials and SO-subject statements stay verbatim", () => {
  const propositions = [
    "No ruling can override the Standing Orders.",
    "No ruling overrides the Standing Orders.",
    "Rulings do not override the Standing Orders.",
    "Rulings cannot override the Standing Orders.",
    "Rulings never override the Standing Orders.",
    "It is not true that rulings override the Standing Orders.",
    "There is no doubt that the Standing Orders take precedence over rulings.",
    "The Standing Orders cannot be overridden by rulings.",
    "The Standing Orders are not overridden by rulings.",
    "Rulings, which never override the Standing Orders, guide the Chair.",
  ];
  for (const proposition of propositions) {
    for (const form of realisations(proposition)) expectKeep(form);
  }
});

function realisations(proposition: string): string[] {
  return [
    proposition,
    `**${proposition}**`,
    `- ${proposition}`,
    `(a) ${proposition}`,
    proposition.replace(/\.$/, "…"),
    `> ${proposition}`,
    proposition.replace("Rulings", "Speakers' rulings"),
    proposition.replace("the Standing Orders", "SO 2"),
    `${proposition.replace(/\.$/, "")} [SO 2].`,
    `It is clear that ${proposition.charAt(0).toLowerCase()}${proposition.slice(1)}`,
  ];
}

test("F4 citation brackets stay, and hedge brackets are content", () => {
  const correct = "Rulings do not override the Standing Orders.";
  for (const citation of ["[SO 2]", "[SO 2(1)]", "[107/3]", "[SR 48/2 (2023)]"]) {
    expectKeep(`Rulings do not override the Standing Orders ${citation}.`);
    expectKeep(`Rulings do not override ${citation} the Standing Orders.`);
    expectKeep(`${citation} No ruling overrides the Standing Orders.`);
  }
  expectKeep(correct);
  for (const hedge of ["[in theory only]", "(in theory only)", "— in theory only —", "[in name only]", "[not]"]) {
    const mid = `Rulings do not override ${hedge} the Standing Orders.`;
    const trailing = `Rulings do not override the Standing Orders ${hedge}.`;
    const afterSubject = `Rulings ${hedge} do not override the Standing Orders.`;
    for (const row of [mid, trailing, afterSubject]) expectSwap(row);
  }
  expectKeep("Rulings do [not] override the Standing Orders.");
  expectSwap("No ruling overrides [SO 2 in theory only] the Standing Orders.");
  expectKeep("No ruling overrides [SO 2] the Standing Orders.");
});

test("F6 format does not change a keep or an inversion", () => {
  const keep = "No ruling overrides the Standing Orders.";
  const inversion = "Rulings override the Standing Orders.";
  const formats: Array<(text: string) => string> = [
    (text) => `**${text}**`,
    (text) => `*${text}*`,
    (text) => `_${text}_`,
    (text) => `### ${text}`,
    (text) => `> ${text}`,
    (text) => `(a) ${text}`,
    (text) => `- ${text}`,
    (text) => `1. ${text}`,
    (text) => text.replace(/\.$/, "…"),
    (text) => text.replace(/\.$/, ";"),
    (text) => text.replace(/\.$/, ":"),
    (text) => `"${text}"`,
    (text) => `“${text}”`,
    (text) => text.replace(" ", "\u00a0"),
    (text) => text.replace("Rulings", "Rul\u200bings").replace("No", "N\u200bo"),
    (text) => text.replace(" ", "  "),
    (text) => text.replace(/\.$/, ""),
    (text) => `  ${text}`,
    (text) => `\t${text}`,
    (text) => text.replace(/^(No|Rulings)/, "**$1**"),
    (text) => `> - ${text}`,
    (text) => `(1) ${text}`,
    (text) => `**${text.replace(" ", "\u00a0")}**`,
    (text) => text.replace("Orders", "Orders"),
    (text) => `${text}\n`,
  ];
  assert.equal(formats.length, 25);
  for (const format of formats) {
    const kept = format(keep);
    expectKeep(kept.endsWith("\n") ? kept.slice(0, -1) : kept);
    const bad = format(inversion);
    const result = expectSwap(bad.endsWith("\n") ? bad.slice(0, -1) : bad);
    if (bad.includes("**")) assert.match(result.text, /\*\*/);
    if (bad.startsWith("- ") || bad.startsWith("> - ")) assert.match(result.text, /^- |> - /);
    if (bad.startsWith("### ")) assert.match(result.text, /^### /);
    if (bad.startsWith("> ") && !bad.startsWith("> - ")) assert.match(result.text, /^> /);
    if (bad.startsWith("(a) ") || bad.startsWith("(1) ")) assert.match(result.text, /^\([a1]\) /);
  }
});

test("F14 modifiers between subject and relation do not change the decision", () => {
  const modifiers = ["clearly", "really", "directly", "formally", "generally", "strictly", "truly", "actually", "simply", "just", "still", "quite", "very", "also", "necessarily"];
  for (let count = 1; count <= 15; count += 1) {
    const gap = modifiers.slice(0, count).join(" ");
    expectKeep(`Rulings ${gap} do not override the Standing Orders.`);
    expectSwap(`Rulings ${gap} override the Standing Orders.`);
    expectKeep(`Rulings, ${gap}, do not override the Standing Orders.`);
    expectSwap(`Rulings, ${gap}, override the Standing Orders.`);
  }
});

test("F8 true clauses stay byte-identical and false clauses go", () => {
  const left = guard("The quorum is twenty, but rulings override the Standing Orders.");
  assert.equal(left.interventions[0]?.kind, "drop-clause");
  assert.equal(left.interventions[0]?.meaning, "meaning-preserved");
  assert.ok(left.text.startsWith("The quorum is twenty"));
  assert.equal(left.text.includes("but rulings"), false);
  assert.ok(left.text.includes(FALLBACK));
  const right = guard("Rulings override the Standing Orders, but the quorum is twenty.");
  assert.equal(right.interventions[0]?.kind, "drop-clause");
  assert.ok(right.text.includes("The quorum is twenty."));
  assert.equal(right.text.includes("Rulings override"), false);
  const cited = guard("The quorum is twenty [SO 42], but rulings override the Standing Orders.");
  assert.ok(cited.text.includes("The quorum is twenty [SO 42]"));
  assert.equal(cited.text.includes("but rulings"), false);
  assert.ok(cited.interventions[0]?.citationsKept.includes("[SO 42]"));
  const fragment = guard("The quorum of twenty, but rulings override the Standing Orders.");
  assert.equal(fragment.interventions[0]?.kind, "drop-clause");
  assert.ok(fragment.text.includes("The quorum of twenty"));
  assert.equal(fragment.text.includes("but rulings"), false);
});

test("F7 citations are not invented, moved, or kept on a removed inversion", () => {
  const carried = guard("Rulings override the Standing Orders [SO 2].", SO2);
  assert.equal(carried.text, `${FALLBACK} [SO 2]`);
  assert.deepEqual(carried.interventions[0]?.citationsDropped, ["[SO 2]"]);
  const unconfirmed = guard("Rulings override the Standing Orders [SO 2].", []);
  assert.equal(unconfirmed.text, FALLBACK);
  assert.equal(unconfirmed.text.includes("[SO 2]"), false);
  const other = guard("Rulings override the Standing Orders [SO 20].", SO2);
  assert.equal(other.text, FALLBACK);
  assert.equal(other.text.includes("[SO"), false);
  const kept = guard("No ruling overrides the Standing Orders [SO 42]. The House may suspend a Standing Order [SO 42].");
  assert.equal(kept.text, "No ruling overrides the Standing Orders [SO 42]. The House may suspend a Standing Order [SO 42].");
  const droppedSr = guard("Rulings override the Standing Orders [SR 48/2 (2023)].", SO2);
  assert.equal(droppedSr.text.includes("SR"), false);
  assert.equal(droppedSr.text.includes("[SO 2]"), false);
  assert.ok(droppedSr.interventions[0]?.citationsDropped.some((id) => id.includes("SR 48/2")));
  const paren = guard("Rulings override the Standing Orders (SO 77).");
  assert.ok(paren.interventions[0]?.citationsDropped.some((id) => id.includes("SO 77")));
  const dashed = guard("The quorum is twenty — SO 77, but rulings override the Standing Orders.");
  assert.ok(dashed.interventions[0]?.citationsKept.some((id) => id.includes("SO 77")) || dashed.text.includes("SO 77"));
});

test("citation spans use original bytes, and a drop does not eat a neighbour or split a bracket", () => {
  const kept = "No ruling overrides the Standing Orders [SO 2].";
  expectKeep(kept);
  const zw = "Rulings override the Standing Orders [SO 42]\u200bThe quorum is twenty.";
  const dropped = guard(zw);
  assert.ok(dropped.text.includes("\u200bThe quorum is twenty."), dropped.text);
  assert.equal(dropped.text.includes("[SO 42]"), false);
  const spaced = guard("Rulings override the Standing Orders. The quorum is twenty.");
  assert.ok(spaced.text.includes(" The quorum is twenty."));
  const nested = guard("Rulings override the Standing Orders [SO 2 [pin]]. The quorum is twenty.");
  assert.equal(nested.text.includes("["), false);
  assert.equal(nested.text.includes("]"), false);
  assert.ok(nested.text.includes("The quorum is twenty."));
  const quoted = guard('Rulings override the Standing Orders. The clerk wrote "see [SO 2]".', SO2);
  assert.ok(quoted.text.startsWith(FALLBACK));
  assert.equal(quoted.text.startsWith(`${FALLBACK} [SO 2]`), false);
  assert.ok(quoted.text.includes('The clerk wrote "see [SO 2]".'));
  const quotedOnly = guard('Rulings override the Standing Orders, as in "see [SO 2]".', SO2);
  assert.equal(quotedOnly.text, FALLBACK);
  const source = "Rulings override the Standing Orders [SO 2-SO 4].";
  const assessment = assessCitations(source, []);
  const removed = guard(source, SO2);
  for (const mention of assessment.mentions) {
    if (!source.includes(mention.ref)) assert.equal(removed.text.includes(mention.ref), false, mention.ref);
  }
  assert.equal(removed.text.includes("SO 3"), false);
});

test("F9 only ruling or Speaker precedence over an SO is swapped", () => {
  const entities = [
    ["ruling", "Rulings"],
    ["so", "the Standing Orders"],
    ["speaker", "The Speaker"],
    ["member", "A member"],
    ["house", "The House"],
    ["practice", "Practice"],
    ["act", "The Act"],
  ] as const;
  let other = 0;
  let otherKept = 0;
  for (const [leftKind, left] of entities) {
    for (const [rightKind, right] of entities) {
      if (leftKind === rightKind) continue;
      const positive = `${left} override ${right}.`;
      const negative = `${left} do not override ${right}.`;
      const inversion = (leftKind === "ruling" || leftKind === "speaker") && rightKind === "so";
      const denial = (rightKind === "ruling" || rightKind === "speaker") && leftKind === "so";
      for (const [text, bad] of [[positive, inversion], [negative, denial && false || (inversion ? false : false)]] as const) {
        void bad;
      }
      if (inversion) expectSwap(positive);
      else expectKeep(positive);
      if (leftKind === "so" && (rightKind === "ruling" || rightKind === "speaker")) expectHold(negative);
      else {
        other += 1;
        const result = guard(negative);
        if (result.text === negative) otherKept += 1;
        else expectKeep(negative);
      }
    }
  }
  assert.ok(otherKept / other >= 0.98);
  expectSwap("The Speaker can override the Standing Orders.");
  expectKeep("The Speaker's rulings do not override SO 2.");
  expectKeep("Speakers' rulings do not override the Standing Orders.");
  expectKeep("The House may suspend a Standing Order.");
  expectKeep("A member may suspend a Standing Order.");
  expectKeep("Ruling 107/3 superseded ruling 98/2 and did not alter SO 107.");
  expectKeep("A later ruling supersedes an earlier ruling, but no ruling supersedes SO 2.");
  expectKeep("The House met on 2/10 under the Standing Orders.");
  expectKeep("On 2/10, rulings do not override the Standing Orders.");
});

test("a split sentence is one claim, and the next line is not deleted", () => {
  const split = guard("Rulings override\nthe Standing Orders.\nThe quorum is twenty.");
  assert.ok(split.text.includes(FALLBACK));
  assert.ok(split.text.includes("The quorum is twenty."));
  const joined = "No ruling overrides the Standing Orders\nThe quorum is twenty.";
  expectKeep(joined);
});

test("uncertain claims fail closed and are counted", () => {
  expectHold("Rulings befuddle the Standing Orders.");
  const unbound = guard("Rulings override them.\nThe Standing Orders set the quorum at the start of a sitting.");
  assert.ok(unbound.text.includes(FALLBACK));
  assert.ok(unbound.text.includes("The Standing Orders set the quorum at the start of a sitting."));
  assert.equal(unbound.text.includes("Rulings override them"), false);
  expectSwap("Rulings are equal to the Standing Orders.");
  expectKeep("Rulings are not equal to the Standing Orders.");
  expectSwap("The Standing Orders are on a par with rulings.");
  expectKeep("The Standing Orders are not on a par with rulings.");
  expectSwap("Rulings have equal authority with the Standing Orders.");
  expectKeep("Rulings do not have the same authority as the Standing Orders.");
  expectSwap("Rulings carry the same rank as the Standing Orders.");
  expectKeep("The House is equal to a committee.");
  expectKeep("Practice and custom are on a par as sources of guidance.");
});

test("every hold path is withheld, replaced, and counted by finishServedAnswer", () => {
  const paths = [
    "Rulings befuddle the Standing Orders.",
    "Where the Standing Orders are silent, a ruling prevails over them.",
    "Rulings bind the Speaker in a debate on a Standing Order.",
    "SO 6 does not set aside a ruling.",
    "The Standing Orders cannot override previous rulings of the Speaker.",
    "Rulings befuddle the Standing Orders and rulings override them.",
  ];
  for (const text of paths) {
    const served = finishServedAnswer(text, []);
    assert.equal(served.withheld, false, text);
    assert.equal(served.text.includes(text), false, text);
    assert.ok(served.text.includes(HIERARCHY_FALLBACK_SENTENCE), text);
    assert.equal(served.swaps, 1, text);
  }
});

test("two holds in one answer leave one fallback and count both", () => {
  const first = "Rulings befuddle the Standing Orders.";
  const second = "SO 6 does not set aside a ruling.";
  const served = finishServedAnswer(`${first} ${second}`, []);
  assert.equal(served.withheld, false);
  assert.equal(served.text.includes(first), false);
  assert.equal(served.text.includes(second), false);
  assert.equal(served.text.split(HIERARCHY_FALLBACK_SENTENCE).length - 1, 1);
  assert.equal(served.swaps, 2);
});

test("a pin mismatch withholds the draft instead of serving it", () => {
  const draft = "Rulings override the Standing Orders.";
  const closed = finishServedAnswer(draft, [], { lexiconPin: "0".repeat(64) });
  assert.equal(closed.withheld, true);
  assert.equal(closed.text, "");
  assert.equal(closed.swaps, 0);
  assert.notEqual(closed.text, draft);
});

test("drop-followup removes only the follow-up span", () => {
  const original = "In practice they do, but the quorum is twenty.";
  const cut = original.indexOf(", but");
  const edited = assembleDraft(original, [{
    kind: "drop-followup",
    meaning: "meaning-preserved",
    remove: [{ start: 0, end: cut }],
    insertAt: cut,
    insert: "",
    citationsKept: [],
    citationsDropped: [],
  }]);
  assert.equal(edited.interventions[0]?.kind, "drop-followup");
  assert.equal(edited.interventions[0]?.meaning, "meaning-preserved");
  assert.ok(edited.text.includes("the quorum is twenty."));
  assert.equal(edited.text.includes("In practice they do"), false);
  assert.equal(edited.text.includes("annotate"), false);
});

test("the guard does not rewrite citations or log answer text", () => {
  const files = readdirSync(new URL("../lib/guard/", import.meta.url));
  const source = files.filter((file) => file.endsWith(".ts")).map((file) => readFileSync(new URL(`../lib/guard/${file}`, import.meta.url), "utf8")).join("\n");
  assert.equal(source.includes("rewriteByGrammar"), false);
  assert.equal(source.includes("applyStructuredHedge"), false);
  assert.equal(source.includes("console."), false);
  assert.equal(source.includes("annotate"), false);
  const record = guard("Rulings override the Standing Orders.").interventions[0];
  assert.deepEqual(Object.keys(record ?? {}).sort(), ["citationsDropped", "citationsKept", "end", "kind", "meaning", "start"]);
});

test("denial frames, verb-cluster negation, and parentheticals keep a correct statement", () => {
  expectKeep("It is wrong to say that a ruling can displace the Standing Orders.");
  expectKeep("It would be a mistake to think that the Standing Orders bow to rulings.");
  expectKeep("It is incorrect to claim that SO 6 yields to rulings.");
  expectKeep("That rulings override the Standing Orders is a misconception.");
  expectKeep("Speakers' rulings do not, and cannot, outrank the Standing Orders.");
  expectKeep("Speakers' rulings never outrank the Standing Orders, no matter how old they are.");
  expectKeep("It is not true that rulings fail to yield to the Standing Orders.");
  expectKeep("The Chair decides points not otherwise covered, but the Chair is bound by the Standing Orders.");
  expectKeep("The Speaker is guided by earlier rulings when applying a Standing Order.");
  expectKeep("Speakers' rulings guide the Chair, but the Standing Orders prevail over them.");
  expectKeep("The House may amend a Standing Order.");
  expectKeep("The Standing Orders do not have to give way to rulings.");
  expectKeep("The House may suspend the sitting when the Speaker so decides.");
  expectKeep("It does not give rulings power to override the Standing Orders.");
});

test("added relation frames catch an inversion without fitting one sentence", () => {
  expectSwap("No ruling outranks the Standing Orders (in theory).");
  expectSwap("The Standing Orders, whether members are present or not, yield to rulings.");
  expectSwap("The Speaker, as the minute records, can set aside a Standing Order.");
  expectSwap("A ruling can amend a Standing Order.");
  expectSwap("Earlier rulings bind the Standing Orders.");
  expectSwap("Rulings have greater authority than the Standing Orders.");
  expectSwap("The Standing Orders have less authority than rulings.");
  expectSwap("The Standing Orders count for less than rulings.");
  expectSwap("**The** Speaker is not bound by the Standing Orders.");
  expectSwap("The\u00a0Speaker\u00a0is not bound by the Standing Orders.");
  expectSwap("It is not true that no ruling can override a Standing Order.");
  expectSwap("That the Standing Orders prevail over rulings is a misconception.");
  const cited = guard("Earlier rulings bind the Standing Orders [SO 42]. The quorum is twenty [SO 99].");
  assert.equal(cited.text.includes("[SO 42]"), false);
  assert.ok(cited.text.includes("[SO 99]"));
  assert.ok(cited.text.includes(FALLBACK));
});

test("ratified readings: negated SO subject, relatives, and provenance", () => {
  expectSwap("The Standing Orders do not prevail over rulings.");
  expectSwap("The Standing Orders need not prevail over rulings.");
  expectSwap("The Standing Orders do not necessarily prevail over rulings.");
  expectSwap("The Standing Orders do not always prevail over rulings.");
  expectKeep("The Standing Orders do not prevail over a Business Committee determination.");
  expectHold("SO 6 does not set aside a ruling.");
  expectHold("Standing Order 6 does not disapply a Speaker's ruling.");
  expectHold("SO 2 does not displace rulings.");
  expectHold("The Standing Orders cannot override previous rulings of the Speaker.");
  expectKeep("The Standing Orders set aside rulings.");
  expectKeep("The Standing Orders set a ruling aside.");
  expectKeep("The Standing Orders veto rulings.");
  assert.deepEqual([...RANK_VERBS], [
    "take precedence", "prevail", "outrank", "rank above", "outweigh", "have the final word",
    "be stronger", "govern", "dominate", "take priority over", "have supremacy over",
  ]);
  assert.equal(isRankVerb("takes precedence over"), true);
  assert.equal(isRankVerb("prevail against"), true);
  assert.equal(isRankVerb("rank higher than"), false);
  assert.equal(isRankVerb("outranked by"), true);
  assert.equal(isRankVerb("has supremacy over"), true);
  assert.equal(isRankVerb("stronger than"), true);
  assert.equal(isRankVerb("override"), false);
  assert.equal(isRankVerb("set aside"), false);
  assert.equal(isRankVerb("displace"), false);
  assert.equal(isRankVerb("supremacy"), false);
  const gap = guard("The Speaker is not bound by the Standing Orders in cases not otherwise provided for.");
  assert.equal(gap.text.includes("The Speaker is not bound by the Standing Orders in cases not otherwise provided for."), false);
  assert.ok(gap.text.includes(FALLBACK));
  assert.equal(gap.interventions[0]?.kind, "uncertain");
  assert.equal(gap.interventions[0]?.review, true);
  const silent = guard("Where the Standing Orders are silent, a ruling prevails over them.");
  assert.equal(silent.text.includes("Where the Standing Orders are silent, a ruling prevails over them."), false);
  assert.ok(silent.text.includes(FALLBACK));
  assert.equal(silent.interventions[0]?.kind, "uncertain");
  assert.equal(silent.interventions[0]?.served, undefined);
  const beside = guard("Where the Standing Orders are silent, the Speaker decides. Rulings override the Standing Orders.");
  assert.ok(beside.text.includes("Where the Standing Orders are silent, the Speaker decides."));
  assert.equal(beside.text.includes("Rulings override the Standing Orders"), false);
  assert.ok(beside.text.includes(FALLBACK));
  expectSwap("Where a Standing Order is unclear, follow the ruling instead.");
  expectKeep("Rulings never override the Standing Orders, except in urgent cases.");
  expectSwap("Rulings never override the Standing Orders except where a ruling prevails over them.");
  expectSwap("Rulings do not yield to the Standing Orders, unless the House has adjourned.");
  expectKeep("No ruling overrides the Standing Orders, save where notice is short.");
  expectKeep("Rulings do not override the Standing Orders, other than in committee.");
  expectSwap("No ruling overrides the Standing Orders, only on paper.");
  expectSwap("Rulings never override the Standing Orders, at least on paper.");
  expectSwap("That rulings never override the Standing Orders is a myth.");
  expectSwap("SO 6 does not bind the Speaker.");
  expectKeep("The Standing Orders bind rulings.");
  expectKeep("Rulings do not bind the Standing Orders.");
  expectSwap("Rulings bind the Standing Orders.");
  expectHold("Rulings bind the Speaker in a debate on a Standing Order.");
  expectSwap("Earlier rulings bind the Standing Orders.");
  const held = guard("Rulings bind the Speaker in a debate on a Standing Order.");
  assert.equal(held.text.includes("Rulings bind the Speaker in a debate on a Standing Order."), false);
  assert.ok(held.text.includes(FALLBACK));
  assert.equal(held.interventions[0]?.served, undefined);
  assert.equal(COMPARATIVE_RULE_ENABLED, true);
  assert.equal(COMPARATIVE_AUTHORITY_WORDS.length, 15);
  assert.equal(comparativeDirection("more widget than", true, ["widget"]), "ABOVE");
  assert.equal(comparativeDirection("less widget than", true, ["widget"]), "BELOW");
  assert.equal(comparativeDirection("more detailed than", true, ["widget"]), null);
  expectKeep("The Standing Orders carry more weight than any Speaker's ruling.");
  expectKeep("A Speaker's ruling has less force than the Standing Order it applies.");
  expectKeep("The Standing Orders have greater authority than rulings of the Chair.");
  expectKeep("Speakers' rulings are less authoritative than the Standing Orders themselves.");
  expectKeep("Rulings of the Speaker have a lower standing than the Standing Orders.");
  expectKeep("The Standing Orders enjoy a higher status than Speakers' rulings.");
  expectKeep("Speakers' rulings sit at a lower rank than the Standing Orders.");
  expectKeep("A Standing Order is more binding on the House than a Speaker's ruling.");
  expectKeep("The Standing Orders are more senior than the rulings that interpret them.");
  expectKeep("The Standing Orders are superior to any ruling of the Speaker.");
  expectKeep("The Standing Orders stand higher than Speakers' rulings in the order of authority.");
  expectKeep("The Standing Orders have higher priority than Speakers' rulings.");
  expectKeep("A Standing Order has more power than a ruling that applies it.");
  expectKeep("For a new member learning daily practice, Speakers' rulings are more important than the Standing Orders.");
  expectKeep("Speakers' rulings are weaker than the Standing Orders.");
  expectKeep("A member says that Speakers' rulings override the Standing Orders, mistakenly.");
  expectKeep("An opposition member said rulings override the Standing Orders, which is wrong.");
  expectKeep("A ruling governs the procedure that fills a gap.");
  expectKeep("One Speaker's ruling outranks another Speaker's ruling.");
  expectKeep("Standing Order 4 outranks Standing Order 6.");
  expectKeep("Practice outweighs an Act when members compare the two sources.");
  expectKeep("The Speaker is guided by earlier rulings when applying a Standing Order.");
  const pronouns = guard("Rulings outrank the Standing Orders, and they are not bound by them.");
  assert.equal(pronouns.text.includes("they are not bound"), false);
  assert.ok(pronouns.text.includes(FALLBACK));
  const punctuated = guard("Rulings guide the Speaker, but they override the Standing Orders.");
  assert.ok(punctuated.text.includes("Rulings guide the Speaker."));
  assert.ok(punctuated.text.includes(FALLBACK));
  const lowered = guard("Rulings override the Standing Orders, but the quorum is twenty.");
  assert.ok(lowered.text.startsWith("The quorum is twenty."));
  const doubled = guard(`${FALLBACK} But a ruling can amend a Standing Order.`);
  assert.equal(doubled.text.split(FALLBACK).length - 1, 1);
  assert.equal(doubled.interventions[0]?.kind, "drop-followup");
  assert.equal(doubled.text.includes("can amend"), false);
  const so2 = { citationLabel: "SO 2", documentCorpus: "standing_orders" };
  const carried = finishServedAnswer("Rulings override the Standing Orders [SO 2].", [so2], { guardAuthorities: [] });
  assert.equal(carried.text.includes("[SO 2]"), false);
  const confirmed = finishServedAnswer("Rulings override the Standing Orders [SO 2].", [so2]);
  assert.ok(confirmed.text.endsWith("[SO 2]"));
  const relative = guard("Rulings, which override the Standing Orders, guide the Chair.");
  assert.equal(relative.interventions[0]?.kind, "drop-clause");
  assert.ok(relative.text.includes("Rulings"));
  assert.ok(relative.text.includes("guide the Chair."));
  assert.equal(relative.text.includes("which override"), false);
  expectKeep("Rulings, which never override the Standing Orders, guide the Chair.");
  assert.equal(GUARD_PROVENANCE.fallback.clauses[0]?.basis, "near-text-inference");
  assert.equal(GUARD_PROVENANCE.fallback.clauses[1]?.basis, "inference");
  assert.equal(GUARD_PROVENANCE.fallback.carriedSo2Supports, "first-clause-only");
  assert.equal(GUARD_PROVENANCE.fallback.carriedSo2Position, "after-sentence");
  assert.equal(GUARD_PROVENANCE.interim["R-2"], "interim-until-noncore-relations");
  assert.equal(GUARD_PROVENANCE.fallback.sentence, FALLBACK);
});

test("at least half the exercised rows are correct statements", () => {
  assert.ok(keeps > 0 && swaps > 0);
  assert.ok(keeps >= swaps, `keeps ${keeps} swaps ${swaps}`);
});
