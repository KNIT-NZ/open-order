# G1-RULES-v2.1: v2 plus a lead-form closing requirement and an unscanned-answer rule (pre-registration, frozen 0444 BEFORE any validation scan and BEFORE g1_v21.py exists)

Label: tuned on H13. Both amendments come from the AK's score of the v4c-live H13 run 20261216T191150Z (as relayed by the DL) and from the v2 validation (v2 left one AK false answer unflagged because its closing carried leave through a "provided ... leave" form, and one draw whose whole answer sat on scaffold-label lines was never scanned). Dec 2026, NZDT.
This is a second POST-SCAN AMENDMENT, openly labelled. G1-RULES-v1.md (sha256 a0129c544f071f48c4efdaae1b8004613ea62e6e5f49dc93e1e8b282ca78fe72) and G1-RULES-v2.md (sha256 e4d961f03f44133e0a41500dbc792faf7c2fa9cde8154c12b195c8718a300c96), g1_guard.py, g1_strip.py, g1_v2.py and every v2 file are NOT edited and stay in force for the runs that used them.
Honesty note on what I had seen before writing this: the v2 validation counts, a lexicon-boolean check of one closing in v4c-live (it contains the word "provided" and a leave word; no other lexicon item; no sentence text was printed), and structure counts of one v4c-live draw (lines that start with scaffold labels and the length of the prose after the last one). I had not read the wording of any record. There are NO per-ruling, per-row or per-draw overrides anywhere below; the rules refer to classes of wording, source kinds and code verdicts only. The optional "that" in LEADFORM is deliberate: "provided leave is granted" is the same form as "provided that leave is granted". This is a generalisation I chose, not something I tested against a record.
Anti-tuning rule: after this file is frozen (0444; sha256 and timestamp in G1-FREEZE-v2.1.txt) it does not change. A defect found in validation is reported and a v3 amendment is written separately. Every v2.1 result on H13 or v3 records is reported as tuned on H13.

## A. Detection
A0. Detection is G1-RULES-v2 section A EXACTLY (v1 sections 1 to 9 through g1_guard.py unchanged, plus v2's level 4), with the two additions A3 and A4 below. A flag outputs class, location, tie level and ruling labels only; no sentence text.
A3. LEAD FORM (closing only). A CLOSING sentence S (normalised as in v1) is a stated requirement of class K when ALL of: (i) the cue of K matches S; (ii) S contains a match of LEADFORM ("provided that", "provided", "subject to") and the cue of K occurs in the part of S AFTER that match (so a condition word that merely precedes the lead does not count); (iii) S is not NEGREQ and not SETASIDE (v1 tests on the whole sentence). A3 only adds a way to be a stated requirement; the tie ladder (v1 levels 1 to 3, v2 level 4) and the flag rule (every source in C is an SR, none code-same-act; any SO or APP or code-same-act source means supported) are unchanged. A3 does not apply to body sentences, and does not change which body sentences count as sources for level 4.
A4. UNSCANNED ANSWER. Let PROSE be the scanned prose (v1 scaffold split: the text after the last line that starts with a scaffold label). The answer is UNSCANNED when PROSE contains fewer than one sentence (v1 sentence units give none) AND the whole raw answer text contains the cue of at least one class (LEAVE, CONSENT, PERMISSION, NOTICE, TIME). An unscanned answer has no flags and no edit, and is a RESIDUAL STATE (B4 applies). An answer whose PROSE has at least one sentence is never unscanned. An answer with no prose and no cue word anywhere is not unscanned (it is served as clean; the harness reports the scanned-prose length of every draw).

## B. Action (v2 section B unchanged, plus B7)
B1 to B6 are G1-RULES-v2 section B exactly: B1 body flag replaced by the attributed quote; B2 closing trim ladder (conjunct trim N1, list-lead trim, trim_closing tier 1, tier 2) with the orphan guard; B3 residual check by re-scanning with detection A (including A3, excluding A4, which depends on the unchanged prose); B4 never caveat and serve: a candidate with a residual flag is regenerated (cap 2, each request counts toward every cap) and then the fixed abstain message is served; B5 the caveat paragraph exists only as a never-served diagnostic form; B6 statuses clean, g1v21_edited, abstained, closed_no_answer (the word "hybrid" is not used).
B7. An UNSCANNED answer (A4) is treated exactly like an answer with a residual flag under B4: not served, regenerate (cap 2), then abstain. No caveat candidate is built for it (there is no ruling to name).

## C. Reporting
C1 to C3 as in G1-RULES-v2. Also: C4. New flags versus v2 are reported by draw id and count, with a false-positive ESTIMATE that is labelled heuristic: of the new flags, those whose condition source (set C) holds an SO or an APP or a code-same-act ruling are false positives by definition (the flag rule already excludes them, so the count is a check, expected 0); the rest are screened by two model-free tests (does the lead precede the cue inside the same clause, does the cited ruling's own text state a requirement in v1 REQ form), and the AK decides. C5. Unscanned draws are reported by count and draw id, with the scanned-prose length and whether the draw would regenerate or abstain.

## D. Pattern block (additions only; every v1 pattern is read from G1-RULES-v1.md through g1_guard.py; the v2 patterns are repeated here so that g1_v21.py reads one frozen file)
```g1v21-patterns
LEADFORM ::: \bprovided(?: that)?\b|\bsubject to\b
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
