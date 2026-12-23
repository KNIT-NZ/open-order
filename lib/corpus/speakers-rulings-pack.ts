import { createHash } from "node:crypto";
import { EXPECTED_SNAPSHOT } from "@/lib/corpus/expected-snapshot";

const MAX_PACK_BYTES = 32 * 1024 * 1024;

export type PackChunk = {
  chunkIndex: number;
  tokenCountEst: number;
  content: string;
};

export type PackSection = {
  section_key: string;
  section_type: string;
  citation_label: string;
  ordinal: number;
  path: string[];
  source_locator?: string | null;
  source_url?: string | null;
  source_anchor?: string | null;
  heading?: string | null;
  content: string;
  content_markdown?: string | null;
  metadata?: unknown;
  draftChunks: PackChunk[];
};

export type SpeakersRulingsPack = {
  edition: string;
  rulingCount: number;
  chunkCount: number;
  document: {
    slug: string;
    title: string;
    corpus: string;
    sourceType: string;
    sourceUrl: string;
    edition: string;
    language?: string;
    publishedDate?: string | null;
    metadata?: Record<string, unknown>;
  };
  sections: PackSection[];
};

export type PackCounts = { sections: number; chunks: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * The fetched bytes must be the expected snapshot: the sha256 pin, then the
 * committed section and chunk counts. A mismatch throws before the bytes are
 * loaded. The error text does not include pack contents.
 */
export function verifySpeakersRulingsPack(
  bytes: Buffer,
  pin: string,
  counts: PackCounts = {
    sections: EXPECTED_SNAPSHOT.speakersRulings.sections,
    chunks: EXPECTED_SNAPSHOT.speakersRulings.chunks,
  },
): SpeakersRulingsPack {
  const expectedPin = pin.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(expectedPin)) {
    throw new Error("Speakers' rulings pack pin is not a sha256.");
  }
  if (bytes.length === 0 || bytes.length > MAX_PACK_BYTES) {
    throw new Error("Speakers' rulings pack is not the expected snapshot.");
  }
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== expectedPin) {
    throw new Error("Speakers' rulings pack checksum does not match the expected snapshot.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes.toString("utf8")) as unknown;
  } catch {
    throw new Error("Speakers' rulings pack is not the expected JSON snapshot.");
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.sections) || !isRecord(parsed.document)) {
    throw new Error("Speakers' rulings pack is not the expected snapshot.");
  }
  const sections = parsed.sections as PackSection[];
  let chunks = 0;
  for (const section of sections) {
    if (!section || !Array.isArray(section.draftChunks)) {
      throw new Error("Speakers' rulings pack is not the expected snapshot.");
    }
    chunks += section.draftChunks.length;
  }
  const edition = String(parsed.edition ?? "");
  const document = parsed.document;
  if (
    edition !== EXPECTED_SNAPSHOT.speakersRulings.edition
    || document.corpus !== "speakers_rulings"
    || document.slug !== EXPECTED_SNAPSHOT.speakersRulings.slug
    || document.edition !== EXPECTED_SNAPSHOT.speakersRulings.edition
    || sections.length !== counts.sections
    || chunks !== counts.chunks
    || parsed.rulingCount !== counts.sections
    || parsed.chunkCount !== counts.chunks
  ) {
    throw new Error("Speakers' rulings pack counts do not match the expected snapshot.");
  }
  return parsed as unknown as SpeakersRulingsPack;
}

/** Build-time read credential for the private pack. This module never sets it. */
export const SPEAKERS_RULINGS_READ_TOKEN_ENV = "OPEN_ORDER_SR_PACK_READ_TOKEN";

function httpsPackUrl(value: string, base?: URL): URL {
  let parsed: URL;
  try {
    parsed = new URL(value, base);
  } catch {
    throw new Error("Speakers' rulings pack URL is not a fetchable https URL.");
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    throw new Error("Speakers' rulings pack URL is not a fetchable https URL.");
  }
  return parsed;
}

function readCredential(env: NodeJS.ProcessEnv): string {
  const token = env[SPEAKERS_RULINGS_READ_TOKEN_ENV]?.trim() ?? "";
  if (!token || /[\r\n]/.test(token)) {
    throw new Error("Speakers' rulings pack read credential is not set.");
  }
  return token;
}

/**
 * Fetch the private pack. The read credential is sent only on the first
 * request. A redirect is followed once, without that credential, and a
 * further redirect is refused.
 */
export async function fetchSpeakersRulingsPack(
  url: string,
  pin: string,
  fetchImpl: typeof fetch = fetch,
  env: NodeJS.ProcessEnv = process.env,
): Promise<Buffer> {
  const first = httpsPackUrl(url);
  const token = readCredential(env);
  let response: Response;
  try {
    response = await fetchImpl(first.toString(), {
      redirect: "manual",
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    throw new Error("Speakers' rulings pack could not be fetched.");
  }
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get("location");
    if (!location) throw new Error("Speakers' rulings pack could not be fetched.");
    let next: URL;
    try {
      next = httpsPackUrl(location, first);
    } catch {
      throw new Error("Speakers' rulings pack could not be fetched.");
    }
    try {
      response = await fetchImpl(next.toString(), {
        redirect: "manual",
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new Error("Speakers' rulings pack could not be fetched.");
    }
    if (response.status >= 300 && response.status < 400) {
      throw new Error("Speakers' rulings pack could not be fetched.");
    }
  }
  if (!response.ok) {
    throw new Error("Speakers' rulings pack could not be fetched.");
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  verifySpeakersRulingsPack(bytes, pin);
  return bytes;
}
