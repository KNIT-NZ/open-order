# Standing Orders coverage note (26 November 2026)

This note records a coverage gap in the Standing Orders edition indexed on that date. It is not an instruction to hold the 2026 edition back. The indexed edition is now Standing Orders 2026, reconciled against the official volume, with appendices stored as their own citable sections. See [edition replacement](standing-orders-edition-migration.md).

On 26 November 2026 the indexed Standing Orders document was the 2023 edition: 428 sections and 458 chunks, and no section lacked a chunk. No appendix-labelled sections were present. Standing Order 8 referred to Appendix D, but that reference was not the appendix text. A direct POST search for Appendix D returned six numbered Standing Orders and no appendix section. Search vectors were populated for all 428 sections and 458 chunks. The gap was in what the chapter importer stored. That importer followed numbered chapter URLs and required a numbered chapter heading, so appendix pages were not ingested.

The 2026 replacement stores appendices as independently citable units, with source locations, operative text (including tables where they matter), search vectors, and chunks. The chapter-only importer is retired. Do not patch leftover rows from the 2023 edition in place. Edition changes go through the replacement script.

That release also recorded source-admission and repair-refusal diagnostics on the in-session snapshot only. It did not add telemetry or change the database. After a missing primary authority, recovery is one fresh review of the eligible sources, not a reversal of a rejection that already failed. Claim checks still have to pass before an answer is shown.
