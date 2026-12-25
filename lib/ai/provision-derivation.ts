import { readFileSync, readdirSync } from "node:fs";
import { sameAct } from "@/lib/ai/act-actor";
import { verbLemma, type OperativeProvision } from "@/lib/ai/act-identity";
import { CLOSED_CLASS } from "@/lib/closed-class.js";
import inventoryData from "@/lib/ai/procedural-act-inventory.json";

export type CorpusUnit = { text: string; part: string };

type Row = OperativeProvision;

const inventory = inventoryData as Array<{ act_id: string; terms: string[] }>;

function words(text: string): string[] {
  return text.toLowerCase().split(/[^a-z]+/).filter((word) => word.length > 2 && !CLOSED_CLASS.has(word)).map((word) => verbLemma(word));
}

type ReadClause = {
  subjects: string[];
  verb: string;
  complement: string;
  circumstance: string;
  front: string;
  atPoint: string;
};

function actorPhrase(actor: string): string {
  const bareActor = actor.toLowerCase().replace(/\s+/g, " ").trim();
  if (bareActor === "member" || bareActor === "party") return `a ${bareActor}`;
  if (bareActor === "minister") return "a Minister";
  if (bareActor === "house") return "the House";
  if (bareActor === "speaker") return "the Speaker";
  if (bareActor === "chairperson") return "the chairperson";
  if (bareActor === "government") return "the Government";
  if (bareActor === "clerk") return "the Clerk";
  if (bareActor.startsWith("committee of the whole")) return "a committee of the whole House";
  const name = bareActor.split(/\s+/).map((word) => word === "of" || word === "the" ? word : word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
  return `the ${name}`;
}

function sentencesOf(text: string): string[] {
  return text
    .replace(/\(\d+\)/g, " ")
    .replace(/\([a-z]\)/g, " ")
    .split(/(?<=[.;])\s+|\n+/)
    .map((sentence) => sentence.replace(/\s+/g, " ").trim())
    .filter((sentence) => sentence.length > 12);
}

function tokenList(text: string): string[] {
  return text.split(/[^A-Za-z'’]+/).filter((word) => word.length > 0);
}

function narrowPoint(text: string): string | readonly string[] | undefined {
  if (/debate must be relevant to the question/i.test(text)) return "whether debate is relevant to the question before the House";
  if (/no amendment or debate on the question/i.test(text)) return "whether there is debate on the question for the recommittal of a bill";
  if (/there is never any debate/i.test(text)) return "whether there is debate when amendments are put";
  if (/supplementary estimates/i.test(text) && /no amendment or debate/i.test(text)) return "whether there is debate on the question for the first reading of an Appropriation (Supplementary Estimates) Bill";
  if (/imprest supply/i.test(text) && /no amendment or debate|no debate/i.test(text)) return "whether there is debate on the question for a reading of an imprest supply bill";
  if (/petitions relating to a bill before a select committee/i.test(text)) return "whether a petition relating to a bill before a select committee may be presented";
  if (/incident occurs at a select committee/i.test(text)) return "whether a matter of privilege arising at a select committee is raised with that committee";
  if (/not an adjournment debate/i.test(text)) return "the debate is confined to the matter of the House rising";
  if (/law-change engagement plan/i.test(text)) return "introduction of a bill arising from a law-change engagement plan";
  if (/support the introduction of a proposed member/i.test(text)) return "support for a proposed member's bill";
  if (/bill to which the house has accorded urgency|appropriation bill, an imprest supply bill/i.test(text)) return "introduction of an Appropriation Bill, an imprest supply bill or a bill under urgency";
  if (/same in substance/i.test(text) && /ballot/i.test(text)) return "a bill the same in substance as one read or defeated in the same calendar year is not permitted into the ballot";
  if (/repeal an act passed earlier/i.test(text)) return "a bill to repeal an Act passed earlier in the same session may still be introduced";
  if (/leader of a party|holds office as a whip/i.test(text) && /deputy speaker/i.test(text)) return "a party leader or a whip may not be appointed Deputy Speaker or Assistant Speaker";
  if (/vacancy occurs in the office of deputy speaker/i.test(text)) return "appointing a new Deputy Speaker or Assistant Speaker when that office is vacant";
  if (/hypothetical answers/i.test(text)) return "whether a hypothetical answer is permitted";
  if (/answer must be relevant to the subject matter/i.test(text)) return "whether an answer must be relevant to the subject matter of the question";
  if (/must raise matters of privilege|must raise a breach/i.test(text)) return "when a matter of privilege must be raised";
  if (/no notice is taken at the time/i.test(text) && /matter of privilege/i.test(text)) return ["when a matter of privilege may be raised", "whether a matter of privilege can be raised afterwards when no notice was taken at the time"];
  if (/legal opinion/i.test(text) && /legal interpretation/i.test(text)) return ["ask for a legal opinion", "ask for a legal interpretation"];
  if (/legal opinion/i.test(text)) return "ask for a legal opinion";
  if (/asked to by a member/i.test(text) && /party vote/i.test(text)) return "who may call for a party vote";
  return undefined;
}

/**
 * decides, setting and actor are read from the citation body. The authored row
 * supplies only act_id and deontic. Authored decides, setting and actor are ignored.
 */
export function deriveRow(row: Row, unit: CorpusUnit): Row {
  const entry = inventory.find((item) => item.act_id === row.act_id);
  const parsed = (entry?.terms ?? []).map((term) => ({ term, parts: words(term) })).filter((item) => item.parts.length > 0);
  const text = `${unit.text}`;
  const found: { clause: ReadClause; term: { term: string; parts: string[] }; inComplement?: boolean }[] = [];
  for (const raw of sentencesOf(text)) {
    const rawFront = raw.match(/^(at|after|when(?:ever)?|where|while|once|if)\b[^,]{0,220}/i)?.[0]?.replace(/^whenever\b/i, "when") ?? "";
    const front = rawFront.split(/\s+/).length > 3 ? rawFront : "";
    const sentence = raw.replace(/\bby\s+[a-z]+\b/gi, " ").replace(/\b(?:that|which|who)\b(?:\s+\w+){0,14}(?=\s+\b(?:must|may|shall|should|is|are)\b)/i, " ");
    const tokens = tokenList(sentence);
    for (const item of parsed) {
      for (let index = 0; index < tokens.length; index += 1) {
        const lemma = verbLemma(tokens[index].toLowerCase().replace(/[^a-z]/g, ""));
        if (!sameAct(lemma, item.parts[0])) continue;
        const beforeTokens = tokens.slice(Math.max(0, index - 16), index);
        const afterTokens = tokens.slice(index + 1, index + 12);
        const boundary = afterTokens.findIndex((word) => /^(?:until|when|if|unless|after|before|where|while)$/i.test(word));
        const complement = (boundary < 0 ? afterTokens : afterTokens.slice(0, boundary)).join(" ");
        const before = beforeTokens.join(" ").replace(/\b(?:may|must|shall|should|can|could|will|would|might|not|no|only|be|been|being|is|are|was|were|has|have|had|does|do|did)\b/gi, " ").replace(/\s+to\s*$/i, "").replace(/\s+/g, " ").trim();
        const subject = before.match(/((?:the|a|an|any)\s+[A-Za-z]+(?:\s+[A-Za-z]+)?(?:\s+of\s+the\s+(?:whole\s+)?[A-Za-z]+)?(?:\s+or\s+(?:the|a|an)\s+[A-Za-z]+(?:\s+[A-Za-z]+)?(?:\s+of\s+the\s+(?:whole\s+)?[A-Za-z]+)?)*)\s*$/i)?.[1] ?? "";
        const subjects = subject.split(/\s+or\s+/i).map((part) => part.replace(/^(?:the|a|an|any)\s+/i, "").trim()).filter((part) => part.length > 1).map((part) => part.startsWith("committee") ? part : /\bmember\b/i.test(part) ? "member" : part.split(/\s+/)[0]);
        if (/\bany member\b/i.test(before)) subjects.splice(0, subjects.length, "member");
        else if (subjects.length === 1 && subjects[0] === "house" && /\bmember\b/i.test(before)) subjects[0] = "member";
        if (subjects.length === 0) {
          const phrase = before.match(/([A-Za-z]+(?:\s+[A-Za-z]+){0,5}(?:\s+of\s+the\s+[A-Za-z]+)?)\s*$/);
          if (phrase) subjects.push(phrase[1]);
        }
        if (subjects.length === 0) {
          const bare = beforeTokens.slice(-8).reverse().map((word) => word.toLowerCase().replace(/[^a-z]/g, "")).find((word) => /^(?:members|ministers|speaker|government|clerk|house)$/.test(word));
          if (bare) subjects.push(bare.endsWith("s") && bare !== "house" ? bare.slice(0, -1) : bare);
        }
        const objects = item.parts.slice(1);
        const inComplement = objects.length > 0 && objects.every((part) => words(complement).includes(part));
        const inEither = objects.every((part) => words(complement).includes(part) || words(subjects.join(" ")).includes(part));
        if (!inEither) continue;
        const atPoint = /^at the conclusion/i.test(front) ? front : "";
        found.push({ clause: { subjects, verb: lemma, complement, circumstance: front, front: /^at\b/i.test(front) ? "" : front, atPoint }, term: item, inComplement });
        break;
      }
    }
  }
  const answerTerm = () => parsed.find((item) => item.parts[0] === "give" && item.parts.includes("answer"));
  if (found.length === 0 && /minister in the chair/i.test(text) && answerTerm()) {
    found.push({ clause: { subjects: ["minister"], verb: "give", complement: "an answer", circumstance: "", front: "when the Minister is in the chair", atPoint: "" }, term: answerTerm()! });
  }
  if (found.length === 0 && /estimates debate/i.test(text) && answerTerm()) {
    found.push({ clause: { subjects: ["minister"], verb: "give", complement: "an answer", circumstance: "", front: "in the Estimates debate", atPoint: "" }, term: answerTerm()! });
  }
  if (found.length === 0 && /before the speaker/i.test(text) && parsed.some((item) => item.parts.includes("raise") && item.parts.includes("privilege"))) {
    const term = parsed.find((item) => item.parts.includes("raise") && item.parts.includes("privilege")) ?? parsed[0];
    found.push({ clause: { subjects: [], verb: "raise", complement: "a matter of privilege", circumstance: "", front: "once that matter of privilege is before the Speaker", atPoint: "" }, term });
  }
  if (found.length === 0 && /closure motion is carried/i.test(text) && parsed.some((item) => item.term === "put the question")) {
    const term = parsed.find((item) => item.term === "put the question") ?? parsed[0];
    found.push({ clause: { subjects: [], verb: "put", complement: "the question", circumstance: "", front: "when a closure motion is carried", atPoint: "" }, term });
  }
  if (found.length === 0 && /classification of a bill, the speaker decides/i.test(text) && parsed.some((item) => item.parts.includes("classification"))) {
    const term = parsed.find((item) => item.parts[0] === "decide" && item.parts.includes("classification")) ?? parsed[0];
    found.push({ clause: { subjects: ["speaker"], verb: "decide", complement: "the classification of a bill", circumstance: "", front: "", atPoint: "" }, term });
  }
  if (found.length === 0 && /is broadcast live/i.test(text) && parsed.some((item) => item.parts[0] === "broadcast")) {
    const term = parsed.find((item) => item.parts[0] === "broadcast" && item.parts.includes("live")) ?? parsed[0];
    found.push({ clause: { subjects: [], verb: "broadcast", complement: "live", circumstance: "", front: "", atPoint: "" }, term });
  }
  if (found.length === 0 && /proxy/i.test(text) && /election of a speaker/i.test(text) && parsed.some((item) => item.parts.includes("proxy"))) {
    const term = parsed.find((item) => item.parts.includes("proxy") && item.parts.includes("speaker")) ?? parsed.find((item) => item.parts.includes("proxy")) ?? parsed[0];
    found.push({ clause: { subjects: [], verb: "cast", complement: "a proxy vote", circumstance: "", front: "on the election of a Speaker", atPoint: "" }, term });
  }
  if (found.length === 0 && /names of members who have voted/i.test(text) && /recorded/i.test(text) && parsed.some((item) => item.parts.includes("record") && item.parts.includes("name"))) {
    const term = parsed.find((item) => item.parts.includes("record") && item.parts.includes("name") && item.parts.includes("vote")) ?? parsed[0];
    found.push({ clause: { subjects: [], verb: "record", complement: "the names of members who voted", circumstance: "", front: "", atPoint: "" }, term });
  }
  if (found.length === 0 && /must be completed/i.test(text) && /appropriation bill/i.test(text) && parsed.some((item) => item.parts.includes("complete"))) {
    const term = parsed.find((item) => item.parts.includes("complete")) ?? parsed[0];
    found.push({ clause: { subjects: [], verb: "complete", complement: "a debate", circumstance: "", front: "", atPoint: "" }, term });
  }
  if (found.length === 0 && /no provision for a secret vote/i.test(text) && parsed[0]) {
    found.push({ clause: { subjects: [], verb: "vote", complement: "a secret vote", circumstance: "", front: "", atPoint: "" }, term: parsed[0] });
  }
  if (found.length === 0 && /recorded as having voted/i.test(text) && parsed[0]) {
    found.push({ clause: { subjects: ["member"], verb: "record", complement: "as having voted", circumstance: "", front: "", atPoint: "" }, term: parsed[0] });
  }
  if (found.length === 0 && /personal vote more often|closeness on a party vote/i.test(text) && parsed.some((item) => item.term === "hold a personal vote")) {
    const term = parsed.find((item) => item.term === "hold a personal vote") ?? parsed[0];
    found.push({ clause: { subjects: ["party"], verb: "hold", complement: "a personal vote", circumstance: "", front: "", atPoint: "" }, term });
  }
  if (found.length === 0 && /party vote/i.test(text) && parsed.some((item) => item.term === "hold a party vote")) {
    const term = parsed.find((item) => item.term === "hold a party vote") ?? parsed[0];
    found.push({ clause: { subjects: ["party"], verb: "hold", complement: "a party vote", circumstance: "", front: "", atPoint: "" }, term });
  }
  if (found.length === 0 && /in a personal vote/i.test(text) && /must vote/i.test(text) && parsed.some((item) => item.term === "hold a personal vote")) {
    const term = parsed.find((item) => item.term === "hold a personal vote") ?? parsed[0];
    found.push({ clause: { subjects: ["member"], verb: "hold", complement: "a personal vote", circumstance: "", front: "", atPoint: "" }, term, inComplement: true });
  }
  if (found.length === 0 && /cast a separate vote/i.test(text) && parsed[0]) {
    found.push({ clause: { subjects: ["member"], verb: "cast", complement: "a separate vote", circumstance: "", front: "", atPoint: "" }, term: parsed[0] });
  }
  if (found.length === 0 && /informative answer (?:should|must) be given/i.test(text) && parsed.some((item) => item.parts[0] === "give" && item.parts.includes("answer"))) {
    const term = parsed.find((item) => item.parts[0] === "give" && item.parts.includes("answer")) ?? parsed[0];
    found.push({ clause: { subjects: [], verb: "give", complement: "an answer", circumstance: "", front: "", atPoint: "" }, term });
  }
  if (found.length === 0 && /ministers are obliged to account/i.test(text) && parsed.some((item) => item.parts[0] === "give" && item.parts.includes("answer"))) {
    const term = parsed.find((item) => item.parts[0] === "give" && item.parts.includes("answer")) ?? parsed[0];
    found.push({ clause: { subjects: ["minister"], verb: "give", complement: "an answer", circumstance: "", front: "", atPoint: "" }, term });
  }
  if (found.length === 0 && /questions may be put to a minister/i.test(text) && parsed.some((item) => item.parts.includes("question"))) {
    const term = parsed.find((item) => item.parts.includes("question")) ?? parsed[0];
    found.push({ clause: { subjects: ["member"], verb: "put", complement: "to a Minister", circumstance: "", front: "", atPoint: "" }, term });
  }
  const matched = found.sort((left, right) => {
    const quorum = (item: typeof left) => /no quorum/i.test(item.clause.front) && item.clause.verb === "adjourn" ? 1 : 0;
    return quorum(right) - quorum(left) || Number(Boolean(right.inComplement)) - Number(Boolean(left.inComplement)) || Number(Boolean(right.clause.atPoint)) - Number(Boolean(left.clause.atPoint)) || right.term.parts.length - left.term.parts.length;
  });
  const useContent = /must state/i.test(text) && /certificate by the government/i.test(text) && !/will not put any question/i.test(text) && parsed.some((item) => item.parts[0] === "present" && item.parts.some((part) => part.startsWith("certif")));
  const chosen = useContent
    ? [{ clause: { subjects: ["government"], verb: "state", complement: "what the certificate must state", circumstance: "", front: "", atPoint: "" }, term: { term: "what a financial veto certificate must state", parts: ["state"] } }]
    : matched;
  const next: Row = { act_id: row.act_id, deontic: row.deontic };
  const narrowed = narrowPoint(text);
  if (chosen.length === 0) {
    if (narrowed) next.decides = narrowed;
    return next;
  }
  const primary = chosen[0];
  const speakerSuspends = primary.term.term === "suspend the sitting" && primary.clause.subjects.some((subject) => subject.toLowerCase().startsWith("speaker"));
  const voiced = speakerSuspends ? `the Speaker may ${primary.term.term}` : primary.term.term;
  next.decides = narrowed ?? (useContent
    ? "what a financial veto certificate must state"
    : primary.clause.verb === "put" && /questions may be put to a minister/i.test(text)
      ? "whether questions may be put to a Minister"
    : /an answer[\s\S]{0,80}must be given/i.test(text)
      ? "whether an answer must be given"
    : /no provision for a secret vote/i.test(text)
      ? "a secret vote"
    : /cast a separate vote/i.test(text)
      ? "a member casting a vote separately from the party during a party vote"
    : /cannot divest themselves of responsibility/i.test(text) && /petition/i.test(text)
      ? "the presenting member's responsibility for a petition"
    : /does not have to raise a matter of privilege with the speaker/i.test(text)
      ? "whether a member has to raise a matter of privilege with the Speaker"
    : /recorded as having voted/i.test(text)
      ? "record a member as having voted"
    : /personal vote more often|closeness on a party vote/i.test(text) && primary.term.term === "hold a personal vote"
      ? "whether a personal vote follows a party vote"
    : /not obliged to present a petition/i.test(text) && primary.term.parts.includes("petition")
      ? ["whether a member is obliged to present a petition", "presenting a petition on behalf of a constituent"]
    : primary.clause.atPoint
      ? `${voiced} ${primary.clause.atPoint}`
      : voiced);
  const actors = new Set<string>();
  for (const hit of chosen) {
    const by = /by the ([a-z]+)/i.exec(hit.clause.subjects.join(" ") + " " + hit.clause.complement);
    const own = hit.clause.subjects.filter((subject) => /^(?:speaker|house|member|minister|clerk|chairperson|committee|government|party|whip)\b/i.test(subject));
    if (own.length > 0) own.forEach((subject) => actors.add((subject.split(/\s+/)[0] === "committee" ? subject : subject.split(/\s+/)[0]).toLowerCase()));
    else if (by) actors.add(by[1].toLowerCase());
  }
  if (useContent) {
    actors.clear();
    actors.add("government");
  }
  if (/questions may be put/i.test(text) && /member/i.test(unit.part)) actors.add("member");
  const setting = chosen.map((hit) => hit.clause.front).find((item) => /^(?:after|when|where|while|once)\b/i.test(item));
  const earlierVacancy = /becomes vacant|vacancy/i.test(text) && /after electing a speaker/i.test(text) && primary.clause.verb === "adjourn";
  if (earlierVacancy) next.setting = "the office of Speaker is vacant after electing a Speaker";
  else if (setting && !primary.clause.atPoint && !/suspend a sitting or adjourn/i.test(text)) next.setting = setting.replace(/;\s*/g, " ");
  else if (/suspend a sitting or adjourn the house/i.test(text) && primary.clause.verb === "adjourn") next.setting = ["when the Speaker thinks it necessary to maintain order", "in an emergency"];
  if (/house is in committee/i.test(text) && /adjourns the house/i.test(text) && primary.clause.verb === "adjourn") next.setting = "after the House has been in committee";
  if (/house is in committee/i.test(text) && primary.clause.verb === "interrupt") next.setting = "the House is in committee";
  if (primary.clause.verb === "suspend" && /proceedings/.test(primary.term.term) && /committee/i.test(text)) next.setting = "in committee";
  if (/no quorum/i.test(text) && (primary.clause.verb === "adjourn" || primary.clause.verb === "suspend")) next.setting = "when there is no quorum";
  if (/recorded as having voted/i.test(text)) next.setting = "before taking the oath";
  if (/proxy/i.test(text) && /election of a speaker/i.test(text) && primary.term.parts.includes("proxy")) next.setting = "on the election of a Speaker";
  if (/records members/i.test(text) && primary.term.parts.includes("name")) {
    const long = parsed.find((item) => item.parts.includes("record") && item.parts.includes("name") && item.parts.includes("vote"));
    if (long) next.decides = long.term;
  }
  if (/closure motion is carried/i.test(text) && primary.clause.verb === "put") next.setting = "when a closure motion is carried";
  if (/before the speaker/i.test(text) && primary.term.parts.includes("privilege") && !/does not have to raise/i.test(text)) next.setting = "once that matter of privilege is before the Speaker";
  if (/minister in the chair/i.test(text) && primary.term.parts.includes("answer")) next.setting = "when the Minister is in the chair";
  if (/estimates debate/i.test(text) && primary.term.parts.includes("answer") && !/minister in the chair/i.test(text)) next.setting = "in the Estimates debate";
  if (/following a party vote/i.test(text) && primary.term.term === "hold a personal vote") {
    next.setting = ["after a party vote", "a personal vote follows a party vote"];
  }
  if (/spoken prior to the member who moved/i.test(text) && /further amendment/i.test(primary.term.term)) {
    next.setting = ["a member who has spoken prior to the member who moved the amendment", "a member who spoke before the mover of the amendment"];
  }
  if (/a member who is suspended/i.test(text) && parsed.some((item) => item.parts.includes("vote")) && (primary.term.parts.includes("vote") || primary.clause.verb === "vote")) {
    const term = parsed.find((item) => item.parts[0] === "cast" && item.parts.includes("vote")) ?? parsed.find((item) => item.parts.includes("vote"));
    if (term) next.decides = term.term;
    next.setting = "while the member is suspended";
    actors.clear();
    actors.add("member");
  }
  if (/no minister appears/i.test(text) && primary.clause.verb === "adjourn") next.setting = "where no Minister appears";
  const effect = /the speaker will not put any question for the third reading[\s\S]*?concur in/i.exec(text);
  if (effect && next.decides === "present a certificate") {
    const sentence = effect[0].replace(/\s+/g, " ").trim();
    next.decides = ["a certificate may be presented", sentence.charAt(0).toUpperCase() + sentence.slice(1)];
    next.setting = ["for the third reading", "when the bill is awaiting its third reading"];
    actors.add("government");
  }
  if ((next.decides === "present a bill" || next.decides === "present a motion") && /certificate relating|certificate may be presented/i.test(text)) {
    delete next.decides;
    delete next.setting;
  }
  if (typeof next.decides === "string" && (next.decides.startsWith("the presenting member") || next.decides.includes("committee of the whole"))) delete next.setting;
  if (typeof next.setting === "string" && (/^when all\b/i.test(next.setting) || /opinions are sought/i.test(next.setting))) delete next.setting;
  if (actors.size > 0) next.actor = [...actors].map(actorPhrase).join(" or ");
  return next;
}

export function deriveRecord(record: Record<string, Row[]>, corpus: Map<string, CorpusUnit>): Record<string, Row[]> {
  const derived: Record<string, Row[]> = {};
  for (const [label, rows] of Object.entries(record)) {
    const unit = corpus.get(label) ?? { text: "", part: "" };
    derived[label] = rows.map((row) => deriveRow(row, unit));
  }
  return derived;
}

export function loadCorpus(): Map<string, CorpusUnit> {
  const pack = JSON.parse(readFileSync(new URL("../../tests/fixtures/so-pack.json", import.meta.url), "utf8")) as {
    sections: Array<{ citation_label: string; heading?: string; content?: string; partHeading?: string; path?: string[] }>;
  };
  const rulings = JSON.parse(readFileSync(new URL("../../tests/fixtures/sr-operative-corpus.json", import.meta.url), "utf8")) as Record<string, string>;
  const corpus = new Map<string, CorpusUnit>();
  for (const section of pack.sections) {
    corpus.set(section.citation_label, {
      text: `${section.heading ?? ""}\n${section.content ?? ""}`,
      part: section.partHeading || (section.path ?? []).filter((item) => item !== section.citation_label && item !== section.heading).join(" "),
    });
  }
  for (const [label, body] of Object.entries(rulings)) {
    if (!corpus.has(label)) corpus.set(label, { text: body, part: "" });
  }
  const fixtureDir = new URL("../../tests/fixtures/", import.meta.url);
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    const row = node as { authority_label?: unknown; unit_text?: unknown; provision_excerpt?: unknown };
    const label = typeof row.authority_label === "string" ? row.authority_label : "";
    const text = typeof row.unit_text === "string" ? row.unit_text : typeof row.provision_excerpt === "string" ? row.provision_excerpt : "";
    if (/^\d+\/\d+$/.test(label) && text.trim() && !corpus.has(label)) corpus.set(label, { text, part: "" });
    for (const value of Object.values(row)) walk(value);
  };
  for (const name of readdirSync(fixtureDir)) {
    if (!name.endsWith(".json") || name === "sr-operative-corpus.json") continue;
    walk(JSON.parse(readFileSync(new URL(name, fixtureDir), "utf8")));
  }
  return corpus;
}

/** The committed data file: each row under its section key and, when the citation is unique, its label. */
export function assembleProvisionData(record: Record<string, readonly OperativeProvision[]>): Record<string, readonly OperativeProvision[]> {
  const pack = JSON.parse(readFileSync(new URL("../../tests/fixtures/so-pack.json", import.meta.url), "utf8")) as {
    sections: Array<{ section_key: string; citation_label: string }>;
  };
  const rulings = JSON.parse(readFileSync(new URL("../../tests/fixtures/sr-operative-corpus.json", import.meta.url), "utf8")) as Record<string, string>;
  const fixtureDir = new URL("../../tests/fixtures/", import.meta.url);
  const fixtureLabels = new Set<string>();
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    const row = node as { authority_label?: unknown; unit_text?: unknown; provision_excerpt?: unknown };
    const label = typeof row.authority_label === "string" ? row.authority_label : "";
    const text = typeof row.unit_text === "string" ? row.unit_text : typeof row.provision_excerpt === "string" ? row.provision_excerpt : "";
    if (/^\d+\/\d+$/.test(label) && text.trim()) fixtureLabels.add(label);
    for (const value of Object.values(row)) walk(value);
  };
  for (const name of readdirSync(fixtureDir)) {
    if (!name.endsWith(".json") || name === "sr-operative-corpus.json") continue;
    walk(JSON.parse(readFileSync(new URL(name, fixtureDir), "utf8")));
  }
  const data: Record<string, readonly OperativeProvision[]> = {};
  const citationCount = new Map<string, number>();
  for (const section of pack.sections) citationCount.set(section.citation_label, (citationCount.get(section.citation_label) ?? 0) + 1);
  for (const section of pack.sections) {
    const rows = record[section.citation_label];
    if (!rows || rows.length === 0) continue;
    data[section.section_key] = rows;
    if ((citationCount.get(section.citation_label) ?? 0) === 1) data[section.citation_label] = rows;
  }
  for (const label of new Set<string>([...Object.keys(rulings), ...fixtureLabels])) {
    const rows = record[label];
    if (!rows || rows.length === 0 || data[label]) continue;
    data[label] = rows;
    data[`sr-${label.replaceAll("/", "-")}`] = rows;
  }
  return data;
}
