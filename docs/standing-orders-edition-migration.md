# Edition replacement — Standing Orders 2026

The indexed 2026 candidate is reconciled against Parliament's official Word volume and all eight chapter and six appendix pages. The edition manifest pins the candidate payload and original source checksums. The full reviewed candidate is a separately retained public-source artifact, not an unreviewed runtime download. The database `documents.source_checksum` identifies the exact imported candidate payload; its metadata carries the Word and HTML manifest checksums. The effective date is not asserted to be the publication date.

## Fresh local database

The `db:` scripts in `package.json` load `DATABASE_URL` from `.env.local` (`node --env-file=.env.local`). A non-production loopback URL (`localhost`, `127.0.0.1`, or `[::1]`) may omit TLS. `lib/db-transport.ts` then sets `sslmode=disable`. Any other host is rewritten to `sslmode=verify-full`.

Run these in order for an empty local database:

1. Create the database and set `DATABASE_URL` in `.env.local`.
2. `npm run db:apply` reads `infra/sql/*.sql` in lexical order, from `000_readme.sql` through `006_admission_cap_480.sql`, and applies each file. This creates the schema. It does not insert Standing Orders or Speakers' Rulings text.
3. `npm run db:seed-documents` reads `data/sources/source-manifest.json`. For each source whose `corpus` is `standing_orders` it prints `Standing Orders are managed by the edition replacement workflow; skipping metadata seed.` and inserts nothing. Every other source, including Speakers' Rulings 2023, is inserted or updated on `slug`.
4. `npm run db:ingest-standing-orders-html` throws before it opens the database. The error is `Use the reconciled edition replacement workflow in docs/standing-orders-edition-migration.md; no database changes made.` It is not a loader.

Standing Orders text is written only by `node scripts/replace-standing-orders-corpus.mjs`. That process does not read `.env.local`. `DATABASE_URL` has to be in the environment already. The script then refuses the connection unless all of the following hold:

- The host is a remote PostgreSQL host. Loopback names (`localhost`, `localhost.localdomain`, `ip6-localhost`, `ip6-loopback`, and any name ending in `.localhost`), `0.0.0.0/8`, `127.0.0.0/8`, IPv6 unspecified and loopback, and link-local addresses fail with `Remote PostgreSQL required`.
- The socket is TLS, the certificate is authorised, and `sslmode` is omitted or one of `require`, `verify-ca`, or `verify-full`.
- The database already contains the previous Standing Orders pack described under [Workflow](#workflow): one `standing-orders-2026` document whose stored checksum is that old pack, with the section and chunk columns that pack defines.
- Speakers' Rulings are exactly one document, edition `2023`, with 1,337 sections and 1,341 chunks.
- `documents` has exactly two rows, and `query_logs` is empty.

The script updates that existing Standing Orders document and replaces its sections and chunks. It does not insert a first Standing Orders document into an empty schema. A database you just created with `npm run db:apply` fails these checks, whether or not it is on localhost.

There is no script in this repository that loads Standing Orders into a fresh local database. Search against Standing Orders needs a database that already holds the previous pack and has then been replaced with `tests/fixtures/so-pack.json`.

When those checks can pass, export `DATABASE_URL` and run the replacement in this order. `--rehearse` rolls back. `--cutover` commits only after that rehearsal. `--check` is read-only. The guards, the receipt, and rollback are specified under [Workflow](#workflow).

```
node scripts/replace-standing-orders-corpus.mjs --rehearse tests/fixtures/so-pack.json backups/so-cutover-rehearse.json
node scripts/replace-standing-orders-corpus.mjs --cutover tests/fixtures/so-pack.json backups/so-cutover.json
node scripts/replace-standing-orders-corpus.mjs --check tests/fixtures/so-pack.json
```

Speakers' Rulings can be loaded locally after step 3, and that still does not load Standing Orders. `npm run db:ingest-speakers-rulings-html` fetches the index URL from the manifest, requires the `speakers-rulings-2023` document row from `db:seed-documents`, and replaces that document's sections. It does not write chunks. `npm run db:chunk-sections` then deletes every chunk in the database and rebuilds chunks from the sections that are present. The replacement script still rejects that database: the host is local, and the rulings row counts will not match the baseline above unless the fetched pages happen to be exactly those counts.

## Workflow

1. Acquire official sources and compare against the authoritative volume, including numbered clauses, revoked orders, table relationships and source anchors. Retain the exact capture and candidate artifacts. Never import competing versions or silently fill missing text.
2. Review the edition-sensitive citation grammar and source references. The legacy numeric neighbour search remains integer-only: a suffixed order must not be mistaken for its base number. SO 121 still denotes Personal reflections. The app supports existing and new labels before database cutover. Appendix table row labels are internal locators, not official clause numbers.
3. Publish and verify the source compatibility release and exact hosted CI/security results before any database write. The Sources page reads the database's active edition. The fixed pack `34b592454f44b03c69159aff140868c6c3c8b0b05faa91266676c21333533a80` is labelled `2026 (reconciled source checksum recorded)`. The live old pack `34771e4a6102b996fc0a9cfc5d3663e06d32cd62395af7d00702a42e0b6eb100` is labelled `2026 (source checksum recorded)` and is not described as reconciled.
4. Run `scripts/replace-standing-orders-corpus.mjs` directly. It creates the backup directory, locks `documents`, `sections`, `chunks`, and `builds` with `SHARE ROW EXCLUSIVE` for the transaction (readers are not blocked; other writers wait, and `lock_timeout` is 3 seconds), verifies the live corpus, saves a complete local backup, inserts the candidate, checks exact row roundtrips, vectors, known witnesses, Speakers' Rulings and zero legacy logs, and commits only if every check passes. The 60 second limit is per statement, not for the whole rehearsal. This corpus is a few hundred sections, so a rehearsal is typically under a minute. The backup contains public parliamentary material only. Keep it under `backups/`, which is gitignored. Do not upload it unless specifically necessary. No schema changes. The writer refuses to overwrite a backup file, so rehearse and cutover use different paths.

A rehearsal deletes any previous `backups/rehearse-receipt.json` at the start and writes a new one only after the rollback and every post-transaction check pass. The receipt binds the candidate checksum to a non-secret database fingerprint: the `system_identifier` column from `pg_control_system()`, `current_database()`, the sha256 of the host name, and the port (`5432` when the URL omits it). It does not store the connection string or password. A missing fingerprint component is refused. It expires after 24 hours. `--cutover` refuses unless that receipt matches this database and candidate, then deletes the receipt after its own post-transaction checks pass. `--allow-unrehearsed` is valid only with `--cutover`; it prints a warning and skips the receipt. It is rejected on `--rehearse` and `--check`.

The forward start state is exactly one `standing-orders-2026` document whose stored checksum is the old pack pinned at `c4d61f441d18543de2f49a2b50997228608db12e`. Its metadata is what that commit's replace script writes: `effectiveDate`, `wordSha256`, `sourceManifestSha256`, `priorEdition` `2023`, and `candidateSha256`. `effectiveDate` must be `YYYY-MM-DD`. The same guard also accepts the metadata this script writes when it rolls back (`priorEdition` is the fixed-pack label), so a forward run can follow a rollback. The guard compares the loader's document columns (title, source type, source URL, edition, null publication date, and that metadata) and every pack-defined section and chunk column: section type, label, ordinal, path, locator, URL, anchor, heading, content, content markdown and metadata; chunk text, index, section link and token estimate. `parent_section_id` must be null because the pack names no parent, and each section's `document_id` must be the single document. Language and corpus are left from the previous row. Excluded, because the database or the import creates them and the pack does not define them: document `id`, `created_at` and `updated_at`; section `id`, `build_id`, `created_at`, `updated_at` and `search_tsv`; chunk `id`, `build_id`, `created_at`, `search_tsv` and `metadata`. The build records the prior edition as `2026 (34771e4a6102b996fc0a9cfc5d3663e06d32cd62395af7d00702a42e0b6eb100)`. The rollback guard checks the same columns against the fixed pack, including the document metadata this script writes.

Set `DATABASE_URL` to the remote production database. Do not point it at localhost.

```
node scripts/replace-standing-orders-corpus.mjs --rehearse tests/fixtures/so-pack.json backups/so-cutover-rehearse.json
node scripts/replace-standing-orders-corpus.mjs --cutover tests/fixtures/so-pack.json backups/so-cutover.json
node scripts/replace-standing-orders-corpus.mjs --check tests/fixtures/so-pack.json
```

`--check` is read-only. It sets `lock_timeout` to 3 seconds and does not take a write lock. It reports every mismatched field, the document, section and chunk counts, and sample keys, including the live document metadata. It does not stop at the first mismatch, and it prints no connection string or password. It confirms Speakers' Rulings are unchanged and the legacy query log is empty.

To roll back, rehearse and cut over the old pack. The guard flips: the live corpus must then be the fixed pack, and the candidate checksum must be `34771e4a6102b996fc0a9cfc5d3663e06d32cd62395af7d00702a42e0b6eb100`. This restores pack text through the same transaction. It does not replay the backup's original row IDs. Restoring those exact rows, or any other prior state, still needs a separately reviewed reverse transaction. Never restore raw query logs, old privacy code, or the whole database.

```
git show c4d61f441d18543de2f49a2b50997228608db12e:tests/fixtures/so-pack.json > backups/so-pack-34771e4a.json
node scripts/replace-standing-orders-corpus.mjs --rehearse backups/so-pack-34771e4a.json backups/so-rollback-rehearse.json
node scripts/replace-standing-orders-corpus.mjs --cutover backups/so-pack-34771e4a.json backups/so-rollback.json
node scripts/replace-standing-orders-corpus.mjs --check backups/so-pack-34771e4a.json
```

5. Verify actual production direct search, citation links, Sources page and synthetic AI questions. Source and database acceptance are distinct. Preserve the backup.

The previous chapter-only write importer is retired and metadata seeding skips Standing Orders to prevent a second active edition. Its parser remains available for offline historical comparison. This replacement workflow targets the existing database, not a fresh local install. The command order, and the checks a new database fails, are in [Fresh local database](#fresh-local-database). Future editions need fresh source reconciliation, updated provenance and an explicit baseline review; do not blindly change the edition label or reuse this 2026 approval. Session-specific orders and later changes need separate currency assurance.
