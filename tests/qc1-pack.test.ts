// Pack builder: planner-off rank key over supplied signals, the budget rule, one-hop closure from an edges file.
// Synthetic units and synthetic edges fixtures; no edge is built into the code. No model call.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { buildPack, edgeRejection, loadUnits, parseEdges, rankPool, resolveEvidencePin, type PackUnit, type RankSignals } from "../lib/ai/qc1-pack";

const u = (sectionId: string, citationLabel: string, sectionContent: string, revoked = false): PackUnit => ({
  sectionId, citationLabel, documentCorpus: "standing_orders", heading: null, sectionContent, revoked, path: [],
});
const UNITS: PackUnit[] = [
  u("so-3", "SO 3", "(1) In these Standing Orders, unless the context otherwise requires,\u2014\nClerk means the Clerk of the House\nmember means a member of Parliament\nquorum means the minimum number"),
  u("so-10", "SO 10", "(1) Subject to SO 11, the Speaker may suspend the sitting.\n(2) A member may speak."),
  u("so-11", "SO 11", "(1) The Speaker may not suspend the sitting during a vote."),
  u("so-12", "SO 12", "(1) Despite SO 10, the House may continue the sitting."),
  u("so-13", "SO 13", "(1) [Revoked]", true),
  u("so-14", "SO 14", "(1) A member may ask a question of the Clerk."),
  u("so-20", "SO 20", `(1) ${"The House may sit. ".repeat(40)}`),
  { ...u("appendix-x", "Appendix X", "(1) Appendix text."), documentCorpus: "standing_orders" },
];
const sig = (lexicalFit: number, routeFit = 0, flags = 0, searchRank = 0): RankSignals => ({ lexicalFit, routeFit, flags, searchRank });
const SIGNALS = new Map<string, RankSignals>([
  ["so-3", sig(0.1)], ["so-10", sig(0.9)], ["so-11", sig(0.2)], ["so-12", sig(0.2)], ["so-14", sig(0.5)], ["so-20", sig(0.05)],
]);
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

test("rank key: explicit SO number, then lexicalFit, routeFit, flags, search rank, sectionId; pool is plain SO numbers not revoked", () => {
  const signals = new Map<string, RankSignals>([
    ["so-3", sig(0.5, 0, 0, 0)], ["so-10", sig(0.5, 0.2, 0, 0)], ["so-11", sig(0.5, 0.2, 2, 0)], ["so-12", sig(0.5, 0.2, 2, 5)],
    ["so-14", sig(0.9)], ["so-20", sig(0.5, 0.2, 2, 5)],
  ]);
  const order = rankPool("Does Standing Order 3 apply?", UNITS, signals).map((item) => item.unit.sectionId);
  assert.deepEqual(order, ["so-3", "so-14", "so-12", "so-20", "so-11", "so-10"]);
  assert.ok(!order.includes("so-13"), "revoked by the pack marker");
  assert.ok(!order.includes("appendix-x"), "not a plain SO number");
});

test("missing signals fail closed: no default ranking", () => {
  assert.throws(() => rankPool("q", UNITS, new Map([["so-10", sig(1)]])), /rank_signals_missing/);
});

test("budget: ranked units whole in rank order until the next does not fit; closure never displaces a ranked unit", () => {
  const edges = parseEdges(fixture("qc1-edges-synthetic.tsv"));
  const blocker = new Map([...SIGNALS, ["so-20", sig(0.8)]]);
  const tight = buildPack({ question: "q", units: UNITS, edges, signals: blocker, budget: 40 });
  assert.deepEqual(tight.entries.map((entry) => `${entry.key}:${entry.role}`), ["so-10:ranked"], "so-20 does not fit; nothing after it is ranked in");
  assert.ok(tight.tokens <= 40);
  assert.equal(tight.skipped.closure_group_over_budget, 1);
  const roomy = buildPack({ question: "q", units: UNITS, edges, signals: SIGNALS, budget: 30_000 });
  const ranked = roomy.entries.filter((entry) => entry.role === "ranked").map((entry) => entry.key);
  assert.deepEqual(ranked, ["so-10", "so-14", "so-11", "so-12", "so-3", "so-20"]);
  assert.ok(roomy.tokens <= 30_000);
});

test("closure: subject-to types travel (overridden_by first), unsplit, draft and revoked-marker targets are refused", () => {
  const edges = parseEdges(fixture("qc1-edges-synthetic.tsv"));
  const pack = buildPack({ question: "q", units: UNITS, edges, signals: new Map([...SIGNALS, ["so-20", sig(0.8)]]), budget: 125 });
  const closure = pack.entries.filter((entry) => entry.role === "closure");
  assert.deepEqual(closure.map((entry) => `${entry.key}<${entry.via?.type}`), ["so-12<overridden_by", "so-11<qualified_by"]);
  assert.equal(pack.skipped.edge_type_unsplit, 1);
  assert.equal(pack.skipped.edge_status, 1, "status draft is not resolved");
  assert.equal(pack.skipped.edge_target_revoked_marker, 1, "C2: the pack marker drops a revoked unit");
});

test("defined_term: never in the closure step; only used terms, as single entries; a whole order is refused; low precision off by default", () => {
  const v1 = buildPack({ question: "q", units: UNITS, edges: parseEdges(fixture("qc1-edges-synthetic.tsv")), signals: SIGNALS });
  assert.ok(!v1.entries.some((entry) => entry.role === "defined_term"));
  assert.equal(v1.skipped.defined_term_whole_order_refused, 1);
  const edges = parseEdges(fixture("qc1-edges-synthetic-v2.tsv"));
  const pack = buildPack({ question: "q", units: UNITS, edges, signals: SIGNALS });
  const defined = pack.entries.filter((entry) => entry.role === "defined_term");
  assert.deepEqual(defined.map((entry) => entry.key), ["so-3#1-1"]);
  const entry = pack.units.find((unit) => unit.sectionId === "so-3#1-1");
  assert.equal(entry?.sectionContent, "Clerk means the Clerk of the House");
  assert.equal(pack.skipped.defined_edge_low_precision, 1);
  assert.equal(pack.skipped.defined_term_unused, 1);
  const withLow = buildPack({ question: "q", units: UNITS, edges, signals: SIGNALS, edgeOptions: { includeLowPrecision: true } });
  assert.ok(withLow.entries.some((item) => item.key === "so-3#2-2"));
});

test("over budget: defined_term entries go before closure groups", () => {
  const edges = parseEdges(fixture("qc1-edges-synthetic-v2.tsv"));
  const only = new Map<string, RankSignals>([["so-10", sig(1)], ["so-14", sig(0.9)], ["so-3", sig(0)], ["so-11", sig(0)], ["so-12", sig(0)], ["so-20", sig(0)]]);
  const full = buildPack({ question: "q", units: UNITS, edges, signals: only, budget: 30_000 });
  assert.ok(full.entries.some((entry) => entry.role === "defined_term") || full.skipped.defined_term_unused > 0);
  const closureFirst = buildPack({ question: "q", units: UNITS.filter((unit) => !["so-3", "so-11", "so-12", "so-20"].includes(unit.sectionId)).concat(UNITS.filter((unit) => ["so-3", "so-11"].includes(unit.sectionId)).map((unit) => ({ ...unit, documentCorpus: "other" }))),
    edges, signals: only, budget: 66 });
  assert.ok(closureFirst.entries.some((entry) => entry.role === "closure" && entry.key === "so-11"));
  assert.ok(!closureFirst.entries.some((entry) => entry.role === "defined_term"));
});

test("edge rejections per flag: unresolved, revoked, xref_unread, low precision, scope expansion keeps the carrier words (C4)", () => {
  const byKey = new Map(UNITS.map((unit) => [unit.sectionId, unit] as const));
  const edges = parseEdges(fixture("qc1-edges-synthetic-v2.tsv"));
  const reasons = edges.map((edge) => edge.type === "defined_term" ? null : edgeRejection(edge, byKey));
  assert.deepEqual(reasons, [null, null, null, "edge_unresolved", "edge_scope_expansion_carrier_words_kept", null, "edge_revoked", "edge_low_precision"]);
});

test("headers: the 7-column and the v2 9-column forms parse; anything else fails closed", () => {
  assert.equal(parseEdges(fixture("qc1-edges-synthetic.tsv")).length, 8);
  assert.deepEqual(parseEdges(fixture("qc1-edges-synthetic-v2.tsv"))[6].flags, ["revoked_target"]);
  assert.throws(() => parseEdges("src\tdst\n"), /edges_header/);
  assert.throws(() => parseEdges("src_key\tdst_key\ttype\tanchor\tevidence\tconfidence\tstatus\nso-1\tso-2\n"), /edges_row_width/);
});

test("C1: a continuation pin resolves against the preceding pin; unresolvable pins keep the whole unit marked xref_unread (C3)", () => {
  assert.equal(resolveEvidencePin("P_STO_SINGLE:(a)", "(1)"), "(1)(a)");
  assert.equal(resolveEvidencePin("P_STO_SINGLE:(2)", "(1)"), "(2)");
  assert.equal(resolveEvidencePin("P_STO_SINGLE", "(1)"), null);
  const edges = parseEdges(fixture("qc1-edges-synthetic.tsv"));
  const pack = buildPack({ question: "q", units: UNITS, edges, signals: new Map([...SIGNALS, ["so-14", sig(1)], ["so-20", sig(0.95)]]), budget: 100 });
  const closure = pack.entries.filter((entry) => entry.role === "closure" && entry.via?.src === "so-14");
  assert.deepEqual(closure.map((entry) => [entry.key, entry.flags]), [["so-11", []], ["so-12", ["xref_unread"]]]);
  const whole = pack.units.find((unit) => unit.sectionId === "so-12");
  assert.equal(whole?.sectionContent, UNITS.find((unit) => unit.sectionId === "so-12")?.sectionContent, "the whole unit is read");
});

test("units: pack-file, units-file and camel rows load; the revoked marker and path come from the units file", () => {
  const units = loadUnits({ packSha256: "x", units: [{ sectionId: "so-1", citationLabel: "SO 1", documentCorpus: "standing_orders", heading: "H", sectionContent: "(1) T.", path: ["Chapter 1"], revoked: true }] });
  assert.deepEqual(units[0], { sectionId: "so-1", citationLabel: "SO 1", documentCorpus: "standing_orders", heading: "H", sectionContent: "(1) T.", revoked: true, path: ["Chapter 1"] });
  const snake = loadUnits({ sections: [{ section_key: "so-2", citation_label: "SO 2", section_type: "standing_order", heading: null, content: "x", metadata: { revokedHeading: false }, path: [] }] });
  assert.equal(snake[0].documentCorpus, "standing_orders");
  assert.throws(() => loadUnits({}), /units_unreadable/);
});

const EDGES_V2 = "/workspace/oo-delivery/redesign/RD1-XREF-EDGES-v2.tsv";
const UNITS_V2 = "/workspace/oo-models/rd1-vr1-units/UNITS-6fc01c68-v2.json";
const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const realAvailable = existsSync(EDGES_V2) && existsSync(UNITS_V2) && sha(EDGES_V2).startsWith("d41e47d8") && sha(UNITS_V2).startsWith("ead09f19");

test("real EDGES-v2 and UNITS-v2 (read only, when present): C2 revoked marker, C4 so-275 keeps its Chapter 6 words", { skip: !realAvailable }, () => {
  const units = loadUnits(JSON.parse(readFileSync(UNITS_V2, "utf8")));
  const edges = parseEdges(readFileSync(EDGES_V2, "utf8"));
  assert.equal(edges.length, 1390);
  const revoked = units.filter((unit) => unit.revoked).map((unit) => unit.sectionId);
  assert.ok(revoked.includes("so-135"));
  const signals = new Map<string, RankSignals>(units.map((unit) => [unit.sectionId, sig(unit.sectionId === "so-275" ? 1 : 0)]));
  const pack = buildPack({ question: "How are appropriation bills passed?", units, edges, signals, budget: 2_000 });
  assert.equal(pack.entries[0].key, "so-275");
  assert.ok(pack.units[0].sectionContent.includes("Chapter 6"), "C4: the carrier unit is read whole with its own words");
  assert.ok(!pack.entries.some((entry) => entry.via?.src === "so-275"), "Chapter 6 scope expansion is not expanded");
  assert.ok(!pack.entries.some((entry) => revoked.includes(entry.key)), "C2: no revoked unit enters the pack");
  const wide = buildPack({ question: "q", units, edges, signals: new Map(units.map((unit) => [unit.sectionId, sig(0)])) });
  assert.ok(wide.tokens <= 30_000);
  assert.ok(!wide.entries.some((entry) => revoked.includes(entry.key)));
});
