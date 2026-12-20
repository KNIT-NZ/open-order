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
