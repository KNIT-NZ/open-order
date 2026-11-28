import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { chunkSectionText } from "../lib/chunking";

const root = new URL(".", import.meta.url);
const packPath = new URL("./fixtures/sr-pack.json", root);
const manifestPath = new URL("./fixtures/SR-PACK-MANIFEST.sha256", root);
const packBytes = readFileSync(packPath);
const pack = JSON.parse(packBytes.toString("utf8")) as {
  rulingCount: number;
  chunkCount: number;
  sourceUrl: string;
  sourceSha256: string;
  textSha256: string;
  fetchedAt: string;
  sections: Array<{
    section_key: string;
    section_type: string;
    citation_label: string;
    content: string;
    content_markdown: string;
    draftChunks: Array<{ chunkIndex: number; content: string; tokenCountEst: number }>;
    metadata: { rulingNumber: string };
  }>;
};

const citedId = /\b(?:SR|S\.R\.|R)\s+(\d{1,3}\/\d{1,2})\b|Speakers['’] ruling\s+(\d{1,3}\/\d{1,2})|Speaker['’]s Ruling\s+(\d{1,3}\/\d{1,2})/g;

function citedRulingIds(): string[] {
  const ids = new Set<string>();
  const skip = new Set([
    "tests/fixtures/sr-pack.json",
    "tests/fixtures/SR-PACK-MANIFEST.sha256",
    "tests/sr-pack.test.ts",
  ]);
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (name === "sr-source") continue;
      if (skip.has(path)) continue;
      if (statSync(path).isDirectory()) {
        walk(path);
        continue;
      }
      if (!/\.(ts|tsx|json|jsonl|md|mjs|txt)$/.test(name)) continue;
      const text = readFileSync(path, "utf8");
      citedId.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = citedId.exec(text))) {
        const id = match[1] ?? match[2] ?? match[3];
        if (id) ids.add(id);
      }
    }
  };
  walk("tests");
  return [...ids].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

test("a rebuild of the Speakers' Rulings pack is byte-identical", () => {
  const run = spawnSync(process.execPath, ["tests/fixtures/build-sr-pack.mjs", "--check"], {
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, "");
});

test("the pack is the official 2023 PDF and every cited ruling id resolves", () => {
  assert.equal(pack.sourceUrl, "https://www3.parliament.nz/media/10672/speakers-rulings-2023.pdf");
  assert.equal(pack.sourceSha256, "65a196bd0776a7989f0b13f63cf8a8a373c0a2a7bd3580fb6023ecbb5db876bd");
  assert.equal(pack.textSha256, "5346ab85fa8fdcdbad0702bafabb773f443fa4a3acbcb3d55e5e682dc56032dc");
  assert.equal(pack.fetchedAt, "2026-11-28T21:35:00Z");
  assert.equal(pack.sections.length, pack.rulingCount);
  assert.equal(pack.rulingCount, 1337);
  const labels = new Set(pack.sections.map((section) => section.citation_label));
  const numbers = new Set(pack.sections.map((section) => section.metadata.rulingNumber));
  const cited = citedRulingIds();
  assert.ok(cited.length > 0);
  // Shape probes and one explicitly fictional id. They are cited so the grammar
  // can reject them; the 2023 publication does not contain them.
  const synthetic = ["2/9", "12/9", "48/22", "999/1"];
  const required = cited.filter((id) => !synthetic.includes(id));
  const missing = required.filter((id) => !numbers.has(id) || !labels.has(`SR ${id}`));
  assert.deepEqual(missing, []);
  assert.deepEqual(synthetic.filter((id) => numbers.has(id)), []);
  const lie = pack.sections.find((section) => section.citation_label === "SR 48/2");
  assert.ok(lie);
  assert.match(lie.content, /use of the word “lie”/);
  assert.match(lie.content, /1985, Vol\. 465, p\. 6716\. Terris \(Deputy Speaker\)\./);
  const urgent = pack.sections.find((section) => section.citation_label === "SR 227/3");
  assert.ok(urgent);
  assert.match(urgent.content, /second call in an urgent debate goes to a Minister/);
  assert.match(urgent.content, /1999, Vol\. 579, p\. 18714\. Kidd\./);
});

test("ruling chunks follow the standing-orders chunk rules", () => {
  let chunks = 0;
  for (const section of pack.sections) {
    assert.equal(section.section_type, "ruling");
    assert.equal(section.section_key, `sr-${section.metadata.rulingNumber.replace("/", "-")}`);
    assert.equal(section.content_markdown, section.content);
    assert.deepEqual(section.draftChunks, chunkSectionText(section.content));
    chunks += section.draftChunks.length;
  }
  assert.equal(chunks, pack.chunkCount);
});

test("the sha manifest covers the source, the script, and the pack", () => {
  const lines = readFileSync(manifestPath, "utf8").trim().split("\n");
  const covered = new Map(lines.map((line) => {
    const match = line.match(/^([0-9a-f]{64})  (.+)$/);
    assert.ok(match);
    return [match[2], match[1]] as const;
  }));
  for (const path of [
    "tests/fixtures/sr-source/SOURCE.json",
    "tests/fixtures/sr-source/speakers-rulings-2023.pdf",
    "tests/fixtures/sr-source/speakers-rulings-2023.txt",
    "tests/fixtures/build-sr-pack.mjs",
    "tests/fixtures/sr-pack.json",
  ]) {
    const hash = createHash("sha256").update(readFileSync(path)).digest("hex");
    assert.equal(covered.get(path), hash, path);
  }
  assert.equal(covered.size, 5);
});
