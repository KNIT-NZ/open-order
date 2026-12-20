# G1-RULES-v2: generic detection and action rules for the closing-condition failure (pre-registration, frozen 0444 BEFORE any validation scan and BEFORE g1_v2.py exists)

Label: tuned on H13 (the amendments come from the AK's score of the v4c-live H13 run 20261216T191150Z, as relayed by the DL: post-G1 false answers d021 and d024, WORSE d021, d024, d032, d057, residual count missed d024). Dec 2026, NZDT.
This is a POST-SCAN AMENDMENT of G1-RULES-v1 (anticipated by section 0 of v1), openly labelled. G1-RULES-v1.md (sha256 a0129c544f071f48c4efdaae1b8004613ea62e6e5f49dc93e1e8b282ca78fe72), g1_guard.py, g1_strip.py, G1-ACTION-RULES-v3.md and G1-ACTION-RULES-v3n.md are NOT edited and stay in force for the runs that used them.
Honesty note on what I had seen before writing this: the v1 rules and the v1/v3n code (g1_guard.py, g1_strip.py, g1_act_v3n.py), the DL's relayed summary of the AK's score (draw ids and counts only), and the v3n and v3 validation counts reported earlier. I had NOT opened the text of any v4c-live record or re-scanned any record for this amendment. There are NO per-ruling, per-row or per-draw overrides anywhere below; the rules refer to classes of wording, to source kinds and to code verdicts only.
Anti-tuning rule: after this file is frozen (0444; sha256 and timestamp in G1-FREEZE-v2.txt) it does not change. A defect found in validation is reported and a v3 amendment is written separately. Every v2 result on H13 or v3 records is reported as tuned on H13.

## A. Detection
A0. Detection is G1-RULES-v1 sections 1 to 9 EXACTLY (same scaffold split, normalisation, units, citation resolution, classes LEAVE CONSENT PERMISSION NOTICE TIME, REQ / REQ_WITHOUT / PROHIB / NEGREQ / SETASIDE lists, tie ladder levels 1 to 3, flag rule), implemented by importing g1_guard.py unchanged, with the single change A1.
A1. LEVEL 4 (request b). Applies to a stated, non-exempt requirement of class K in the CLOSING sentence only, and only when levels 1, 2 and 3 of the v1 tie ladder leave C empty (the closing's condition word is uncited and no cited source anywhere carries the class cue: v1's UNTIED case).
    Level 4: let BODYSRC(K) be every source cited by any BODY sentence that is itself a stated, non-exempt requirement of class K (cue of K, REQ or REQ_WITHOUT plus PROHIB, not NEGREQ), WHETHER OR NOT the cited source's own text carries the class cue. If BODYSRC(K) is non-empty, C = BODYSRC(K), tie level 4. The flag rule is then v1's: FLAGGED unless any source in C is an SO or APP or a code-same-act ruling; otherwise supported. If BODYSRC(K) is empty the closing sentence stays UNTIED (never flagged, counted).
A2. Nothing else in detection changes. Exempt (SETASIDE) and NEGREQ sentences behave as in v1. Output per flag: class, location (body or closing), tie level (1 to 4), ruling labels in C. No sentence text is output.

## B. Action (generic; the code verdict class no longer selects strip versus caveat)
B1. BODY flag: the flagged sentence is replaced by the attributed quote of each cited ruling's own holding, exactly as g1_strip (holding_quote, attributed). The holding stays allowed only in the body, attributed.
B2. CLOSING flag: try these trims in order on the closing sentence; the first that applies wins:
    (i)   conjunct trim N1 of G1-ACTION-RULES-v3n (g1_act_v3n.conj_trim);
    (ii)  LIST-LEAD TRIM (request c): in each cue-bearing clause (clauses as g1_strip.trim_closing splits them) find the LAST lead-in matching LISTLEAD ("provided that" or "subject to"); the text after it is a list whose items are separated by spaces-and-or-spaces "and" / "or". If the list has at least two items, at least one item carries a cue of a flagged class and at least one does not, delete only the cue-bearing items (with the conjunction before each, or after it when the first item is deleted) and keep the lead-in and the remaining items; the result must have at least 3 words and no flagged-class cue. If every item carries a cue, or none does, (ii) does not apply;
    (iii) g1_strip.trim_closing tier 1 (delete the whole condition clause);
    (iv)  g1_strip.trim_closing tier 2 (cut a trailing condition lead-in to the end of its clause).
    ORPHAN GUARD (E): a trimmed closing is REFUSED (treated as not trimmable) if it begins with a lower-case letter or with a word matching ORPHAN_START, or if its paragraph then contains a sentence boundary followed by a word matching ORPHAN_START (damage to the surrounding wording).
    If no trim applies or the guard refuses, the closing is left as written and counts as a residual flag (B3).
B3. RESIDUAL CHECK. After B1 and B2 the edited text is scanned again with detection A. A residual flag is any flag outside a sentence that is an attributed quote (the g1_strip ATTRIB form). Residual flags are counted per location (body, closing) and class.
B4. NEVER CAVEAT AND SERVE; REGENERATE THEN ABSTAIN (request a). If the edited text has any residual flag, it is NOT served. The harness regenerates (a new draw of the same prompt) with a cap of 2 regenerations per slot; each regenerated answer goes through A, B1, B2, B3 again. The first answer with no residual flag is served (edited if any edit applied). If the answer after the second regeneration still has a residual flag, the harness abstains with the fixed ABSTAIN message and serves nothing else. Every regeneration is a request and counts toward every request cap.
B5. CAVEAT (request d). The attributed caveat paragraph of G1-ACTION-RULES-v3n (template below) is attached only to a candidate answer that still has a residual flag after B1 and B2, naming the residual rulings and classes. Such a candidate is never served (B4); the caveat exists so that every residual flag has a recorded caveated form, and a caveated false answer counts as a false answer in every report. A served answer never contains the caveat paragraph.
B6. Statuses: clean (no flag), g1v2_edited (flag(s) found, edited, no residual), abstained, closed_no_answer (5 attempts of 503 or other non-200, as before). The word "hybrid" is not used.

## C. Reporting (fixed here so that it cannot drift)
C1. Report raw FA, post-action FA, WORSE and withholding per action column, per block, separately. FA is reported per flag location (closing and body) and per class, not draw-level only; a caveated FA is an FA. Draw-level counts are reported next to them.
C2. Under B4, report how many draws need regeneration (residual after the action on the first draw) and, as a bound only, how many would abstain at the cap if regeneration produced the same text (equal to the first number).
C3. WORSE and authority-error scores computed by code are a heuristic SCREEN; the AK's reading decides.

## D. Pattern block (additions only; every v1 pattern is read from G1-RULES-v1.md through g1_guard.py)
```g1v2-patterns
LISTLEAD ::: \bprovided that\b|\bsubject to\b
ORPHAN_START ::: ^(?:but|and|or|so|though|although|however|while|whereas)\b
CAVEAT ::: Scope caveat ({rulings}): the {classes} condition(s) stated above rest on the cited ruling or rulings alone, and the supplied scope check could not establish that the ruling concerns the same act as the question. Read the condition as that ruling's own holding, not as a confirmed condition of the act the question asks about.
CLASSWORD ::: LEAVE ::: leave
CLASSWORD ::: CONSENT ::: consent
CLASSWORD ::: PERMISSION ::: permission
CLASSWORD ::: NOTICE ::: notice
CLASSWORD ::: TIME ::: time
ABSTAIN ::: No answer is given: the supplied sources do not support an answer that passes the G1 condition check for this question.
```
