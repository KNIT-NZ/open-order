# Multi-section answers

A question such as "how is a Speaker elected" or "how does a member's bill progress" is not answered by the single standing order with the best score. The procedure is a run of orders. This note says how to detect that question, how to gather the run with the selector we already have, what the answer should look like, how the checker treats the list, and what can go wrong. Only detection and gathering are implemented, and only when a caller opts in outside production. The answer route and the UI do not call it.

## 1. Detecting a procedure question

The planner's `kind: "procedure"` is not enough. Many procedure plans are still one rule ("can the Speaker name a member?"). A procedure-run question asks how a process is carried out:

- "how is / how does …" or "what are the steps / process / procedure"
- a bill that "progresses", has "stages", or is a "process" is a staged run rather than one chapter

"May the Speaker refuse a nomination?" stays a single-rule question. Detection is a pattern on the question text. It does not call a model.

## 2. Gathering the run

The selector's pack stays capped at four authorities for an ordinary answer. A procedure run is a separate dossier. It uses the sections the corpus already stores (citation, heading, path, ordinal, body) and the same idea as the selector's neighbour and heading lookup. It adds no index and no dependency.

- **Chapter run.** Score each path group (the heading above the standing-order label) by overlap with the question. Take every standing order in the winning group, in ordinal order. The order whose heading matches the question best is the anchor. Orders after that anchor are sequels, not extra copies of the same step. "How is a Speaker elected?" wins the group ELECTION OF SPEAKER. SO 16–22 are the steps and SO 22 is the anchor. SO 23–26 stay in the dossier as what follows the election.
- **Staged run.** A member's bill is not one path group. Gather the orders whose heading or path names a member's bill (SO 277–278 and SO 285–289), then the first order of each later legislative stage: first reading, select committee, second reading, committee, and third reading. Keep ordinal order. The cap is 16 orders.
- **One cross-reference hop.** A body that says "Standing Order N" adds that order, marked as a cross-reference, if it is not already in the run and the cap allows it. Do not follow a second hop.
- **Governing rulings.** When a rulings list is supplied, attach a ruling whose heading equals a gathered order's heading. The local standing-orders pack has no rulings text, so this stays empty until a rulings corpus is passed in. It is the same heading match the selector already uses for a sibling ruling.

The gatherer returns nothing unless the caller sets `enabled` and `NODE_ENV` is not `production`.

## 3. Answer shape

Not implemented. The recommended shape is an ordered list. Each step has one sentence, its own citation, and one of the status words the product already uses: supported, partial, or not verified. Sequels and cross-references stay out of the step list unless the question asks what happens next. The bottom line names the run ("The House elects a Speaker under SO 16 to SO 22") only when every step in that span is supported. A missing step makes the bottom line partial, not a single invented order.

## 4. Checker and placeholders

Not implemented. Each step's bracket is checked on its own. A list of citations is not one citation, and a comma inside one bracket is still the grammar's joiner, not a new step. An ungrounded step becomes the existing placeholder `[citation not verified]` and keeps its place in the list. The other steps stay. A placeholder is not trusted as a citation for a neighbouring step.

## 5. Risks

- **Token budget.** A chapter of ten full orders, plus rulings, can exceed the Gemini free-tier context. The cap of 16 is a dossier limit, not a prompt limit. The answer step should send the anchor and the steps, and leave sequel text out unless the question asks for it.
- **Partial runs.** A staged bill can miss a stage that is not in the local pack or that the heading match skipped. The answer must say the run is partial instead of filling the gap.
- **Ruling editions.** Speakers' rulings are the 2023 edition. A ruling attached by heading is not a 2026 standing order, and a 2026 date on a ruling is not current. The checker has to keep that distinction when a step cites both.
