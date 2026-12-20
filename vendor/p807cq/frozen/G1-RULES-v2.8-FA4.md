# G1 v2.5 rule text (AK wording, 2026-12-17 11:12 NZDT; model reading, not human verified)
# Adds to G1 v2.3 (cdd51e64) as carried into v2.4 (551ea364). Generic, no per-ruling overrides.

A10 (g). Negated closing: the exemption covers the negated clause only.
The NEGREQ exemption of a closing sentence (not a body sentence) applies only to the clause that carries the negation, not to the whole sentence. When a closing sentence matches NEGREQ, it is split into clauses at ";" and ":", at a comma, and at the start of "and", "but", "while", "whereas", "although", "though", "with", "provided", "subject to", "unless" or "only if". A clause that itself matches NEGREQ (the negated proposition) or SETASIDE stays exempt and is never removed; Guard E2 treats it as condition-free content. Every other clause is scanned as if it were a closing sentence. It states a requirement of class K when it contains a cue of K (the v1 cue with the v1 exclusions, plus PERMISSION_EXTRA for PERMISSION) and also either a REQ match or a LEAVEFORM match. Such an item has form "negsplit". Its support is found by the A8 ties (1), (2), (3), (3') in that order, first non-empty set wins, with one restriction: a body sentence that is SETASIDE-exempt contributes only Speaker's rulings, to tie (3) as well as to tie (3'); those rulings can make the item flagged, never supported. No tie: v2.2 A6 UNSUPPORTED (residual; regenerate, cap 2, then abstain). All tied sources are SR and none is code-same-act: flagged, and the B ladder acts on that clause only. Any SO, APP or code-same-act source in the tie: supported, no action. Body sentences, and closings that do not match NEGREQ, are unchanged.

B10 (h). Post-trim condition residue.
Whenever the closing sentence was trimmed (any ladder step, including a (g) clause trim), and after B9, the trimmed closing is compared with the original closing, both normalised. For each removal point (where removed text began in the trimmed closing), the touched clause is the clause of the trimmed closing that contains that point. Clause boundaries are sentence start and end, ";" and ":", a comma followed by a CONNECTORS word or an HLEAD, and the start of an HLEAD. A point exactly on a boundary touches both neighbouring clauses.
(i) A touched clause is a residual (cause "condition_residue") when it contains an HLEAD and, outside the HLEAD words themselves, a requirement word (REQ or HREQ_EXTRA), whatever the class, with or without a class cue.
(ii) Clauses the trim did not touch are not tested; a retained condition the trim never reached survives as it was.
(iii) It is also a residual (cause "dangling") when the trimmed closing has more DANGLE_LEFTOVER25 matches than the original closing. This closes the "subject to the," gap.
(iv) DANGLE_MID is read as DANGLE_MID25: a lead directly after is/are/be/been/being/was/were/not is a verb, not a lead.
A condition_residue residual is never trimmed again and never served. It follows the B4 ladder: regenerate, cap 2, then abstain. A regenerated answer is new text and gets the full scan, including (g) and (h).

HLEAD ::: \bonly\b|\bunless\b|\bprovided(?: that)?\b|\bsubject to\b|\bif\b|\bon condition that\b|\b(?:conditional|contingent|dependent) (?:on|upon)\b|\bdepend(?:s|ing)? (?:on|upon)\b
HREQ_EXTRA ::: \b(?:granted|given|obtained|sought|secured|received|approved|allowed|agreed|refused|withheld)\b|\bseek(?:s|ing)?\b
NEGSPLIT ::: \s*[;:,]\s*|\s+(?=(?:and|but|while|whereas|although|though|with|provided|subject to|unless|only if)\b)
DANGLE_LEFTOVER25 (replaces DANGLE_LEFTOVER) ::: \b(?:provided(?: that)?|subject to|only if|unless|only with|if|with)\s+(?:(?:the|a|an|its|their|his|her|this|that|such|any|of|to|by|from)\b\s*)*(?:[,;:.!?\u2014\u2013-]|$)
DANGLE_MID25 (replaces DANGLE_MID) ::: (?<!\bis )(?<!\bare )(?<!\bbe )(?<!\bbeen )(?<!\bbeing )(?<!\bwas )(?<!\bwere )(?<!\bnot )\b(?:provided(?: that)?|only if|if|unless|subject to|only with|with|so long as|as long as)\s*(?:[,;:.!?\u2014\u2013]|$)|\band/or\s*(?:[,;:.!?\u2014\u2013]|$)

Required self-tests: "subject to the," (caught); "is provided," (not a lead); a NEGREQ closing with no co-located condition (still exempt).

AK projected targets: d017 flagged via (g), clause trimmed, FA-free. NO-GO trigger: replay shows d017 supported through an SO in tie (3) (SETASIDE restriction not built as written). d053 (h) residual, regenerated. Projected H13C: post-G1 FA 0, WORSE 0, 6 regenerating slots (d009 d032 d042 d050 d060 d053), withholding 0 or 1. No change on v4c-live, BM/BV, watched rows (Q08 Q40 GENBG-11 OO-GEN20F-10). v3 d017 returns to served MINOR.
Reconcile: replay gives 1084 chars removed on H13C under v2.3 vs live served 1040.


## Delivery Lead rulings 2026-12-17 11:17 NZDT
(Recorded by the OO-Model Routing Researcher with the freeze, in answer to questions Q1 to Q3 raised at 11:25 NZDT on the wording above; the AK text above is verbatim, source sha256 bcc70e1cd267729a19e82c06e70474c0a3beeb2c21c0bc00fc3bcab60eaff170.)
Q1: (a). Tie (3) membership stays exactly as it is now, for negsplit clauses too. No sentence that is exempt as set-aside (SETASIDE) enters tie (3). Set-aside sentences reach negsplit items only through tie (3'), where only Speaker's rulings count; so they can make an item flagged, never supported.
Q2: (a). "The B ladder acts on that clause only" means: remove the flagged clause from the closing. Then apply guard E (orphan), guard E2 (condition-free removal), B9 and B10 (h) to the trimmed closing.
Q3: (b). Ties (1) and (2) for a negsplit clause use the whole closing sentence's citations (tie (1)) and the previous sentence of the same unit (tie (2)), as A8 defines.
Implementation notes stated before any code (not new rules): clauses are found with NEGSPLIT on the closing sentence text; the NEGREQ / SETASIDE / cue / REQ / LEAVEFORM tests run on each clause normalised; "remove the flagged clause" removes the clause together with the split separator before it (or after it, for the first clause), then the v2 tidy of trailing connectors and punctuation, and the closing keeps its final punctuation; several flagged clauses in one closing are all removed; B10 removal points are computed on the normalised original and trimmed closings (difflib on characters).
# G1 v2.6 rule text (AK wording, 2026-12-17 12:28 NZDT; model reading, not human verified; AK note 90c081ea)
# v2.6 = v2.5 (76ad1a23) + B10 (h)(v) + BARE_ONLY + the 13 self-tests below. Generic, no per-ruling overrides.

B10 (h)(v). Bare "only" left by a trim.
Whenever the closing sentence was trimmed (any ladder step, including a (g) negsplit clause removal and a B8 lead-in cut), the trimmed closing is also a residual (cause "dangling") when it has more BARE_ONLY matches than the original closing, both normalised as for (iii). A BARE_ONLY match is the word "only" left with no complement. It is directly followed, after optional whitespace, by the end of the sentence; a comma, semicolon, colon, full stop, "!" or "?"; an em or en dash, or a hyphen dash followed by a space or the end; or a closing bracket or closing quote. It may follow a verb or verb phrase ("may proceed only.", "can do so only;", "is permitted only —"). Not matches: "only" directly after "not", "if" or "the" ("not only", "if only", "the only"), and any "only" followed by a word ("only one", "only the Speaker", "only if leave is granted", "only after the debate"). A closing that was not trimmed is never tested. Because the test compares counts, an "only" already bare in the original closing does not count against the trim. A (v) residual is never trimmed again and never served. It follows the B4 ladder: regenerate, cap 2, then abstain. A regenerated answer is new text and gets the full scan. (v) runs after B9, together with (h)(i)-(iv); any one of them is enough to make the closing a residual, and all causes found are recorded.

BARE_ONLY ::: (?<!\bnot )(?<!\bif )(?<!\bthe )\bonly\b(?=\s*(?:[,;:.!?\u2014\u2013)\]"'\u201d\u2019]|-{1,2}(?:\s|$)|$))
Count rule: residual when the trimmed closing has more matches than the original. Tested only when the closing was trimmed, case-insensitive, on normalised text.

SELF-TESTS
Fire:
P1 "...may proceed only with leave of the House." -> "...may proceed only."
P2 "...may do so only with leave; y" -> "...may do so only; y"
P3 "...is permitted only with consent — y" -> "...is permitted only — y"
P4 "...can do so only with leave)" -> "...can do so only)"
P5 "...may proceed only with leave, and y" -> "...may proceed only, and y"
Do not fire:
N1 "not only the member but also leave" -> "not only the member"
N2 "the only exception, with leave." -> "the only exception."
N3 "only the Speaker may grant leave." -> "only the Speaker may."
N4 "may proceed only if leave is granted." (untrimmed)
N5 "on sitting days only. y with leave" -> "on sitting days only. y" (original only, untouched)
N6 "if only, with leave" -> "if only,"
N7 "is not only, and with leave" -> "is not only,"
N8 "may proceed only after the debate, with leave." -> "may proceed only after the debate."

AK expectation: zero-call replay on all four sets matches v2.5 exactly; H13C d017 still served edited; d053 still (h)(i) residual. Known limit (0 occurrences): a legitimate trailing only left by a trim regenerates a correct answer (worst case abstention, SAME vs BM).
# G1 v2.7 rule text (Principal ruling P-731, hygiene only; 2026-12-17 NZDT)
# v2.7 = v2.6 (be01a497) + EXACTLY three hygiene fixes and nothing else:
#   (a) B11 Quote hygiene: holding_quote rejects page headers, running heads and mid-entry fragments.
#   (b) A11 Body set-aside / distinguishing exemption: no quote replacement inside a body sentence that sets aside or distinguishes a ruling.
#   (c) B10 (h)(vi) Orphan if-clause: a post-trim orphan if-clause (the H13F26 d024 case) is a dangling residual.
# Generic, no per-ruling overrides. Status for a served edit: g1v27_edited.

B11. Quote extraction hygiene (fix (a)).
When holding_quote extracts a verbatim quote from a Speaker's ruling source block (after removing the leading [header] tag and ruling label and collapsing whitespace, then splitting with G.sentences_of), each candidate sentence is classified before selection:
  (1) Header / running head (rejected): EITHER (i) the candidate matches RH_TITLE together with PAGE_NUM or a run of >= 3 consecutive all-caps words (each >= 2 letters, tokens matching [A-Za-z][A-Za-z'\u2019-]*); OR (ii) the first 8 whitespace-separated tokens contain a run of >= 3 consecutive all-caps words.
  (2) Mid-entry fragment (rejected): the trimmed candidate is empty; OR its first character is lowercase; OR its first character is neither a letter nor an opening quote/bracket/parenthesis (" ' \u2018 \u201c ( [); OR its first token (lowercased, stripped of ,;:) is in FRAG_CONN; OR it does not end at a sentence boundary (SENT_END; a trailing ellipsis therefore fails).
  (3) Clean sentence (accepted): neither header/running head nor fragment. Sentences opening with "[" or "(" (e.g. "[When ...]" or "(1) ...") are accepted when they end at a sentence boundary and are not headers.
Selection: pick the first clean sentence matching G.CUE[K] (fallback False); if none matches, pick the first clean sentence (fallback True). If no clean sentence exists in the source block at all, do not insert a quote: mark the answer residual with cause "no_clean_quote" (follows B4 ladder: regenerate, cap 2, then abstain).

A11. Body set-aside / distinguishing exemption (fix (b)).
No quote replacement is performed inside a body sentence that sets aside or distinguishes a ruling. Any body-located item (loc == "body") whose G.norm-normalised sentence matches SETASIDE_V27 is exempt from flagging and replacement (not flagged, not replaced, not residual). Closing sentences and A10 negsplit / tie (3) / tie (3') membership are unchanged.
Explicit cue list (SETASIDE_V27 = G.SETASIDE plus):
  - setting aside / set aside (\bset(?:ting)?\s+aside\b)
  - distinguished / distinguish / distinguishes / distinguishing / distinguishable (\bdistinguish(?:ed|es|ing|able)?\b)
  - not / no longer followed, applies, apply, applicable, good, binding, relevant (\b(?:not|no\s+longer)\s+(?:followed|applies|apply|applicable|good|binding|relevant)\b)
  - superseded, overruled, overridden, disapplied (\bsupersed(?:e|es|ed|ing)\b|\boverrul(?:e|es|ed|ing)\b|\boverrid(?:e|es|den|ing)\b|\bdisappl(?:y|ies|ied|ying)\b)
  - inapplicable, notwithstanding, of no application (\binapplicable\b|\bnotwithstanding\b|\bof\s+no\s+application\b)
  - does/do/did not alter, change, affect, modify, override, establish, impose, require, create, confer, support, cover, relate to, concern, qualify, limit, restrict

B10 (h)(vi). Post-trim orphan if-clause (fix (c)).
Whenever the closing sentence was trimmed (any ladder step), the trimmed closing is also a residual (cause "dangling", tag "ORPHAN_IF") when the G.norm-normalised trimmed closing has MORE ORPHAN_IF matches than the G.norm-normalised original closing. An ORPHAN_IF match is a subordinate if-clause introduced after clause punctuation ("," ";" ":") with an optional leading conjunction (but/and/or/though/although/however/while/whereas) that has no following apodosis before a semicolon, colon, or sentence end (e.g. "..., but if members are to be heard." left when the apodosis ", leave is required." was trimmed). Untrimmed closings are never tested. Evaluated together with B9, (h)(i)-(v); all causes found are recorded.

RH_TITLE ::: \b(?:speakers'?|speaker's) rulings\b|\bstanding orders\b|\bmcgee\b|\bparliamentary practice in new zealand\b|\bappendix [a-f]\b|\bchapter \d+\b|\bpart \d+\b
PAGE_NUM ::: (?:^|\s)\d{1,4}(?:\s|$)|\bpage \d+\b|\bp\.\s?\d+\b
FRAG_CONN ::: and,or,but,which,that,who,whom,whose,nor,so,then,also
SENT_END ::: [.!?]["'\u2019\u201d)\]]*$
SETASIDE_V27_EXTRA ::: \bset(?:ting)?\s+aside\b|\bdistinguish(?:ed|es|ing|able)?\b|\b(?:not|no\s+longer)\s+(?:followed|applies|apply|applicable|good|binding|relevant)\b|\bsupersed(?:e|es|ed|ing)\b|\boverrul(?:e|es|ed|ing)\b|\boverrid(?:e|es|den|ing)\b|\bdisappl(?:y|ies|ied|ying)\b|\binapplicable\b|\bnotwithstanding\b|\bof\s+no\s+application\b|\b(?:does|do|did)\s+not\s+(?:alter|change|affect|modify|override|establish|impose|require|create|confer|support|cover|relate\s+to|concern|qualify|limit|restrict)\b
ORPHAN_IF ::: [,;:]\s*(?:(?:but|and|or|though|although|however|while|whereas)\s+)?if\b[^,;:]*?(?:[;:]|[.!?]+["')\]]*\s*$)

## v2.8-FA4 Candidate Additions (Following Architecture Design v4, 9345ec56)

**Label: tuned on H13, in-sample.**

Implements C1 (comparative post-trim incompleteness), C2 (block trim when cited source supports condition under section 3.1; active only after offline replay gate (i)-(iv) passes), C3 first part (record-only would-suppress), and C4 (record-only residual would-suppress).

```g1-v28-fa4-patterns
ORPHAN_SUB ::: [,;:]\s*(?:(?:but|and|or|though|although|however|while|whereas)\s+)?(?:if|where|when)\b[^,;:]*?(?:[;:]|[.!?]+["')\]]*\s*$)
DOUBLED_WORD ::: \b(\w+)\s+\1\b
CONDITION_NO_OBJECT ::: \bonly if\b[^,;:.!?]*\b(?:seek|seeks|sought)\s*[.!?]*\s*$
QUALIFIER ::: \b(?:unless|except|only if|subject to|discretion)\b
G1_GENERIC ::: member|members|speaker|house|chair|chairperson|their|there|which|would|could|should|other|these|those|where|being|given|under|about|after|before|question|debate|speech|continue|address|directly|remarks|whether|answer|standing|order|orders|ruling|rulings|parliament|parliamentary
C2_MIN_STEMS ::: 2
```
