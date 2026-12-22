# Differential Corpus Runner Bundle

Deterministic, offline differential corpus suite comparing a base worktree against a head worktree across all 11 public and synthetic parliamentary-procedure corpora.

## Corpora Included (11)
1. `ow2` — Standing Orders grant/ban/exception restatements (reads `data/sources/standing-orders-2026-old-pack-sections.json`)
2. `matrix` — 32 route-level prohibition scenarios
3. `g4` — 36 route-level exception/actor scenarios
4. `blind` — 15 Standing Orders blind-check set (reads `data/sources/standing-orders-2026-old-pack-sections.json`)
5. `unit` — 155 direct polarity and label-boundary cases
6. `grid` — 500 seeded route-level scenarios (default `SEED=2026`, configurable `--grid-n`)
7. `so-pack` — 561 Standing Orders pack sections (reads `tests/fixtures/so-pack.json`)
8. `targeted-so` — 5 targeted Standing Orders 55, 116, and 118 cases (reads `tests/fixtures/so-pack.json`)
9. `corpus-matrix-v1.2` — 1,033 joined matrix cases (reads `tests/fixtures/corpus-matrix-v1.2.json` + `tests/fixtures/so-pack.json`)
10. `grid484` — 484 (22x22) direct polarity grid cases
11. `grid8000` — 8,000 seeded direct polarity grid cases (default `SEED=2026`)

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
- **Exit 1 (HARD FAIL):** any corpus has one or more `withhold -> serve` (`w->s > 0`) flips relative to base, the total case count is 0, or any corpus yields 0 cases. A missing answer-route `done` event throws and fails the run.
- **Exit 0 (PASS):** every corpus has at least one case and `w->s === 0`. `serve -> withhold` (`s->w`) flips are reported in the summary and TSV artifact for review without failing the exit code.
- **Zero network / zero model calls:** `network-guard.ts` replaces `globalThis.fetch` and Node `http`/`https` request functions so any outbound attempt throws `NETWORK_FORBIDDEN_IN_DIFFERENTIAL_CI`. All route scenarios use in-memory stubs.
