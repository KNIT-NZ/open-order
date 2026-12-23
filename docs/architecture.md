# Open Order architecture

Open Order is one Next.js application. The App Router serves the pages. Route handlers serve search and the assistant. PostgreSQL is the system of record. Ingestion and edition replacement are scripts, not request handlers.

Corpus reads stay on that database unless `OPEN_ORDER_BUNDLED_CORPUS` is `1`. The switch is off by default, and preview deployments follow it: when it is on they read the bundled snapshot, and when it is off they read the shared database. See [Bundled corpus snapshot](bundled-corpus.md).

A document is one indexed work, such as Standing Orders 2026 or Speakers' Rulings 2023. A section is one citable unit of that work. A chunk is a search fragment derived from a section. Search uses chunks. Citations point at sections.

How a question becomes an answer, and when that answer is withheld, is the authority model below. Corpus loading is separate: see [Standing Orders edition replacement](standing-orders-edition-migration.md).

## What the two corpora are

Standing Orders 2026 are the House rules the assistant treats as the governing text. Speakers' Rulings 2023 are indexed so a question about how the Chair applied a rule can find the ruling. The status line says that those rulings run to the end of the 53rd Parliament, predate the current Standing Orders, may have been superseded, and are not themselves an authoritative source. Retrieving a ruling does not turn it into a Standing Order.

## Authority before assertion

The assistant does not state a rule and then look for a source that might support it. Selection finishes before any answer line is shown.

1. The question is turned into a few searches. If the planner's reply cannot be read, a fixed plan is used.
2. PostgreSQL full-text search returns candidate sections from the Standing Orders and the rulings.
3. A selection step keeps a small set of authorities that govern the asked act, actor, forum, and stage. A candidate it cannot confirm is dropped. A heading that only shares a topic is not enough. A provision that is not in the selected set is unavailable, including when a selected source merely mentions it.
4. The model drafts only from that set. Each substantive line carries a citation. The draft may not invent a power, turn a prohibition into a permission, or drop a condition the cited text attaches to the claim.
5. Each line is checked against the text of the authority it cites. A line is kept only when that text supports the proposition as written, including a qualification that would make a broader sentence false. Unsupported lines are removed. If what remains does not pass, the answer is withheld.

Silence in the selected set is not evidence for the outcome the question prefers, and it is not evidence for the opposite outcome.

## Status labels

Each answer shows a status line: which Standing Orders edition was used, the date its sources were loaded, and one status word. The words and their explanations are in `lib/open-order/status-line.ts`.

- **supported.** Every substantive line passed the check against the selected sources. The explanation says so, and says that this is not a ruling.
- **partial.** Some lines were removed, rewritten, or not fully checked. The reader is told to read the cited sources. When part of the question was not answered, that notice is shown with this status.
- **not verified.** The check did not run, did not finish, or did not pass. Listed sources are starting points only. If the edition cannot be verified, or the stored corpus does not match the reviewed pack, the status line says the edition is not verified and does not present the corpus as checked.

An authority the selector did not confirm is marked unconfirmed. The mark means it has not been confirmed to apply to the question.

## Why an answer is withheld

The answer card shows the body and its citations only when the route did not abstain and the answer state is not "not answered" (`lib/open-order/answer-gate.ts`). Every other terminal result is withheld. A withheld card keeps a short notice and drops the answer body and the citation list (`lib/open-order/withheld-payload.ts`).

The route withholds, rather than filling the gap, when for example:

- no admitted authority governs the question
- a drafted line is not supported by the text it cites
- a line states a conditional item as though the condition were absent
- the check does not complete, or the provider does not complete a check
- the draft would state the contents of a provision that was not selected

A result that is not a served answer can still say there is no checked answer and point at sources as starting points. That list is not an answer. When the card itself is withheld, it does not show those sources either.

## Where to read the implementation

- Search: `app/api/search/route.ts` and `lib/procedural-search.ts`. The HTTP shape is in [external interfaces](interfaces.md).
- Answer route: `lib/open-order/answer-route.ts`
- Serve or withhold: `lib/open-order/answer-gate.ts` and `lib/open-order/withheld-payload.ts`
- Status wording: `lib/open-order/status-line.ts`
- Model routing: `lib/ai/routes.ts` and `lib/ai/gemini.ts`
- Schema: `infra/sql/`
