// Ids edge file wiring for closure (C1-C4). Synthetic inline units and edges; a real-data test runs only when the
// files are passed by path (QC1_REAL_EDGES, QC1_REAL_IDS, QC1_REAL_UNITS). No model call.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { buildPack, joinIdsEvidence, loadUnits, parseEdges, parseIds, type PackUnit, type RankSignals } from "../lib/ai/qc1-pack";

const u = (sectionId: string, sectionContent: string, revoked = false): PackUnit => ({
  sectionId, citationLabel: `SO ${sectionId.slice(3)}`, documentCorpus: "standing_orders", heading: null, sectionContent, revoked, path: [],
});
const UNITS: PackUnit[] = [
  u("so-3", "(1) In these Standing Orders,\u2014\nClerk means the Clerk of the House\nmember means a member of Parliament\nquorum means the minimum number"),
  u("so-40", "(1) The Speaker may\u2014\n(a) suspend the sitting; or\n(b) adjourn the House.\n(2) A member may speak."),
  u("so-41", "(1) Subject to SO 40(1)(b), the House may sit late and the Clerk records it."),
  u("so-42", "(1) A member may ask the Speaker a question."),
  u("so-43", "(1) Text of the first paragraph.\n(2) Text of the second paragraph."),
  u("so-44", "(1) [Revoked]", true),
  u("so-45", "(1) Chapter 6 applies to appropriation bills, and the House may sit."),
  u("so-46", "(1) Despite SO 41, a member may speak."),
  u("so-20", `(1) ${"The House may sit. ".repeat(60)}`),
];
// so-20 ranks just below the asked units and does not fit, so ranked filling stops and closure has room.
const BUDGET = 200;
const sig = (lexicalFit: number): RankSignals => ({ lexicalFit, routeFit: 0, flags: 0, searchRank: 0, dvd_match: 0 });
const SIGNALS = new Map<string, RankSignals>(UNITS.map((unit) => [unit.sectionId, sig(unit.sectionId === "so-41" ? 1 : unit.sectionId === "so-45" ? 0.9 : unit.sectionId === "so-20" ? 0.8 : 0)]));
const IDS = [
  "src_key\tdst_key\ttype\tflags",
  "so-41\tso-40\tqualified_by\t-",
  "so-41\tso-43\tqualified_by\tdst_has_revoked_leaf",
  "so-41\tso-44\tqualified_by\t-",
  "so-41\tso-46\toverridden_by\t-",
  "so-41\tso-3\tdefined_term\tentries=1;lp_entries=2",
  "so-45\tso-42\tqualified_by\tscope_expansion",
  "so-45\tso-43\tscope_expansion\tscope_expansion",
  "so-45\tso-3\tdefined_term\tlow_precision;lp_entries=3",
].join("\n");
const EVIDENCE = [
  "src_key\tdst_key\ttype\tanchor\tdst_anchor\tevidence\tconfidence\tstatus\tflags",
  "so-41\tso-42\tso_ref\t0\tnull\tP_STO_SINGLE:(1)\texact\tresolved\t-",
  "so-41\tso-40\tqualified_by\t0\tnull\tP_STO_PIN_CONT:(b)\theuristic\tresolved\t-",
  "so-41\tso-43\tqualified_by\t0\tnull\tP_STO_PIN_CONT:(c)\theuristic\tresolved\t-",
  "so-41\tso-3\tdefined_term\t0\t1\tdt:clerk\theuristic\tresolved\t-",
  "so-41\tso-3\tdefined_term\t0\t2\tdt:member\theuristic\tresolved\tlow_precision",
  "so-46\tso-41\tqualified_by\t0\tnull\tQ_DESPITE\theuristic\tdropped:revoked_target\trevoked_target",
].join("\n");
const ids = () => parseIds(IDS);
const joined = () => joinIdsEvidence(ids(), parseEdges(EVIDENCE));
const closureOf = (pack: ReturnType<typeof buildPack>, src: string) =>
  pack.entries.filter((entry) => entry.role === "closure" && entry.via?.src === src).map((entry) => [entry.key, entry.via?.type, entry.flags]);

test("ids file: the exact src_key, dst_key, type, flags header, one edge per defined_term entry, aggregate low_precision not copied, unknown input fails closed", () => {
  const rows = ids();
  assert.equal(rows.length, 9, "8 rows, the first defined_term row lists two entries");
  const defined = rows.filter((row) => row.src === "so-41" && row.type === "defined_term").map((row) => [row.dstAnchor, row.flags]);
  assert.deepEqual(defined, [["1", []], ["2", ["low_precision"]]]);
  assert.ok(rows.every((row) => row.status === "resolved" && row.idsOnly === true));
  assert.deepEqual(rows.find((row) => row.dst === "so-43" && row.src === "so-41")?.flags, ["dst_has_revoked_leaf"]);
  assert.throws(() => parseIds("src_key\tdst_key\ttype\tflags\nso-1\tso-2\tso_ref\tmystery\n"), /edges_ids_flag/);
  assert.throws(() => parseIds("src_key\tdst_key\ttype\tflags\nso-1\tso-3\tdefined_term\t-\n"), /edges_ids_entries/);
  assert.throws(() => parseIds("src_key\tdst_key\ttype\tflags\nso-1\tso-3\tdefined_term\tentries=x\n"), /edges_ids_entries/);
  assert.throws(() => parseIds("src_key\tdst_key\ttype\tflags\nso-1\tso-2\n"), /edges_row_width/);
});

test("the ids file is never parsed as edges, and an edges file is never read as ids", () => {
  assert.throws(() => parseEdges(IDS), /edges_is_ids_file/);
  assert.throws(() => parseIds(EVIDENCE), /ids_header/);
  assert.throws(() => parseIds(""), /ids_empty/);
});

test("the ids file is the edge set: an evidence-only edge never travels", () => {
  const pack = buildPack({ question: "q", units: UNITS, edges: joined(), signals: new Map([...SIGNALS, ["so-42", sig(0)]]), budget: BUDGET });
  assert.ok(!pack.entries.some((entry) => entry.role === "closure" && entry.key === "so-42" && entry.via?.src === "so-41"), "so-41 to so-42 is in the evidence only");
});

test("C1: a continuation pin resolves against the preceding pin in the evidence order, even when that edge is not in the ids set", () => {
  const rows = joined();
  assert.deepEqual(rows.find((row) => row.dst === "so-40")?.pins, [{ pin: "(1)(b)", raw: "(b)" }]);
  const tight = new Map([...SIGNALS, ["so-45", sig(0)]]);
  const pack = buildPack({ question: "q", units: UNITS.filter((unit) => unit.sectionId !== "so-42"), edges: rows, signals: tight, budget: BUDGET });
  const closure = closureOf(pack, "so-41");
  assert.deepEqual(closure.find((item) => item[0] === "so-40"), ["so-40", "qualified_by", []], "SO 40(1)(b) exists: read, not unread");
  assert.deepEqual(closure.find((item) => item[0] === "so-43"), ["so-43", "qualified_by", ["xref_unread", "dst_has_revoked_leaf"]], "(1)(c) does not exist: whole unit, xref_unread");
});

test("C1 fallback: an ids edge with no evidence row is read whole and marked xref_unread", () => {
  const pack = buildPack({ question: "q", units: UNITS, edges: ids(), signals: new Map([...SIGNALS, ["so-45", sig(0)]]), budget: BUDGET });
  const closure = closureOf(pack, "so-41");
  assert.deepEqual(closure.find((item) => item[0] === "so-40")?.[2], ["xref_unread"]);
});

test("C2: the pack marker drops a revoked unit although the ids flags are clean; a revoked leaf keeps its unit and the marker travels", () => {
  const pack = buildPack({ question: "q", units: UNITS, edges: joined(), signals: SIGNALS, budget: BUDGET });
  assert.ok(!pack.entries.some((entry) => entry.key === "so-44"));
  assert.ok((pack.skipped.edge_target_revoked_marker ?? 0) >= 1);
  assert.ok(closureOf(pack, "so-41").some((item) => item[0] === "so-43" && (item[2] as string[]).includes("dst_has_revoked_leaf")));
});

test("C2: an ids edge whose evidence rows are all dropped is refused", () => {
  const rows = joinIdsEvidence(parseIds("src_key\tdst_key\ttype\tflags\nso-46\tso-41\tqualified_by\t-"), parseEdges(EVIDENCE));
  assert.equal(rows[0].status, "dropped:revoked_target");
  const signals = new Map([...SIGNALS, ["so-46", sig(2)]]);
  const pack = buildPack({ question: "q", units: UNITS, edges: rows, signals, budget: 30 });
  assert.equal(pack.skipped.edge_revoked, 1);
});

test("C3: a closure target is the whole carrier unit, never a slice at the pin", () => {
  const pack = buildPack({ question: "q", units: UNITS, edges: joined(), signals: SIGNALS, budget: BUDGET });
  assert.equal(pack.units.find((unit) => unit.sectionId === "so-40")?.sectionContent, UNITS[1].sectionContent);
});

test("C4: scope_expansion rows (type or flag) are not expanded; the carrier keeps its own words", () => {
  const pack = buildPack({ question: "q", units: UNITS, edges: joined(), signals: new Map([...SIGNALS, ["so-45", sig(2)]]), budget: BUDGET });
  assert.deepEqual(closureOf(pack, "so-45"), []);
  assert.equal(pack.skipped.edge_scope_expansion_carrier_words_kept, 2);
  assert.ok(pack.units.find((unit) => unit.sectionId === "so-45")?.sectionContent.includes("Chapter 6"));
});

test("defined_term from ids: plain entries only by default, term read from the entry line when no name is given", () => {
  for (const edges of [ids(), joined()]) {
    const pack = buildPack({ question: "q", units: UNITS, edges, signals: SIGNALS, budget: BUDGET });
    const defined = pack.entries.filter((entry) => entry.role === "defined_term").map((entry) => entry.key);
    assert.deepEqual(defined, ["so-3#1-1"], "Clerk is used in SO 41; member and quorum entries are low precision");
    assert.equal(pack.units.find((unit) => unit.sectionId === "so-3#1-1")?.sectionContent, "Clerk means the Clerk of the House");
  }
  const withLow = buildPack({ question: "q", units: UNITS, edges: ids(), signals: SIGNALS, budget: BUDGET, edgeOptions: { includeLowPrecision: true } });
  const keys = withLow.entries.filter((entry) => entry.role === "defined_term").map((entry) => entry.key);
  assert.ok(keys.includes("so-3#2-2"), "member is used in SO 40 and SO 42 text");
  assert.ok(!keys.includes("so-3#3-3"), "quorum is not used in any included unit");
});

const REAL_EDGES = process.env.QC1_REAL_EDGES ?? "";
const REAL_IDS = process.env.QC1_REAL_IDS ?? "";
const REAL_UNITS = process.env.QC1_REAL_UNITS ?? "";
const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const realReady = [REAL_EDGES, REAL_IDS, REAL_UNITS].every((path) => path !== "" && existsSync(path)) &&
  sha(REAL_EDGES).startsWith("d41e47d8") && sha(REAL_IDS).startsWith("7f6f30e5") && sha(REAL_UNITS).startsWith("ead09f19");

test("real ids, edges and units (read only, when passed by path): C1-C4 on the joined edge set", { skip: !realReady }, () => {
  const units = loadUnits(JSON.parse(readFileSync(REAL_UNITS, "utf8")));
  const idsRows = parseIds(readFileSync(REAL_IDS, "utf8"));
  assert.throws(() => parseEdges(readFileSync(REAL_IDS, "utf8")), /edges_is_ids_file/);
  const rows = joinIdsEvidence(idsRows, parseEdges(readFileSync(REAL_EDGES, "utf8")));
  assert.equal(new Set(idsRows.map((row) => `${row.src}\t${row.dst}\t${row.type}`)).size, 908);
  assert.equal(rows.filter((row) => row.type !== "defined_term" && row.idsOnly).length, 0, "every ids edge has an evidence row");
  assert.ok(rows.filter((row) => row.type !== "defined_term").every((row) => row.status === "resolved" && row.pins && row.pins.length > 0));
  const continued = rows.filter((row) => row.evidence.startsWith("P_STO_PIN_CONT:") && row.pins?.some((item) => item.raw !== item.pin));
  assert.ok(continued.length > 0, "C1: some continuation pins resolve against the preceding pin");
  const revoked = new Set(units.filter((unit) => unit.revoked).map((unit) => unit.sectionId));
  const signals = new Map<string, RankSignals>(units.map((unit) => [unit.sectionId, sig(unit.sectionId === "so-275" ? 1 : 0)]));
  const carrier = buildPack({ question: "How are appropriation bills passed?", units, edges: rows, signals, budget: 2_000 });
  assert.equal(carrier.entries[0].key, "so-275");
  assert.ok(carrier.units[0].sectionContent.includes("Chapter 6"), "C4: the carrier keeps its own words");
  assert.ok(!carrier.entries.some((entry) => entry.via?.src === "so-275"), "C4: no scope expansion");
  const wide = buildPack({ question: "q", units, edges: rows, signals: new Map(units.map((unit) => [unit.sectionId, sig(0)])) });
  assert.ok(wide.tokens <= 30_000);
  assert.ok(!wide.entries.some((entry) => revoked.has(entry.key.split("#")[0])), "C2: no revoked unit");
  const idsKeys = new Set(idsRows.map((row) => `${row.src}\t${row.dst}\t${row.type}`));
  assert.ok(wide.entries.filter((entry) => entry.role !== "ranked").every((entry) => idsKeys.has(`${entry.via?.src}\t${entry.key.split("#")[0]}\t${entry.via?.type}`)), "every closure and defined_term entry is an ids edge");
  for (const entry of wide.entries.filter((item) => item.role === "closure")) {
    const unit = units.find((item) => item.sectionId === entry.key);
    assert.equal(wide.units.find((item) => item.sectionId === entry.key)?.sectionContent, unit?.sectionContent, "C3: whole unit");
  }
});
