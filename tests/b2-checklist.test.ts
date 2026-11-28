import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { validateV40Proposal } from "../lib/ai/scenario-adjudication";
import { ANSWER_CLAIM_VALIDATOR_SYSTEM_PROMPT, buildAnswerClaimValidationPrompt, buildGroundedAnswerPrompt } from "../lib/ai/prompts";
import { applyHierarchyGuard } from "../lib/hierarchy-guard";
import { insertServerNotes } from "../lib/b2-insertions";
import { loadVerifiedSrRefs, setSrRefOverlay, softNotesFor, SR2023_EXTRACT_SHA256 as LOADED_EXTRACT_SHA } from "../lib/authority-instrument";
import {
  NOTE_REVOKED,
  NOTE_REVOKED_NO_POINTER,
  SOURCE_TYPE_SO,
  SOURCE_TYPE_SR,
  VALIDATOR_RULE,
  fillAuthorityTemplate,
} from "../lib/open-order/authority-strings";
import { SR_SEGMENT } from "../lib/open-order/status-line";
import {
  extractRulings,
  extractsMatchAcrossCopies,
  extractionsMatch,
  serialiseRefs,
  SO_STATUS_2026_SHA256,
  SR2023_EXTRACT_SHA256,
  SR2023_REVIEWER_SHA256,
  SR2023_SHA256,
  writeIdenticalExtract,
} from "../scripts/gen-sr2023-so-refs.mjs";
import type { ProceduralSearchResult } from "../lib/procedural-search";

const QUOTE = "The Speaker scrutinises each bill on introduction for compliance.";

function authority(label: string, corpus: string, content = QUOTE): ProceduralSearchResult {
  return {
    sectionId: label, sectionKey: label, citationLabel: label, heading: label,
    path: ["Debate"], pathText: "Debate",
    documentSlug: corpus === "speakers_rulings" ? "speakers-rulings" : "standing-orders",
    documentTitle: corpus === "speakers_rulings" ? "Speakers' Rulings" : "Standing Orders",
    documentCorpus: corpus, sourceUrl: null, sourceAnchor: null, rank: 1, sectionRank: 1,
    pathRank: 0, bodyRank: 0, chunkRank: null, clusterSupportCount: 1, sectionContent: content,
    matchSignals: {
      exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false,
      headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false,
    },
  };
}

test("B5 the review queue is five headings and 114 rulings, and runtime code does not import it", () => {
  const queue = JSON.parse(readFileSync(new URL("../data/reference/sr2023-topic-review-queue.json", import.meta.url), "utf8")) as {
    topics: Array<{ heading: string; rulings: string[] }>;
  };
  assert.equal(queue.topics.length, 5);
  assert.equal(queue.topics.reduce((sum, topic) => sum + topic.rulings.length, 0), 114);
  assert.ok(queue.topics.some((topic) => topic.heading.startsWith("ADJOURNMENT OF DEBATE") && topic.rulings.includes("66/3")));
  const hits: string[] = [];
  function walk(dir: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(ts|tsx|js|mjs)$/.test(entry.name) && readFileSync(path, "utf8").includes("sr2023-topic-review-queue")) hits.push(path);
    }
  }
  for (const root of ["app", "lib", "components", "hooks"]) walk(new URL(`../${root}`, import.meta.url).pathname);
  assert.deepEqual(hits, []);
});

test("MB-9 the app pins the extract, both copies are compared, and a mismatch writes nothing", () => {
  const bytes = readFileSync(new URL("../data/reference/sr2023-so-refs.json", import.meta.url));
  const pin = "e9146e6f6abdb34dfb8c65692003cf9540868c0069ba3dbb4d3911b7cbf16c86";
  assert.equal(SR2023_EXTRACT_SHA256, pin);
  assert.equal(LOADED_EXTRACT_SHA, pin);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), pin);
  assert.equal(loadVerifiedSrRefs(bytes).rulings["111/1"]?.heading, "OMNIBUS BILLS (SOs 266–267)");
  assert.throws(() => loadVerifiedSrRefs(Buffer.from("{\"rulings\":{}}")), /e9146e6f/);
  const copyA = "1/1 The House sits.\n";
  const copyB = "2/2 The House sits.\n";
  assert.equal(extractsMatchAcrossCopies(copyA, copyB, null), false);
  assert.equal(extractsMatchAcrossCopies(copyA, copyA, null), true);
  const dir = mkdtempSync(join(tmpdir(), "sr-extract-"));
  const refsOut = join(dir, "refs.json");
  const queueOut = join(dir, "queue.json");
  const left = { headings: { A: ["1"] }, rulings: { "1/1": { linkage: "topic_only" } }, queue: { topics: [] } };
  const right = { headings: { A: ["1"] }, rulings: { "2/2": { linkage: "topic_only" } }, queue: { topics: [] } };
  const payload = { generatedFrom: { sr2023: "a", reviewerCopy: "b" } };
  const ran = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { writeIdenticalExtract } from ${JSON.stringify(new URL("../scripts/gen-sr2023-so-refs.mjs", import.meta.url).pathname)};
    const code = writeIdenticalExtract(${JSON.stringify(left)}, ${JSON.stringify(right)}, ${JSON.stringify(refsOut)}, ${JSON.stringify(queueOut)}, ${JSON.stringify(payload)});
    process.exit(code);
  `], { encoding: "utf8" });
  assert.notEqual(ran.status, 0);
  assert.equal(existsSync(refsOut), false);
  assert.equal(existsSync(queueOut), false);
  assert.equal(extractionsMatch(left, right), false);
  const generator = readFileSync(new URL("../scripts/gen-sr2023-so-refs.mjs", import.meta.url), "utf8");
  assert.equal(generator.includes("extractIdentically: true"), false);
  assert.match(generator, /extractsMatchAcrossCopies\(/);
  const committed = readFileSync(new URL("../data/reference/sr2023-so-refs.json", import.meta.url), "utf8");
  const parsed = JSON.parse(committed) as {
    generatedFrom: { sr2023: string; reviewerCopy: string; soStatus2026: string };
    collection: string;
    appliedEdition: { edition: string; inForce: string; basis: string; evidence: string };
    headings: Record<string, unknown>;
    rulings: Record<string, unknown>;
  };
  const ordered = {
    generatedFrom: {
      sr2023: parsed.generatedFrom.sr2023,
      reviewerCopy: parsed.generatedFrom.reviewerCopy,
      soStatus2026: parsed.generatedFrom.soStatus2026,
    },
    collection: parsed.collection,
    appliedEdition: parsed.appliedEdition,
  };
  const serialised = `${JSON.stringify(serialiseRefs({ headings: parsed.headings, rulings: parsed.rulings }, true, ordered), null, 2)}\n`;
  assert.equal(serialised, committed);
  const textPaths: string[] = [];
  for (const path of [process.env.SR2023_TEXT_A, process.env.SR2023_TEXT_B, "/tmp/oo-src/sr2023.txt"]) {
    if (typeof path === "string" && existsSync(path)) textPaths.push(path);
  }
  if (textPaths.length > 0) {
    const status = JSON.parse(readFileSync(new URL("../data/reference/so-status-2026.json", import.meta.url), "utf8")) as { entries: unknown };
    const copies = textPaths.map((path) => readFileSync(path, "utf8"));
    const extracts = copies.map((text) => extractRulings(text, status.entries));
    assert.equal(extractsMatchAcrossCopies(copies[0], copies[copies.length - 1] ?? copies[0], status.entries), true);
    const regenerated = `${JSON.stringify(serialiseRefs(extracts[0], true, {
      generatedFrom: {
        sr2023: SR2023_SHA256,
        reviewerCopy: SR2023_REVIEWER_SHA256,
        soStatus2026: SO_STATUS_2026_SHA256,
      },
      collection: "Speakers' Rulings 2023",
      appliedEdition: {
        edition: "2023",
        inForce: "2023-09-09",
        basis: "collection_statement",
        evidence: "sr2023.txt:19-20",
      },
    }), null, 2)}\n`;
    assert.equal(createHash("sha256").update(regenerated).digest("hex"), pin);
  }
});

test("A3 the validator prompt orders Standing Orders before a ruling and names both source types", () => {
  const prompt = buildAnswerClaimValidationPrompt({
    question: "May the House suspend the sitting?",
    claims: [{ id: "claim-1", text: "The House may suspend the sitting [SO 2] [40/7].", citations: ["SO 2", "40/7"] }],
    authorities: [
      authority("40/7", "speakers_rulings", "The Speaker is guided by previous rulings when the House sits."),
      authority("SO 2", "standing_orders", "The House may suspend the sitting when the Speaker so decides."),
    ],
  });
  assert.ok(prompt.includes(SOURCE_TYPE_SO));
  assert.ok(prompt.includes(SOURCE_TYPE_SR));
  assert.ok(ANSWER_CLAIM_VALIDATOR_SYSTEM_PROMPT.includes(VALIDATOR_RULE));
  assert.ok(prompt.indexOf("[SO 2]") < prompt.indexOf("[40/7]"));
  const drafter = buildGroundedAnswerPrompt({
    question: "May the House suspend the sitting?",
    searches: [{
      query: "suspend the sitting",
      corpus: null,
      results: [
        authority("40/7", "speakers_rulings", "The Speaker is guided by previous rulings when the House sits."),
        authority("SO 2", "standing_orders", "The House may suspend the sitting when the Speaker so decides."),
      ],
    }],
  });
  assert.ok(drafter.includes(SOURCE_TYPE_SO));
  assert.ok(drafter.includes(SOURCE_TYPE_SR));
  assert.ok(drafter.indexOf(SOURCE_TYPE_SO) < drafter.indexOf(SOURCE_TYPE_SR));
});

test("A4 an SR nominated as governing is downgraded when a Standing Order is available", () => {
  const quote = "The Speaker scrutinises each bill on introduction for compliance.";
  const review = validateV40Proposal({
    question: "Can the Speaker stop an omnibus bill after it has been introduced?",
    candidates: [
      { sectionId: "111/1", citationLabel: "111/1", documentCorpus: "speakers_rulings", path: ["Bills"], sectionContent: quote },
      { sectionId: "SO 263A", citationLabel: "SO 263A", documentCorpus: "standing_orders", path: ["Bills"], sectionContent: "The Speaker scrutinises the form of each bill." },
    ],
    proposal: {
      selected: [{
        citationLabel: "111/1", role: "governing", exactQuote: quote,
        actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "quoted",
      }],
      remainingUncertainties: [], explanation: "quoted",
    },
  });
  assert.deepEqual(review.srGoverningDowngraded, ["111/1"]);
  assert.equal(review.authorities.some((item) => item.documentCorpus === "speakers_rulings" && item.citationLabel === "111/1"), false);
  const onlyRulings = validateV40Proposal({
    question: "Can the Speaker stop an omnibus bill after it has been introduced?",
    candidates: [
      { sectionId: "111/1", citationLabel: "111/1", documentCorpus: "speakers_rulings", path: ["Bills"], sectionContent: quote },
      { sectionId: "40/7", citationLabel: "40/7", documentCorpus: "speakers_rulings", path: ["Bills"], sectionContent: quote },
    ],
    proposal: {
      selected: [{
        citationLabel: "111/1", role: "governing", exactQuote: quote,
        actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "quoted",
      }],
      remainingUncertainties: [], explanation: "quoted",
    },
  });
  assert.deepEqual(onlyRulings.srGoverningDowngraded, []);
});

test("C3 C4 and C5 revoked notes use the committed wording and a model note is stripped", () => {
  setSrRefOverlay({
    "901/1": { soRefs: [{ label: "SO 150", raw: "[Standing Order 150]", editorial: true, fromRange: false }] },
    "901/2": { soRefs: [{ label: "SO 300(4)", raw: "[Standing Order 300(4)]", editorial: true, fromRange: false }] },
    "901/3": { soRefs: [{ label: "Appendix B cl 19", raw: "[Appendix B cl 19]", editorial: true, fromRange: false }] },
    "901/4": { soRefs: [{ label: "Appendix B cl 15", raw: "[Appendix B cl 15]", editorial: true, fromRange: false }] },
  });
  try {
    const dropped = applyHierarchyGuard({
      text: "Bottom line:\nThe House may sit [901/1] [SO 151].",
      authorities: [
        { citationLabel: "901/1", documentCorpus: "speakers_rulings", heading: "Revoked" },
        { citationLabel: "SO 151", documentCorpus: "standing_orders", heading: "Order" },
      ],
      question: "May the House sit?",
    });
    assert.equal(dropped.edits.some((edit) => edit.kind === "revoked_basis"), true);
    const noted = insertServerNotes("Best authorities to inspect or cite:\n- [901/1] Revoked", [
      { citationLabel: "901/1", documentCorpus: "speakers_rulings", heading: "Revoked" },
    ]);
    assert.ok(noted.text.includes(fillAuthorityTemplate(NOTE_REVOKED_NO_POINTER, { ruling: "901/1", ref: "SO 150", pointerDisplay: "" })));
    const pointed = insertServerNotes("Bottom line:\nThe form is checked [901/2] [SO 300(1A)(a)].", [
      { citationLabel: "901/2", documentCorpus: "speakers_rulings", heading: "Form" },
    ]);
    assert.ok(pointed.text.includes("The current provision is SO 300(1A)(a)."));
    const appendix = insertServerNotes("Bottom line:\nThe clause applies [901/3] [Appendix B cl 18(3)].", [
      { citationLabel: "901/3", documentCorpus: "speakers_rulings", heading: "Appendix" },
    ]);
    assert.ok(appendix.text.includes(fillAuthorityTemplate(NOTE_REVOKED, { ruling: "901/3", ref: "Appendix B cl 19", pointerDisplay: "Appendix B cl 18(3)" })));
    const bare = insertServerNotes("Bottom line:\nThe clause applies [901/4].", [
      { citationLabel: "901/4", documentCorpus: "speakers_rulings", heading: "Appendix" },
    ]);
    assert.ok(bare.text.includes("no replacement"));
    const model = applyHierarchyGuard({
      text: "Bottom line:\nThe form is checked [SO 263A] [111/1].\nNote: Speakers' ruling 111/1 is outdated.",
      authorities: [{ citationLabel: "111/1", documentCorpus: "speakers_rulings", heading: "Omnibus bills" }],
      question: "May the House sit?",
    });
    assert.equal(model.edits.some((edit) => edit.kind === "model_note_removed"), true);
    assert.equal(model.text.includes("is outdated"), false);
  } finally {
    setSrRefOverlay(null);
  }
});

test("F2 to F7 soft notes follow the class file and not editorial or noise orders", () => {
  assert.deepEqual(softNotesFor("107/3"), [{ ruling: "107/3", so: "SO 264" }]);
  assert.deepEqual(softNotesFor("6/1"), []);
  assert.deepEqual(softNotesFor("133/6"), []);
  assert.deepEqual(softNotesFor("35/3"), []);
  setSrRefOverlay({
    "901/5": { soRefs: [{ label: "SO 70", fromRange: false }] },
    "901/6": { soRefs: [{ label: "SO 72", fromRange: false }] },
    "901/7": { soRefs: [{ label: "SO 181", fromRange: false }] },
    "901/8": { soRefs: [{ label: "SO 342", fromRange: false }] },
    "901/9": { soRefs: [{ label: "SO 134(1)", fromRange: false }] },
  });
  try {
    assert.deepEqual(softNotesFor("901/5"), [{ ruling: "901/5", so: "SO 70" }]);
    assert.deepEqual(softNotesFor("901/6"), [{ ruling: "901/6", so: "SO 72" }]);
    assert.deepEqual(softNotesFor("901/7"), [{ ruling: "901/7", so: "SO 181" }]);
    assert.deepEqual(softNotesFor("901/8"), [{ ruling: "901/8", so: "SO 342" }]);
    assert.deepEqual(softNotesFor("901/9"), [{ ruling: "901/9", so: "SO 134" }]);
  } finally {
    setSrRefOverlay(null);
  }
});

test("D2 each authority sentence lives in one file", () => {
  const needles = [SOURCE_TYPE_SO, SOURCE_TYPE_SR, SR_SEGMENT, "This ruling applied the 2023 text of"];
  const hits = new Map<string, string[]>();
  function walk(dir: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) {
        const body = readFileSync(path, "utf8");
        for (const needle of needles) {
          if (!body.includes(needle)) continue;
          const list = hits.get(needle) ?? [];
          list.push(path);
          hits.set(needle, list);
        }
      }
    }
  }
  for (const root of ["app", "lib", "components", "hooks"]) walk(new URL(`../${root}`, import.meta.url).pathname);
  for (const needle of needles) {
    const files = hits.get(needle) ?? [];
    assert.equal(files.length, 1, `${needle} in ${files.join(", ")}`);
  }
});
