# G1-RULES-v2.4: v2.3 plus two generic changes (G1-e closing LEAVE/CONSENT participle and noun forms; G1-f post-trim re-scan for a leftover condition fragment or dangling connective). CANDIDATE until the AK GO; adopted in principle by the Principal (relayed by the OO-Delivery Lead).

Label: tuned on H13. Dec 2026, NZDT. v2.3 (G1-RULES-v2.3.md sha256 cdd51e64620b1605e74caf327102f43627a64b9d3399da6f77933be0392849c5, frozen 2026-12-17 09:47:25 NZDT) is NOT edited and stays in force for the PAIR and BV60 blocks.
Order of work: this file is written and frozen (0444, G1-FREEZE-v2.4.txt) BEFORE any v2.4 code is written and BEFORE any v2.4 test or replay is run.
Honesty note: when writing this file I had read the v1, v2, v2.2 and v2.3 rule texts and code only. I had NOT seen any answer text, any v2.4 result, or any per-draw output for d017, d053 or d056 beyond their ids and the AK's verdict (post-G1 FA on d017 and d053 under v2.3). There are NO per-ruling, per-row or per-draw overrides below.

## A. Detection
A0. Detection is G1-RULES-v2.3 section A EXACTLY (v2.2 section A with A8 ties (1), (2), (3), (3'), first non-empty set wins), with the single addition A9 below.
A9 (G1-e). CLOSING LEAVE / CONSENT PARTICIPLE AND NOUN FORMS. A closing sentence (not a body sentence) is also treated as stating a requirement of class LEAVE (or CONSENT) when it contains a LEAVEFORM match (pattern block D) whose span contains a cue of that class (the v1 cue, so the v1 LEAVE exclusions such as "leave out" / "leave aside" still apply), and the sentence matches neither NEGREQ nor SETASIDE. LEAVEFORM covers:
  (i) "with ..." / "by ..." / "on ..." / "upon ..." / "after ..." / "following ..." / "given ..." / "having ..." followed by up to three non-connective words and then "leave" or "consent" (e.g. "with leave", "by leave", "with the leave of", "with the unanimous leave of", "with the House's consent"); "without ..." is NOT a LEAVEFORM (v1 REQ_WITHOUT plus PROHIB is unchanged);
  (ii) participle forms: "leave" / "consent" followed by an optional "having been" / "being" / "been" / "once" / "first" and then granted / given / obtained / secured / received (e.g. "leave being granted", "leave having been granted", "consent given");
  (iii) noun forms: "grant of" / "granting" / "giving" / "obtaining" / "securing" (optionally "of", optionally determiners) then "leave" or "consent".
  Such an item has form "leaveform" when the sentence would not otherwise be a stated (v1) or lead-form (v2.1 A3) requirement of that class; otherwise the existing form stands. Its support is found by the A8 ties exactly as for any closing requirement: no tie means the v2.2 A6 UNSUPPORTED flag; a tie set that is all SR and none code-same-act means flagged; any SO, APP or code-same-act source means supported.
  Body sentences are unchanged: G1-e does not change the stated test used by tie (3), and tie (3') already reads cue words.

## B. Action
B0. Action is G1-RULES-v2.3 section B EXACTLY (B1 to B7 and B2' of v2.2: the closing ladder conjunct, item split, clause tier 1, lead-in tier 2, with guards E (orphan) and E2 (condition-free removal); a guard refusal ends the ladder and is a residual; statuses clean, g1v24_edited, abstained, closed_no_answer; never a caveat-and-serve), with these two additions.
B8 (G1-e, trim). In lead-in tier 2 the start of a LEAVEFORM match (i) or (iii) also counts as a lead-in (in addition to the v1 lead-ins), with the same tier-2 rule: the clause is cut at the first lead-in whose remainder carries the cue, and at least two words must remain before it; guards E and E2 apply unchanged.
B9 (G1-f). POST-TRIM RE-SCAN. Whenever the closing sentence was trimmed (any ladder step) and the B3 residual re-scan of the edited answer is otherwise clean, the trimmed closing (the last sentence of the edited answer, normalised) is re-scanned against the ORIGINAL closing (the last sentence of the raw answer, normalised):
  (a) DANGLE_END: the trimmed closing, without its final sentence punctuation and closing quotes or brackets, ends in a condition connective or lead with no complement (e.g. "provided", "provided that", "if", "only if", "with", "unless", "subject to", "and/or", "and", "or", "but", "when", "where", "once", "until", "so long as", "except", "conditional on"); any match is a residual;
  (b) DANGLE_MID, DANGLE_DOUBLE, DANGLE_LEFTOVER: a connective or lead followed directly by clause punctuation or the end; two connectives in a row, or punctuation followed by punctuation; a lead followed only by determiners or prepositions before punctuation or the end. A match counts as a residual when the trimmed closing has MORE matches of that pattern than the original closing (the fragment was left by the trim).
  A G1-f residual has cause "dangling". It is never trimmed again and never served: it follows the B4 ladder (regenerate, cap 2, then abstain). G1-f does not apply to a closing that was not trimmed, to body quote replacements, or to clean answers.

## C. Reporting
C1 to C7 as in G1-RULES-v2.3, against v2.3 instead of v2.2. Also C8: per set, draws that are clean or served unchanged under v2.3 and gain a flag, a regeneration or an abstention under v2.4 (ids); per slot every change against v2.3 (flag, action, served outcome, characters removed, cause); G1-e items and G1-f residuals counted separately.

## D. Pattern block (the v2.2 patterns, which must equal the v2.2 block, plus the v2.4 additions)
```g1v24-patterns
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
LEAVEFORM ::: \b(?:with|by|on|upon|after|following|given|having)\s+(?:(?!(?:and|or|but|if|unless|which|that|to|not|no|without)\b)[a-z'\u2019-]+\s+){0,3}?(?:leave|consent)\b
LEAVEFORM ::: \b(?:leave|consent)\s+(?:(?:having been|being|been|once|first)\s+)?(?:granted|given|obtained|secured|received)\b
LEAVEFORM ::: \b(?:grant of|granting|giving|obtaining|securing)\s+(?:of\s+)?(?:(?:the|its|their|prior|unanimous)\s+)*(?:leave|consent)\b
DANGLE_END ::: (?:\b(?:provided(?: that)?|only if|if|only with|with|unless|subject to|and|or|but|nor|when|where|once|until|so long as|as long as|except|on condition that|conditional (?:on|upon)|contingent (?:on|upon)|dependent (?:on|upon)|depending on)|and/or)\s*[,;:\u2014\u2013-]*\s*$
DANGLE_MID ::: \b(?:provided(?: that)?|only if|if|unless|subject to|only with|with|so long as|as long as)\s*(?:[,;:.!?\u2014\u2013]|$)|\band/or\s*(?:[,;:.!?\u2014\u2013]|$)
DANGLE_DOUBLE ::: \b(?:and|or|but|nor)\s+(?:and|or|but|nor)\b|[,;:]\s*[,;:.!?]|\b(?:and|or|the|a|an|of|to)\s*[.!?]
DANGLE_LEFTOVER ::: \b(?:provided(?: that)?|subject to|only if|unless|only with|if|with)\s+(?:(?:the|a|an|its|their|his|her|this|that|such|any|of|to|by|from)\s+)*(?:[,;:.!?\u2014\u2013]|$)
```
