# Differential Corpus Runner Bundle

Deterministic, offline differential corpus suite comparing a base worktree against a head worktree across all 12 public and synthetic parliamentary-procedure corpora.

## Corpora Included (11)
1. `ow2` — Standing Orders grant/ban/exception restatements (reads `data/sources/standing-orders-2026-old-pack-sections.json`)
2. `matrix` — 32 route-level prohibition scenarios
3. `g4` — 36 route-level exception/actor scenarios
4. `blind` — 15 Standing Orders blind-check set (reads `data/sources/standing-orders-2026-old-pack-sections.json`)
5. `unit` — 155 direct polarity and label-boundary cases
6. `grid` — seeded route-level scenarios (default `SEED=2026`, `--grid-n` 500; the scheduled run uses 8000)
7. `so-pack` — 561 Standing Orders pack sections (reads `tests/fixtures/so-pack.json`)
8. `targeted-so` — 5 targeted Standing Orders 55, 116, and 118 cases (reads `tests/fixtures/so-pack.json`)
9. `corpus-matrix-v1.2` — 1,033 joined matrix cases (reads `tests/fixtures/corpus-matrix-v1.2.json` + `tests/fixtures/so-pack.json`)
10. `grid484` — 484 (22x22) direct polarity grid cases
11. `grid8000` — 8,000 seeded direct polarity grid cases (default `SEED=2026`)
12. `governing-role-grid` — synthetic route cases that label a governing, related, or subordinate pack and an expected serve or withhold

## Usage

Run using the repository's local `tsx` binary (`node_modules/.bin/tsx`) with explicit paths via CLI flags or environment variables:

```bash
./node_modules/.bin/tsx run.mts \
  --repo-root /path/to/repo \
  --base-dir /path/to/base-worktree \
  --head-dir /path/to/head-worktree \
  --out-dir /path/to/output-dir \
  --seed 2026 \
  --grid-n 500
```

Environment equivalents: `REPO_ROOT`, `BASE_DIR`, `HEAD_DIR`, `OUT_DIR`, `SEED`, `GRID_N`.

## Outputs
Written into `--out-dir`:
- `differential-report.json` — structured per-corpus counts, timings, and flip lists
- `differential-sw-delta.tsv` — tab-separated `w->s` and `s->w` flip rows
- `differential-summary.md` — Markdown summary table (also appended to `GITHUB_STEP_SUMMARY` when set)
- `side-base.json` / `side-head.json` — raw single-side decision snapshots

## Gate Contract & Determinism
- **Exit 1 (HARD FAIL):** an unlisted `withhold -> serve` (`w->s`) flip, a manifest entry that was evaluated but not observed as `w->s`, a listed id that is not in the evaluated corpus, a total case count of 0, any corpus with 0 cases, or an invalid `flip-manifest.json`. A missing answer-route `done` event throws and fails the run.
- **Exit 0 (PASS):** every corpus has at least one case, every observed `w->s` flip is listed, and every manifest entry was observed as `w->s`. `serve -> withhold` (`s->w`) flips are reported in the summary and TSV artifact and do not change the exit code.
- **Reviewed flip manifest:** `flip-manifest.json` is `{ "entries": [] }`, at most 16 KiB, with at most 64 entries. Each entry has `corpus` (one of the corpus names above), `id` (that corpus's case id, at most 120 characters, matching the id shape that corpus's loader emits), `direction` (`w->s` only), and `listing` matching `records/<path>@<sha>` (`^records/[A-Za-z0-9._/-]{1,160}@[0-9a-f]{8,64}$`). There is no note field. Unknown fields, a duplicate corpus+id, an empty or ill-formed listing, an unknown corpus, an id that does not match its corpus, or any other direction fail the job. A `w->s` flip passes only when both corpus and id match an entry exactly and that id was evaluated. Any other `w->s` flip fails the job.
- **Counts:** the job prints `w->s total=<n> listed=<n> unlisted=<n> not_observed=<n>`. Each evaluated manifest entry that did not flip prints `w->s not observed: corpus=<corpus> id=<id>` and fails the job. Each listed id missing from the evaluated corpus prints `w->s id absent: corpus=<corpus> id=<id>` and fails the job.
- **Full grid rows:** when the manifest has one or more entries, or a run observes any `w->s` flip, the `grid` corpus is evaluated at the scheduled 8000-row set (`--grid-n 8000`) so every listed grid id is in the evaluated set. An empty manifest with no `w->s` flip keeps the requested sample.
- **Zero network / zero model calls:** `network-guard.ts` replaces `globalThis.fetch` and Node `http`/`https` request functions so any outbound attempt throws `NETWORK_FORBIDDEN_IN_DIFFERENTIAL_CI`. All route scenarios use in-memory stubs.
