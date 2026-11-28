# Edition replacement — Standing Orders 2026

The indexed 2026 candidate is reconciled against Parliament's official Word volume and all eight chapter and six appendix pages. The edition manifest pins the candidate payload and original source checksums. The full reviewed candidate is a separately retained public-source artifact, not an unreviewed runtime download. The database `documents.source_checksum` identifies the exact imported candidate payload; its metadata carries the Word and HTML manifest checksums. The effective date is not asserted to be the publication date.

## Workflow

1. Acquire official sources and compare against the authoritative volume, including numbered clauses, revoked orders, table relationships and source anchors. Retain the exact capture and candidate artifacts. Never import competing versions or silently fill missing text.
2. Review the edition-sensitive citation grammar and source references. The legacy numeric neighbour search remains integer-only: a suffixed order must not be mistaken for its base number. SO 121 still denotes Personal reflections. The app supports existing and new labels before database cutover. Appendix table row labels are internal locators, not official clause numbers.
3. Publish and verify the source compatibility release and exact hosted CI/security results before any database write. The Sources page reads the database's active edition. The fixed pack `34b592454f44b03c69159aff140868c6c3c8b0b05faa91266676c21333533a80` is labelled `2026 (reconciled source checksum recorded)`. The live old pack `34771e4a6102b996fc0a9cfc5d3663e06d32cd62395af7d00702a42e0b6eb100` is labelled `2026 (source checksum recorded)` and is not described as reconciled.
4. Run `scripts/replace-standing-orders-corpus.mjs` directly. It creates the backup directory, locks `documents`, `sections`, `chunks`, and `builds` with `SHARE ROW EXCLUSIVE` for the transaction (readers are not blocked; other writers wait, and `lock_timeout` is 3 seconds), verifies the live corpus, saves a complete local backup, inserts the candidate, checks exact row roundtrips, vectors, known witnesses, Speakers' Rulings and zero legacy logs, and commits only if every check passes. The 60 second limit is per statement, not for the whole rehearsal. This corpus is a few hundred sections, so a rehearsal is typically under a minute. The backup contains public parliamentary material only. Keep it under `backups/`, which is gitignored. Do not upload it unless specifically necessary. No schema changes. The writer refuses to overwrite a backup file, so rehearse and cutover use different paths.

A rehearsal deletes any previous `backups/rehearse-receipt.json` at the start and writes a new one only after the rollback and every post-transaction check pass. The receipt binds the candidate checksum to a non-secret database fingerprint: PostgreSQL `system_identifier`, `current_database()`, and the sha256 of the host name. It does not store the connection string or password. It expires after 24 hours. `--cutover` refuses unless that receipt matches this database and candidate, then deletes the receipt after its own post-transaction checks pass. `--allow-unrehearsed` is valid only with `--cutover`; it prints a warning and skips the receipt. It is rejected on `--rehearse` and `--check`.

The forward start state is exactly one `standing-orders-2026` document whose stored checksum is the old pack pinned at `c4d61f441d18543de2f49a2b50997228608db12e`. The guard compares every pack-defined column: document title, corpus, source type, source URL, language, edition and metadata; section type, label, ordinal, path, locator, URL, anchor, heading, content, content markdown and metadata; chunk text, index, section link and token estimate. `parent_section_id` must be null because the pack names no parent, and each section's `document_id` must be the single document. Excluded, because the database or the import transaction creates them and the pack does not define them: document `id`, `created_at`, `updated_at` and `published_date`; section `id`, `build_id`, `created_at`, `updated_at` and `search_tsv`; chunk `id`, `build_id`, `created_at`, `search_tsv` and `metadata`. The build records the prior edition as `2026 (34771e4a6102b996fc0a9cfc5d3663e06d32cd62395af7d00702a42e0b6eb100)`. The rollback guard checks the same columns against the fixed pack, including the document metadata this script writes.

Set `DATABASE_URL` to the remote production database. Do not point it at localhost.

```
node scripts/replace-standing-orders-corpus.mjs --rehearse tests/fixtures/so-pack.json backups/so-cutover-rehearse.json
node scripts/replace-standing-orders-corpus.mjs --cutover tests/fixtures/so-pack.json backups/so-cutover.json
node scripts/replace-standing-orders-corpus.mjs --check tests/fixtures/so-pack.json
```

`--check` is read-only. It does not lock the tables for writing. It confirms the live Standing Orders rows match the candidate file, Speakers' Rulings are unchanged, and the legacy query log is empty.

To roll back, rehearse and cut over the old pack. The guard flips: the live corpus must then be the fixed pack, and the candidate checksum must be `34771e4a6102b996fc0a9cfc5d3663e06d32cd62395af7d00702a42e0b6eb100`. This restores pack text through the same transaction. It does not replay the backup's original row IDs. Restoring those exact rows, or any other prior state, still needs a separately reviewed reverse transaction. Never restore raw query logs, old privacy code, or the whole database.

```
git show c4d61f441d18543de2f49a2b50997228608db12e:tests/fixtures/so-pack.json > backups/so-pack-34771e4a.json
node scripts/replace-standing-orders-corpus.mjs --rehearse backups/so-pack-34771e4a.json backups/so-rollback-rehearse.json
node scripts/replace-standing-orders-corpus.mjs --cutover backups/so-pack-34771e4a.json backups/so-rollback.json
node scripts/replace-standing-orders-corpus.mjs --check backups/so-pack-34771e4a.json
```

5. Verify actual production direct search, citation links, Sources page and synthetic AI questions. Source and database acceptance are distinct. Preserve the backup.

The previous chapter-only write importer is retired and metadata seeding skips Standing Orders to prevent a second active edition. Its parser remains available for offline historical comparison. This replacement workflow targets the existing database, not fresh-install bootstrap. Future editions need fresh source reconciliation, updated provenance and an explicit baseline review; do not blindly change the edition label or reuse this 2026 approval. Session-specific orders and later changes need separate currency assurance.
