# Bundled corpus snapshot

Corpus reads use the shared Neon database unless `OPEN_ORDER_BUNDLED_CORPUS` is `1`. The switch is off by default. Unset, empty, and any other value leave search, edition facts, heading labels, the sources page, and the hybrid corpus load on that database. Preview deployments use the same switch. When it is on, they read the bundled snapshot and do not open the Neon pool. This draft does not set the switch, change environment settings, migrate, or deploy.

## Snapshot

The snapshot is a PostgreSQL data directory produced by `@electric-sql/pglite` 0.3.16. That package is PostgreSQL 17.5 compiled to WASM, so it runs inside the server process. It is the one new dependency. It is pinned to 0.3.16 because that release is still PostgreSQL 17, the major version of the corpus database. Later PGlite releases moved to PostgreSQL 18 and 19. Text-search ranking is part of the server, so a newer major would be a different engine. The snapshot is loaded with the `pgcrypto` contrib extension and the existing schema files `infra/sql/001_extensions.sql` through `infra/sql/004_search_tsv_converge.sql`. The admission migrations are not applied. Search calls the same SQL as `lib/procedural-search.ts`.

Standing Orders are read from `tests/fixtures/so-pack.json`. The file's SHA-256 must be `34b592454f44b03c69159aff140868c6c3c8b0b05faa91266676c21333533a80`. The expected load is 561 sections and 620 chunks.

## Speakers' rulings

The rulings pack is not committed. `tests/fixtures/build-sr-pack.mjs` rebuilds a pack with 1,349 chunks from the public PDF. The corpus database holds 1,337 sections and 1,341 chunks. The deployment needs that database export, not a fresh PDF parse.

Build the snapshot before `next build`:

```bash
OPEN_ORDER_SR_PACK_URL='https://…' \
OPEN_ORDER_SR_PACK_SHA256='<sha256 of the private pack>' \
node --import tsx scripts/prepare-bundled-corpus.ts
```

`OPEN_ORDER_SR_PACK_FILE` may name a local file instead of the URL. Set only one of them. A file that `git ls-files` already tracks is refused.

The private location for the URL is a private Vercel Blob object, for example `speakers-rulings/sr-corpus-pack.json`, in a Blob store that is not public and is not this repository. The build fetches it over HTTPS. This draft does not create that store, upload the pack, or set the URL or the pin.

The script checks the fetched bytes before it writes a snapshot:

1. The SHA-256 of the bytes equals `OPEN_ORDER_SR_PACK_SHA256`.
2. The JSON is edition `2023`, slug `speakers-rulings-2023`, with 1,337 sections and 1,341 chunks.
3. After both corpora are loaded, the database has 2 documents, 1,898 sections and 1,961 chunks, and the Standing Orders checksum is the pin above.
4. The in-process server reports major version 17.

The raw pack is not written into the work tree. The snapshot is `data/corpus-snapshot/corpus.pglite.gz`, and a count manifest is written beside it. Both paths are gitignored. `data/corpus-snapshot/expected.json` is the committed count pin and contains no ruling text. If `OPEN_ORDER_SR_PACK_SHA256` is also present at runtime, the server compares it with the rulings document checksum and refuses the snapshot on a mismatch. A snapshot whose counts differ from `expected.json` is refused and is not replaced with a Neon read.

`next.config.mjs` adds the snapshot file to the server trace only when the file is already present. A build that did not run the prepare script does not gain that file.

When the switch is on, `loadHybridCorpusIndex` returns its in-process index before any corpus read. The first call reads the snapshot. Later calls in the same process do not.

## Admission counter

The 480-a-day and 9-a-minute tester counter no longer calls `public.open_order_try_admit_inference()` on the corpus database. `lib/ai/admission-store.ts` is the adapter. Until a store is configured, `OPEN_ORDER_ADMISSION_STORE` is unset and every tester-lane attempt is refused. A store error is refused. An exhausted window is refused. Modes other than `zero-billed-test` do not consult the store.

The store this draft recommends is one Upstash Redis database from the Vercel Marketplace. Redis can run the window in one atomic script, using Redis `TIME` as the shared clock, and the same database can be shared by production and preview. That preserves the single 480-per-day cap the corpus database enforces today. Edge Config and Blob are not counters. The runtime cache is per region and would admit more than 480. A second Postgres database is a new database; this draft does not create one.

These need approval before that store exists or is configured. This draft does not do them:

1. Install the Upstash Redis integration and create one Redis database.
2. Share that database between Production and Preview so the cap stays global.
3. Set `OPEN_ORDER_ADMISSION_STORE=upstash-redis`, `UPSTASH_REDIS_REST_URL`, and `UPSTASH_REDIS_REST_TOKEN` on those environments. The token should be limited to that database.
4. Leave the corpus project's admission table in place until a separate, reviewed migration drops it. No migration runs here.

The rulings Blob store, its read token, `OPEN_ORDER_SR_PACK_URL`, `OPEN_ORDER_SR_PACK_SHA256`, and `OPEN_ORDER_BUNDLED_CORPUS=1` need their own approval. Setting any of them is an environment change and is outside this draft.
