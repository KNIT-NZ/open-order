# G1-RULES-v2.3: v2.2 plus tie-only support for a closing requirement (the AK's narrower rule). CANDIDATE, not adopted until the DL says so.

Label: tuned on H13. Dec 2026, NZDT. Requested by the OO-Delivery Lead after the AK's NO-GO on v2.2 (AK P-729: one blocker). v2.2 (G1-RULES-v2.2.md sha256 1a05639f513df439ed5fd4a43d746d687bbc0a0ff684222b91acb6c6cc273e60, frozen 2026-12-17 09:14:34 NZDT) is NOT edited. An earlier v2.3 text (a textual test of cited SO and APP sources, frozen 09:29:49 NZDT, sha256 66e7d286658fdfb6a422f8bbc71a054336c9ba1c07c18018dfbdec2e98c84968) was superseded by this rule before anything was staged or launched; it is kept in retired-g1v2/ as v23a-* and is not used.
Order of work for this file (DL instruction): this text was written as a DRAFT, validated offline BEFORE freezing on the 44-row BM and BV records, the v4c-live H13 set and the v3 H13 set, and frozen only if the draft was clean; the frozen file is then re-validated and the results must match. The freeze file records the draft's validation figures' shas.
Change log (AK P-730 via the DL): this DRAFT2 adds tie (3') to A8 and changes nothing else in the draft with sha256 4b9d1747928647f0650b48893d9aba50ad46b6f4c0b62fc37f9e18944b1b0387 (G1-RULES-v2.3-DRAFT.md, left untouched). Before writing (3') I had seen the validation figures of that draft, by draw and row id, and the kinds and labels of the sources behind its new unsupported flags; no sentence text.
Honesty note: before writing this I had seen the v2.2 validation figures and booleans about one draw (which tie level supported a closing requirement, and the kinds of the sources); no sentence text was printed or read by me. There are NO per-ruling, per-row or per-draw overrides below: the rule refers to tie levels only.

## A. Detection
A0. Detection is G1-RULES-v2.2 section A EXACTLY (v1 through v2.1, A5 PERMISSION wording, A6 unsupported closing requirement, A7 report), with the single change A8 below.
A8. A CLOSING REQUIREMENT IS SUPPORTED ONLY THROUGH A CITATION TIE. For a closing sentence the supporting set C of a requirement of class K is found by these ties, in this order, and by no other:
  (1) a citation in the same sentence (v1 level 1: the sources the closing sentence cites that carry the cue of K);
  (2) the v1 level-2 tie (the sources cited by the previous sentence of the same unit that carry the cue of K);
  (3) inheritance from a body sentence that states the same requirement type (v2 level 4: the sources cited by body sentences that state a requirement of class K).
  (3') inheritance from a body sentence that uses a cue of K in its own words, whether or not it states a requirement (NEGREQ sentences excluded): the sources that sentence cites whose own source text carries the cue of K (as in tie (1)). From a body sentence that is SETASIDE-exempt, only Speaker's rulings are taken (they can make the requirement flagged, never supported); a Standing Order or APP cited only in a SETASIDE-exempt sentence does not support a closing requirement.
  Ties are tried in the order (1), (2), (3), (3'); the first that yields a non-empty C is used (tie (3') only when (1), (2) and (3) yield none).
  v1 level 3 (any source cited anywhere in the answer that carries the cue of K) is REMOVED for closing sentences. A cue word in a source that is cited only elsewhere in the answer no longer counts as support.
  If no tie yields C, the closing requirement is an UNSUPPORTED flag (v2.2 A6: residual, never trimmed, regenerate cap 2, then abstain). Body sentences are unchanged (they never had level 3). The flag rule is unchanged: every source in C an SR and none code-same-act means flagged; any SO, APP or code-same-act source in C means supported.

## B. Action
B1 to B7 and B2' exactly as G1-RULES-v2.2 section B (statuses clean, g1v23_edited, abstained, closed_no_answer; a guard refusal ends the ladder; never a caveat). The residual re-scan uses detection A including A8.

## C. Reporting
C1 to C6 as in G1-RULES-v2.2. Also C7: against v2.2 and per set: draws that are clean under v2.2 and gain a flag or a regeneration under v2.3 (ids), the status of named draws, characters removed against v2.2, regeneration and abstain counts by cause.

## D. Pattern block (the v2.2 patterns, repeated so that g1_v23.py reads one frozen file; they must equal the v2.2 block)
```g1v23-patterns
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
