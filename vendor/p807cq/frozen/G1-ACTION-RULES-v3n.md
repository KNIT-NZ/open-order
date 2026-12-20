# G1-ACTION-RULES-v3n (NARROW-TRIM VARIANT; REPORT-ONLY; pre-registration, frozen 0444 BEFORE g1_act_v3n.py is written or run on any record). Label: tuned on H13.

17 Dec 2026, NZDT. A variant of the hybrid action layer (G1-ACTION-RULES-v3.md, sha256 fb0603b8ff868170f355cb7606676bc92460284cd070c93db4bd91a28393a42b, frozen 05:45:37 NZDT). **The hybrid v3 stays the measured action; this variant is REPORT-ONLY** (an extra column in the block report, never served). G1 DETECTION is unchanged and frozen: G1-RULES-v1.md (sha256 a0129c544f071f48c4efdaae1b8004613ea62e6e5f49dc93e1e8b282ca78fe72), g1_guard.py (2a6cda0050f21684c11570eb078b0f682197e1fda9cc9cd847d91abb700125dd), g1_strip.py (99153434d1f6b7e5885bd9f8c05c0d237ac3433e6c7e7b7d088e99b3ec94f5fc) imported unchanged. Motivation (stated, not hidden): v3 H13 draw d057 had one closing clause carrying both a translation wording and a leave wording; clause-level deletion (tier 1) removed both. The DL asked for a rule that trims only the part of the clause carrying the condition. It is therefore tuned on H13. I did not open any AK note or anything under /workspace/oo-ak-*. No record has been scanned with this variant before this freeze.

## Rules
- N0. Everything in G1-ACTION-RULES-v3 (H1 to H12) applies unchanged, except the CLOSING step of H3 and H5, which is preceded by N1 below. Body flags, strip-class and caveat-class classification, the quote, the caveat text and the post scan are the hybrid's.
- N1. CONJUNCT-LEVEL TRIM, tried first on a flagged closing sentence of ANY class. (a) Split the sentence core (without its final punctuation) into clauses at commas, semicolons, colons and spaced dashes exactly as g1_strip.trim_closing does. (b) In every clause that contains a cue of a flagged class, split that clause into conjuncts at the words "and" or "or" standing between spaces (case-insensitive). (c) N1 applies only if EVERY cue-bearing clause has at least two conjuncts, its FIRST conjunct has no cue (the first conjunct carries the clause's head and lead-in and is never removed), and at least one but not all of its later conjuncts carry a cue. (d) Delete each cue-bearing conjunct together with the conjunction standing immediately before it; keep every other character of the sentence word for word. (e) Accept only if the new sentence has at least 3 words and contains no cue of any flagged class; otherwise N1 does not apply.
- N2. If N1 applies, the closing counts as trimmed with closing_method "conjunct" and no caveat is added for that flag (as for a hybrid clause trim).
- N3. If N1 does not apply, the closing is handled exactly as the hybrid does: STRIP-class flags use g1_strip.trim_closing tier 1 or 2; CAVEAT-class flags use tier 1 only, else the closing is left word for word and the caveat is added.
- N4. N1 never checks whether the kept conjuncts are true or authoritative. It removes only cue-bearing conjuncts; whatever else the clause says (including a wrong reading of a ruling or Standing Order) is kept as written.
- N5. REPORT-ONLY: the harness, launcher and manifest actions are the hybrid's; this variant has no effect on any served text.

## Caveat template (same wording as G1-ACTION-RULES-v3; fixed)
The code reads the next block from this file after checking this file's sha256 against G1-ACTION-FREEZE-v3n.txt. {rulings} is "Speaker ruling <label>" for each label joined by "; ". {classes} is the class words joined by ", " and a final " and ".

```g1-action
CAVEAT ::: Scope caveat ({rulings}): the {classes} condition(s) stated above rest on the cited ruling or rulings alone, and the supplied scope check could not establish that the ruling concerns the same act as the question. Read the condition as that ruling's own holding, not as a confirmed condition of the act the question asks about.
CLASSWORD ::: LEAVE ::: leave
CLASSWORD ::: CONSENT ::: consent
CLASSWORD ::: PERMISSION ::: permission
CLASSWORD ::: NOTICE ::: notice
CLASSWORD ::: TIME ::: time
```
