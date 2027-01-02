// Build the corpus snapshot carried with a deployment.
// Standing Orders come from tests/fixtures/so-pack.json.
// Speakers' rulings come from a private file or an https URL. The pack is not written into the git tree.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { countsMatchExpected, EXPECTED_SNAPSHOT } from "../lib/corpus/expected-snapshot";
import {
  CORPUS_SNAPSHOT_PATH,
  createCorpusDatabase,
  dumpCorpusSnapshot,
  insertCorpus,
  readCorpusCounts,
  recordSpeakersRulingsPackPin,
  removeRecordedReads,
  type CorpusDocument,
} from "../lib/corpus/snapshot-db";
import {
  fetchSpeakersRulingsPack,
  verifySpeakersRulingsPack,
  type PackSection,
} from "../lib/corpus/speakers-rulings-pack";
import { loaderDocument, PRIOR_EDITION_LABEL } from "./so-cutover-start-state.mjs";

type StandingOrdersPack = {
  edition: string;
  officialEffectiveDate: string;
  sections: PackSection[];
};

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function chunkCount(sections: readonly PackSection[]): number {
  return sections.reduce((sum, section) => sum + section.draftChunks.length, 0);
}

export function assertPrivatePackIsUntracked(filePath: string): void {
  const rel = relative(resolve(process.cwd()), resolve(filePath));
  if (rel.startsWith("..")) return;
  const listed = spawnSync("git", ["ls-files", "--error-unmatch", "--", rel], { encoding: "utf8" });
  if (listed.status === 0) {
    throw new Error("Speakers' rulings pack must not be a file tracked in this repository.");
  }
}

/** Standing Orders document metadata as stored on the local twin: priorEdition is JSON null. */
export function standingOrdersSnapshotDocument(loaded: {
  slug: string;
  title: string;
  source_type: string;
  source_url: string;
  source_checksum: string;
  edition: string;
  metadata: Record<string, unknown>;
}): CorpusDocument {
  const text = (key: string): string => {
    const value = loaded.metadata[key];
    if (typeof value !== "string" || !value) {
      throw new Error("Standing Orders document metadata is incomplete.");
    }
    return value;
  };
  const metadata: Record<string, string | null> = {
    effectiveDate: text("effectiveDate"),
    wordSha256: text("wordSha256"),
    sourceManifestSha256: text("sourceManifestSha256"),
    priorEdition: null,
    candidateSha256: text("candidateSha256"),
  };
  return {
    slug: loaded.slug,
    title: loaded.title,
    corpus: "standing_orders",
    sourceType: loaded.source_type,
    sourceUrl: loaded.source_url,
    sourceChecksum: loaded.source_checksum,
    edition: loaded.edition,
    publishedDate: null,
    language: "en",
    metadata,
  };
}

function readStandingOrders(): { document: CorpusDocument; sections: PackSection[]; packSha256: string } {
  const packPath = resolve(process.cwd(), EXPECTED_SNAPSHOT.standingOrders.source);
  const raw = readFileSync(packPath);
  const packSha256 = sha256(raw);
  if (packSha256 !== EXPECTED_SNAPSHOT.standingOrders.packSha256) {
    throw new Error("Standing Orders pack checksum does not match the expected snapshot.");
  }
  let pack: StandingOrdersPack;
  try {
    pack = JSON.parse(raw.toString("utf8")) as StandingOrdersPack;
  } catch {
    throw new Error("Standing Orders pack is not the expected JSON snapshot.");
  }
  if (pack.sections.length !== EXPECTED_SNAPSHOT.standingOrders.sections
    || chunkCount(pack.sections) !== EXPECTED_SNAPSHOT.standingOrders.chunks) {
    throw new Error("Standing Orders pack counts do not match the expected snapshot.");
  }
  const provenance = JSON.parse(readFileSync(resolve(process.cwd(), "data/sources/standing-orders-2026.provenance.json"), "utf8")) as Parameters<typeof loaderDocument>[0];
  const loaded = loaderDocument(provenance, pack.officialEffectiveDate, PRIOR_EDITION_LABEL);
  return {
    packSha256,
    sections: pack.sections,
    document: standingOrdersSnapshotDocument(loaded),
  };
}

export async function readPrivateSpeakersRulings(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<{ bytes: Buffer; pin: string }> {
  const pin = env.OPEN_ORDER_SR_PACK_SHA256?.trim() ?? "";
  const filePath = env.OPEN_ORDER_SR_PACK_FILE?.trim() ?? "";
  const url = env.OPEN_ORDER_SR_PACK_URL?.trim() ?? "";
  if (!pin) throw new Error("Speakers' rulings pack pin is not set.");
  if (filePath && url) throw new Error("Set only one of OPEN_ORDER_SR_PACK_FILE or OPEN_ORDER_SR_PACK_URL.");
  if (filePath) {
    assertPrivatePackIsUntracked(filePath);
    let bytes: Buffer;
    try {
      bytes = readFileSync(filePath);
    } catch {
      throw new Error("Speakers' rulings pack could not be read.");
    }
    verifySpeakersRulingsPack(bytes, pin);
    return { bytes, pin: pin.toLowerCase() };
  }
  if (url) {
    const bytes = await fetchSpeakersRulingsPack(url, pin, fetchImpl, env);
    return { bytes, pin: pin.toLowerCase() };
  }
  throw new Error("Speakers' rulings pack location is not set.");
}

export async function prepareBundledCorpus(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<{ snapshotSha256: string }> {
  const standingOrders = readStandingOrders();
  const rulings = await readPrivateSpeakersRulings(env, fetchImpl);
  const pack = verifySpeakersRulingsPack(rulings.bytes, rulings.pin);
  const db = await createCorpusDatabase();
  try {
    await insertCorpus(db, standingOrders.document, standingOrders.sections, {
      strategy: "semantic_lexical_v2",
      edition: "2026",
    });
    await insertCorpus(db, {
      slug: pack.document.slug,
      title: pack.document.title,
      corpus: "speakers_rulings",
      sourceType: pack.document.sourceType,
      sourceUrl: pack.document.sourceUrl,
      sourceChecksum: null,
      edition: pack.document.edition,
      publishedDate: pack.document.publishedDate ?? null,
      language: pack.document.language ?? "en",
      metadata: pack.document.metadata ?? {},
    }, pack.sections, { strategy: "semantic_lexical_v2" });
    await recordSpeakersRulingsPackPin(db, rulings.pin);
    const counts = await readCorpusCounts(db);
    if (!countsMatchExpected(counts)) {
      throw new Error("Bundled corpus snapshot counts do not match the expected snapshot.");
    }
    const bytes = await dumpCorpusSnapshot(db);
    removeRecordedReads();
    const snapshotSha256 = sha256(bytes);
    mkdirSync(dirname(CORPUS_SNAPSHOT_PATH), { recursive: true });
    writeFileSync(CORPUS_SNAPSHOT_PATH, bytes, { mode: 0o600 });
    writeFileSync(resolve(dirname(CORPUS_SNAPSHOT_PATH), "manifest.json"), `${JSON.stringify({
      documents: counts.documents,
      sections: counts.sections,
      chunks: counts.chunks,
      standingOrdersPackSha256: standingOrders.packSha256,
      speakersRulingsPackSha256: rulings.pin.toLowerCase(),
      snapshotSha256,
    }, null, 2)}\n`, { mode: 0o600 });
    return { snapshotSha256 };
  } finally {
    await db.close();
  }
}

async function main(): Promise<void> {
  const { snapshotSha256 } = await prepareBundledCorpus();
  console.log(`bundled corpus snapshot written ${snapshotSha256}`);
}

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (import.meta.url === entry) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Bundled corpus snapshot was not written.";
    console.error(message);
    process.exitCode = 1;
  });
}
