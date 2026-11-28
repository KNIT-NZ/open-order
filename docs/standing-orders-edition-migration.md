# Edition replacement — Standing Orders 2026

The indexed 2026 candidate is reconciled against Parliament's official Word volume and all eight chapter and six appendix pages. The edition manifest pins the candidate payload and original source checksums. The full reviewed candidate is a separately retained public-source artifact, not an unreviewed runtime download. The database `documents.source_checksum` identifies the exact imported candidate payload; its metadata carries the Word and HTML manifest checksums. The effective date is not asserted to be the publication date.

## Workflow

1. Acquire official sources and compare against the authoritative volume, including numbered clauses, revoked orders, table relationships and source anchors. Retain the exact capture and candidate artifacts. Never import competing versions or silently fill missing text.
2. Review the edition-sensitive citation grammar and source references. The legacy numeric neighbour search remains integer-only: a suffixed order must not be mistaken for its base number. SO 121 still denotes Personal reflections. The app supports existing and new labels before database cutover. Appendix table row labels are internal locators, not official clause numbers.
3. Publish and verify the source compatibility release and exact hosted CI/security results before any database write. The Sources page reads the database's active edition. The fixed pack `34b592454f44b03c69159aff140868c6c3c8b0b05faa91266676c21333533a80` is labelled `2026 (reconciled source checksum recorded)`. The live old pack `34771e4a6102b996fc0a9cfc5d3663e06d32cd62395af7d00702a42e0b6eb100` is labelled `2026 (source checksum recorded)` and is not described as reconciled.
4. Run `scripts/replace-standing-orders-corpus.mjs` directly. It creates the backup directory, locks `documents`, `sections`, `chunks`, and `builds` with `SHARE ROW EXCLUSIVE` for the transaction (readers are not blocked; other writers wait, and `lock_timeout` is 3 seconds), verifies the live corpus, saves a complete local backup, inserts the candidate, checks exact row roundtrips, vectors, known witnesses, Speakers' Rulings and zero legacy logs, and commits only if every check passes. A rehearsal of this corpus is typically a few seconds and cannot exceed the 60 second statement timeout. The backup contains public parliamentary material only. Keep it under `backups/`, which is gitignored. Do not upload it unless specifically necessary. No schema changes. The writer refuses to overwrite a backup file, so rehearse and cutover use different paths. `--cutover` refuses unless `backups/rehearse-receipt.json` records `REHEARSAL_ROLLED_BACK` for the same candidate checksum. `--allow-unrehearsed` skips that interlock.

The forward start state is exactly one `standing-orders-2026` document whose stored checksum is the old pack (561 sections, 620 chunks, and every section's text, heading and path, plus every chunk's text, order and section link, matches the pack pinned at `c4d61f441d18543de2f49a2b50997228608db12e`). The build records that prior edition as `2026 (34771e4a6102b996fc0a9cfc5d3663e06d32cd62395af7d00702a42e0b6eb100)`.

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
