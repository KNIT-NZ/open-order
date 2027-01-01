import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const snapshotPath = fileURLToPath(new URL("./data/corpus-snapshot/corpus.pglite.gz", import.meta.url));
const snapshotTrace = existsSync(snapshotPath) ? ["./data/corpus-snapshot/corpus.pglite.gz"] : [];

const recordedReadsPath = fileURLToPath(new URL("./data/corpus-snapshot/recorded-reads.json", import.meta.url));
const recordedReadsTrace = snapshotTrace.length > 0 && existsSync(recordedReadsPath) ? ["./data/corpus-snapshot/recorded-reads.json"] : [];

const descriptionsPath = fileURLToPath(new URL("./data/v13/descriptions.json", import.meta.url));
const descriptionsTrace = existsSync(descriptionsPath) ? ["./data/v13/descriptions.json"] : [];

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // PGlite loads a WASM build of Postgres. Keep it outside the server bundle.
  serverExternalPackages: ["@electric-sql/pglite"],
  // The answer route shells out to the vendored P807CQ tree. Trace it into the server bundle.
  // The snapshot is included only when this file already exists. The build writes it
  // before Next loads this config when OPEN_ORDER_BUNDLED_CORPUS is exactly "1".
  outputFileTracingIncludes: {
    "/api/ai/answer": ["./lib/p807cq/**/*", "./vendor/p807cq/**/*", ...snapshotTrace, ...recordedReadsTrace, ...descriptionsTrace],
    ...(snapshotTrace.length > 0
      ? {
          "/api/search": snapshotTrace,
          "/sources": snapshotTrace,
        }
      : {}),
  },
}

export default nextConfig