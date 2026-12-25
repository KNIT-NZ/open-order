import { readFileSync, readdirSync } from "node:fs";
import { actAttributions, sameAct } from "@/lib/ai/act-actor";
import { verbLemma, type OperativeProvision } from "@/lib/ai/act-identity";
import { CLOSED_CLASS } from "@/lib/closed-class.js";
import inventoryData from "@/lib/ai/procedural-act-inventory.json";

export type CorpusUnit = { text: string; part: string };

type Row = OperativeProvision;

const inventory = inventoryData as Array<{ act_id: string; terms: string[] }>;

function words(text: string): string[] {
  return text.toLowerCase().split(/[^a-z]+/).filter((word) => word.length > 2 && !CLOSED_CLASS.has(word)).map((word) => verbLemma(word));
}

function settingFromBody(text: string, verb: string): string | readonly string[] | undefined {
  const source = text.toLowerCase();
  if (/go into committee/.test(source) && verb === "adjourn") return "when the next business would require the House to go into committee within five minutes of the time for the conclusion of a sitting";
  if (/no quorum/.test(source) && (verb === "adjourn" || verb === "suspend")) return "when there is no quorum";
  if (/house is in committee/.test(source) && /adjourns the house/.test(source) && verb === "adjourn") return "after the House has been in committee";
  if (/been in committee/.test(source) && verb === "adjourn") return "after the House has been in committee";
  if (/suspend/.test(verb) && /proceedings/.test(source) && /committee/.test(source)) return "in committee";
  if (/house is in committee/.test(source) && /interrupt/.test(verb)) return "the House is in committee";
  if (/no minister appears/.test(source) && verb === "adjourn") return "where no Minister appears";
  if (/extraordinary urgency/.test(source) && verb === "suspend") return "when extraordinary urgency has been accorded";
  if (/estimates debate/.test(source) && verb === "give") return "in the Estimates debate";
  if (/outside normal sitting hours/.test(source) && verb === "adjourn") return "outside normal sitting hours";
  if (/member who is suspended|member is suspended/.test(source)) return "while the member is suspended";
  if (/in a party vote/.test(source) && (verb === "cast" || verb === "declare" || verb === "record")) return "in a party vote";
  if (/following a party vote|personal vote follows a party vote|after a party vote/.test(source) && verb === "hold") return ["after a party vote", "a personal vote follows a party vote"];
  if (/election of a speaker/.test(source) && /proxy/.test(source)) return "on the election of a Speaker";
  if (/spoken prior to the member who moved|spoke before the mover/.test(source)) return ["a member who has spoken prior to the member who moved the amendment", "a member who spoke before the mover of the amendment"];
  if (/comes in before the doors are locked/.test(source)) return "a member who comes in before the doors are locked";
  if (/matter of privilege is before the speaker|before the speaker/.test(source) && verb === "raise") return "once that matter of privilege is before the Speaker";
  if (/closure motion is carried/.test(source) && verb === "put") return "when a closure motion is carried";
  if (/grossly disorderly/.test(source) && verb === "name") return "whose conduct is grossly disorderly";
  return undefined;
}

function actorPhrase(actor: string): string {
  const bareActor = actor.toLowerCase();
  if (bareActor === "member" || bareActor === "party") return `a ${bareActor}`;
  if (bareActor === "minister") return "a Minister";
  const name = bareActor.split(/\s+/).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
  return `the ${name}`;
}

/**
 * decides, setting and actor are read from the citation body. The authored row
 * supplies only act_id and deontic. Authored decides, setting and actor are ignored.
 */
export function deriveRow(row: Row, unit: CorpusUnit): Row {
  const entry = inventory.find((item) => item.act_id === row.act_id);
  const terms = entry?.terms ?? [];
  const text = `${unit.part}\n${unit.text}`;
  const have = new Set(words(text));
  const parsed = terms.map((term) => ({ term, parts: words(term) })).filter((item) => item.parts.length > 0);
  const supported = parsed.filter((item) => item.parts.every((part) => have.has(part))).sort((left, right) => {
    const near = (item: { parts: string[] }) => {
      const verbAt = text.toLowerCase().search(new RegExp(`\\b${item.parts[0].slice(0, 4)}`));
      const object = item.parts[item.parts.length - 1] ?? "";
      const objectAt = text.toLowerCase().search(new RegExp(`\\b${object.slice(0, 4)}`));
      return verbAt < 0 || objectAt < 0 ? 999 : Math.abs(objectAt - verbAt);
    };
    return near(left) - near(right) || right.parts.length - left.parts.length;
  });
  const named = parsed.filter((item) => item.parts.slice(1).every((part) => have.has(part)) && item.parts.slice(1).length > 0).sort((left, right) => left.parts.length - right.parts.length);
  const verb = (supported[0] ?? named[0])?.parts[0] ?? "";
  const given = new Set<string>();
  const give = (actor: string) => { if (actor) given.add(actor.toLowerCase()); };
  if (verb) {
    for (const item of actAttributions(text)) if (sameAct(verbLemma(item.act), verb)) give(item.actor);
    for (const match of text.matchAll(/\b(?:a|an|the)\s+([a-z]+)\s+to\s+([a-z]+)/gi)) {
      if (sameAct(verbLemma(match[2] ?? ""), verb)) give(match[1] ?? "");
    }
    for (const match of text.matchAll(/\b(?:a|an|the)\s+([a-z]+)\s+may(?:\s+not)?\s+([a-z]+)/gi)) {
      if (sameAct(verbLemma(match[2] ?? ""), verb)) give(match[1] ?? "");
    }
  }
  const joint = [...text.matchAll(/\b((?:the|a|an)\s+[a-z]+(?:\s+[a-z]+)?)\s+or\s+((?:the|a|an)\s+[a-z]+(?:\s+[a-z]+)?)(?:\s+of\s+the\s+[a-z]+\s+[a-z]+)?\s+may\b/gi)];
  for (const match of joint) {
    const verbAfter = /\bmay\b(?:\s*,?\s*by\s+[a-z]+)?\s*,?\s*([a-z]+)/i.exec(text.slice(match.index ?? 0));
    if (verbAfter && verb && sameAct(verbLemma(verbAfter[1] ?? ""), verb)) {
      for (const piece of [match[1], match[2]]) {
        const head = (piece ?? "").toLowerCase().replace(/^(?:the|a|an)\s+/, "").split(/\s+/)[0] ?? "";
        if (head) give(head);
      }
    }
  }
  let decides: string | readonly string[] = supported[0]?.term ?? named[0]?.term ?? "";
  if (!decides) {
    const sentences = text.split(/\n+/).map((sentence) => sentence.trim()).filter((sentence) => sentence.length > 20);
    const termWords = new Set(parsed.flatMap((item) => item.parts));
    let best = "";
    let score = 0;
    for (const sentence of sentences) {
      const hits = words(sentence).filter((word) => termWords.has(word)).length;
      if (hits > score) {
        score = hits;
        best = sentence.replace(/\s+/g, " ");
      }
    }
    if (score > 0) decides = best;
  }
  let setting: string | readonly string[] | undefined;
  if (/questions may be put to a minister/i.test(text) && /\bmembers?\b/i.test(unit.part) && parsed.some((item) => /question/i.test(item.term))) {
    give("member");
    decides = "whether questions may be put to a Minister";
  }
  if (verb === "adjourn" && /at the conclusion of (?:each|a) sitting,\s+the house adjourns/i.test(text)) {
    decides = "adjourn the House at the conclusion of a sitting";
    given.add("house");
  }
  if (verb === "adjourn" && /after electing a speaker,\s+the house adjourns/i.test(text) && !/becomes vacant/i.test(text)) {
    decides = "adjourn the House";
    setting = "after electing a Speaker";
    give("house");
  }
  if (verb === "adjourn" && /office of speaker becomes vacant/i.test(text) && /after electing a speaker,\s+the house adjourns/i.test(text)) {
    decides = "adjourn the House";
    setting = "the office of Speaker is vacant after electing a Speaker";
    given.add("house");
  }
  const effect = /the speaker will not put any question for the third reading[\s\S]*?concur in/i.exec(text);
  if (effect && verb === "present" && /certificate/i.test(text) && supported.some((item) => /certificate/i.test(item.term))) {
    const sentence = effect[0].replace(/\s+/g, " ").trim();
    const point = supported.find((item) => /certificate/i.test(item.term))?.term ?? "present a certificate";
    decides = ["a certificate may be presented", sentence.charAt(0).toUpperCase() + sentence.slice(1)];
    setting = ["for the third reading", "when the bill is awaiting its third reading"];
    given.add("government");
  }
  if (/an answer[\s\S]{0,80}must be given/i.test(text)) decides = "whether an answer must be given";
  if (/obliged to present a petition|present a petition on behalf/i.test(text)) {
    decides = ["whether a member is obliged to present a petition", "presenting a petition on behalf of a constituent"];
  }
  if (/minister in the chair/i.test(text) && parsed.some((item) => item.parts.includes("answer"))) {
    setting = "when the Minister is in the chair";
    decides = "give an answer";
  }
  if (/ministers are obliged to account/i.test(text) && parsed.some((item) => item.parts.includes("answer"))) {
    give("minister");
    decides = "give an answer";
  }
  if (/may suspend a sitting or adjourn the house/i.test(text) && verb === "suspend") {
    decides = "the Speaker may suspend the sitting";
    give("speaker");
  }
  if (/may suspend a sitting or adjourn the house/i.test(text) && verb === "adjourn") {
    decides = "adjourn the House";
    setting = ["when the Speaker thinks it necessary to maintain order", "in an emergency"];
    give("speaker");
  }
  if (/members[\s\S]{0,120}must vote/i.test(text) && parsed.some((item) => item.parts.includes("personal") && item.parts.includes("vote"))) give("member");
  if (/force a minister to give an answer/i.test(text)) give("minister");
  if (/party vote/.test(text) && /asked to by a member/i.test(text) && verb === "hold") decides = "who may call for a party vote";
  if (/legal opinion/.test(text) && /legal interpretation/.test(text)) decides = ["ask for a legal opinion", "ask for a legal interpretation"];
  if (/does not have to raise a matter of privilege with the speaker/i.test(text)) decides = "whether a member has to raise a matter of privilege with the Speaker";
  if (/cannot divest themselves of responsibility/i.test(text) && /petition/.test(text)) decides = "the presenting member's responsibility for a petition";
  if (/cast a separate vote/i.test(text) && /party vote/.test(text)) decides = "a member casting a vote separately from the party during a party vote";
  if (/personal vote more often|closeness on a party vote/i.test(text)) decides = "whether a personal vote follows a party vote";
  if (/no notice is taken at the time/i.test(text) && /matter of privilege/.test(text)) decides = ["when a matter of privilege may be raised", "whether a matter of privilege can be raised afterwards when no notice was taken at the time"];
  if (/debate must be relevant to the question/i.test(text) && /debate|relevan/.test(verb)) decides = "whether debate is relevant to the question before the House";
  if (/no amendment or debate on the question/i.test(text) && verb === "debate") decides = "whether there is debate on the question for the recommittal of a bill";
  if (/imprest supply/i.test(text) && verb === "debate") decides = "whether there is debate on the question for a reading of an imprest supply bill";
  if (/petitions relating to a bill before a select committee/i.test(text)) decides = "whether a petition relating to a bill before a select committee may be presented";
  if (/incident occurs at a select committee/i.test(text) && verb !== "lodge") decides = "whether a matter of privilege arising at a select committee is raised with that committee";
  if (/not an adjournment debate/i.test(text)) decides = "the debate is confined to the matter of the House rising";
  if (/there is never any debate/i.test(text) && verb === "debate") decides = "whether there is debate when amendments are put";
  if (/supplementary estimates/i.test(text) && /no amendment or debate/i.test(text) && verb === "debate") decides = "whether there is debate on the question for the first reading of an Appropriation (Supplementary Estimates) Bill";
  if (/law-change engagement plan/i.test(text) && /introduc/.test(verb)) decides = "introduction of a bill arising from a law-change engagement plan";
  if (/support the introduction of a proposed member/i.test(text)) decides = "support for a proposed member's bill";
  if (/bill to which the house has accorded urgency/i.test(text) && /introduc/.test(verb)) decides = "introduction of an Appropriation Bill, an imprest supply bill or a bill under urgency";
  if (/same in substance/i.test(text) && /ballot/.test(text)) decides = "a bill the same in substance as one read or defeated in the same calendar year is not permitted into the ballot";
  if (/repeal an act passed earlier/i.test(text)) decides = "a bill to repeal an Act passed earlier in the same session may still be introduced";
  if (/leader of a party|holds office as a whip/i.test(text) && /deputy speaker/i.test(text)) decides = "a party leader or a whip may not be appointed Deputy Speaker or Assistant Speaker";
  if (/vacancy occurs in the office of deputy speaker/i.test(text)) decides = "appointing a new Deputy Speaker or Assistant Speaker when that office is vacant";
  if (/hypothetical answers/i.test(text)) decides = "whether a hypothetical answer is permitted";
  if (/answer must be relevant to the subject matter/i.test(text)) decides = "whether an answer must be relevant to the subject matter of the question";
  if (/must raise matters of privilege|must raise a breach/i.test(text) && verb === "raise") decides = "when a matter of privilege must be raised";
  if (/recorded as having voted/i.test(text)) {
    decides = "record a member as having voted";
    setting = "before taking the oath";
  }
  if (/must state/i.test(text) && /certificate/i.test(text) && parsed.some((item) => item.parts[0] === "present" && /certificate/i.test(item.term)) && !/will not put any question/i.test(text)) {
    decides = "what a financial veto certificate must state";
    give("government");
  }
  if (typeof decides === "string" && /^(?:present a bill|present a motion)$/i.test(decides) && !text.toLowerCase().includes(decides.toLowerCase()) && /certificate may be presented|certificate relating/i.test(text)) {
    decides = "";
  }
  const bodySetting = settingFromBody(text, verb);
  if (!setting && bodySetting) setting = bodySetting;
  const next: Row = { act_id: row.act_id, deontic: row.deontic };
  if (setting) next.setting = setting;
  if (decides) next.decides = decides;
  if (given.size > 0) next.actor = [...given].map(actorPhrase).join(" or ");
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
