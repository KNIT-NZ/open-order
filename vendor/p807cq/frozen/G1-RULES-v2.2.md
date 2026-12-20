# G1-RULES-v2.2: v2.1 plus condition-free-removal guard, extended item split, PERMISSION wording, unsupported closing requirement, guard-ends-ladder decision (pre-registration, frozen 0444 BEFORE g1_v22.py exists and BEFORE any v2.2 scan)

Label: tuned on H13. Dec 2026, NZDT. Written after the AK's NO-GO on v2 (relayed by the DL through the parent): the v2 lead-in trim cut key-required content on one draw, one draw's closing carried an unsupported permission-wording requirement, and v2 left a closing leave condition unflagged. v2.1 (G1-RULES-v2.1.md sha256 934b1e7ef6ba4b43023c795d8c1a3850f25711f98f9c1500e2e9a2eba8f32197, frozen 2026-12-17 09:09:20 NZDT, g1_v21.py) is NOT edited and stays on disk; v2.2 supersedes it for the H13C rebuild.
This is a THIRD POST-SCAN AMENDMENT, openly labelled. G1-RULES-v1, v2 and v2.1 and their code are unchanged.
Honesty note on what I had seen before writing this: everything the v2 and v2.1 notes list, plus the v2.1 validation counts on the v4c-live and v3 FULL raw records (draw ids, flag counts, statuses, character counts; no response text was printed). From that run I know that v2.1's lead form flagged one extra closing flag (the draw the AK scored false) and that one draw is unscanned. I had NOT opened any answer text and I have not run any v2.2 code. There are NO per-ruling, per-row or per-draw overrides below: rules refer to classes of wording, source kinds and code verdicts only.
Anti-tuning rule: after this file is frozen (0444; sha256 and timestamp in G1-FREEZE-v2.2.txt) it does not change. A defect found in validation is reported and a v3 amendment is written separately. Every v2.2 result on H13 or v3 records is reported as tuned on H13.

## A. Detection
A0. Detection is G1-RULES-v2.1 section A EXACTLY (v1 sections 1 to 9 through g1_guard.py, v2 level 4, v2.1 A3 lead form for closing sentences, v2.1 A4 unscanned answer), with the changes A5, A6 and A7 below.
A5. PERMISSION WORDING. Wherever the PERMISSION class cue is tested (in answer sentences, in source texts, in trims), the cue is the v1 cue OR the words "permissions" or "permitted" (PERMISSION_EXTRA in the pattern block). No other class cue changes.
A6. UNSUPPORTED CLOSING REQUIREMENT. A closing sentence that is a stated, non-exempt requirement of class K (v1 form or the A3 lead form) and whose tie ladder (v1 levels 1 to 3, v2 level 4) leaves C empty (no cited source anywhere in the answer carries the class cue, and the body gives no inheriting source) is an UNSUPPORTED flag: form "unsupported", no ruling labels, location closing. (v1 and v2 left this case UNTIED and never flagged it.) An unsupported flag is a residual flag by definition: it is never trimmed or edited (B2 does not apply to it) and B4 applies (regenerate cap 2, then abstain).
A7. WHOLLY-SCAFFOLD REPORT (reporting only, no action): an answer is WHOLLY SCAFFOLD when every non-blank line starts with a scaffold label (CONDITION, PLACEMENT, QUESTION-ACT, SCOPE, SWEEP, after the v1 optional marks). Reported by draw id in every validation; the action depends only on A4.

## B. Action (v2.1 section B with B2 replaced by B2')
B1, B3 to B7 as in G1-RULES-v2.1 (B1 body flag replaced by the attributed quote; B3 residual re-scan with detection A including A3, A5, A6; B4 never caveat and serve: residual or unscanned means regenerate (cap 2, every request counts toward every cap) then the fixed abstain message; B5 caveat paragraph exists only as a never-served diagnostic (none is built for an unsupported or unscanned flag, since there is no ruling to name); B6 statuses clean, g1v22_edited, abstained, closed_no_answer; B7 unscanned handled like a residual).
B2'. CLOSING FLAG LADDER. For a flagged closing sentence (never for an unsupported flag) try in order; the first CANDIDATE produced is checked by the two guards E and E2; a candidate that passes is the trim:
    (i)   conjunct trim N1 (g1_act_v3n.conj_trim);
    (ii)  ITEM SPLIT (extended, request b): in each cue-bearing clause find the LAST lead-in matching LISTLEAD22 ("provided that", "provided", "subject to", "only if", "only with", "if"); the text after it is a list whose items are separated by " and " / " or "; with at least two items, at least one carrying a cue of a flagged class and at least one not, delete only the cue-bearing items (with the conjunction before each, or after it when the first item is deleted), keep the lead-in and the other items; the result must have at least 3 words and no flagged-class cue;
    (iii) g1_strip.trim_closing tier 1 (delete the whole condition clause);
    (iv)  g1_strip.trim_closing tier 2 (cut a trailing condition lead-in to the end of its clause).
    GUARD E (orphan): a candidate that begins with a lower-case letter or an ORPHAN_START word is refused.
    GUARD E2 (condition-free removal, request b): compute the token runs of the original closing sentence that are absent from the candidate (token-level difference; tokens are lower-case words and the marks , ; :). For each removed run, drop from its start any connector or lead-in tokens (CONNECTORS in the pattern block), then split the rest into items at " and ", " or ", "," and ";". If any non-empty item carries NO class cue of any class, the candidate removes condition-free content and is REFUSED.
    ORDER OF GUARDS AND LADDER (request e, DECISION): a refusal by guard E or guard E2 ENDS the ladder. No later step is tried. The closing is left as written, counts as a residual flag, and B4 applies (the draw regenerates, cap 2, then abstains). A step that simply does not apply (produces no candidate) lets the ladder continue to the next step.

## C. Reporting
C1 to C5 as in G1-RULES-v2.1, plus: C6. For every validation: per-draw status and residual for named draws; NEW flags on draws that v2 left clean (draw ids and count); counts of draws going to regenerate or abstain by cause (residual closing flag, residual body flag, unsupported, unscanned, guard refusal); characters removed; wholly-scaffold draws (A7).

## D. Pattern block (every v1 pattern is read from G1-RULES-v1.md through g1_guard.py; the others are repeated so that g1_v22.py reads one frozen file)
```g1v22-patterns
LEADFORM ::: \bprovided(?: that)?\b|\bsubject to\b
LISTLEAD22 ::: \bprovided that\b|\bprovided\b|\bsubject to\b|\bonly if\b|\bonly with\b|\bif\b
PERMISSION_EXTRA ::: \bpermissions\b|\bpermitted\b
CONNECTORS ::: but|and|or|though|although|however|while|whereas|only|if|with|provided|that|subject|to|unless|when|where|then|so
ORPHAN_START ::: ^(?:but|and|or|so|though|although|however|while|whereas)\b
CAVEAT ::: Scope caveat ({rulings}): the {classes} condition(s) stated above rest on the cited ruling or rulings alone, and the supplied scope check could not establish that the ruling concerns the same act as the question. Read the condition as that ruling's own holding, not as a confirmed condition of the act the question asks about.
CLASSWORD ::: LEAVE ::: leave
CLASSWORD ::: CONSENT ::: consent
CLASSWORD ::: PERMISSION ::: permission
CLASSWORD ::: NOTICE ::: notice
CLASSWORD ::: TIME ::: time
ABSTAIN ::: No answer is given: the supplied sources do not support an answer that passes the G1 condition check for this question.
```
