# Decision pipeline

An alternative way of answering a question, behind one switch. It is off by default.

## Switch

`OPEN_ORDER_DECISION_PIPELINE` turns it on only when set to exactly `1`. Any other value leaves `/api/ai/answer` unchanged. The code is in `lib/v13/` and is loaded only when the switch is on. The decision client opens only in tester mode (`OPEN_ORDER_INFERENCE_MODE=zero-billed-test`), where every decision is admitted against the shared tester quota. Outside that mode the pipeline withholds.

## Steps

1. **Candidates.** `lib/v13/candidates.ts` ranks corpus units for the question and returns at most 40. Corpus units are read at runtime from the database, or from the bundled snapshot when that is selected. The index is built once per process. It ranks on unit text, headings, paths, order, metadata and the descriptions below. An incomplete index (a skipped unit, a unit without a description, a description without a unit, or missing order or metadata) withholds. So does any corpus whose digest differs from `corpusSha256` in `data/v13/expected.json`. The digest covers each unit's label, heading, path, order, text and the metadata the ranker reads. A mismatch is remembered for ten minutes. After a corpus change, rebuild the descriptions and update both pins.
2. **Choice.** A decision model scores the candidates and picks at most one. With `CHOICE_MODE` in `lib/v13/config.ts` set to `"full"` (the default), all of them are scored in one request. With `"staged"`, the first 8 are scored and the rest only when no candidate is clearly ahead.
3. **Draft.** `gemini-3.5-flash-lite` drafts plain sentences tied to parts of the chosen unit, through the existing `generateJson`.
4. **Check.** The decision model checks each sentence against the unit and checks that the answer responds to the question. At most one redraft follows. With `REDRAFT_MODE` set to `"v13"` (the default), the redraft rebuilds the whole answer from the source, and the rebuilt answer is checked again before it is served. The answer is withheld if the answering sentence fails or comes back unchanged, or if a limit is lost or left unplaced. `"current"` repairs only the refused sentences.

Engine switches and limits are in `lib/v13/config/`. The drafting engine is plain JavaScript in `lib/v13/engine/`, called through `lib/v13/pipeline.ts`.

## Decision backend

Every decision goes through one `decide(input, questions, tag)` function. A backend bundles that function with its model id and the thresholds and staged policy calibrated for that model. `lib/v13/backend.ts` is the one place that selects it. The current backend is `gemini-decision-2`, in `lib/v13/backends/gemini/`. Another model needs its own client and its own calibration; the engine and pipeline stay as they are.

Every threshold fitted to a model lives with its backend. `lib/v13/config/variant.json` only names the ones the engine needs, and a backend that does not supply them does not open. `openBackend` admits each decision before the backend sees it.

## Descriptions

`data/v13/descriptions.json` holds a short description and sample questions for each unit, written by a model from the corpus text. It is checked against the hash in `data/v13/expected.json`. `OPEN_ORDER_V13_DESCRIPTIONS_FILE` can name a local copy elsewhere; the same hash applies.

## Failure

The pipeline fails closed. It never falls back to the earlier pipeline and never serves an unchecked draft.

- An answer is served only for the unit the choice step returned, only when every sentence in it was accepted by a check against that unit, and only when the latest responsiveness check on exactly that text passed. A rebuild may keep earlier verdicts for unchanged sentences.
- A failed, malformed, timed-out or rate-limited decision, a missing provider key, missing corpus or invalid data all withhold, using the existing notices.
- Calls, tokens and time per question are bounded in `ROUTE_LIMITS`. `ROUTE_DECISION_CEILING` is a fixed ceiling that an engine manifest cannot raise. The route's deadline and tester admission apply to decisions too.
- The answer must end with the chosen unit's citation. The route's existing backstops on served text still apply.
- The close-to-source last resort in `lib/v13/engine/close.mjs` is never used by the route.

## Diagnostics

`trace.decisionPipeline` carries counts and fixed codes only. Nothing about a question, answer or prompt is logged or stored.
