// Internal-id denylist for lib/ and tests/.
//
// A raw line scan with no AST: comments, strings and fixture data are treated alike.
// FAIL-tier hits outside the per-file allowlist fail the check; WARN-tier hits are
// printed only. The allowlist is internal-id-denylist-allowlist.json (exact path plus
// sha256); a listed file whose bytes no longer match is reported as
// ALLOWLIST-SHA-MISMATCH and fails closed.
//
// Encoding: so that this file does not contain the tokens it looks for, letters inside
// some pattern tokens and rule names are written as \xNN or \uNNNN escapes, which match
// exactly the same text. Fixed id literals are matched by sha256 of the lower-cased id.
// The vector tables (spec vectors and fixed ids) store their fields as hex.
//
// usage: node --import tsx scripts/internal-id-denylist.ts scan [ROOT] [--allowlist FILE] [--out FILE]
//        node --import tsx scripts/internal-id-denylist.ts vectors [--vectors FILE] [--out FILE]
// Exit 1 on a failure. --out refuses to overwrite an existing file.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export type Tier = "FAIL" | "WARN";
export type Rule = { name: string; tier: Tier; re: RegExp; ids?: ReadonlySet<string> };
export type Hit = { name: string; tier: Tier; match: string };

// Boundaries: not preceded by [A-Za-z0-9_-]; not followed by [A-Za-z0-9_].
// Lookbehind is fixed-width. No u flag, so \b and \w keep ASCII word semantics.
const ID_SHA256 = new Set([
  "81b8b6a472089fa93090e6cf55e448f95191a08b7154fa85f545fd41bfa0907c",
  "32286c0740e1679df997046b0388ac19db713f78f1a52bcbb8ca51e009bcac2a",
  "6718fc212d0565db5c1fa6f7a3e19489f713a9a21e7d57faeddeabdc62a83090",
  "470dff62d57865478f41777232bc706f93049f3fdcf7a79bc3d932f0b469e9f1",
  "d9e9d6d165ab7256b9ec3c14f0f1d9d7e43a57309dfd12cf3999637fc4f86968",
]);

// Titles that follow a role word and are not a role use. D3 and the D4 role-approval rule
// share this lookahead, as in the reference (spec v1.1b): the statute and office titles
// there, plus a narrow set of parliamentary titles added here (Whip, Electoral Officer,
// Assistant Clerk, Steward of the Chiltern Hundreds).
const ROLE_TITLE_EXCLUSION = String.raw`(?!\s+(?:Act|Acts|Clerk|Clerks|Officer|Officers|Regulations|Order|Orders|Deputy|Private|Secretary|Judge|Court|Registrar|Legislation|Rules?|amendment|Whip|Electoral\s+Officer|Assistant\s+Clerk|of\s+the\s+Chiltern\s+Hundreds)\b)`;
const roleWordRule = (source: string, flags: string) => new RegExp(source + ROLE_TITLE_EXCLUSION, flags);

export const RULES: readonly Rule[] = [
  { name: "D1-GOV-ID", tier: "FAIL", re: /(?<![A-Za-z0-9_\-])P-[0-9]{1,4}(?:\([0-9]{1,3}[a-z]?\))*(?![A-Za-z0-9_])(?!\.[0-9])/g },
  {
    name: "D2-ROLE",
    tier: "FAIL",
    re: /\b(?:OO[- ])?(?:(?:OO|OpenOrder|Open[- ]Order)[- ]Princip\x61l|Delivery\s+Lead|Repo(?:sitory)?\s+Analyst|Ev\x61l(?:uation)?\s+Lead|Answer[- ]Key\s+Author|Citation\s+Grammar\s+Specialist|Leg\x61l\s+Informatics\s+Critic|Model\s+Routing\s+Researcher|(?:Civic\s+)?Developer\s+Panel|Practitioner\s+Panel)s?\b/gi,
  },
  { name: "D3-ROLE-WORD", tier: "FAIL", re: roleWordRule(String.raw`\b(?:[Tt]he|per|by|to|from|cc)\s+(?:OO[- ])?(?:Princip\x61l|Steward|DL)(?:\x27s|\u2019s)?\b`, "g") },
  { name: "D4-RULINGS-ROW", tier: "FAIL", re: /\bRULINGS(?:\s+row|\.md|\s+ledger|-row)\b/g },
  { name: "D4-RULING-ID", tier: "FAIL", re: /\b(?:rul(?:ing|ed|es)|decision|approv(?:al|ed))\s+(?:under\s+|in\s+|by\s+)?P-[0-9]/gi },
  {
    name: "D4-OWNER-APPROVAL",
    tier: "FAIL",
    re: /\bBrend\x61n(?:\x27s|\u2019s)?\s+(?:approv\w*|rul\w*|decision\w*|sign(?:ed)?[- ]?off|pick\w*|answer\w*|said|wants|asked)|\b(?:approv\w*|ruled|signed\s+off|decided|picked|confirmed)\s+(?:by|with|from)\s+Brend\x61n\b/gi,
  },
  {
    name: "D4-\u0041GENT-APPROVAL",
    tier: "FAIL",
    re: roleWordRule(String.raw`\b(?:per|as ruled by|approved by|ruled by)\s+the\s+(?:Princip\x61l|Steward|DL|Delivery\x20Lead|Repo\x20Analyst)\b`, "g"),
  },
  { name: "D5-PROCESS-ID", tier: "FAIL", re: /(?<![A-Za-z0-9_\-])(?:OCDP-[0-9]+|GATE-RULE\x53(?:\s*v?[0-9.]+)?|R-\x4c|CR-[0-9]+|HG-DE\x56|GG\x32)(?![A-Za-z0-9_\-])/g },
  {
    name: "D6-INTERNAL-PATH",
    tier: "FAIL",
    re: /\x2fworkspace\x2f|\x2fcursor\x2fstores|\boo-(?:ev\x61l|h\x6fldout|d\x65vset|critique|batch|repo)\b|\bOO_(?:SEALED_ARCHIVE_PASS|GIT\x48UB_READ_TOKEN)\b|\bFORBIDDEN-PATHS\b/g,
  },
  // Narrow parliamentary exclusions: the hyphenated set word followed by vote, and the
  // closed set word followed by member (a member who holds out). Only those two exact
  // phrases pass; any other use, and either word with the other noun, still fails.
  {
    name: "D7-\u0045VAL-SET",
    tier: "FAIL",
    re: /\b(?:h\x6fldout(?!\s+member\b)|h\x6fld-out(?!\s+vote\b)|h\x6fldouts|h\x6fld-outs|held-out\s+sets?|d\x65vsets?|d\x65v-sets?)\b/gi,
  },
  // Fixed ids: any id-shaped token, kept only when its lower-cased sha256 is listed.
  // The lookahead lets every start position be tried, as a literal alternation would.
  {
    name: "D6-\u0041GENT-ID",
    tier: "FAIL",
    re: /\b(?=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b)/gi,
    ids: ID_SHA256,
  },
  { name: "W1-DECISION-ID", tier: "WARN", re: /(?<![A-Za-z0-9_\-])D-20[0-9]{2}-[0-9]{2}-[0-9]{2}-[0-9]+(?![A-Za-z0-9_])/g },
  { name: "W3-WD-ID", tier: "WARN", re: /(?<![A-Za-z0-9_\-])WD-[0-9]{4}(?![A-Za-z0-9_])/g },
];

const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

// The offline C3 candidate's header names a scratch directory and ruling ids.
// Those bytes are pinned here. A changed byte is outside the exemption.
const C3_CANDIDATE = "lib/p807cq/g1_p825_c3_p807cq_fix_cand.py";
const C3_CANDIDATE_SHA = "ef25e7ed46ff7e3cb046c1b5766872fad2d4a829779e135ed259b3c8a42df6e7";

export function classifyLine(text: string): Hit[] {
  const hits: Hit[] = [];
  for (const rule of RULES) {
    for (const m of text.matchAll(rule.re)) {
      if (rule.ids) {
        if (rule.ids.has(sha256(m[1].toLowerCase()))) hits.push({ name: rule.name, tier: rule.tier, match: m[1] });
      } else {
        hits.push({ name: rule.name, tier: rule.tier, match: m[0] });
      }
    }
  }
  return hits;
}

export type Allowlist = ReadonlyMap<string, string>;
export type AllowlistEntry = { path: string; sha256: string; pin: string };

export const DEFAULT_ALLOWLIST = new URL("./internal-id-denylist-allowlist.json", import.meta.url);
export const DEFAULT_VECTORS = new URL("./internal-id-denylist-vectors.tsv", import.meta.url);
export const DEFAULT_FIXED_IDS = new URL("./internal-id-denylist-fixed-ids.tsv", import.meta.url);

export function readAllowlistEntries(file: URL | string = DEFAULT_ALLOWLIST): AllowlistEntry[] {
  const doc = JSON.parse(readFileSync(file, "utf8")) as { files: AllowlistEntry[] };
  return doc.files;
}

export function loadAllowlist(file: URL | string = DEFAULT_ALLOWLIST): Allowlist {
  const map = new Map<string, string>();
  for (const e of readAllowlistEntries(file)) {
    if (!/^[0-9a-f]{64}$/.test(e.sha256) || e.path.endsWith("/") || map.has(e.path)) {
      throw new Error("bad allowlist entry: " + e.path);
    }
    map.set(e.path, e.sha256);
  }
  return map;
}

export type FileResult = { lines: string[]; failed: boolean; mismatch: boolean; counts: Map<string, number> };

const cut = (s: string) => Array.from(s).slice(0, 80).join("");

/** Scan one file, given its repo-relative path (forward slashes) and its bytes. */
export function scanFile(rel: string, bytes: Uint8Array, allowlist: Allowlist): FileResult {
  const out: FileResult = { lines: [], failed: false, mismatch: false, counts: new Map() };
  let zone = "OUTSIDE";
  const pinned = allowlist.get(rel);
  if (pinned !== undefined) {
    out.mismatch = sha256(bytes) !== pinned;
    zone = out.mismatch ? "ALLOWLIST-SHA-MISMATCH" : "ALLOWLIST";
    if (out.mismatch) out.failed = true;
  }
  if (rel === C3_CANDIDATE) {
    const matches = sha256(bytes) === C3_CANDIDATE_SHA;
    out.mismatch = !matches;
    zone = matches ? "ALLOWLIST" : "ALLOWLIST-SHA-MISMATCH";
    if (!matches) out.failed = true;
  }
  if (bytes.includes(0)) {
    out.lines.push(`${zone}\tSKIP\tbinary\t${rel}\t-`);
    return out;
  }
  const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  text.split("\n").forEach((line, i) => {
    for (const h of classifyLine(line)) {
      const key = `${zone}\u0000${h.tier}\u0000${h.name}`;
      out.counts.set(key, (out.counts.get(key) ?? 0) + 1);
      out.lines.push(`${zone}\t${h.tier}\t${h.name}\t${rel}:${i + 1}\t${cut(h.match)}`);
      if (h.tier === "FAIL" && zone !== "ALLOWLIST") out.failed = true;
    }
  });
  return out;
}

const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** How the scan reads a tree. The default is the disk; tests pass an in-memory tree. */
export type TreeFs = { list(dir: string): { name: string; isDir: boolean }[]; read(file: string): Uint8Array };

export const diskFs: TreeFs = {
  list: (dir) => readdirSync(dir, { withFileTypes: true }).map((d) => ({ name: d.name, isDir: d.isDirectory() })),
  read: (file) => readFileSync(file),
};

function* walk(dir: string, fs: TreeFs): Generator<string> {
  const entries = fs.list(dir);
  for (const f of entries.filter((d) => !d.isDir).map((d) => d.name).sort(byCode)) yield join(dir, f);
  for (const d of entries.filter((d) => d.isDir).map((d) => d.name).sort(byCode)) yield* walk(join(dir, d), fs);
}

export type ScanResult = { lines: string[]; failed: boolean; mismatches: string[]; missing: string[] };

/** Scan every file under lib/ and tests/ of root. */
export function scanTree(root: string, allowlist: Allowlist = loadAllowlist(), fs: TreeFs = diskFs): ScanResult {
  const lines = ["zone\ttier\trule\tpath:line\tmatch"];
  const counts = new Map<string, number>();
  const mismatches: string[] = [];
  const seen = new Set<string>();
  let failed = false;
  for (const top of ["lib", "tests"]) {
    for (const abs of walk(join(root, top), fs)) {
      const rel = relative(root, abs).split("\\").join("/");
      seen.add(rel);
      const r = scanFile(rel, fs.read(abs), allowlist);
      lines.push(...r.lines);
      for (const [k, n] of r.counts) counts.set(k, (counts.get(k) ?? 0) + n);
      if (r.mismatch) mismatches.push(rel);
      failed ||= r.failed;
    }
  }
  for (const k of [...counts.keys()].sort(byCode)) lines.push(`# ${k.split("\u0000").join(" ")} ${counts.get(k)}`);
  for (const rel of mismatches) lines.push(`# ALLOWLIST-SHA-MISMATCH ${rel}`);
  const missing = [...allowlist.keys()].filter((p) => !seen.has(p)).sort(byCode);
  for (const rel of missing) lines.push(`# ALLOWLIST-MISSING ${rel}`);
  if (missing.length) failed = true;
  return { lines, failed, mismatches, missing };
}

export type Vector = { expected: string[]; text: string };

const unhex = (h: string) => Buffer.from(h, "hex").toString("utf8");

export function loadVectors(file: URL | string = DEFAULT_VECTORS): Vector[] {
  const rows = readFileSync(file, "utf8").split("\n").filter((l) => l && !l.startsWith("#"));
  if (rows.shift() !== "expected_hex\ttext_hex") throw new Error("bad vector header");
  return rows.map((l) => {
    const [e, t] = l.split("\t");
    const exp = unhex(e);
    return { expected: exp === "PASS" ? [] : exp.split(","), text: unhex(t) };
  });
}

const uniqSorted = (xs: Iterable<string>) => [...new Set(xs)].sort(byCode);

export function runVectors(vectors: Vector[] = loadVectors()): { lines: string[]; mismatches: number } {
  const lines = ["result\texpected\tgot_fail\tgot_warn\ttext"];
  let mismatches = 0;
  for (const v of vectors) {
    const hits = classifyLine(v.text);
    const got = uniqSorted(hits.filter((h) => h.tier === "FAIL").map((h) => h.name));
    const warn = uniqSorted(hits.filter((h) => h.tier === "WARN").map((h) => h.name));
    const exp = uniqSorted(v.expected);
    const ok = got.join(",") === exp.join(",");
    if (!ok) mismatches += 1;
    lines.push([ok ? "OK" : "MISMATCH", exp.join(",") || "PASS", got.join(",") || "PASS", warn.join(",") || "-", v.text].join("\t"));
  }
  lines.push(`# vectors=${vectors.length} mismatches=${mismatches}`);
  return { lines, mismatches };
}

function main(argv: string[]): number {
  const flag = (name: string) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv.splice(i, 2)[1] : undefined;
  };
  const outFile = flag("--out");
  const allowFile = flag("--allowlist");
  const vecFile = flag("--vectors");
  const [cmd, rootArg] = argv;
  let lines: string[];
  let bad: boolean;
  if (cmd === "scan") {
    const r = scanTree(resolve(rootArg ?? "."), loadAllowlist(allowFile ?? DEFAULT_ALLOWLIST));
    lines = r.lines;
    bad = r.failed;
  } else if (cmd === "vectors") {
    const r = runVectors(loadVectors(vecFile ?? DEFAULT_VECTORS));
    lines = r.lines;
    bad = r.mismatches > 0;
  } else {
    process.stderr.write("usage: internal-id-denylist.ts scan [ROOT] [--allowlist FILE] [--out FILE] | vectors [--vectors FILE] [--out FILE]\n");
    return 2;
  }
  const body = lines.join("\n") + "\n";
  if (outFile) writeFileSync(outFile, body, { flag: "wx" });
  else process.stdout.write(body);
  return bad ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
