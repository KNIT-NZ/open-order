// Rulings corpus loaded at run time: pinned-bytes check (fail closed), ruling units, derived edges and the concordance.
// Synthetic ruling-shaped fixtures only (invented text); the real pack is never read here.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { edgeRejection, type PackUnit } from "../lib/ai/qc1-pack";
import { assertSrPackPinned, concordSo, deriveSrEdges, loadSrCorpus, srConcordance, srLeaves, srMentions, srUnitsFromPack, SR_KEY } from "../lib/ai/qc1-sr-corpus";

const sha = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");
const ruling = (n: number, m: number, content: string, extra: Record<string, unknown> = {}) => ({
  section_key: `sr-${n}-${m}`, section_type: "ruling", citation_label: `SR ${n}/${m}`, heading: "Invented heading",
  path: ["Chapter 1", "Invented chapter", `SR ${n}/${m}`], content, metadata: { contentSha256: sha(content) }, ...extra,
});
const RULINGS = [
  ruling(1, 1, "Invented ruling: a member may not refer to SO 5 and SO 6(2) when the chair is standing.\n1999, Vol. 1, p. 1."),
  ruling(1, 2, "Invented ruling on Standing Orders 7\u20139 read with SO 10 and SO 7(1).\n2001, Vol. 2, p. 2.\nSee also an invented note."),
  ruling(2, 1, "Invented ruling naming SO 265 only.\n2003, Vol. 3, p. 3."),
  ruling(2, 2, "Invented ruling with no order named.\n2004, Vol. 4, p. 4."),
];
const pack = (rows = RULINGS, count = rows.length) => Buffer.from(JSON.stringify({ status: "FIXTURE_ONLY", rulingCount: count, sections: rows }));
function pinsFor(bytes: Buffer) {
  const fingerprints = Buffer.from(JSON.stringify({ rulingCount: JSON.parse(bytes.toString("utf8")).rulingCount, packSha256: sha(bytes) }));
  const manifest = `${sha(fingerprints)}  tests/fixtures/sr-fingerprints.json\n${"a".repeat(64)}  other.txt\n${sha(bytes)}  sr-pack.json\n`;
  return { manifest, fingerprints };
}
const STATUS = Buffer.from(JSON.stringify({ entries: {
  "SO 5": { status: "carried" }, "SO 6": { status: "carried" }, "SO 263A": { status: "new_2026" },
  "SO 265": { status: "revoked", pointer: ["SO 263A"] }, "SO 150": { status: "revoked", pointer: [] },
  "SO 300(4)": { status: "revoked", pointer: ["SO 300(1A)(a)"] }, "Appendix B cl 19": { status: "revoked", pointer: ["Appendix B cl 18(3)"] },
} }));
const REFS = Buffer.from(JSON.stringify({
  headings: { "TOPIC A (SOs 5\u20136)": ["5", "6"], "TOPIC B (SOs 263A\u2013265)": ["263A", "265"] },
  rulings: { "1/1": { heading: "TOPIC A (SOs 5\u20136)" }, "1/2": { heading: "TOPIC A (SOs 5\u20136)" }, "2/1": { heading: "TOPIC B (SOs 263A\u2013265)" }, "2/2": { heading: "TOPIC B (SOs 263A\u2013265)" } },
}));
const so = (n: string, revoked = false): PackUnit => ({ sectionId: `so-${n.toLowerCase()}`, citationLabel: `SO ${n}`, documentCorpus: "standing_orders", heading: null, sectionContent: "(1) Text.\n(2) More text.", revoked, path: [] });
const SO_UNITS = ["5", "6", "7", "8", "9", "10", "263A", "300"].map((n) => so(n)).concat([so("265", true), so("150", true)]);
const SIDE = { status: sha(STATUS), refs: sha(REFS) };
const load = (bytes = pack(), overrides: Partial<{ manifest: string; fingerprints: Buffer; status: Buffer; refs: Buffer }> = {}) => {
  const pins = pinsFor(bytes);
  return loadSrCorpus({ pack: bytes, status: overrides.status ?? STATUS, refs: overrides.refs ?? REFS, soUnits: SO_UNITS,
    pins: { manifest: overrides.manifest ?? pins.manifest, fingerprints: overrides.fingerprints ?? pins.fingerprints, side: SIDE } });
};

test("ruling units: one per ruling, key sr-n-m, label SR n/m, rulings corpus, verbatim content, not revoked, path kept", () => {
  const units = srUnitsFromPack(JSON.parse(pack().toString("utf8")), 4);
  assert.deepEqual(units.map((unit) => unit.sectionId), ["sr-1-1", "sr-1-2", "sr-2-1", "sr-2-2"]);
  assert.equal(units[1].citationLabel, "SR 1/2");
  assert.ok(units.every((unit) => unit.documentCorpus === "speakers_rulings" && unit.revoked === false && SR_KEY.test(unit.sectionId)));
  assert.equal(units[1].sectionContent, RULINGS[1].content);
  assert.equal(sha(units[1].sectionContent), RULINGS[1].metadata.contentSha256);
  assert.deepEqual(units[0].path, ["Chapter 1", "Invented chapter", "SR 1/1"]);
});

test("ruling leaves are 0-based over trimmed non-blank lines: 0 the body, then the notes", () => {
  assert.deepEqual(srLeaves("  Body line.  \n\n1999, Vol. 1, p. 1.\n   \nSee also a note.\n"), ["Body line.", "1999, Vol. 1, p. 1.", "See also a note."]);
});

test("bad ruling rows fail closed: content sha, key shape, label, type, duplicates and count", () => {
  const value = (rows: unknown[], count = rows.length) => ({ rulingCount: count, sections: rows });
  assert.throws(() => srUnitsFromPack(value([{ ...RULINGS[0], content: `${RULINGS[0].content} ` }]), 1), /sr_content_sha_mismatch/);
  assert.throws(() => srUnitsFromPack(value([{ ...RULINGS[0], section_key: "sr-1" }]), 1), /sr_pack_row_unreadable/);
  assert.throws(() => srUnitsFromPack(value([{ ...RULINGS[0], citation_label: "SR 1/9" }]), 1), /sr_pack_row_unreadable/);
  assert.throws(() => srUnitsFromPack(value([{ ...RULINGS[0], section_type: "standing_order" }]), 1), /sr_pack_row_unreadable/);
  assert.throws(() => srUnitsFromPack(value([RULINGS[0], RULINGS[0]]), 2), /sr_pack_duplicate_key/);
  assert.throws(() => srUnitsFromPack(value(RULINGS), 5), /sr_pack_count_mismatch/);
  assert.throws(() => srUnitsFromPack(value(RULINGS, 3), 4), /sr_pack_count_mismatch/);
});

test("manifest check: the pack must match the manifest and the fingerprints, or the load stops", () => {
  const bytes = pack();
  const pins = pinsFor(bytes);
  assert.deepEqual(assertSrPackPinned(bytes, pins.manifest, pins.fingerprints), { packSha256: sha(bytes), rulingCount: 4 });
  assert.throws(() => assertSrPackPinned(Buffer.concat([bytes, Buffer.from("\n")]), pins.manifest, pins.fingerprints), /sr_pack_manifest_mismatch/, "a changed pack byte");
  assert.throws(() => assertSrPackPinned(bytes, pins.manifest.replace(sha(bytes), "0".repeat(64)), pins.fingerprints), /sr_pack_manifest_mismatch/, "a changed manifest pin");
  assert.throws(() => assertSrPackPinned(bytes, pins.manifest.replace(/^.*sr-pack\.json\n/m, ""), pins.fingerprints), /sr_pack_manifest_mismatch/, "no pack entry");
  assert.throws(() => assertSrPackPinned(bytes, `${pins.manifest}${sha(bytes)}  sr-pack.json\n`, pins.fingerprints), /sr_pack_manifest_mismatch/, "two pack entries");
  const otherFp = Buffer.from(JSON.stringify({ rulingCount: 4, packSha256: "1".repeat(64) }));
  assert.throws(() => assertSrPackPinned(bytes, pins.manifest, otherFp), /sr_pack_manifest_mismatch/, "fingerprints not in the manifest");
  const fpManifest = pins.manifest.replace(sha(pins.fingerprints), sha(otherFp));
  assert.throws(() => assertSrPackPinned(bytes, fpManifest, otherFp), /sr_pack_manifest_mismatch/, "fingerprints name another pack");
  assert.throws(() => load(bytes, { manifest: "" }), /sr_pack_manifest_mismatch/);
  assert.throws(() => load(bytes, { status: Buffer.concat([STATUS, Buffer.from(" ")]) }), /sr_status_sha_mismatch/);
  assert.throws(() => load(bytes, { refs: Buffer.concat([REFS, Buffer.from(" ")]) }), /sr_refs_sha_mismatch/);
});

test("mentions: lists give each order, a range gives its two printed endpoints, pins are kept as written", () => {
  assert.deepEqual(srMentions("see SO 5 and SO 6(2)"), [{ so: "so-5", pin: "" }, { so: "so-6", pin: "(2)" }]);
  assert.deepEqual(srMentions("Standing Orders 7\u20139 read with SO 10"), [{ so: "so-7", pin: "" }, { so: "so-9", pin: "" }, { so: "so-10", pin: "" }]);
  assert.deepEqual(srMentions("SOs 14A, 15 and 16(1)(a)"), [{ so: "so-14a", pin: "" }, { so: "so-15", pin: "" }, { so: "so-16", pin: "(1)(a)" }]);
  assert.deepEqual(srMentions("no order is named here"), []);
});

test("edges: sr_cites ruling to SO, interpreted_by the reverse, a revoked target redirects, sr_topic flagged and revoked rows dropped", () => {
  const corpus = load();
  const rows = (type: string) => corpus.edges.filter((edge) => edge.type === type).map((edge) => `${edge.src}>${edge.dst}${edge.evidence.startsWith("mention:") ? edge.evidence.slice(7) : ""}`);
  assert.deepEqual(rows("sr_cites"), ["sr-1-1>so-5", "sr-1-1>so-6:(2)", "sr-1-2>so-7:(1)", "sr-1-2>so-9", "sr-1-2>so-10"]);
  assert.deepEqual(rows("interpreted_by"), ["so-5>sr-1-1", "so-6>sr-1-1", "so-7>sr-1-2", "so-9>sr-1-2", "so-10>sr-1-2"]);
  assert.deepEqual(rows("redirect"), ["sr-2-1>so-263a"], "so-265 is revoked: its mention redirects to so-263a");
  assert.ok(!corpus.edges.some((edge) => edge.src === "so-265" || edge.dst === "so-265"), "no edge touches the revoked unit");
  assert.deepEqual(rows("sr_topic"), ["so-5>sr-1-1", "so-6>sr-1-1", "so-5>sr-1-2", "so-6>sr-1-2", "so-263a>sr-2-1", "so-263a>sr-2-2"]);
  assert.ok(corpus.edges.filter((edge) => edge.type === "sr_topic").every((edge) => edge.flags.includes("scope_expansion")));
  assert.deepEqual(corpus.counts, {
    srCitesDerived: 6, srCitesPinned: 2, srCitesIntoRevoked: 1, srCitesLive: 5, redirect: 1, interpretedBy: 5,
    srTopicDerived: 8, srTopicIntoRevoked: 2, srTopicKept: 6,
  });
});

test("default closure: interpreted_by and sr_cites are usable, sr_topic is refused as scope expansion", () => {
  const corpus = load();
  const byKey = new Map([...SO_UNITS, ...corpus.units].map((unit) => [unit.sectionId, unit] as const));
  const first = (type: string) => corpus.edges.find((edge) => edge.type === type);
  assert.equal(edgeRejection(first("interpreted_by") as never, byKey), null);
  assert.equal(edgeRejection(first("sr_cites") as never, byKey), null);
  assert.equal(edgeRejection(first("redirect") as never, byKey), null);
  assert.equal(edgeRejection(first("sr_topic") as never, byKey), "edge_scope_expansion_carrier_words_kept");
});

test("unknown targets and missing headings fail closed", () => {
  const units = srUnitsFromPack(JSON.parse(pack().toString("utf8")), 4);
  const concordance = srConcordance(JSON.parse(STATUS.toString("utf8")));
  const refs = JSON.parse(REFS.toString("utf8"));
  const soKeys = new Set(SO_UNITS.map((unit) => unit.sectionId));
  assert.throws(() => deriveSrEdges({ rulings: units, refs, concordance, soKeys: new Set([...soKeys].filter((key) => key !== "so-10")) }), /sr_edges_unknown_target/);
  assert.throws(() => deriveSrEdges({ rulings: units, refs: { ...refs, rulings: { ...refs.rulings, "2/2": { heading: "NO SUCH HEADING" } } }, concordance, soKeys }), /sr_refs_heading_missing/);
  assert.throws(() => load(pack(), { refs: Buffer.from("{}") }), /sr_refs_sha_mismatch/);
});

test("concordance acceptance: identity for live entries; revoked whole orders redirect via their pointer; revoked sub-paragraphs and appendix clauses keep unit keys", () => {
  const concordance = srConcordance(JSON.parse(STATUS.toString("utf8")));
  assert.equal(concordance.entries, 7);
  assert.equal(concordance.revokedEntries, 4);
  assert.deepEqual(concordSo("so-5", concordance), { revoked: false, targets: ["so-5"] });
  assert.deepEqual(concordSo("so-263a", concordance), { revoked: false, targets: ["so-263a"] });
  assert.deepEqual(concordSo("so-265", concordance), { revoked: true, targets: ["so-263a"] });
  assert.deepEqual(concordSo("so-150", concordance), { revoked: true, targets: [] }, "a revoked order with no pointer has no target");
  assert.deepEqual(concordSo("so-300", concordance), { revoked: false, targets: ["so-300"] }, "a revoked sub-paragraph leaves the unit live");
  assert.deepEqual([...concordance.redirects.keys()].sort(), ["so-150", "so-265"]);
  assert.throws(() => srConcordance({}), /sr_status_unreadable/);
});

test("a ruling key that collides with a loaded unit stops the load", () => {
  const bytes = pack();
  const pins = pinsFor(bytes);
  assert.throws(() => loadSrCorpus({ pack: bytes, status: STATUS, refs: REFS, soUnits: [...SO_UNITS, { ...so("5"), sectionId: "sr-1-1" }], pins: { ...pins, side: SIDE } }), /sr_key_collision/);
});
