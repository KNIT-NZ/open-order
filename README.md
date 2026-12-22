# Open Order

[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/17088/badge)](https://www.bestpractices.dev/projects/17088)

Open Order is a procedural navigator for the New Zealand House of Representatives.
You can search the Standing Orders and Speakers’ Rulings directly, or ask a question in plain English and get a short answer that cites the rules it relies on.
It is built for members, their staff and anyone else who needs to find the relevant rule quickly.
The live service is at https://openorder.knit.nz/.

## Status and limits

Independent experimental guidance — AI can be wrong. Verify official sources. Do not submit confidential, privileged or identifying information.
It is not operated or endorsed by Parliament, does not issue official rulings and is not legal advice.
It is not endorsed by the Office of the Clerk, and it is not procedural advice: in the House, the Speaker’s ruling governs.
Answers use Standing Orders 2026 and Speakers’ Rulings 2023 as at the date shown, and do not cover later amendments or sessional orders.

## What it covers

- **Standing Orders 2026**, in force 2 October 2026.
- **Speakers’ Rulings 2023** (rulings to the end of the 53rd Parliament; predates the current Standing Orders; may have been superseded; not itself an authoritative source).

Each answer shows a status line saying which edition it used, the date its sources were loaded, and whether its lines passed Open Order’s checks.
Every substantive line passed Open Order's checks against its selected sources; not a ruling.
If the checks do not pass, Open Order says there is no checked answer and lists the sources to read instead.

## Sources and attribution

Open Order includes and adapts Standing Orders and Speakers’ Rulings material from the Office of the Clerk and Parliamentary Service.
For content covered by Parliament’s reuse licence, credit is due to the Clerk of the House of Representatives and/or the Parliamentary Corporation on behalf of Parliamentary Service under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
Open Order indexes, excerpts and transforms this material; consult [Parliament’s copyright policy](https://www.parliament.nz/Copyright) and the original authorities.

Changes made: the texts are split into citable sections and smaller search chunks, reformatted for display, and stored in a database.
The indexed 2026 edition was reconciled against the official Word volume and includes all six appendices.
Table row labels are Open Order retrieval locators, not official clause numbers.
Rulings are shown as “SR” plus the ruling number, for example SR 48/2.
This repository contains Standing Orders text in `data/sources/` and in test fixtures, under the same attribution.
Full attribution and the list of files covered are in data/NOTICE.md.

Check the [official Standing Orders](https://www3.parliament.nz/en/pb/parliamentary-rules/standing-orders/) and [Speakers’ Rulings](https://www3.parliament.nz/en/pb/parliamentary-rules/speakers-rulings/) before relying on results.
The software licence does not relicense parliamentary material or third-party content.

## How it works (in brief)

1. A question is turned into a few targeted searches (a fixed plan is used if the AI planner’s reply cannot be read).
2. PostgreSQL full-text search finds candidate sections of the Standing Orders and rulings.
3. A selection step picks a small set of authorities that apply to the question, and drops any it cannot confirm.
4. The model drafts an answer from only those authorities, with a citation on each line.
5. Each line is checked against the cited source. Unsupported lines are removed, or the answer is withheld and the sources are listed instead.

More detail: [architecture](docs/architecture.md) and [external interfaces](docs/interfaces.md).

## Run it locally (no paid keys)

Use Node.js 24 (the CI baseline) and npm.

```bash
npm ci
npm test            # regression suite
npm run typecheck
npm run lint
```

Tests use synthetic data, require no database or AI credentials, and do not invoke model providers. The Speakers’ Rulings PDF rebuild in `tests/sr-pack.test.ts` downloads only when `OO_NETWORK_TESTS=1`. `npm test` does not load a network guard. The differential corpus runner does, and that guard rejects outbound calls.

To run the app, create `.env.local` with a separate development database:

```bash
DATABASE_URL=postgres://USER:PASSWORD@localhost:5432/open_order_dev
npm run db:apply    # apply the SQL schema
npm run dev         # then open http://localhost:3000
```

A database on your own machine (localhost) may run without TLS; remote databases require certificate and hostname verification.
Review the SQL and ingestion scripts before running them, then load the corpus with the `db:` scripts in `package.json` (sources are listed in `data/sources/source-manifest.json`).
Search works once the corpus is loaded.
The assistant also needs a Google Gemini API key on the server (`GEMINI_API_KEY` in `.env.local`); the default route uses Gemini’s free tier, so no paid key is required.
Never place keys in public environment variables or commit them.

## Licence

Original software is licensed under the [Apache License, Version 2.0](LICENSE).
See [licensing scope](LICENSE-SCOPE.md) for separate rights and exclusions, including third-party materials, publications, data and branding.

## Contributing

Contributions are welcome through [issues](https://github.com/KNIT-NZ/open-order/issues) and pull requests; see [CONTRIBUTING.md](CONTRIBUTING.md).
Do not imply that the tool has official parliamentary authority or endorsement.

## Security, privacy and corrections

Report vulnerabilities privately through the repository’s [Security tab](https://github.com/KNIT-NZ/open-order/security); see [SECURITY.md](SECURITY.md).
Do not open a public issue containing exploit details, credentials, private queries, personal information or other sensitive material.
For privacy enquiries or private reports of wrong interpretations, missing or stale sources, contact admin@knit.nz.
Open Order is operated by KNIT Aotearoa Charitable Trust, independently of Parliament.
