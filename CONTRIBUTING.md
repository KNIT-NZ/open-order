# Contributing to Open Order

Contributions are welcome through [issues](https://github.com/KNIT-NZ/open-order/issues) and pull requests. For substantial changes, discuss the purpose, scope and design before implementation. Keep changes focused and explain their expected effect.

## Development

Use Node.js 24 and npm. Continuous integration installs Node.js 24 (`.github/workflows/ci.yml`). That is the supported version for development and tests. `package.json` does not set `engines`, so `npm ci` will not refuse an older Node.js.

Install locked dependencies with `npm ci`. Copy [`.env.example`](.env.example) to `.env.local` when you need a database or the assistant. The example file lists the variables the app reads, which model id `GEMINI_MODEL` may use, and which provider overrides are disabled. Use local or synthetic data and appropriate test credentials; do not use production credentials, live databases or real user queries in tests or submissions. Never commit environment files, tokens, private logs or other secrets.

Offline checks do not need a database or an API key:

```bash
./node_modules/.bin/next typegen
npm run typecheck
npm run lint
npm test
```

`npm run typecheck` is `tsc --noEmit` only. Continuous integration runs `./node_modules/.bin/next typegen` before `tsc --noEmit`, because `tsconfig.json` includes the generated files under `.next/types` and `.next/dev/types`. Run `next typegen` yourself before `npm run typecheck` so the local check matches CI. Use the binaries in `node_modules/.bin`.

`poppler-utils` is a development and test dependency. It is not an npm package. It provides `pdftotext`. Continuous integration installs it before `npm test`. `tests/sr-pack.test.ts` runs `pdftotext -layout` when it can download the Speakers' Rulings PDF. The download test is opt-in and runs only when `OO_NETWORK_TESTS=1`. `CI=true` alone does not run it. If the test runs and `pdftotext` is missing, it skips on a local machine and fails when `CI=true`. If `pdftotext` runs, the extracted text must match the SHA-256 recorded for poppler 24.02.0 or poppler 25.03.0. Any other poppler version fails with `pdftotext sha256 ... is not a recorded pin`.

A local database is not loaded with Standing Orders by `npm run db:seed-documents` or `npm run db:ingest-standing-orders-html`. The scripts, the order, and the reason a fresh database is refused are in [Standing Orders edition replacement](docs/standing-orders-edition-migration.md#fresh-local-database). The authority model (status labels, and when an answer is withheld) is in [architecture](docs/architecture.md).

Before submitting a pull request, run the applicable checks defined in `.github/workflows/ci.yml`. Explain what was tested, what was not tested and any remaining limitations. Include appropriate regression coverage or reproducible evidence for behavioural changes. Keep dependency and lockfile changes intentional.

## README text is pinned

`tests/readme-visible-text.test.ts` hashes all of `README.md` with SHA-256 and compares the digest to a fixed value. Any change to `README.md`, including a setup note or a typo, fails `npm test`. The test file does not document a command that refreshes that digest.

Leave `README.md` unchanged unless you intend to change that pin. A deliberate update is a change to `README.md` and, in the same commit, a change to the expected digest in `tests/readme-visible-text.test.ts`, plus a check that the other assertions in that test still match the file: it starts with the title heading, it contains the status paragraph, it has no marker comments, it points at `data/NOTICE.md`, and it does not contain `Standing Orders (2023)`. Compute the new digest from the file you are committing. Do not put contributor setup that can live in this file, or under `docs/`, into `README.md`.

## Rights and attribution

Only submit material you have the right to contribute. Original software contributions are governed by the [Apache License 2.0](LICENSE), including its contribution terms, unless explicitly agreed otherwise. See [LICENSE-SCOPE.md](LICENSE-SCOPE.md) for separately governed material. Preserve required third-party notices and attribution. Do not submit protected content, personal data or culturally significant material without appropriate permissions. Disclose relevant provenance and licence obligations, including for tool-assisted contributions; contributors remain responsible for reviewing their submissions.

Be constructive and respectful. Use [SECURITY.md](SECURITY.md) for sensitive vulnerability reports.

## Procedural accuracy

Changes to retrieval, source classification, citation handling, generation or fallback behaviour should include reproducible evaluation evidence. Identify the source edition and authority for any procedural claim. Distinguish source text from interpretation, inference and generated output. Preserve appropriate abstention when evidence is insufficient. Do not imply that the tool has official parliamentary authority or endorsement.

## Automated regression and release assurance

Major new functionality must be accompanied by automated tests exercising the actual implementation. Behavioural fixes should include regression tests where practical. Run the documented test command and CI checks before merging; explain any coverage gaps. Do not use production databases, live model credentials or real user queries in automated tests.

Before a major production release, run the automated test suite and static security analysis on the exact release candidate, address warnings and confirm that medium or higher severity exploitable findings are resolved in a timely way. Review dependency advisories and credential exposure reports. Record the release identifier and human-readable notes in [CHANGELOG.md](CHANGELOG.md). Do not treat a successful scan as proof of security.
