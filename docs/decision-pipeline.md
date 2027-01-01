# Decision pipeline

An alternative way of answering a question, behind one switch. It is off by default.

## Switch

`OPEN_ORDER_DECISION_PIPELINE` turns it on only when set to exactly `1`. Any other value leaves `/api/ai/answer` unchanged. The code is in `lib/v13/` and is loaded only when the switch is on. The pipeline answers only in tester mode (`OPEN_ORDER_INFERENCE_MODE=zero-billed-test`) with the bundled corpus on (`OPEN_ORDER_BUNDLED_CORPUS=1`). Otherwise it withholds.

When the switch is `1` at build time, `npm run build` fails unless the bundled corpus is on, `OPEN_ORDER_V13_DESCRIPTIONS_FILE` is unset (a file outside the repository is not carried into the deployment), the engine fits under `ROUTE_DECISION_CEILING`, and the prepared snapshot passes the checks the route makes before its first question, including the unit lists below (`startupCheck` in `lib/v13/service.ts`). Provider, key, tester-mode and admission settings are not checked at build. It prints one line, `decision_pipeline_build_check` and a fixed code: `ok`, `bundled_corpus_off`, `external_descriptions_set`, `bundled_corpus_not_prepared`, `corpus_unavailable`, `data_invalid`, `not_configured` or `check_failed`. With the switch off the build is unchanged. If the switch is turned on without a rebuild, this check has not run. The route then makes the same checks on the first question and withholds every question when they fail or the bundled corpus is off.

## Steps

1. **Candidates.** `lib/v13/candidates.ts` ranks corpus units for the question and returns at most 40. A corpus filter sent with the question is ignored: the list is drawn from both corpora and the response reports no corpus. Corpus units are read at runtime from the bundled snapshot. The index is built once per process. It ranks on unit text, headings, paths, order, metadata and the descriptions below. An incomplete index (a skipped unit, a unit without a description, a description without a unit, or missing order or metadata) withholds. So does any corpus whose digest differs from `corpusSha256` in `data/v13/expected.json`. The digest covers each unit's label, heading, path, order, text and the metadata the ranker reads. A mismatch is remembered for ten minutes. After a corpus change, rebuild the descriptions, review the unit lists and update the pins.

   Each candidate carries an exact substring of its unit. A unit of up to 1,350 characters is shown whole. In a longer one a window of at most 1,350 characters is chosen first. Once the list is final, after excluded units are left out, that window is widened: a unit of up to 2,700 characters is shown whole, and in a longer one the window grows to at most 2,700, evenly on both sides, with its new edges moved to a nearby sentence, line or word boundary. At most 13,500 characters are added to one list, spent in rank order. Units and order do not change. The limits are in `lib/v13/candidates.ts`, and `MAX_CANDIDATE_CHARS` in `lib/v13/config.ts` accepts 2,700.
2. **Choice.** A decision model scores the candidates and picks at most one. With `CHOICE_MODE` in `lib/v13/config.ts` set to `"staged"` (the default), the first 8 candidates are scored alone. If the best scores at least 0.97 and leads the second by at least 0.1 (the backend's staged policy), it is taken, and its relation is asked among the best three of those 8. Otherwise those scores are dropped and the whole list is scored exactly as with `"full"`: the same request, the same order of ties and the same relation request. A list of 8 or fewer goes straight to that full choice. A first stage that fails, times out, is not admitted or returns a malformed reply withholds as any failed choice does, without trying the full list. With `"full"`, all candidates are scored in one request. Scores decide only the pick and which candidates the relation request shows. After the choice they are carried for the record and do not change the answer. The choice and relation requests carry each candidate's text uncut. The calibration's `max_chars` of 1,350 applies only to a candidate supplied without text from its unit. Drafting and checking work from the unit itself, not from this text.
3. **Draft.** `gemini-3.5-flash-lite` drafts plain sentences tied to parts of the chosen unit, through the existing `generateJson`.
4. **Check.** The decision model checks each sentence against the unit and checks that the answer responds to the question. At most one redraft follows. With `REDRAFT_MODE` set to `"v13"` (the default), the redraft rebuilds the whole answer from the source, and the rebuilt answer is checked again before it is served. The answer is withheld if the answering sentence fails or comes back unchanged, or if a limit is lost or left unplaced. `"current"` repairs only the refused sentences.

Engine switches and limits are in `lib/v13/config/`. The drafting engine is plain JavaScript in `lib/v13/engine/`, called through `lib/v13/pipeline.ts`.

## Unit lists

`data/v13/unit-rules.json` holds two lists of labels, the expected number of entries for a unit that is cut, and the `corpusSha256` they belong to. A different pin, or a label the corpus lacks, is invalid data. Both lists apply in `runPipeline`, `prepareCorpus` and `findCandidates` by default. An offline caller replaying older recordings can pass `REPLAY_WITHOUT_RULES` from `lib/v13/unit-rules.ts`; the route cannot. That option also keeps the unwidened text and the earlier limit of 1,350 characters. Search is not affected.

**Excluded units** stay in the index and in both rankings that are fused, so other scores and ranks do not move. They are left out when the list is taken, and the next units fill it, so a list still holds 40. The pipeline drops them from any list it is given and never serves one. The route checks again before serving.

**Quote-only units** are served only word for word. When one is chosen, in any mode, the pipeline stops the engine and takes over (`lib/v13/quote-only.ts`):

- A unit of up to 2,000 characters is quoted whole, with no draft call. That is every listed unit except SO 3.
- A longer unit is cut in code into whole entries: for SO 3 each definition with its subparagraphs and each later subclause. One call through the draft path (`answer.generate`) picks at most three entry ids, and is told to pick none when the question asks for the whole list or needs more than three. Code copies those entries in source order, with the lead-in once ahead of the entries it governs. SO 3's later subclauses have no lead-in. No pick withholds as `empty_draft`, too many as `bad_too_many_sentences`, an unknown or repeated id or an unreadable reply as `bad_malformed`, and a unit that cannot be cut cleanly, or into a number of entries other than `entryCounts` in the list file, as `fragment`.
- The pick must be an object holding only `entries`. `generateJson` takes the first JSON object out of a reply before that, so text around the object, an array of one object, the first of two objects and a repeated key can get through. This is accepted: only valid entry ids can result, so no generated text is served.
- The passage must pass the usual responsiveness check at its usual threshold. There is no claim check, redraft or last resort.
- The served text is the passage in quotation marks followed by the usual citation. Its style is `quote`. Each run of whitespace becomes one space. Between two shown entries, a gap is marked " … ", and adjacent entries are joined with ". " when the earlier one does not end in ".", "!" or "?", otherwise with one space. One space follows the lead-in and nothing is added at the end. No words are added.

Before serving, the pipeline and then the route each require that the text is exactly an allowed passage of that unit. The route accepts `quote` only for these units and nothing else for them. The citation check and the outside-authority check apply. The quote check cannot follow joined entries, so on this path exact equality stands in for it (`quoteCheckWithhold`, which refuses any unit not on the list). The route's backstops apply unchanged. `servedModel` is null when no draft call was made.

## Decision backend

Every decision goes through one `decide(input, questions, tag)` function. A backend bundles that function with its model id and the thresholds and staged policy calibrated for that model. `lib/v13/backend.ts` is the one place that selects it. The current backend is `gemini-decision-2`, in `lib/v13/backends/gemini/`. Another model needs its own client and its own calibration; the engine and pipeline stay as they are.

Every threshold fitted to a model lives with its backend. `lib/v13/config/variant.json` only names the ones the engine needs, and a backend that does not supply them does not open. `openBackend` admits each decision before the backend sees it.

## Admission

Decisions have a counter of their own, `open-order:test-decision-admissions`, in the Redis store the tester counter uses and with the same credentials. Drafts keep the existing counter. The decision counter holds only times, counts and token estimates. Its limits are in `DECISION_ADMISSION` in `lib/v13/admission.ts`: 45,000 estimated tokens and 60 requests in 60 seconds, and 6,000 requests in 24 hours.

The charge is the request's token estimate times the backend's `admissionScale` (0.9 for the current backend, 1 for a backend that gives none). The limits for one request and one question use the unscaled estimate.

Before the first decision of a question, one atomic step records the choice request and room for three follow-up checks of 3,200 charged tokens together. In staged choice that first request is the first stage. When the full list is then needed, that request is admitted on its own under the same wait budget, and the room for follow-up checks is kept for the decisions after it, still counted from the first admission. If that room has already been drawn on, as by a retried first stage, or has lapsed, what is left is dropped and the full request is admitted as a first one is, in one atomic step with fresh room for three follow-up checks. A refusal withholds as a refused first decision does. Later decisions draw on the held room while it lasts and for up to 60 seconds. After that each attempt is admitted on its own. Any admission, the first included, may wait for room in the minute window, up to 10 seconds over the whole question and inside its deadline. When room will not free in that time, it is refused at once. Unused room is not given back. Every attempt, retries included, is admitted in `openBackend`. A missing store, a store error or an exhausted window admits nothing.

## Descriptions

`data/v13/descriptions.json` holds a short description and sample questions for each unit, written by a model from the corpus text. It is checked against the hash in `data/v13/expected.json`. `OPEN_ORDER_V13_DESCRIPTIONS_FILE` can name a local copy elsewhere; the same hash applies.

## Failure

The pipeline fails closed. It never falls back to the earlier pipeline and never serves an unchecked draft.

- An answer is served only for the unit the choice step returned, only when every sentence in it was accepted by a check against that unit, and only when the latest responsiveness check on exactly that text passed. A rebuild may keep earlier verdicts for unchanged sentences. Quotations of quote-only units follow the rules above instead.
- A decision or draft that fails with HTTP 500, 502, 503 or 504 is retried once (`lib/v13/retry.ts`). The retry is admitted like any attempt and starts only inside the limits for the question. A timeout, a network error, a 429, a billing signal, a safety or blocking code, any 4xx and a malformed reply are never retried. Codes are read inside the error object, from a top-level `code` and from an `error` given as a string; safety wording in message text is not read. Only the route turns this retry on; a caller of `runPipeline` that retries by itself leaves it off.
- A failed, malformed, timed-out or rate-limited decision, a missing provider key, missing corpus or invalid data all withhold, using the existing notices.
- Calls, tokens and time per question are bounded in `ROUTE_LIMITS`. `ROUTE_DECISION_CEILING` is a fixed ceiling that an engine manifest cannot raise. When staged choice falls back to the full list, that question alone may make one more decision request (`FALLBACK_DECISIONS`), so that the steps after the choice keep the room they have in full choice. The token and time limits are the same on both paths. The route's deadline applies to decisions too.
- The answer must end with the chosen unit's citation. It is withheld when it cites an authority that is not held, revoked, superseded or of another edition, unless the unit makes that reference itself, and when it quotes text the unit does not contain (`answerChecks` in `lib/v13/serve-checks.ts`). The route's existing backstops on served text still apply.
- The close-to-source last resort in `lib/v13/engine/close.mjs` is never used by the route.

## Diagnostics

`trace.decisionPipeline` carries counts and fixed codes only (`mode`, `stoppedEarly` and `scored` show how the choice ran), and shows `withheld` when a backstop stops a served answer. A reason code from an engine manifest appears only once it has been reviewed and listed in `REVIEWED_ENGINE_REASONS` in `lib/v13/diagnostics.ts`. The response names the route `decision_pipeline` and lists decision attempts in `stageModels` as `decision`. `servedModel` and `mixedModels` describe drafting only. Nothing about a question, answer or prompt is logged or stored.
