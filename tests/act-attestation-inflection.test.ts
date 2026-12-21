// Irregular verb paradigms and singular or plural objects.
// Constructed sentences only. No network and no model calls.
// Exact source fixtures can be added beside these mechanism cases.
import test from "node:test";
import assert from "node:assert/strict";
import {
  IRREGULAR_VERB_FORMS, LISTED_VERB_FORMS, plannerVerbForms, quoteAttestsPlannerAct,
} from "../lib/ai/act-attestation";
import { applyCodeAdmission, validateV40Proposal, type V40Authority, type V40ProposedWitness } from "../lib/ai/scenario-adjudication";

const Q = (quote: string, action: string) => quoteAttestsPlannerAct(quote, action);
const forms = (verb: string) => [...plannerVerbForms(verb)].sort();

test("the listed verb table stays closed and irregular paradigms do not overlap it", () => {
  assert.equal(Object.keys(LISTED_VERB_FORMS).length, 42);
  for (const [base, list] of Object.entries(LISTED_VERB_FORMS)) {
    assert.deepEqual(forms(base), [base, ...list].sort(), base);
    assert.equal(Object.prototype.hasOwnProperty.call(IRREGULAR_VERB_FORMS, base), false, base);
  }
  assert.ok(Object.keys(IRREGULAR_VERB_FORMS).length >= 100);
  for (const [base, list] of Object.entries(IRREGULAR_VERB_FORMS)) {
    assert.ok(list.length > 0, base);
    assert.equal(list.includes(base), false, base);
    assert.deepEqual(forms(base), [base, ...list].sort(), base);
  }
});

test("sample irregular paradigms are complete and do not keep a spurious regular form", () => {
  assert.deepEqual(forms("wear"), ["wear", "wearing", "wears", "wore", "worn"]);
  assert.deepEqual(forms("show"), ["show", "showed", "showing", "shown", "shows"]);
  assert.deepEqual(forms("say"), ["said", "say", "saying", "says"]);
  assert.deepEqual(forms("see"), ["saw", "see", "seeing", "seen", "sees"]);
  assert.deepEqual(forms("go"), ["go", "goes", "going", "gone", "went"]);
  assert.deepEqual(forms("get"), ["get", "gets", "getting", "got", "gotten"]);
  assert.equal(forms("wear").includes("weared"), false);
  assert.equal(forms("say").includes("sayed"), false);
  assert.equal(forms("see").includes("seed"), false);
  assert.equal(forms("see").includes("seing"), false);
  assert.equal(forms("go").includes("gos"), false);
  assert.equal(forms("go").includes("goed"), false);
  assert.equal(forms("get").includes("geting"), false);
  assert.equal(forms("move").includes("remove"), false);
  assert.deepEqual(forms("take"), ["take", "taken", "takes", "taking", "took"]);
  assert.deepEqual(forms("withdraw"), ["withdraw", "withdrawing", "withdrawn", "withdraws", "withdrew"]);
});

test("irregular verb forms attest the planner act", () => {
  const cases: Array<[string, string, string]> = [
    ["The badge was worn in the chamber for the whole of the sitting.", "wear a badge", "worn"],
    ["The member wore a badge in the chamber throughout the sitting.", "wear a badge", "wore"],
    ["The bill was shown to the House before the vote was taken.", "show the bill", "shown"],
    ["The member showed the bill to the House before the vote.", "show the bill", "showed"],
    ["The member said the word after the Speaker called for order.", "say the word", "said"],
    ["The member went home after the sitting had ended for the day.", "go home", "went"],
    ["The member had gone home after the sitting had ended.", "go home", "gone"],
    ["The member goes home after the sitting has ended for the day.", "go home", "goes"],
    ["The report was seen by the committee before it was adopted.", "see the report", "seen"],
    ["The committee saw the report before it was adopted today.", "see the report", "saw"],
    ["The rule was broken by the member during the sitting.", "break the rule", "broken"],
    ["The oath was sworn by the member before taking a seat.", "swear an oath", "sworn"],
    ["The hall was built for the use of the committee today.", "build a hall", "built"],
    ["The committee found the error in the published report.", "find the error", "found"],
    ["The order was understood by every member present.", "understand the order", "understood"],
    ["Consent was withheld by the committee at that sitting.", "withhold consent", "withheld"],
    ["The act was forbidden by the standing order in terms.", "forbid the act", "forbidden"],
    ["The meal was eaten before the sitting of the House began.", "eat the meal", "eaten"],
    ["The name was drawn from the ballot by the presiding officer.", "draw the name", "drawn"],
    ["The fact was known to the House before the vote was taken.", "know the fact", "known"],
    ["The member got the paper before the sitting had begun.", "get the paper", "got"],
    ["The clock was wound before the sitting of the House began.", "wind the clock", "wound"],
    ["The member led the House before the vote was taken.", "lead the House", "led"],
    ["The water was drunk in the chamber before the vote was taken.", "drink the water", "drunk"],
    ["The name was taken from the ballot by the officer.", "take the name", "taken, listed"],
  ];
  for (const [quote, action, label] of cases) assert.equal(Q(quote, action), true, label);
});

const pluralQuote = (noun: string, past: string) => `The ${noun} were ${past} before the sitting began today.`;
const singularQuote = (noun: string, past: string) => `The ${noun} was ${past} before the sitting began today.`;

test("singular and plural object forms attest in either direction", () => {
  const pairs: Array<[string, string, string, string]> = [
    ["order", "orders", "read", "read"],
    ["body", "bodies", "consult", "consulted"],
    ["box", "boxes", "open", "opened"],
    ["house", "houses", "adjourn", "adjourned"],
    ["church", "churches", "name", "named"],
    ["notice", "notices", "give", "given"],
    ["child", "children", "seat", "seated"],
    ["person", "people", "name", "named"],
    ["person", "persons", "name", "named"],
    ["index", "indices", "print", "printed"],
    ["memorandum", "memoranda", "circulate", "circulated"],
    ["appendix", "appendices", "circulate", "circulated"],
    ["committee", "committees", "appoint", "appointed"],
    ["man", "men", "name", "named"],
    ["woman", "women", "name", "named"],
    ["base", "bases", "state", "stated"],
    ["basis", "bases", "state", "stated"],
    ["life", "lives", "record", "recorded"],
    ["leave", "leaves", "grant", "granted"],
    ["leaf", "leaves", "rake", "raked"],
    ["cache", "caches", "clear", "cleared"],
    ["bus", "buses", "count", "counted"],
  ];
  for (const [singular, plural, verb, past] of pairs) {
    assert.equal(Q(pluralQuote(plural, past), `${verb} the ${singular}`), true, `${plural} attests ${singular}`);
    assert.equal(Q(singularQuote(singular, past), `${verb} the ${plural}`), true, `${singular} attests ${plural}`);
  }
  assert.equal(Q(singularQuote("series", "printed"), "print the series"), true);
  assert.equal(Q(pluralQuote("sheep", "counted"), "count the sheep"), true);
});

test("a quote that does not mention the act does not attest", () => {
  assert.equal(Q("The weather was calm and the clock struck noon in the chamber today.", "wear a badge"), false);
  assert.equal(Q(
    "A suspension of the sitting is permitted when the presiding officer so decides.",
    "suspend the sitting",
  ), false);
});

test("the right verb with an unrelated object does not attest", () => {
  assert.equal(Q("The member wore a robe in the chamber throughout the sitting.", "wear a badge"), false);
  assert.equal(Q("The bill was shown to the House before the vote was taken.", "show the report"), false);
});

test("the right object with a different verb does not attest", () => {
  assert.equal(Q("The badge was stored in the chamber for the whole sitting.", "wear a badge"), false);
  assert.equal(Q("The notice was filed before the sitting began today.", "give notice"), false);
});

test("polarity still fails when the object number differs", () => {
  assert.equal(Q("A motion may be moved without notices.", "move a motion with notice"), false);
  assert.equal(Q("A motion may be moved with notices.", "move a motion without notice"), false);
  assert.equal(Q("A motion may be moved without notices.", "move a motion without notice"), true);
  assert.equal(Q("A motion may be moved with notices.", "move a motion with notice"), true);
  assert.equal(Q("A return that is not compliant may be lodged.", "lodge compliant returns"), false);
  assert.equal(Q("Non-members may be seated in the gallery before the vote.", "seat the member"), false);
  assert.equal(Q("Members may be seated in the gallery before the vote.", "seat the member"), true);
});

test("a near-miss that shares a prefix or a similar spelling does not attest", () => {
  const misses: Array<[string, string, string]> = [
    ["The member may remove the motion from the order paper.", "move the motion", "remove"],
    ["The robe was sworn in the chamber before the sitting.", "wear the robe", "sworn/wear"],
    ["The oath was worn by the member before taking a seat.", "swear an oath", "worn/swear"],
    ["The member wore the oath before taking a seat today.", "swear an oath", "wore/swear"],
    ["The showcase held the bill before the vote was taken.", "show the bill", "showcase"],
    ["The leader addressed the House before the vote was taken.", "lead the House", "leader"],
    ["The word was unsaid after the Speaker called for order.", "say the word", "unsaid"],
    ["The clock was rewound before the sitting of the House.", "wind the clock", "rewound"],
    ["The committee oversaw the report before adopting it today.", "see the report", "oversaw"],
    ["The order was misunderstood by every member present.", "understand the order", "misunderstood"],
    ["The member misspoke the ruling before the vote was taken.", "speak the ruling", "misspoke"],
    ["The seed was saved in the field before the report arrived.", "see the field", "seed"],
    ["The member sayed the word after the Speaker called order.", "say the word", "sayed"],
    ["The badge was weared in the chamber for the whole sitting.", "wear a badge", "weared"],
    ["The statement covered the case before the sitting began today.", "state the case", "statement"],
    ["The movement of the motion is noted in the minutes today.", "move the motion", "movement"],
    ["The member was given the noticed time before the vote.", "give notice", "noticed"],
    ["The ordered paper was read before the sitting began today.", "read the order", "ordered"],
    ["The committee founded the charity in the published report.", "find the charity", "founded"],
    ["The news was read before the sitting began today.", "read the new", "news"],
    ["The specie was counted before the sitting began today.", "count the species", "specie"],
    ["The basis was stated before the sitting began today.", "state the base", "basis/base"],
    ["The base was stated before the sitting began today.", "state the basis", "base/basis"],
    ["The leaf was granted before the sitting began today.", "grant leave", "leaf/leave"],
    ["The leave was raked before the sitting began today.", "rake the leaf", "leave/leaf"],
    ["The live was recorded before the sitting began today.", "record the life", "live/life"],
    ["The woman was named before the sitting began today.", "name the man", "woman/man"],
    ["The personal entry was named before the sitting began today.", "name the person", "personal"],
    ["The childhood was noted before the sitting began today.", "note the child", "childhood"],
    ["The status was read before the sitting began today.", "read the state", "status"],
    ["The peoples were named before the sitting began today.", "name the person", "peoples"],
    ["The drunken water sat in the chamber before the vote was taken.", "drink the water", "drunken"],
    ["The shrunken cloth was kept in the box before the sitting.", "shrink the cloth", "shrunken"],
    ["The field was sown before the report was circulated today.", "sew the field", "sown/sew"],
  ];
  for (const [quote, action, label] of misses) assert.equal(Q(quote, action), false, label);
});

function governing(quote: string): V40ProposedWitness {
  return {
    citationLabel: "QX 1",
    role: "governing",
    exactQuote: quote,
    actorMatches: true,
    settingMatches: true,
    actionMatches: true,
    stageMatches: true,
    rationale: "constructed",
  };
}

function admit(action: string, quote: string, id: string) {
  const body: V40Authority = {
    sectionId: id,
    citationLabel: "QX 1",
    documentCorpus: "standing_orders",
    heading: "Synthetic rule",
    path: ["Debate"],
    sectionContent: quote,
  };
  const validated = validateV40Proposal({
    question: "May the member take this step?",
    action,
    candidates: [body],
    proposal: { selected: [governing(quote)], remainingUncertainties: [], explanation: "" },
  });
  return { validated, admitted: applyCodeAdmission(validated, new Set([id])) };
}

test("applyCodeAdmission still rejects a governing witness the matcher does not confirm", () => {
  const quote = "The weather was calm and the clock struck noon in the chamber today.";
  const { validated, admitted } = admit("wear a badge", quote, "syn-act-miss");
  assert.equal(quoteAttestsPlannerAct(quote, "wear a badge"), false);
  assert.equal(validated.reason, "v40_quoted_source_adjudication");
  assert.deepEqual(validated.qualifications, ["act_attestation_unconfirmed"]);
  assert.equal(admitted.reason, "v40_no_governing_witness");
  assert.deepEqual(admitted.authorities, []);
  assert.equal(admitted.dispositions[0]?.status, "rejected");
  assert.equal(admitted.dispositions[0]?.reason, "act_attestation_unconfirmed");
});

test("a confirmed irregular act is still admitted by the same gate", () => {
  const quote = "The badge was worn in the chamber for the whole of the sitting.";
  const { validated, admitted } = admit("wear a badge", quote, "syn-act-hit");
  assert.equal(quoteAttestsPlannerAct(quote, "wear a badge"), true);
  assert.deepEqual(validated.qualifications, []);
  assert.equal(admitted.reason, "v40_quoted_source_adjudication");
  assert.equal(admitted.authorities.length, 1);
  assert.equal(admitted.dispositions.some((row) => row.reason === "act_attestation_unconfirmed"), false);
});
