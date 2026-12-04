import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { chunkSectionText } from "../lib/chunking";
import { gitMetadataSkipReason } from "./git-metadata";

const PDF_URL = "https://www3.parliament.nz/media/10672/speakers-rulings-2023.pdf";
const MANIFEST_SHA256 = "8b813818150c461d5aba53c6b328c1631aad65f5d891b5c575a5d026ad68a1b1";

// The PDF rebuild below is a network test and is opt-in. It downloads the
// publication from the Parliament website, so it runs only when
// OO_NETWORK_TESTS=1 is set, for example:
//   OO_NETWORK_TESTS=1 npm test
// CI=true alone never triggers the download; it skips with the reason below.
const NETWORK_TESTS = process.env.OO_NETWORK_TESTS === "1";
const networkSkip = NETWORK_TESTS ? false : "network test: set OO_NETWORK_TESTS=1 to download the Parliament PDF and rebuild the fingerprints";

const fingerprints = JSON.parse(readFileSync(new URL("./fixtures/sr-fingerprints.json", import.meta.url), "utf8")) as {
  edition: string;
  rulingCount: number;
  chunkCount: number;
  url: string;
  sourceUrl: string;
  sourceSha256: string;
  pdfSha256: string;
  textSha256: string;
  textSha256Poppler2503: string;
  packSha256: string;
  recordSha256: string;
  fetchedAt: string;
  pdftotext: string;
  textTool: string;
  poppler: string;
  textPin: string;
};

type Ruling = {
  section_key: string;
  section_type: string;
  citation_label: string;
  content: string;
  content_markdown: string;
  heading: string;
  path: string[];
  draftChunks: Array<{ chunkIndex: number; content: string; tokenCountEst: number }>;
  metadata: {
    rulingNumber: string;
    headingSoSpec: string | null;
    editorialNote?: string;
    precedents: string[];
  };
};

function sha256(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function inRulingRun(label: string, start: string, end: string): boolean {
  const order = (id: string) => {
    const [page, entry] = id.split("/").map(Number);
    return page * 1000 + entry;
  };
  const value = order(label.replace(/^SR /, ""));
  return value >= order(start) && value <= order(end);
}

test("Speakers' Rulings fingerprints are recorded and the publication is not in the tree", (t) => {
  assert.equal(fingerprints.edition, "2023");
  assert.equal(fingerprints.rulingCount, 1337);
  assert.equal(fingerprints.chunkCount, 1349);
  assert.equal(fingerprints.url, PDF_URL);
  assert.equal(fingerprints.sourceUrl, PDF_URL);
  assert.equal(fingerprints.sourceSha256, fingerprints.pdfSha256);
  assert.equal(fingerprints.pdfSha256, "65a196bd0776a7989f0b13f63cf8a8a373c0a2a7bd3580fb6023ecbb5db876bd");
  assert.equal(fingerprints.textSha256, "5346ab85fa8fdcdbad0702bafabb773f443fa4a3acbcb3d55e5e682dc56032dc");
  assert.equal(fingerprints.textSha256Poppler2503, "d0c6df5a873a403202bdd7120be57903dc34db2e22036295d9945b88dde84d7b");
  assert.equal(fingerprints.packSha256, "e2e02af27a50bd8c267f280d3f3a536f412d0c811d481911d3a763fd517f7c10");
  assert.equal(fingerprints.recordSha256, "dfb9bc12409544a86d5629ce845bf818162278c9ecf1f584e84256e423f62f78");
  assert.equal(fingerprints.poppler, "24.02.0");
  assert.match(fingerprints.textPin, /poppler 25\.03\.0 differs in the CONTENTS dot leaders only/);
  const manifest = readFileSync(new URL("./fixtures/SR-PACK-MANIFEST.sha256", import.meta.url));
  assert.equal(sha256(manifest), MANIFEST_SHA256);
  // git ls-files needs git metadata; skip the tree check in a ZIP export.
  const gitSkip = gitMetadataSkipReason();
  if (gitSkip) {
    t.skip(gitSkip);
    return;
  }
  const tracked = spawnSync("git", ["ls-files"], { encoding: "utf8" });
  assert.equal(tracked.status, 0, tracked.stderr);
  const published = tracked.stdout.split("\n").filter((path) =>
    /speakers-rulings-2023\.(pdf|txt)$/.test(path) || path.endsWith("sr-pack.json"));
  assert.deepEqual(published, []);
  const present = spawnSync("git", ["ls-files", "--others", "--exclude-standard", "tests/fixtures"], { encoding: "utf8" });
  const untracked = `${tracked.stdout}${present.stdout}`.split("\n").filter((path) =>
    /speakers-rulings-2023\.(pdf|txt)$/.test(path) || path.endsWith("sr-pack.json"));
  assert.deepEqual(untracked, []);
});

test("the official PDF rebuilds to the recorded fingerprints", { timeout: 120_000, skip: networkSkip }, async (t) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  let pdf: Buffer | undefined;
  try {
    const response = await fetch(PDF_URL, { signal: controller.signal, redirect: "follow" });
    if (!response.ok) pdf = undefined;
    else pdf = Buffer.from(await response.arrayBuffer());
  } catch {
    pdf = undefined;
  } finally {
    clearTimeout(timer);
  }
  if (!pdf) {
    const message = "Parliament PDF download is unavailable. The fingerprint rebuild was not treated as a pass, and the publication was not vendored.";
    if (process.env.CI === "true") assert.fail(`CI could not download the Speakers' Rulings PDF. ${message}`);
    t.skip(message);
    return;
  }
  assert.equal(sha256(pdf), fingerprints.pdfSha256, "downloaded PDF sha256");

  const dir = mkdtempSync(join(tmpdir(), "sr-fp-"));
  try {
    const pdfPath = join(dir, "speakers-rulings-2023.pdf");
    const textPath = join(dir, "speakers-rulings-2023.txt");
    const outDir = join(dir, "out");
    writeFileSync(pdfPath, pdf);
    const versionRun = spawnSync("pdftotext", ["-v"], { encoding: "utf8" });
    const versionLine = `${versionRun.stderr ?? ""}\n${versionRun.stdout ?? ""}`.split("\n").map((line) => line.trim()).find(Boolean) ?? "pdftotext version unavailable";
    console.log(versionLine);
    const extracted = spawnSync("pdftotext", ["-layout", "-enc", "UTF-8", pdfPath, textPath], { encoding: "utf8" });
    if (extracted.status !== 0) {
      const detail = [extracted.stderr, extracted.error?.message].find((part) => typeof part === "string" && part.trim().length > 0) ?? "pdftotext did not report an error";
      const message = `pdftotext -layout failed (${extracted.status ?? "missing"}). ${detail}`;
      assert.equal(message.includes("undefined"), false);
      if (process.env.CI === "true") assert.fail(message);
      t.skip(message);
      return;
    }
    const text = readFileSync(textPath);
    const textSha = sha256(text);
    const knownText = textSha === fingerprints.textSha256 || textSha === fingerprints.textSha256Poppler2503;
    assert.equal(knownText, true, `pdftotext sha256 ${textSha} is not a recorded pin`);
    const pinLabel = textSha === fingerprints.textSha256 ? "poppler 24.02.0" : "poppler 25.03.0";
    console.log(`text pin matched ${pinLabel} ${textSha}`);

    const built = spawnSync(process.execPath, [
      "tests/fixtures/build-sr-pack.mjs",
      "--pdf", pdfPath,
      "--text", textPath,
      "--out", outDir,
    ], { encoding: "utf8" });
    assert.equal(built.status, 0, built.stderr);
    const packBytes = readFileSync(join(outDir, "sr-pack.json"));
    const recordBytes = readFileSync(join(outDir, "SR-PACK-RECORD.json"));
    const manifestBytes = readFileSync(join(outDir, "SR-PACK-MANIFEST.sha256"));
    // Poppler 25.03 changes the contents-page leaders only. The pack records that
    // text pin, so rewrite it to the 24.02 pin before comparing the pack bytes.
    const packForHash = Buffer.from(packBytes.toString("utf8").replaceAll(textSha, fingerprints.textSha256));
    const recordForHash = Buffer.from(recordBytes.toString("utf8").replaceAll(textSha, fingerprints.textSha256));
    assert.equal(sha256(packForHash), fingerprints.packSha256);
    assert.equal(sha256(recordForHash), fingerprints.recordSha256);
    if (textSha === fingerprints.textSha256) {
      assert.equal(sha256(manifestBytes), MANIFEST_SHA256);
      assert.equal(manifestBytes.toString("utf8"), readFileSync(new URL("./fixtures/SR-PACK-MANIFEST.sha256", import.meta.url), "utf8"));
    } else {
      assert.equal(manifestBytes.toString("utf8").includes(textSha), true);
      assert.equal(manifestBytes.toString("utf8").includes(fingerprints.pdfSha256), true);
    }

    const pack = JSON.parse(packBytes.toString("utf8")) as {
      rulingCount: number;
      chunkCount: number;
      sections: Ruling[];
    };
    assert.equal(pack.rulingCount, 1337);
    assert.equal(pack.chunkCount, 1349);
    assert.equal(pack.sections.length, 1337);
    let chunks = 0;
    const header = /\bINDEX\b|\bCHAPTER\s+\d+\b/;
    for (const section of pack.sections) {
      assert.equal(section.section_type, "ruling");
      assert.equal(section.content_markdown, section.content);
      assert.deepEqual(section.draftChunks, chunkSectionText(section.content));
      chunks += section.draftChunks.length;
      for (const field of [section.heading, section.content, ...section.path]) {
        assert.equal(header.test(field), false, section.citation_label);
      }
    }
    assert.equal(chunks, 1349);

    const byId = new Map(pack.sections.map((section) => [section.citation_label, section]));
    const introduction = byId.get("SR 1/1");
    assert.ok(introduction);
    assert.equal(introduction.metadata.headingSoSpec, "SOs 1–7");
    const appendix = pack.sections.filter((section) => inRulingRun(section.citation_label, "243/1", "243/4"));
    assert.equal(appendix.length, 4);
    for (const section of appendix) {
      assert.equal(section.metadata.editorialNote, undefined, section.citation_label);
      assert.equal(section.metadata.headingSoSpec, "SOs Appendix B");
      assert.equal(section.heading, "(SOs Appendix B)");
      assert.ok(section.path.includes("(SOs Appendix B)"));
    }
    const governments = "Ministerial responsibility—no responsibility for other parties or previous Governments";
    for (const section of pack.sections.filter((item) => inRulingRun(item.citation_label, "180/3", "181/4"))) {
      assert.equal(section.heading, governments, section.citation_label);
    }
    for (const section of pack.sections.filter((item) => inRulingRun(item.citation_label, "235/1", "242/2"))) {
      assert.equal(section.heading, "Examples", section.citation_label);
      assert.match(section.metadata.editorialNote ?? "", /Until 1979/);
    }
    for (const section of pack.sections.filter((item) => inRulingRun(item.citation_label, "245/1", "245/5"))) {
      assert.equal(section.heading, "APPOINTMENTS", section.citation_label);
    }
    for (const section of pack.sections.filter((item) => inRulingRun(item.citation_label, "247/1", "247/4"))) {
      assert.equal(section.heading, "ELECTORAL ACT 1993", section.citation_label);
    }
    const reading = byId.get("SR 53/1");
    assert.ok(reading);
    assert.ok(reading.path.includes("Speaking"));
    assert.equal(reading.path.includes("Interpretation") && reading.path.indexOf("Speaking") > reading.path.indexOf("Interpretation"), false);
    const last = byId.get("SR 250/2");
    assert.ok(last);
    assert.match(last.content, /p\. 41\.$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
