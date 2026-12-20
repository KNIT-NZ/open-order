r"""g1_v45_p766_nlc5_v43_cand.py: OFFLINE CANDIDATE (P-766(4), not staged, not merged, nothing launched, not wired into any sender or launcher). Built from g1_v43_p761_v42_orphans_cand.py (sha256 cd9028b09dbdb9c629ade894e278450c27b34c2c65176e62aa624fcee271b7e9, unchanged; trim logic through v43, C10, C11 and NECUNL are not altered) plus the NLC5 layer copied verbatim from g1_v34_p758_bvv4m_cand.py (sha256 01dc5eaf45f97daf35dca0e0e2975cbcfb203d150cba417d80b1fb4004a93c23; NLC5 logic is not altered). Entry point act_v27 = act_v45_p766_nlc5_v43 = act_v43_p761_v42_orphans then nlc5_layer. NLC5 stays inside G1; the P730 v1.3-FA4 overlay runs separately and is unchanged. NLC5 label: tuned in-sample on BVV4M-d016/raw and BVV4M-d035/regen1; no held-out block. NLC5 only adds residual status and never edits text; NLC5_ACTIVE=False is record only. C8 stays record-only: no C8 code here. Earlier headers follow.
g1_v43_p761_v42_orphans_cand.py: OFFLINE CANDIDATE (P-761 v42 NO-GO follow-up, not staged, not merged, nothing launched, not wired into any sender or launcher; no NLC5, no C8).
Copy of g1_v42_p761_v41_orphans_cand.py (sha256 cda020e083109e8bc4bfdf5b13e5f4623a5d61c7cafcb1946b49a3edde35bdcd) plus targeted TRIMFIX fixes for all 60 served defects (45 clear orphan clauses across Groups A-F + 15 bare citation stubs in Group G) and restoration of all 12 newly over-withheld grammatical controls (6 PP-fronted + 6 bare-participle/gerund) from the P-761(5) v42 code review (854b30dbda74581db2258151301e0ce81fbf5c50e0078ede79eef5141971a59c):
  - Group A & F: widen _is_verbless_subj_TF (len<=16, bare plural, adj+plural, possessive+plural), _has_3sg_s_tok_TF (plural noun before post-nominal participle or after possessive), and _is_appositive_np_TF (pronoun det + participle, "as" in _APPOS_PREP_TF, NP-taking participles like "called", bare plural/proper-noun/multi-word possessive appositives).
  - Group B & Bare-Part Controls: expand _BARE_PAST_PART_INIT_TF (hyphenated -ed and irregular participles like overridden/forbidden) with post-participle complement and finite-verb guards so prenominal -ed + finite verb controls stay served; refine _BARE_PRES_PART_INIT_TF (narrow standing exclusion to "standing orders/committees/..." and check finite verbs in complement instead of rejecting plural/prenominal-ed objects).
  - Group C: handle paired spaced dash parentheticals (— ... —) in _sub_orphan_at_TF so grammatical originals are not misclassified as orphans.
  - Group D & PP-Fronted Controls: add "as" to _STANDALONE_PREP_SUB_TF; check _INIT_ORPHAN_START_TF after major separators in _mid_orphan_count_TF; refine _is_fronted_pp_main_TF (cap 8 tokens, reject nominative pronouns and non-adverbial "once", require valid PP + main subject/verb boundary so plural-verb standalone clauses fail closed while 5+-token PPs and proper-noun/bare-plural subjects stay served).
  - Group E: add subordinate-only followers (as, despite the fact that, in spite of the fact that, in that, such that, on the understanding/assumption/footing/premise that) to _INIT_SUB_FOLLOW_TF and _STANDALONE_SUB_START_TF, guarding PP-fronted main clauses.
  - Group G: expand _BARE_CITE_LEAD_TF (q.v., v., following, applying, discussing, quoting, distinguishing, approving, affirming, relying, consistent, contrary, etc.), widen _CITE_ABBREV_TAIL_TF (up to 5 words, dotted abbrevs like q.v., semicolon abbrevs excluding cf./viz. so the 3 semicolon cf./viz. probes stay unchanged), and allow bracketed bare labels after abbrev splits (cf. (41/2).) while keeping standalone "(41/2)." and "[41/2]." unchanged.
C8 stays record-only: no C8 code here, section 3.1(e) unchanged, list of drop causes C8 may override stays empty. No NLC5.
Previous header: g1_v42_p761_v41_orphans_cand.py: OFFLINE CANDIDATE (P-761 v41 NO-GO follow-up, not staged, not merged, nothing launched, not wired into any sender or launcher). Based on g1_v41_p761_v40_orphans_cand.py (sha256 8e1c49e704c2c71dea372cc89584510121b3d3102788bd2836c6af3ce50fdc72), retaining its C1, C2, C3, C2-R1, C3-R1, C2-R2, C3-R2, D1/D2/D3, E2/E3/E4/E5, v39-orphan and v40-orphan fixes (no NLC5, no C8) and addressing all 56 served defects across Groups A-G identified in Repo Analyst NO-GO review P761-V41-V40-ORPHANS-CODE-REVIEW-v1.md (sha256 c81e2e17f2eea6778473a5fda3fe02960b046ffcf9905d7897176b93048674b9) and addendum P761-V41-V40-ORPHANS-REVIEW-ADDENDUM-v1.md (sha256 8cde444e8f7c2bc44c5b79117959155d226989da53b159656644645beeb945ae): (A/C) verb-less protasis detection (_is_verbless_protasis_TF / _is_verbless_subj_TF) enabling post-nominal participial modifiers, expanded determiners (that/its/this/these/those/etc.), plural nouns, possessives ('s), and prenominal -ed adjectives at any position in _is_appositive_np_TF while keeping finite past-tense controls served; (B) bare past- and present-participle-initial modifiers (_BARE_PAST_PART_INIT_TF / _BARE_PRES_PART_INIT_TF) in _is_nonfinite_paren_TF (guarded against gerund-subject + finite-verb clauses); (D) standalone subordinate fragments starting with until/till/before/after/once/since (guarded against fronted PP + main clause via _is_fronted_pp_main_TF) and multi-clause subordinate-initial orphans via _INIT_ORPHAN_START_TF in _init_orphan_TF; (E) expanded subordinate-only followers in _INIT_SUB_FOLLOW_TF (in order that, now that, whilst, notwithstanding that, supposing that, providing/considering/granted/presuming that, as/so far as, as though/if, by the time, to the extent that, for fear that, on the ground(s)/basis that, albeit, whereby/wherein/whereupon, etc.); (F) inner parenthetical scan after bare subordinator + parenthetical + verb-less subject in _sub_orphan_at_TF (fixing v40->v41 regression C4_bare_sub_plus_inner_paren) and bare participle-initial modifiers after "If,"; (G) expanded _BARE_CITE_LEAD_TF (see generally, discussed/affirmed/followed/quoted in, see above, esp, contrast, accord, comp, cp, ibid, op cit, etc.) and _closing_sent_TF joining comma-preceded period-terminated bare citation stubs across G.units_sentences splits while leaving the three semicolon-form cf./viz. probes unchanged. Unsettled cases (10 probes), cf./viz. (3 probes), and V38_A9 remain unchanged. act_v28_fa4, C10, C11, NECUNL and P730 overlay behaviour are unchanged. Entry point act_v27 = act_v42_p761_v41_orphans. Previous candidate header follows.

g1_v41_p761_v40_orphans_cand.py: OFFLINE CANDIDATE (P-761 v40 NO-GO follow-up, not staged, not merged, nothing launched, not wired into any sender or launcher). Based on g1_v40_p761_v39_orphans_cand.py (sha256 4e3a572e879afa9bb0d0596b8c098c419505257a29c6160e16ae5d26851e5244), retaining its C1, C2, C3, C2-R1, C3-R1, C2-R2, C3-R2, D1/D2/D3, E2/E3/E4/E5 and v39-orphan fixes (no NLC5, no C8) and addressing the five remaining defect classes identified in Repo Analyst NO-GO review P761-V40-V39-ORPHANS-CODE-REVIEW-v1.md (sha256 6ebac9e0e2691f06a4837ea81b864f1eff3658da669cac55963c7c05c4f4571b) and addendum P761-V40-V39-ORPHANS-REVIEW-ADDENDUM-v1.md (sha256 732561dd92217e22988a9462a1b374033638f833af953d9caaa471d4603e2309): (1) standalone subordinate-clause fragments via _standalone_sub_TF in _mid_increase_TF (V40_A6, V40_A9 and pure subordinate fragments); (2) subordinate-only followers via _INIT_SUB_FOLLOW_TF in _sub_orphan_at_TF (provided/provided that, until/till, before, after, whether, once, as/so long/soon as, except/save when/if/that/where, in case, lest, insofar/inasmuch as, assuming/given/seeing that, on condition/in the event that, if/where/when/whenever/wherever, both sentence-initial and mid-sentence; advances over intervening subordinate clauses when a main clause follows); (3) generalized non-finite appositive and participial parenthetical recognition in _is_init_paren_TF (definite and indefinite NP appositives with optional PPs, prenominal -ed adjectives, non-3sg -s words like -ss and capitalized proper nouns; unambiguous past participles anywhere in segment; passive -ed/irregular participles with "by"; bare singular noun + participle + PP; transitive irregular participles at segment end including made/held; and -ing participles with bare noun/adj complements, guarded against finite clauses); (4) parentheticals immediately after a bare subordinator ("If, in session, the committee meets, ...") via _BARE_SUB_TF in _sub_orphan_at_TF; (5) bare citation stubs via expanded _BARE_CITE_LEAD_TF (adding note, vide, cite/cited/citing, contra, supra, infra, consult, check, reference/ref/refs), _has_bare_cite_lbl_TF in _sub_orphan_at_TF, and _malformed_cite_TF in trimfix_layer tags_after when a clause deletion occurred (final_cl != o_ and reason != "nothing_deleted"). Unsettled cases (10 probes), cf./viz. (3 probes), and V38_A9 remain unchanged as in v40. C2-R3 remains fail-safe unchanged. act_v28_fa4, C10, C11, NECUNL and P730 overlay behaviour are unchanged. Entry point act_v27 = act_v42_p761_v41_orphans. Previous candidate header follows.

g1_v40_p761_v39_orphans_cand.py: OFFLINE CANDIDATE (P-761 v39 NO-GO follow-up, not staged, not merged, nothing launched, not wired into any sender or launcher). Based on g1_v39_p761_e2_e5_cand.py (sha256 06c16216ea09960525c51811f3d781d57e9d70513a4c45ce3ef67b34ff28fe3c), retaining its C1, C2, C3, C2-R1, C3-R1, C2-R2, C3-R2, D1/D2/D3 and E2/E3/E4/E5 fixes (no NLC5, no C8) and fixing the eight remaining clear orphan variants identified in Repo Analyst verdict correction P761-V39-E2-E5-VERDICT-CORRECTION-v1.md (sha256 614068958e55a02418c7b8265ed28395edb65b096a6823dc13f197ef1be3f054; findings P761-V39-E2-E5-CODE-REVIEW-v1.md, sha256 927bbc092ea9050ada9af3e1c4230fcd4601494ce941cb02b733205383c94fc4): (1) E2+E3 handoff in _sub_orphan_at_TF so a parenthetical inside a protasis followed by a coordinated condition clause (", and/or ...") advances past the coordinated condition instead of pre-triggering on the original sentence (V39_N1); (2) targeted non-finite appositive and participial parenthetical recognition in _is_init_paren_TF guarded against finite clauses via _FINITE_AUX_TF, covering having/being and unambiguous irregular past participles (V39_N4), object-taking -ing participles (V39_N5), and non-finite noun-phrase appositives (V39_N3); (3) subordinate-only followers unless/because/since/even though/even if in _INIT_BAD_FOLLOW_TF (V39_N20-V39_N23). Unsettled cases (10 probes), cf./viz. (3 probes), and V38_A9 remain unchanged as in v39. C2-R3 remains fail-safe unchanged. act_v28_fa4, C10, C11, NECUNL and P730 overlay behaviour are unchanged. Entry point act_v27 = act_v40_p761_v39_orphans. Previous candidate header follows.

g1_v39_p761_e2_e5_cand.py: OFFLINE CANDIDATE (P-761 E2/E3/E4/E5 follow-up, not staged, not merged, nothing launched, not wired into any sender or launcher). Based on g1_v38_p761_d1_d3_cand.py (sha256 515ce48316263913ef5b64b152da40cefc51b802033362934ff13c9d5bea98e9), retaining its C1, C2, C3, C2-R1, C3-R1, C2-R2, C3-R2 and D1/D2/D3 fixes (no NLC5, no C8) and addressing Repo Analyst review clear-orphan defects E2, E3, E4 and E5 (P761-V38-D1-D3-CODE-REVIEW-v1.md, sha256 d803c9f04d43121dcbbeb5be7a45fca158dfe94027f397933e559e44992330c9): E2 (_sub_orphan_at_TF loops over one or more internal-comma parentheticals inside a protasis, adding relative/parenthetical introducers which/who/whom/whose/whether/notwithstanding/including/excluding and participial-ending phrases); E3 (_sub_orphan_at_TF advances past coordinated condition clauses ", and/or ..." when followed by another clause so compound protases do not pre-trigger on the original sentence); E4 (_mid_orphan_count_TF applies bracket-aware _sub_orphan_at_TF to mid-sentence subordinate clauses so major separators, however/yet/although/though/nor/while/whereas and cite-only followers escalate to residual); E5 (_INIT_BAD_FOLLOW_TF adds nor/while/whereas). Unsettled cases are left unchanged as in v38: the four junctions (", therefore", ", thus", ", nevertheless", " -- "), unspaced em-dash and unspaced en-dash, and ", still", ", moreover", ", furthermore", ", otherwise". C2-R3 remains fail-safe unchanged. act_v28_fa4, C10, C11, NECUNL and P730 overlay behaviour are unchanged. Entry point act_v27 = act_v39_p761_e2_e5. Previous candidate header follows.

g1_v38_p761_d1_d3_cand.py: OFFLINE CANDIDATE (P-761 D1/D2/D3 follow-up, not staged, not merged, nothing launched, not wired into any sender or launcher). Based on g1_v37_p760_c2r2_c3r2_cand.py (sha256 a7d7b1f9bd1d07bc98467be34c36777035b9b3b2194f4677492c3919543eff2b), retaining its C1, C2, C3, C2-R1, C3-R1, C2-R2 and C3-R2 fixes (no NLC5, no C8) and addressing Repo Analyst review defects D1, D2 and D3 (P761-V37-C2R2-C3R2-CODE-REVIEW-v1.md, sha256 52af17ba21ade77fa2dd314da168f485916bdbc8cbe7fa47310ad56deb6f8c45): D1 (trimfix_layer escalates reason=='nothing_left' with orphan_removed>0 to residual via ORPHAN_SUB_MID, and bracket-aware _init_orphan_TF treats any _is_cite_fragment_TF clause immediately following a kept sentence-initial condition as an orphan junction); D2 (trimfix_plan checks any major separator in os_[b:nxt2] for major_sep_orphan across intervening citation fragments, _init_orphan_TF uses bracket-aware _clauses_TF so parenthesized commas in the protasis no longer bypass detection, detects an internal-comma parenthetical inside the protasis before a bad follower, and adds although/though to bad followers; the four grammatical-reading junctions ', therefore', ', thus', ', nevertheless' and ' -- ' are left unchanged); D3 (_has_bare_cite_lbl_TF collapses dotted single-letter abbreviations such as e.g./i.e. before tokenizing, _BARE_CITE_LEAD_TF adds ie/plus/for/example/instance/such/namely/viz/refer, and forward citation deletion refuses to strand any unparsed \d+/\d+ token in oc[j+1]). C2-R3 remains fail-safe unchanged. act_v28_fa4, C10, C11, NECUNL and P730 overlay behaviour are unchanged. Entry point act_v27 = act_v38_p761_d1_d3. Previous candidate header follows.
g1_v37_p760_c2r2_c3r2_cand.py: OFFLINE CANDIDATE (P-760 C2-R2/C3-R2 follow-up, not staged, not merged, nothing launched, not wired into any sender or launcher). Based on g1_v35_p759_c2r1_c3r1_cand.py (sha256 916a3a3eaa2d8258d0143dc659f13b526ec81b23a4e79ddd9a469b2de96b4b6b), retaining its C1, C2, C3, C2-R1 and C3-R1 fixes (no NLC5, no C8) and addressing Repo Analyst review caveats C2-R2 and C3-R2 (P760-C2R1-C3R1-TRIM-FIXES-CODE-REVIEW-v1.md, sha256 7f8149265d9ee7dff3a64ea0aa8a7851a71e94b3656de17b47c54d5e8777e2ee): C2-R2 (forward citation deletion refuses to strand a following clause starting with citation filler words + a headerless bare label via _has_bare_cite_lbl_TF, and _malformed_cite_TF checks all clause segments of n_rest for filler + bare label stubs so garbled bare labels cannot be served as g1v28_edited); C2-R3 (kept fail-safe unchanged: pre-existing non-citation \d+/\d+ tokens immediately after comma/semicolon/colon in retained text trigger MALFORMED_CITE and escalate to residual so no real malformed ruling stub can be missed); C3-R2 (proposed handling: _INIT_ORPHAN_TF extended to match major separators ;/:/em-dash/en-dash/spaced-hyphen after a sentence-initial protasis, comma + yet/so/however, and bare citation lead-ins under/per/see/see also/according to/in accordance with; trimfix_plan preserves major separators on non-adjacent joins, records major_sep_orphan when a-1==0 keeps a condition across a major separator, and returns nothing_left when only citation fragments would remain so a bare citation fragment is never served; trimfix_layer escalates all such orphans to residual via ORPHAN_SUB_MID; C3 remains for the Principal to decide under P-759(3)). act_v28_fa4, C10, C11, NECUNL and P730 overlay behaviour are unchanged. Entry point act_v27 = act_v37_p760_c2r2_c3r2. Previous candidate header follows.
g1_v35_p759_c2r1_c3r1_cand.py: OFFLINE CANDIDATE (P-759 C2-R1/C3-R1 follow-up, not staged, not merged, nothing launched, not wired into any sender or launcher). Based on g1_v34_p759_c123_cand.py (sha256 19492fd02a1d9957184485fc051076f8a200ffd3bf591366519dd247cf1c8861), retaining its C1, C2 and C3 fixes (no NLC5, no C8) and addressing Repo Analyst review caveats C2-R1 and C3-R1 (P759-C123-TRIM-FIXES-CODE-REVIEW-v1.md, sha256 1306d46194755599132ef90cfce55e9f3cb3a1b54033a11e399ff72105d024e2): C2-R1 (unbracketed comma-separated multi-label lists under one ruling header and unbracketed comma-separated lists of separate ruling citations are kept intact in _clauses_TF via _REF_SPAN_TF and parsed/filtered by _REF_TF/_filter_refs_TF; forward citation deletion refuses to strand a following bare label via _BARE_LBL_START_TF; _malformed_cite_TF checks bare labels and stubs outside _REF_TF so garbled bare labels cannot be served as g1v28_edited); C3-R1 (proposed handling: at sentence start a-1==0, keep a sentence-initial if/where/when/whenever condition whenever a retained non-subordinate following claim exists after any deleted claim and cite fragments; _INIT_ORPHAN_TF extends _mid_increase_TF so any retained sentence-initial condition left before a comma + and/but/or/citation lead-in is rejected/escalated to residual via ORPHAN_SUB_MID rather than served as an orphan; C3 remains for the Principal to decide under P-759(3)). act_v28_fa4, C10, C11, NECUNL and P730 overlay behaviour are unchanged. Entry point act_v27 = act_v35_p759_c2r1_c3r1. Previous candidate header follows.
g1_v34_p759_c123_cand.py: OFFLINE CANDIDATE (P-759(4), not staged, not merged, nothing launched, not wired into any sender or launcher). Based on g1_v33_p755_combined_cand.py (sha256 83e2c3ab70055efd97cc6b7357c5bc70907432cf6c39097e600b254bb747c2fa) with fixes for Repo Analyst review caveats C1, C2 and C3 in TRIMFIX: C1 (preserve whitespace around unbracketed multi-ruling citations in _filter_refs_TF so words are never glued); C2 (bracket-aware clause splitting in _clauses_TF, multi-label citation parsing/filtering in _REF_TF/_filter_refs_TF, refuse-to-act guard on unparsed \d+/\d+ tokens or unbalanced brackets in _is_cite_fragment_TF, and post-trim MALFORMED_CITE check in _post_hits_TF); C3 (conservative left-boundary and connector guard in trimfix_plan so a bare where/when/whenever/if condition attached to a retained claim or followed by a deleted and/but/or clause is kept, removing a preceding subordinate clause only when syntax detaches it from any preceding retained claim and links it as protasis of the deleted clause). act_v28_fa4, C10, C11, NECUNL and P730 overlay behaviour are unchanged. Entry point act_v27 = act_v34_p759. C8 stays record-only: no C8 code here. Original combined candidate header follows.
g1_v33_p755_combined_cand.py: OFFLINE CANDIDATE (P-755(5), not staged, not merged, nothing launched, not wired into any sender or launcher). COMBINED candidate: accepted g1_v28_fa4.py (sha256 0d50e1fa96e1e6d3a192366ee3a43f563ef188e80c412638416254390d30a194) + the clause-trim repair layer TRIMFIX + C10 + C11 + the d015 detection layer NECUNL. Built by _build_candidate.py from g1_v31_p746_cand.py (sha256 92358893571d7e35b414e843ed0b02274cc72dec7e999e1ca9892a89c8166bed, C10 and C11 unchanged), the clause-trim layer of g1_v32_p754_trim_cand.py (sha256 e7948d01f8aeba2b28225dca2a62715fb126f60816b2f85e39e1210fdd79cb17) and the d015 detection layer of g1_v32_p754_cand.py (sha256 bb700afb2128eeb6e5d82490353abbe1ceb1a00967792ec53151d2fa3ae6c165). NAMES: both source reports call a layer C12; they are different layers. In this file TRIMFIX = the clause-trim repair layer (source: g1_v32_p754_trim_cand.py, its C12; keys out["trimfix"], names *_TF, TRIMFIX_ACTIVE). NECUNL = the d015 detection layer (source: g1_v32_p754_cand.py, its C12; out["necunl_fires"], out["necunl_causes"], NECUNL_ACTIVE, cause attributed_necessity). There is no C12 in this file. XT1 is not included. C8 stays record-only: no C8 code here. ORDER (act_v33_p755): act_v28_fa4 (unchanged) -> TRIMFIX (repairs the closing clause trim, text change only in the closing) -> C10 -> C11 -> NECUNL. The three detection layers read the closing as served after TRIMFIX (new_answer), so a detection layer sees the repaired text; they only add residual status and never edit text. Each layer has an active switch (False = record only) that can be passed to act_v33_p755. Label: tuned in-sample on H13 and BVP745 (TRIMFIX fitted to the six BVP745 misattributions and three orphan clauses; NECUNL fitted to BVP745-d015); no held-out block. Original headers follow.
g1_v31_p746_cand.py: OFFLINE CANDIDATE (P-746(1), not staged, not merged, nothing launched). Copy of g1_v30_p745_cand.py (sha256 801348df25a11d3660743109e5e6b2d78038796a1bdfc9b5fe6fc3fa7994dbcf) plus ONE added layer, C11. C10 is kept unchanged. C11 (label: tuned on H13, in-sample; one labelled true catch): G1-owned detection of a closing that makes a cited act a necessary condition although a source says that act cannot be required. The closing sentence (last sentence unit) must contain a literal necessity-condition phrase (C11_ONLYIF: only if, only when, only where, only after, only once, only upon, only on condition); the sentence must cite at least one source (G.cited on the whole sentence); none of the cited sources may contain a necessity marker (C11_NECMARK, same pattern text as the frozen P730 v1.2 NECMARK); the condition clause (after the phrase, to the clause end) must contain no disjunction (or, either), so no single branch is claimed necessary; and a distinctive 5-letter stem of the condition must appear among the first six words after a negated-requirement phrase (C11_NECNEG, same pattern text as the frozen P730 v1.2 NECNEG: cannot/not/never be required, not required, not need) in some source sentence of the answer body. When all hold and C11_ACTIVE is True, status becomes residual with cause attributed_necessity. C11 never edits text, items, edit or chars_removed, never cancels a residual or a regeneration, and can be turned off with C11_ACTIVE=False (record only). C8 stays record-only: no C8 code here, the source text of g1_support_check (section 3.1(e)) is unchanged and the list of drop causes C8 may override stays empty. Original C10 header follows.
g1_v30_p745_cand.py: OFFLINE CANDIDATE (P-745(3), not staged, not merged, nothing launched). Copy of g1_v28_fa4.py (sha256 0d50e1fa96e1e6d3a192366ee3a43f563ef188e80c412638416254390d30a194) plus ONE added layer, C10. It does not contain C9 and does not import any P730 module. Original header follows. G1 v2.8-FA4 implementing Following Architecture Design v4 (sha256 9345ec567c72d3bb032c460379de6dd48388f1bc992efa087a6e8694866eaf6c).
Imports g1_v27.py unchanged (sha256 pinned). Label: tuned on H13, in-sample.
  - C1 (active): comparative post-trim checks ORPHAN_SUB (widens ORPHAN_IF to if|where|when), DOUBLED_WORD, CONDITION_NO_OBJECT.
  - C2 (active behind offline replay gate (i)-(iv); C2_ACTIVE=True after gate verified): before a closing trim removes a condition, applies section 3.1 G1 support check; blocks the trim if supported. Never cancels a residual or regeneration.
  - C3 first part (record-only): records would-suppress closing items under section 3.1 G1 support check; keeps existing G1 action.
  - C4 (record-only): records would-suppress residual closing items under section 3.1 G1 support check; keeps existing residual action.
Status for a served edit: g1v28_edited.
  - C10 (P-745(3), candidate; label: tuned on H13, in-sample): G1-owned detection of a closing exclusion inferred from a source that states no exclusion. If the closing sentence (the last sentence unit) contains a membership-exclusion phrase (C10_EXCL: for example not one of, not among, not included, not listed, not an official or permitted or authorised or recognised X, does not include, is excluded) and the sources cited by that claim (the clause around the phrase, else the sentence) are non-empty and none of them contains any exclusion marker (C10_EXCLMARK, the same pattern text as the frozen P730 v1.2 EXCLMARK: only, not, no, except, unless, exclusively, limited, restrict*, must, cannot, other than), then the status becomes residual with cause attributed_outcome. The same phrase in a body sentence is recorded only (c10_body_record_only) and never acts. C10 runs on G1's output text, never edits text, items, edit or chars_removed, never cancels a residual or a regeneration, and can be turned off with C10_ACTIVE=False (record only). C8 stays record-only: this file contains no C8 code, the source text of g1_support_check (section 3.1(e)) is unchanged and the list of drop causes C8 may override stays empty."""
import hashlib, os, re, sys
sys.dont_write_bytecode = True
_C = os.path.dirname(os.path.abspath(__file__))  # candidate folder (p745-g1-detection-candidate); all frozen inputs are read from the accepted folder below
_D = "/workspace/oo-delivery/scratch-p708"
if _D not in sys.path:
    sys.path.insert(0, _D)
import g1_guard as G, g1_strip as S, g1_v22 as W, g1_v24 as Y, g1_v25 as Z, g1_v26 as V6, g1_v27 as V7

G1V27_PY_SHA = "bd3e46bbb4458de49218650a77679959712dc81d1f97ac088a22590239b64c6b"
V28_TAIL_SHA = "66566c5444894ef81bd8d7a124334ea9a93311f706092010773f4ff23b8212c3"
V27_BYTES = 14458
C10_ACTIVE = True  # candidate switch; False = record only (c10_fires, c10_causes still filled, status and causes untouched)
C2_ACTIVE = True  # Verified by offline replay gate (i)-(iv) in following-arch-v4-stage/FA4-REPLAY-GATES-REPORT.txt

def _load():
    if hashlib.sha256(open(os.path.join(_D, "g1_v27.py"), "rb").read()).hexdigest() != G1V27_PY_SHA:
        raise SystemExit("g1_v27.py changed")
    raw = open(os.path.join(_D, "G1-RULES-v2.8-FA4.md"), "rb").read()
    s = hashlib.sha256(raw).hexdigest()
    frz = dict(l.split("\t", 1) for l in open(os.path.join(_D, "G1-FREEZE-v2.8-FA4.txt"), encoding="utf-8").read().strip().split("\n"))
    if (frz["sha256"] != s or frz["v27_rules_sha256"] != V7.RULES_SHA
            or int(frz["v27_bytes"]) != V27_BYTES
            or hashlib.sha256(raw[:V27_BYTES]).hexdigest() != V7.RULES_SHA
            or hashlib.sha256(raw[V27_BYTES:]).hexdigest() != V28_TAIL_SHA
            or frz["v28_tail_sha256"] != V28_TAIL_SHA):
        raise SystemExit("G1 v2.8-FA4 freeze mismatch")
    pats = {}
    for l in raw[V27_BYTES:].decode("utf-8").splitlines():
        if " ::: " in l:
            k, v = l.split(" ::: ", 1)
            k = k.strip()
            if k in pats:
                raise SystemExit("duplicate pattern key: " + k)
            pats[k] = v
    want = {"ORPHAN_SUB", "DOUBLED_WORD", "CONDITION_NO_OBJECT", "QUALIFIER", "G1_GENERIC", "C2_MIN_STEMS"}
    if set(pats) != want:
        raise SystemExit("G1 v2.8-FA4 pattern set mismatch: " + str(sorted(pats)))
    return s, pats

RULES_SHA, PAT = _load()
FROZEN = True
ORPHAN_SUB = re.compile(PAT["ORPHAN_SUB"], re.I)
DOUBLED_WORD = re.compile(PAT["DOUBLED_WORD"], re.I)
CONDITION_NO_OBJECT = re.compile(PAT["CONDITION_NO_OBJECT"], re.I)
QUALIFIER = re.compile(PAT["QUALIFIER"], re.I)
G1_GENERIC = frozenset(PAT["G1_GENERIC"].split("|"))
C2_MIN_STEMS = int(PAT["C2_MIN_STEMS"])
_W = re.compile(r"[a-z]+")
ABSTAIN_TEXT = V7.ABSTAIN_TEXT
load_verdicts = V7.load_verdicts

def _g1_dstems(t):
    return {w[:5] for w in _W.findall(t) if len(w) >= 5 and w not in G1_GENERIC}

def g1_support_check(answer, body, row_verdicts, K):
    """Design v4 section 3.1 G1 support check for a closing claim of class K.
    (a) Pool: cited sources under existing G1 tie order.
    (b) SR with verdict 'different act' never counts; unknown counts only when code established 'same act'.
    (c) Single source sentence carrying CUE[K], requirement word, and >= C2_MIN_STEMS distinctive stem overlap.
    (d) Qualification parity: qualified source sentence never supports an unqualified claim.
    (e) Set-aside body sentences (SETASIDE_V27) contribute only rulings (SR). Stays inside G1."""
    srcs = G.parse_sources(body)
    us = G.units_sentences(G.split_prose(answer))
    if not us:
        return False, ()
    sn = [G.norm(s) for _, s in us]
    cites = [G.cited(x, srcs) for x in sn]
    last = len(us) - 1
    pool = set(cites[last])
    if last > 0 and us[last - 1][0] == us[last][0]:
        pool |= set(cites[last - 1])
    for j in range(last):
        exempt = bool(V7.SETASIDE_V27.search(sn[j]))
        for q in cites[j]:
            if not exempt or srcs[q]["kind"] == "SR":
                pool.add(q)
    rv = row_verdicts or {}
    elig = []
    for q in sorted(pool):
        sc = srcs[q]
        if sc["kind"] != "SR":
            elig.append(q)
        elif rv.get(sc["label"]) == "same act":
            elig.append(q)
    cl_norm = sn[last]
    cl_ds = _g1_dstems(cl_norm)
    cl_q = bool(QUALIFIER.search(cl_norm))
    matched = []
    for q in elig:
        for sent in G.sentences_of(srcs[q]["text"]):
            if not G.CUE[K].search(sent):
                continue
            if not (G.REQ.search(sent) or (G.REQ_WITHOUT.search(sent) and G.PROHIB.search(sent))):
                continue
            if len(cl_ds & _g1_dstems(sent)) < C2_MIN_STEMS:
                continue
            if QUALIFIER.search(sent) and not cl_q:
                continue
            matched.append((srcs[q]["kind"], srcs[q]["label"]))
            break
    return bool(matched), tuple(matched)

def c1_checks(orig_closing, new_closing):
    """C1 comparative checks on (orig_closing, new_closing), G.norm-normalised. -> list of fired tags."""
    o, n = G.norm(orig_closing), G.norm(new_closing)
    hits = []
    if len(ORPHAN_SUB.findall(n)) > len(ORPHAN_SUB.findall(o)):
        hits.append("ORPHAN_SUB")
    if len(DOUBLED_WORD.findall(n)) > len(DOUBLED_WORD.findall(o)):
        hits.append("DOUBLED_WORD")
    if len(CONDITION_NO_OBJECT.findall(n)) > len(CONDITION_NO_OBJECT.findall(o)):
        hits.append("CONDITION_NO_OBJECT")
    return hits

def _restore_closing(orig_answer, edited_answer):
    """Replace the trimmed closing sentence in edited_answer with the original closing sentence from orig_answer."""
    o_cl = Z._last_sentence(orig_answer)
    n_cl = Z._last_sentence(edited_answer)
    if not o_cl or not n_cl:
        return edited_answer
    idx = edited_answer.rfind(n_cl)
    if idx < 0:
        return edited_answer
    return edited_answer[:idx] + o_cl + edited_answer[idx + len(n_cl):]

def act_v28_fa4(answer, body, row_verdicts, c2_active=None):
    """Candidate G1 v2.8-FA4 act function. Composes on top of g1_v27.act_v27 without altering v2.7."""
    if c2_active is None:
        c2_active = C2_ACTIVE
    out = V7.act_v27(answer, body, row_verdicts)
    out["c1_tags"] = []
    out["c2_would_suppress"] = []
    out["c2_blocked"] = []
    out["c3_would_suppress"] = []
    out["c4_would_suppress"] = []

    cl_items = [it for it in out["items"] if it[1] == "closing"]
    for K in sorted({it[0] for it in cl_items}):
        ok, labs = g1_support_check(answer, body, row_verdicts, K)
        if ok:
            out["c3_would_suppress"].append((K, labs))

    if out["status"] == "g1v27_edited":
        out["status"] = "g1v28_edited"
        if out["edit"]["closing"] == "trimmed":
            trim_Ks = sorted({it[0] for it in cl_items if it[4] != "unsupported"})
            sup_Ks = []
            for K in trim_Ks:
                ok, labs = g1_support_check(answer, body, row_verdicts, K)
                if ok:
                    sup_Ks.append((K, labs))
            out["c2_would_suppress"] = sup_Ks
            if c2_active and sup_Ks and len(sup_Ks) == len(trim_Ks):
                out["new_answer"] = _restore_closing(answer, out["new_answer"])
                out["chars_removed"] = len(answer) - len(out["new_answer"])
                out["edit"]["closing"] = "c2_trim_blocked"
                out["c2_blocked"] = sup_Ks
                if out["edit"]["replaced"] == 0:
                    out["status"] = "clean"
            else:
                o_, n_ = Z._last_sentence(answer), Z._last_sentence(out["new_answer"])
                c1_hits = c1_checks(o_, n_)
                if c1_hits:
                    out["c1_tags"] = c1_hits
                    out["dangling"] = list(out.get("dangling", [])) + [t for t in c1_hits if t not in out.get("dangling", [])]
                    if "ORPHAN_SUB" in c1_hits:
                        out["orphan_sub"] = 1
                    out["status"] = "residual"
                    out["causes"] = sorted(set(out.get("causes", [])) | {"dangling"})
                    out["caveat_candidate"] = None

    if out["status"] == "residual" and cl_items:
        for K in sorted({it[0] for it in cl_items}):
            ok, labs = g1_support_check(answer, body, row_verdicts, K)
            if ok:
                out["c4_would_suppress"].append((K, labs))

    return out

C10_EXCL = re.compile(r"\bnot (?:one of|among|included|listed|mentioned|named|specified|part of|covered)\b|\bnot an? (?:official|permitted|authori[sz]ed|allowed|recogni[sz]ed|valid|accepted|listed)\b|\b(?:does|do) not (?:include|cover)\b|\b(?:is|are) excluded\b", re.I)
C10_EXCLMARK = re.compile(r"\b(?:only|not|no|except|unless|exclusively|limited|restrict\w*|must|cannot|other than)\b", re.I)  # same text as P730 v1.2 EXCLMARK
C10_CLAUSE_SPLIT = re.compile(r",?\s+(?:though|although|but|while|whereas|however|noting)\b|;\s+", re.I)  # same text as P730 v1.2 CLAUSE_SPLIT
C10_CAUSE = "attributed_outcome"

def _c10_clause(s, pos):
    a, b = 0, len(s)
    for m in C10_CLAUSE_SPLIT.finditer(s):
        if m.end() <= pos:
            a = m.end()
        elif m.start() >= pos:
            b = m.start()
            break
    return a, b

def c10_layer(out, answer, body, row_verdicts, c10_active=None):
    """C10 layer. Applies to any G1 act output dict (v2.7 or v2.8-FA4 base). Fills c10_fires (closing, action), c10_causes and c10_body_record_only (body, never acts).
    When active and the closing fires, sets status residual and adds the cause. Never edits new_answer, items, edit or chars_removed."""
    if c10_active is None:
        c10_active = C10_ACTIVE
    out["c10_fires"] = []
    out["c10_causes"] = []
    out["c10_body_record_only"] = []
    text = out.get("new_answer") or answer
    if not text:
        return out
    srcs = G.parse_sources(body)
    us = G.units_sentences(G.split_prose(text))
    if not us:
        return out
    last = len(us) - 1
    for i, (_, x) in enumerate(us):
        sn = G.norm(x)
        m = C10_EXCL.search(sn)
        if not m:
            continue
        a, b = _c10_clause(sn, m.start())
        cl = set(G.cited(sn[a:b], srcs)) or set(G.cited(sn, srcs))
        if not cl or any(C10_EXCLMARK.search(srcs[j]["text"]) for j in cl):
            continue
        labs = sorted(srcs[j]["label"] for j in cl)
        if i == last:
            out["c10_fires"].append(["C10", "closing", i, labs])
        else:
            out["c10_body_record_only"].append(["C10", "body", i, labs])
    if out["c10_fires"]:
        out["c10_causes"] = [C10_CAUSE]
        if c10_active:
            out["status"] = "residual"
            out["causes"] = sorted(set(out.get("causes", [])) | {C10_CAUSE})
            out["caveat_candidate"] = None
    return out

def act_v30_p745(answer, body, row_verdicts, c2_active=None, c10_active=None):
    """Candidate G1 v3.0-P745 act function: act_v28_fa4 unchanged, then the C10 layer."""
    return c10_layer(act_v28_fa4(answer, body, row_verdicts, c2_active), answer, body, row_verdicts, c10_active)

C11_ACTIVE = True  # candidate switch; False = record only (c11_fires, c11_causes still filled, status and causes untouched)
C11_CAUSE = "attributed_necessity"
C11_ONLYIF = re.compile(r"\bonly (?:if|when|where|after|once|upon|on condition)\b")
C11_NECMARK = re.compile(r"\b(?:must|shall|only|unless|required|requires|need to|needs to|has to|have to)\b", re.I)  # same text as P730 v1.2 NECMARK
C11_NECNEG = re.compile(r"\b(?:cannot|not|never) be required\b|\bnot required\b|\bnot need\b", re.I)  # same text as P730 v1.2 NECNEG
C11_DISJ = re.compile(r"\b(?:or|either)\b")
C11_WORD = re.compile(r"[a-z]+")
C11_GENERIC = frozenset("debate|being|other|given|after|those|answer|these|speech|chair|would|chairperson|where|there|could|before|question|their|speaker|should|members|address|whether|under|house|continue|remarks|which|about|member|directly".split("|"))  # same word list as the frozen P730 v1.2 GENERIC
def _c11_dstems(t):
    return {w[:5] for w in C11_WORD.findall(t) if len(w) >= 5 and w not in C11_GENERIC}

def c11_layer(out, answer, body, row_verdicts, c11_active=None):
    """C11 layer. Applies to any act output dict. Fills c11_fires (closing, action) and c11_causes. When active and the closing fires, sets status residual and adds the cause. Never edits new_answer, items, edit or chars_removed."""
    if c11_active is None:
        c11_active = C11_ACTIVE
    out["c11_fires"] = []
    out["c11_causes"] = []
    text = out.get("new_answer") or answer
    if not text:
        return out
    us = G.units_sentences(G.split_prose(text))
    if not us:
        return out
    last = len(us) - 1
    s = G.norm(us[last][1])
    m = C11_ONLYIF.search(s)
    if not m:
        return out
    srcs = G.parse_sources(body)
    cl = set(G.cited(s, srcs))
    if not cl or any(C11_NECMARK.search(srcs[j]["text"]) for j in cl):
        return out
    a, b = _c10_clause(s, m.end())
    cond = s[m.end():b]
    if C11_DISJ.search(cond):
        return out
    ds = _c11_dstems(cond)
    if not ds:
        return out
    hit = None
    for sc in srcs:
        for x in G.sentences_of(sc["text"]):
            xn = G.norm(x)
            mm = C11_NECNEG.search(xn)
            if mm and ds & _c11_dstems(" ".join(C11_WORD.findall(xn[mm.end():])[:6])):
                hit = sc["label"]
                break
        if hit:
            break
    if not hit:
        return out
    out["c11_fires"].append(["C11", "closing", last, sorted(srcs[j]["label"] for j in cl), hit])
    out["c11_causes"] = [C11_CAUSE]
    if c11_active:
        out["status"] = "residual"
        out["causes"] = sorted(set(out.get("causes", [])) | {C11_CAUSE})
        out["caveat_candidate"] = None
    return out

def act_v31_p746(answer, body, row_verdicts, c2_active=None, c10_active=None, c11_active=None):
    """Candidate G1 v3.1-P746 act function: act_v30_p745 (act_v28_fa4 unchanged, then C10) unchanged, then the C11 layer."""
    return c11_layer(act_v30_p745(answer, body, row_verdicts, c2_active, c10_active), answer, body, row_verdicts, c11_active)

# ---------------------------------------------------------------------------------------------------------------------------------
# TRIMFIX (P-754(5) + P-759(4) C1/C2/C3 fixes, candidate; label: tuned on H13, in-sample): repair of the G1 closing clause trim. Offline only.
# C1 fix: _REF_TF does not consume leading/trailing whitespace outside brackets, and _filter_refs_TF preserves spacing around kept citations.
# C2 fix: _clauses_TF is bracket-aware (does not split inside [...] or (...)); _REF_TF parses multi-label citations ("Speaker rulings 99/9 and 41/2", "[Speaker ruling 99/9, 41/2]");
# _is_cite_fragment_TF refuses to act when brackets are unbalanced or any unparsed \d+/\d+ token remains; _post_hits_TF adds MALFORMED_CITE (unbalanced brackets, stub citation, glued word).
# C3 fix: backward subordinate-clause removal requires (a) deleted clause does not start with and/but/or or a lead-in, (b) comma separator between subordinate clause and deleted clause,
# and (c) left-boundary detachment from any preceding retained claim (sentence-initial, major separator ;/:/--, explicit clause introducer like "and/but where" not after another sub-clause,
# or a bare conjunction/discourse adverb). Bare ", where/when/if ..." after a comma-separated retained claim is kept conservatively.
# TRIMFIX can be turned off with TRIMFIX_ACTIVE=False (record only). C8 stays record-only: this file contains no C8 code.
TRIMFIX_ACTIVE = True
_SPLIT_TF = re.compile(r"([,;:]\s+|\s+[\u2014\u2013-]\s+)")
_TAIL_TF = re.compile(r"([.!?]+[\"')\]]*)\s*$")
_SUBSTART_TF = re.compile(r"^\s*(?:(?:but|and|or|though|although|however|while|whereas)\s+)?(?:if|where|when|whenever)\b", re.I)
_SUBINTRO_TF = re.compile(r"^\s*(?:but|and|though|although|however|while|whereas)\s+(?:if|where|when|whenever)\b", re.I)
_BARE_INTRO_TF = re.compile(r"^\s*(?:and|but|however|furthermore|moreover|additionally|similarly|otherwise|instead|nevertheless|nonetheless|accordingly|consequently|therefore|conversely|alternatively|meanwhile)\s*$", re.I)
_CONNSTART_TF = re.compile(r"^\s*(?:and|but|or)\b", re.I)
_ORSTART_TF = re.compile(r"^\s*or\b", re.I)
_LEADIN_TF = re.compile(r"^\s*(?:(?:but|and)\s+)?(?:only|unless|provided|subject to|if|with|on condition|conditional|contingent|dependent|depends?|where|when|whenever|except|other than)\b", re.I)
_LBL_CORE_TF = r"(\d+/\d+)((?:\([^)]*\))*)"
_LBL_TF = re.compile(_LBL_CORE_TF)
_HDR_CORE_TF = r"(?:Speaker(?:'s|\u2019s)?\s+rulings?|SRs?)"
_LABLIST_CORE_TF = _LBL_CORE_TF + r"(?:(?:\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+)" + _LBL_CORE_TF + r")*"
_REF_INNER_TF = _HDR_CORE_TF + r"\s+" + _LABLIST_CORE_TF
_REF_BRACK_SQ_TF = r"\[\s*" + _REF_INNER_TF + r"(?:(?:\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+)" + _REF_INNER_TF + r")*\s*\]"
_REF_BRACK_PA_TF = r"\(\s*" + _REF_INNER_TF + r"(?:(?:\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+)" + _REF_INNER_TF + r")*\s*\)"
_REF_UNBR_LIST_TF = _REF_INNER_TF + r"(?:(?:\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+)" + _REF_INNER_TF + r")*"
_REF_TF = re.compile(r"(?:" + _REF_BRACK_SQ_TF + r"|" + _REF_BRACK_PA_TF + r"|" + _REF_UNBR_LIST_TF + r")", re.I)
_REF_SPAN_TF = re.compile(
    r"(?:"
    + _REF_BRACK_SQ_TF + r"(?:(?:\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+)" + _REF_BRACK_SQ_TF + r")*"
    + r"|" + _REF_BRACK_PA_TF + r"(?:(?:\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+)" + _REF_BRACK_PA_TF + r")*"
    + r"|" + _REF_UNBR_LIST_TF
    + r")",
    re.I,
)
_REF_ITEM_TF = re.compile(r"(" + _HDR_CORE_TF + r")\s+(" + _LABLIST_CORE_TF + r")", re.I)
_UNPARSED_LBL_TF = re.compile(r"\d+/\d+")
_BARE_LBL_START_TF = re.compile(r"^\s*(?:(?:and|or)\s+)?[\[(]?\d+/\d+", re.I)
_STUB_CITE_TF = re.compile(r"(?:^|[,;:]\s*)\d+/\d+(?:\([^)]*\))*\s*[\])]?")
_GLUED_CITE_TF = re.compile(r"[A-Za-z](?:Speaker(?:'s|\u2019s)?\s+rulings?|SRs?)\s+\d+/\d+", re.I)
_MAJOR_SEPS_TF = (";", ":", "\u2014", "\u2013", "-")
_CITE_FILLER_TF = frozenset("and or but as stated provided set out in by at under to pursuant per described outlined noted confirmed held ruled according accordance with see also the ruling rulings speaker speakers speaker's sr srs specified established explained indicated recorded expressed".split())
_BARE_CITE_LEAD_TF = _CITE_FILLER_TF | frozenset("cf compare comparing eg ie q qv v including excluding notably especially esp comp cp ibid ib id op cit loc passim et seq ff fn n p pp ch sec s ss para paras art cl reg so sos further furthermore similarly likewise however yet still plus for example instance such namely viz refer referred referring reference references ref refs note noting vide cite cited citing citation citations contra supra infra consult check accord contrast contrasting compared analogous akin parallel generally specifically particularly principally chiefly mainly above below ante post here there earlier later previously too again conversely alternatively except save discussed discussing affirmed affirming followed following quoted quoting applied applying approved approving adopted adopting distinguished distinguishing considered considering examined examining reviewed reviewing addressed addressing mentioned mentioning summarised summarising summarized summarizing reaffirmed reaffirming reiterated reiterating repeated repeating endorsed endorsing upheld upholding supported supporting reflected reflecting contained found reported published detailed elaborated clarified clarifying illustrated covered treated treating interpreted interpreting overruled overruling modified modifying qualified qualifying limited limiting doubted doubting criticised criticising criticized criticizing explained explaining confirming reversing disapproving rejecting relying relied consistent inconsistent contrary on of from regarding concerning re via through into onto about within".split())
_CITE_ABBREV_TAIL_TF = re.compile(r"([,;])\s*((?:[A-Za-z]+\.?\s+){0,4}(?:[A-Za-z]+\.)+)$")
_MID_TF = re.compile(r"[,;:]\s*(?:(?:but|and|or|though|although|however|while|whereas)\s+)?(?:if|where|when|whenever)\b[^,;:]*?,\s*(?:(?:and|but|or)\b|as\s+(?:\w+\s+){0,2}?(?:in|by|at|under|to)\b|pursuant to\b)", re.I)
_INIT_SUB_TF = re.compile(r"^\s*(?:if|where|when|whenever)\b", re.I)
_INIT_BAD_FOLLOW_TF = re.compile(
    r"^\s*(?:(?:and|but|or|nor|yet|so|however|although|though|while|whereas|unless|because|since)\b"
    r"|even\s+(?:though|if)\b"
    r"|as\s+(?:\w+\s+){0,2}?(?:in|by|at|under|to)\b"
    r"|pursuant\s+to\b"
    r"|in\s+accordance\s+with\b"
    r"|according\s+to\b"
    r"|(?:under|per|see(?:\s+also)?)\s+[\[(]?(?:Speaker(?:'s|\u2019s)?\s+rulings?|SRs?|SO|Standing\s+Orders?)\b)",
    re.I,
)
_INIT_PAREN_INS_TF = re.compile(
    r"^\s*(?:in|on|at|by|for|with|without|during|under|over|through|after|before|when|while|where|if|unless|as|though|although|however|having|being|acting|sitting|which|who|whom|whose|whether|notwithstanding|including|excluding|subject\s+to|pursuant\s+to|according\s+to|in\s+accordance\s+with)\b",
    re.I,
)
_INIT_PARTICIPLE_END_TF = re.compile(r"\b[a-z]{3,}(?:ing|ed)\s*$", re.I)
_INIT_SUB_FOLLOW_TF = re.compile(
    r"^\s*(?:(?:if|where|when|whenever|wherever|until|till|before|after|whether|once|lest|whilst|albeit|whereby|wherein|whereupon|as)\b"
    r"|provided(?:\s+that)?\b"
    r"|providing(?:\s+that)?\b"
    r"|assuming(?:\s+that)?\b"
    r"|supposing(?:\s+that)?\b"
    r"|considering(?:\s+that)?\b"
    r"|granted(?:\s+that)?\b|granting(?:\s+that)?\b"
    r"|presuming(?:\s+that)?\b"
    r"|notwithstanding(?:\s+that)?\b"
    r"|given\s+that\b"
    r"|seeing\s+(?:that|as)\b"
    r"|in\s+order\s+that\b"
    r"|now\s+that\b"
    r"|(?:as|so)\s+(?:long|soon|far)\s+as\b"
    r"|as\s+(?:though|if)\b"
    r"|in\s+case(?:\s+that)?\b"
    r"|except\s+(?:when|if|that|where)\b"
    r"|save\s+(?:when|if|that|where)\b"
    r"|insofar\s+as\b|inasmuch\s+as\b|forasmuch\s+as\b|insomuch\s+as\b"
    r"|on\s+condition(?:\s+that)?\b"
    r"|in\s+the\s+event(?:\s+that)?\b"
    r"|by\s+the\s+time(?:\s+that)?\b"
    r"|the\s+(?:moment|instant)(?:\s+that)?\b"
    r"|(?:every|each)\s+time(?:\s+that)?\b"
    r"|no\s+matter\s+(?:how|what|who|when|where|which|whether)\b"
    r"|(?:regardless|irrespective)\s+of\s+whether\b"
    r"|to\s+the\s+extent(?:\s+that)?\b"
    r"|on\s+the\s+(?:grounds?|basis|understanding|assumption|footing|premise)\s+that\b"
    r"|(?:despite|in\s+spite\s+of)\s+the\s+fact\s+that\b"
    r"|(?:in|such)\s+that\b"
    r"|for\s+fear(?:\s+that)?\b"
    r"|even\s+(?:when|where|after|before|until|till|once|as|while|whilst)\b"
    r"|only\s+(?:if|when|where|after|before|until|till|once|because|while|whilst|so\s+long\s+as)\b)",
    re.I,
)
_STANDALONE_SUB_START_TF = re.compile(
    r"^\s*(?:(?:if|where|when|whenever|wherever|unless|because|although|though|while|whilst|whereas|whether|lest|albeit)\b"
    r"|even\s+(?:though|if|when|where|after|before|until|till|once|as|while|whilst)\b"
    r"|provided(?:\s+that)?\b"
    r"|providing(?:\s+that)?\b"
    r"|assuming(?:\s+that)?\b"
    r"|supposing(?:\s+that)?\b"
    r"|considering(?:\s+that)?\b"
    r"|granted(?:\s+that)?\b|granting(?:\s+that)?\b"
    r"|presuming(?:\s+that)?\b"
    r"|notwithstanding\s+that\b"
    r"|given\s+that\b"
    r"|seeing\s+(?:that|as)\b"
    r"|in\s+order\s+that\b"
    r"|now\s+that\b"
    r"|(?:as|so)\s+(?:long|soon|far)\s+as\b"
    r"|as\s+(?:though|if)\b"
    r"|so\s+that\b"
    r"|in\s+case(?:\s+that)?\b"
    r"|except\s+(?:when|if|that|where)\b"
    r"|save\s+(?:when|if|that|where)\b"
    r"|insofar\s+as\b|inasmuch\s+as\b|forasmuch\s+as\b|insomuch\s+as\b"
    r"|on\s+condition(?:\s+that)?\b"
    r"|in\s+the\s+event(?:\s+that)?\b"
    r"|by\s+the\s+time(?:\s+that)?\b"
    r"|the\s+(?:moment|instant)(?:\s+that)?\b"
    r"|(?:every|each)\s+time(?:\s+that)?\b"
    r"|no\s+matter\s+(?:how|what|who|when|where|which|whether)\b"
    r"|(?:regardless|irrespective)\s+of\s+whether\b"
    r"|to\s+the\s+extent(?:\s+that)?\b"
    r"|on\s+the\s+(?:grounds?|basis|understanding|assumption|footing|premise)\s+that\b"
    r"|(?:despite|in\s+spite\s+of)\s+the\s+fact\s+that\b"
    r"|(?:in|such)\s+that\b"
    r"|for\s+fear(?:\s+that)?\b"
    r"|only\s+(?:if|when|where|after|before|until|till|once|because|while|whilst)\b)",
    re.I,
)
_STANDALONE_PREP_SUB_TF = re.compile(r"^\s*(?:until|till|before|after|once|since|as)\b", re.I)
_INIT_ORPHAN_START_TF = re.compile(
    "(?:" + _INIT_SUB_TF.pattern + "|" + _STANDALONE_SUB_START_TF.pattern + "|" + _STANDALONE_PREP_SUB_TF.pattern + ")",
    re.I,
)
_BARE_SUB_TF = re.compile(
    r"^\s*(?:(?:but|and|or|though|although|however|while|whereas)\s+)?(?:if|where|when|whenever)\s*$",
    re.I,
)
_FINITE_AUX_TF = re.compile(
    r"\b(?:is|are|was|were|am|has|have|had|will|would|shall|should|may|might|can|could|must|do|does|did"
    r"|cannot|can't|won't|don't|doesn't|didn't|isn't|aren't|wasn't|weren't|hasn't|haven't|hadn't)\b",
    re.I,
)
_INIT_HAVING_BEING_TF = re.compile(r"\b(?:having|being)\b", re.I)
_INIT_UNAMBIG_PART_TF = re.compile(
    r"\b(?:given|taken|written|spoken|chosen|known|done|gone|begun|broken|drawn|driven|fallen"
    r"|forgotten|forgiven|frozen|hidden|proven|risen|shaken|shown|stolen|sworn|thrown"
    r"|undertaken|withdrawn|seen|borne|worn|torn|beaten|bitten|eaten|overtaken|overthrown)\b",
    re.I,
)
_INIT_TRANS_IRR_PART_END_TF = re.compile(
    r"\b(?:made|held|kept|left|sent|built|paid|sold|spent|told|found|brought|caught|dealt|lost"
    r"|sought|struck|taught|heard|led|set|put|laid|withheld|upheld|bound|cast|cut|shut|split|spread)\s*$",
    re.I,
)
_INIT_PASSIVE_PART_BY_TF = re.compile(
    r"\b(?:[a-z]{3,}ed|made|held|kept|left|sent|built|paid|sold|spent|told|found|brought|caught|dealt|lost"
    r"|sought|struck|taught|heard|led|set|put|laid|withheld|upheld|bound|cast)\s+by\b",
    re.I,
)
_INIT_BARE_SG_PART_PP_TF = re.compile(
    r"^\s*(?!(?:the|a|an|this|that|these|those|its|their|his|her|our|each|every|all|both|no|any|some)\b)"
    r"(?:[a-z'-]*(?:[a-rt-z]|ss|us|is)\s+){1,3}"
    r"(?:(?:duly|properly|formally|already|previously|first|recently|newly)\s+)?"
    r"(?:[a-z]{3,}ed|made|held|kept|left|sent|built|paid|sold|spent|told|found|brought|caught|dealt|lost"
    r"|sought|struck|taught|heard|led|set|put|laid|withheld|upheld|bound|cast)\s+"
    r"(?:to|in|on|at|for|with|from|by|of|under|into|onto|over|through|against|upon|before|after|during)\b",
    re.I,
)
_INIT_PART_OBJ_TF = re.compile(
    r"^\s*(?:(?:the|a|an|this|that|these|those|its|their|his|her|our|each|every|all|both|no|any|some)\s+)?"
    r"(?!(?:the|a|an|this|that|these|those|its|their|his|her|our|each|every|all|both|no|any|some)\b)"
    r"(?:[a-z'-]+\s+){1,3}?(?!standing\b)([a-z]{3,}ing)\s+(.+?)\s*$",
    re.I,
)
_NON_3SG_S_TF = re.compile(r"^(?:[A-Z].*|.*(?:ss|us|is|ous|ics|ness|less))$")
_FINITE_ONLY_PAST_TF = re.compile(
    r"\b(?:spoke|took|gave|came|went|saw|wrote|chose|knew|fell|ran|drew|began|broke|drove"
    r"|forgot|forgave|froze|hid|rose|shook|stole|swore|threw|withdrew)\b",
    re.I,
)
_PAST_ED_OR_IRR_TF = re.compile(
    r"^(?:[a-z]{3,}ed|met|made|held|said|took|gave|came|went|saw|wrote|spoke|chose|knew|fell|kept|left|sent"
    r"|built|paid|sold|spent|stood|told|won|found|brought|caught|dealt|felt|fought|lost|meant"
    r"|sought|struck|taught|thought|understood|ran|sat|set|put|laid|drew|read)$",
    re.I,
)
_APPOS_PREP_TF = frozenset("to in on at for with from by of under into onto over through against upon before after during between among within without regarding concerning per via as".split())
_APPOS_DET_TF = frozenset("a an the this that these those its their his her our my your each every any some such another one both all".split())
_PRON_DET_TF = frozenset("those these one ones all both some any each none others".split())
_APPOS_PARTICLE_TF = frozenset("up down out off in on over away back forth forward apart aside through to for about around together".split())
_APPOS_NP_PART_TF = frozenset("called named termed styled titled entitled dubbed deemed labelled labeled given granted assigned awarded afforded accorded denied refused shown sent told".split())
_SUBJ_START_TOKS_TF = _APPOS_DET_TF | frozenset("it they he she we there members owners ministers parliament voting".split())
_NOM_PRON_TF = frozenset("i we they he she who".split())
_ADJ_WORDS_TF = frozenset("senior junior select new old other former current present next last first second third main major minor key chief deputy joint sole full local public private two three four five several many few certain various further extra more most same such general special ordinary regular normal standard proper valid eligible permanent interim acting standing sitting voting backbench frontbench government opposition parliamentary statutory official formal relevant appropriate affected concerned independent additional".split())
_ADJ_SUFFIX_TF = re.compile(r"^[a-z]{3,}(?:al|ive|ous|ary|ory|ble|ful|ic|ed|ing|ant|ent)$", re.I)
_PLURAL_NOUN_TF = frozenset("members ministers owners representatives committees officials officers clerks speakers parties whips voters witnesses bodies panels councils chambers sittings sessions debates divisions papers documents rulings bills motions amendments petitions submissions procedures provisions sections clauses paragraphs items cases decisions reasons conditions requirements duties powers functions rights proposals recommendations persons individuals agencies departments ministries authorities regulations statutes laws policies notices applications complaints objections proceedings hearings inquiries resolutions directions guidelines standards principles practices precedents sources references citations delegates senators deputies commissioners directors trustees advisers advisors citizens".split())
_BARE_PART_ADV_TF = r"(?:(?:duly|properly|formally|already|previously|first|recently|newly|also|not|never|still|now|currently|presently|jointly|specially|expressly|specifically|generally|solely|chiefly|primarily|originally|subsequently|thereafter|otherwise)\s+)?"
_BARE_PAST_PART_INIT_TF = re.compile(
    r"^\s*" + _BARE_PART_ADV_TF
    + r"((?:[a-z]+-)?[a-z]{3,}ed|made|remade|held|withheld|upheld|beheld|kept|left|sent|built|rebuilt|paid|repaid|sold|resold|spent|told|retold|found|brought|caught|dealt|lost"
    r"|sought|struck|taught|heard|overheard|led|misled|set|reset|put|laid|overlaid|bound|unbound|cast|recast|cut|shut|split|spread"
    r"|given|forgiven|taken|undertaken|overtaken|mistaken|written|spoken|chosen|known|done|undone|outdone|gone|undergone|begun|broken|drawn|withdrawn|driven|fallen"
    r"|forgotten|frozen|hidden|overridden|forbidden|ridden|proven|risen|arisen|shaken|shown|stolen|sworn|thrown|overthrown"
    r"|seen|overseen|foreseen|borne|born|worn|torn|woken|woven|understood|misunderstood|withstood|read|said)\b",
    re.I,
)
_BARE_PAST_PART_COMP_TF = _APPOS_PREP_TF | _APPOS_PARTICLE_TF | frozenset("until till unless when where while though although if and or not only jointly solely earlier later previously recently thereafter hereunder thereunder".split())
_BARE_PRES_PART_INIT_TF = re.compile(
    r"^\s*" + _BARE_PART_ADV_TF + r"(?!standing\s+(?:orders?|committees?|rules?|practice|procedures?)\b)([a-z]{3,}ing)\s+(.+?)\s*$",
    re.I,
)
_POSTURAL_ING_TF = frozenset("standing remaining appearing being becoming seeming".split())
_COORD_COND_TF = re.compile(r"^\s*(?:and|or)\b", re.I)
_INIT_NEW_SUBJ_TF = re.compile(r"^\s*(?:the|a|an|this|that|these|those|it|they|he|she|we|members?|owners?|ministers?)\b", re.I)
_INIT_ORPHAN_TF = re.compile(
    r"^\s*(?:if|where|when|whenever)\b[^,;:\u2014\u2013]*?"
    r"(?:(?:[;:\u2014\u2013]|\s+-\s+)"
    r"|\s*,\s*(?:(?:and|but|or|yet|so|however|although|though)\b"
    r"|as\s+(?:\w+\s+){0,2}?(?:in|by|at|under|to)\b"
    r"|pursuant\s+to\b"
    r"|in\s+accordance\s+with\b"
    r"|according\s+to\b"
    r"|(?:under|per|see(?:\s+also)?)\s+[\[(]?(?:Speaker(?:'s|\u2019s)?\s+rulings?|SRs?|SO|Standing\s+Orders?)\b))",
    re.I,
)

def _has_bare_cite_lbl_TF(c):
    rest = _REF_TF.sub(" ", c)
    m = _UNPARSED_LBL_TF.search(rest)
    if not m:
        return False
    lead = re.sub(r"\b([a-z])\.(?=[a-z](?:\.|\b))", r"\1", rest[:m.start()].lower())
    toks = re.findall(r"[a-z']+", lead)
    return all(t in _BARE_CITE_LEAD_TF for t in toks)

def _tidy_TF(out):
    return re.sub(r"[\s,;:\u2014\u2013-]*(?:\b(?:but|and|or|though|although|however|while|whereas)\b)?[\s,;:\u2014\u2013-]*$", "", out, flags=re.I).strip()

def _is_cite_fragment_TF(c):
    if c.count("[") != c.count("]") or c.count("(") != c.count(")"):
        return False
    if not _REF_TF.search(c):
        return False
    rest = _REF_TF.sub(" ", c).lower()
    if _UNPARSED_LBL_TF.search(rest):
        return False
    return all(t in _CITE_FILLER_TF for t in re.findall(r"[a-z']+", rest))

def _refs_TF(c):
    out = []
    for m in _REF_TF.finditer(c):
        for lm in _LBL_TF.finditer(m.group(0)):
            out.append(lm.group(1).lower())
    return out

def _singularize_hdr_TF(hdr):
    if re.search(r"rulings$", hdr, re.I):
        return hdr[:-1]
    if re.fullmatch(r"SRs", hdr, re.I):
        return hdr[:-1]
    return hdr

def _join_list_TF(items):
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]

def _filter_match_TF(m_text, flagged):
    s = m_text.strip()
    lbr, rbr = "", ""
    if (s.startswith("[") and s.endswith("]")) or (s.startswith("(") and s.endswith(")")):
        lbr, rbr, s = s[0], s[-1], s[1:-1].strip()
    rebuilt_items = []
    for im in _REF_ITEM_TF.finditer(s):
        hdr, lablist = im.group(1), im.group(2)
        kept_labs = [lm.group(0) for lm in _LBL_TF.finditer(lablist) if lm.group(1).lower() not in flagged]
        if not kept_labs:
            continue
        hdr_out = _singularize_hdr_TF(hdr) if len(kept_labs) == 1 else hdr
        rebuilt_items.append(hdr_out + " " + _join_list_TF(kept_labs))
    if not rebuilt_items:
        return None
    return lbr + _join_list_TF(rebuilt_items) + rbr

def _filter_refs_TF(c, flagged):
    ms = list(_REF_TF.finditer(c))
    if not ms:
        return c
    kept_parts = []
    changed = False
    for m in ms:
        labs = [lm.group(1).lower() for lm in _LBL_TF.finditer(m.group(0))]
        if any(l in flagged for l in labs):
            changed = True
            rep = _filter_match_TF(m.group(0), flagged)
            if rep is not None:
                kept_parts.append(rep)
        else:
            kept_parts.append(m.group(0).strip())
    if not changed or not kept_parts:
        return c
    joined = _join_list_TF(kept_parts)
    prefix = c[:ms[0].start()]
    suffix = c[ms[-1].end():]
    if prefix and prefix[-1].isalnum() and joined and joined[0].isalnum():
        prefix += " "
    if suffix and suffix[0].isalnum() and joined and joined[-1].isalnum():
        suffix = " " + suffix
    return prefix + joined + suffix

def _clauses_TF(sent):
    m = _TAIL_TF.search(sent)
    tail = m.group(1) if m else "."
    core = sent[:m.start()] if m else sent
    clauses, seps = [], []
    last = 0
    ref_spans = [(rm.start(), rm.end()) for rm in _REF_SPAN_TF.finditer(core)]
    dsq = dpa = 0
    pos = 0
    for sm in _SPLIT_TF.finditer(core):
        for ch in core[pos:sm.start()]:
            if ch == "[": dsq += 1
            elif ch == "]": dsq = max(0, dsq - 1)
            elif ch == "(": dpa += 1
            elif ch == ")": dpa = max(0, dpa - 1)
        pos = sm.start()
        in_ref = any(rs < sm.start() < re_ for rs, re_ in ref_spans)
        if dsq == 0 and dpa == 0 and not in_ref:
            clauses.append(core[last:sm.start()])
            seps.append(sm.group(0))
            last = sm.end()
        for ch in core[pos:sm.end()]:
            if ch == "[": dsq += 1
            elif ch == "]": dsq = max(0, dsq - 1)
            elif ch == "(": dpa += 1
            elif ch == ")": dpa = max(0, dpa - 1)
        pos = sm.end()
    clauses.append(core[last:])
    return clauses, seps, tail

def trimfix_plan(orig_closing, new_closing, flagged):
    """-> (repaired_closing or None, info dict). None + info['reason'] when G1's clause trim cannot be aligned or nothing needs repair."""
    info = {"reason": "", "orphan_removed": 0, "cite_removed": 0, "cite_filtered": 0, "major_sep_orphan": False}
    oc, os_, otail = _clauses_TF(orig_closing)
    nc, _ns, _nt = _clauses_TF(new_closing)
    pos, kept = 0, []
    for ci, c in enumerate(nc):
        hit = None
        for j in range(pos, len(oc)):
            same = oc[j].strip() == c.strip()
            if not same and ci == len(nc) - 1 and c.strip() and oc[j].strip().startswith(c.strip()):
                same = True
            if same:
                hit = j
                break
        if hit is None:
            info["reason"] = "not_aligned"
            return None, info
        kept.append(hit)
        pos = hit + 1
    if not kept:
        info["reason"] = "not_aligned"
        return None, info
    D = set(range(len(oc))) - set(kept)
    if not D:
        info["reason"] = "nothing_deleted"
        return None, info
    D0 = set(D)
    # backward (C3-safe): the condition clause of a deleted clause (where/when/whenever/if), only when
    # syntax detaches it from any preceding retained claim and links it as protasis of the deleted clause.
    changed = True
    while changed:
        changed = False
        for a in sorted(D):
            if a - 1 < 0 or (a - 1) in D or not _SUBSTART_TF.match(oc[a - 1]):
                continue
            if _ORSTART_TF.match(oc[a - 1]) or _LEADIN_TF.match(oc[a]) or _CONNSTART_TF.match(oc[a]):
                continue   # "or if ..." is a coordinate alternative; a deleted lead-in or "and/but/or ..." clause cannot be the apodosis of oc[a - 1]
            if os_[a - 1].strip() != ",":
                continue   # protasis and apodosis are separated by a comma, not ";"/":"/"--"
            if a - 1 > 0:
                prev_sep_major = os_[a - 2].strip() in (";", ":", "\u2014", "\u2013", "-")
                has_subintro = bool(_SUBINTRO_TF.match(oc[a - 1])) and not bool(_SUBSTART_TF.match(oc[a - 2]))
                prev_bare_intro = bool(_BARE_INTRO_TF.match(oc[a - 2])) and (a - 3 < 0 or not bool(_SUBSTART_TF.match(oc[a - 3])))
                if not (prev_sep_major or has_subintro or prev_bare_intro):
                    continue
            b = a
            while (b + 1) in D:
                b += 1
            nxt = b + 1
            if a - 1 == 0:
                nxt2 = nxt
                while nxt2 < len(oc) and (nxt2 in D or _is_cite_fragment_TF(oc[nxt2])):
                    nxt2 += 1
                if nxt2 < len(oc) and not _SUBSTART_TF.match(oc[nxt2]):
                    if any(os_[k].strip() in _MAJOR_SEPS_TF for k in range(b, nxt2)):
                        info["major_sep_orphan"] = True
                    continue   # C3-R1/C3-R2/D1/D2: keep sentence-initial condition; orphan junctions caught by _init_orphan_TF/major_sep_orphan
            if nxt >= len(oc) or nxt in D or _CONNSTART_TF.match(oc[nxt]) or _is_cite_fragment_TF(oc[nxt]) or _SUBSTART_TF.match(oc[nxt]):
                D.add(a - 1); info["orphan_removed"] += 1; changed = True
                break
    # forward: citation fragment of the deleted claim, when every ruling label it names is a flagged label
    rewritten = {}
    for b in sorted(i for i in D if (i + 1) not in D):
        j = b + 1
        while j < len(oc) and j not in D and _is_cite_fragment_TF(oc[j]):
            labs = _refs_TF(oc[j])
            if labs and all(l in flagged for l in labs):
                if j + 1 < len(oc) and (j + 1) not in D and (_BARE_LBL_START_TF.match(oc[j + 1]) or _has_bare_cite_lbl_TF(oc[j + 1]) or _UNPARSED_LBL_TF.search(_REF_TF.sub(" ", oc[j + 1]))):
                    break   # C2-R1/C2-R2/D3 guard: deleting oc[j] would strand a headerless bare label or unparsed N/N in oc[j + 1]
                D.add(j); info["cite_removed"] += 1; j += 1
                continue
            if any(l in flagged for l in labs):
                rep = _filter_refs_TF(oc[j], flagged)
                if rep != oc[j]:
                    rewritten[j] = rep; info["cite_filtered"] += 1
            break
    if D == D0 and not rewritten:
        info["reason"] = "nothing_to_repair"
        return None, info
    keep_idx = [i for i in range(len(oc)) if i not in D]
    if not keep_idx or all(_is_cite_fragment_TF(rewritten.get(i, oc[i])) for i in keep_idx):
        info["reason"] = "nothing_left"
        return None, info
    out = ""
    for n, i in enumerate(keep_idx):
        out += rewritten.get(i, oc[i])
        if n < len(keep_idx) - 1:
            if keep_idx[n + 1] == i + 1:
                out += os_[i]
            else:
                prev_sep = os_[keep_idx[n + 1] - 1]
                out += prev_sep if prev_sep.strip() in _MAJOR_SEPS_TF else ", "
    out = _tidy_TF(out)
    out = re.sub(r"^\s*(?:and|but|or)\s+", "", out, flags=re.I)
    if out and out[0].islower() and orig_closing[:1].isupper():
        out = out[0].upper() + out[1:]
    if len(out.split()) < 3:
        info["reason"] = "too_short"
        return None, info
    return out + (otail if not out.endswith((".", "!", "?")) else ""), info

def _stranded_cites_TF(closing, body, flagged):
    srcs = G.parse_sources(body)
    return sorted(srcs[j]["label"] for j in G.cited(G.norm(closing), srcs) if srcs[j]["kind"] == "SR" and srcs[j]["label"] in flagged)

def _norm_keepcase_TF(s):
    s = G.unicodedata.normalize("NFKC", s)
    s = s.replace("\u2018", "'").replace("\u2019", "'").replace("\u201c", '"').replace("\u201d", '"')
    s = re.sub(r"[*_`]", "", s).replace("\u00a0", " ")
    return re.sub(r"\s+", " ", s).strip()

def _is_adj_like_TF(t):
    tl = t.lower()
    if tl in _ADJ_WORDS_TF:
        return True
    return bool(t.islower() and _ADJ_SUFFIX_TF.match(t))

def _is_participle_tok_TF(t):
    tl = t.lower()
    if _PAST_ED_OR_IRR_TF.match(t) or (tl.endswith("ed") and len(tl) >= 5 and "-" in tl):
        return True
    if tl.endswith("ing") and len(tl) >= 5:
        return True
    return bool(_BARE_PAST_PART_INIT_TF.fullmatch(t))

def _has_3sg_s_tok_TF(toks, allow_plural_noun=False):
    for i, t in enumerate(toks):
        if t.endswith("s") and not t.endswith("'s") and not _NON_3SG_S_TF.match(t) and t.lower() not in _APPOS_PREP_TF:
            # A word immediately after a preposition (e.g. "of representatives", "under orders") cannot be a finite verb
            if i > 0 and toks[i - 1].lower() in _APPOS_PREP_TF:
                continue
            if allow_plural_noun:
                if i == len(toks) - 1:
                    continue
                if i > 0 and (toks[i - 1].lower() in _APPOS_DET_TF or toks[i - 1].endswith("'s") or toks[i - 1].endswith("s'")):
                    continue
                if toks[i + 1].lower() in _APPOS_PREP_TF:
                    continue
                if _is_participle_tok_TF(toks[i + 1]):
                    continue
            return True
    return False

def _is_verbless_subj_TF(subj):
    toks = re.findall(r"[A-Za-z0-9'/-]+", subj)
    if not toks or len(toks) > 16:
        return False
    if _FINITE_AUX_TF.search(subj) or _FINITE_ONLY_PAST_TF.search(subj):
        return False
    last = toks[-1]
    if last.endswith("s") and not last.endswith("'s") and not _NON_3SG_S_TF.match(last):
        is_plural_np = (
            len(toks) == 1
            or toks[-2].lower() in (_APPOS_DET_TF | _APPOS_PREP_TF)
            or toks[-2].endswith("'s")
            or toks[-2].endswith("s'")
            or _is_adj_like_TF(toks[-2])
            or last.lower() in _PLURAL_NOUN_TF
        )
        if not is_plural_np:
            return False
    for i, t in enumerate(toks):
        if _PAST_ED_OR_IRR_TF.match(t):
            is_prenom = (
                t.lower().endswith("ed")
                and i < len(toks) - 1
                and toks[i + 1].lower() not in (_APPOS_PREP_TF | _APPOS_DET_TF)
            )
            if not is_prenom:
                return False
    return True

def _is_verbless_protasis_TF(seg):
    m = _SUBSTART_TF.match(seg) or _INIT_ORPHAN_START_TF.match(seg)
    if not m:
        return False
    subj = seg[m.end():].strip()
    return bool(subj) and _is_verbless_subj_TF(subj)

def _is_appositive_np_TF(seg, allow_postnom_part=False):
    toks = re.findall(r"[A-Za-z0-9'/-]+", seg)
    if len(toks) < 3 or len(toks) > 16:
        return False
    dets = _APPOS_DET_TF if allow_postnom_part else ("a", "an", "the")
    starts_det = toks[0].lower() in dets
    starts_poss = allow_postnom_part and any(t.endswith("'s") or t.endswith("s'") for t in toks[:3])
    starts_bare_pl = (
        allow_postnom_part
        and toks[0].endswith("s")
        and not toks[0].endswith("'s")
        and not _NON_3SG_S_TF.match(toks[0])
        and (_is_participle_tok_TF(toks[1]) or toks[1].lower() in _APPOS_PREP_TF)
    )
    starts_proper = (
        allow_postnom_part
        and toks[0][0].isupper()
        and any(t.lower() in _APPOS_PREP_TF or _is_participle_tok_TF(t) for t in toks[1:])
    )
    if not (starts_det or starts_poss or starts_bare_pl or starts_proper):
        return False
    body = toks[1:]
    if _FINITE_ONLY_PAST_TF.search(seg) or _has_3sg_s_tok_TF(body, allow_plural_noun=allow_postnom_part):
        return False
    allow_i0_part = allow_postnom_part and (toks[0].lower() in _PRON_DET_TF or starts_bare_pl)
    for i, t in enumerate(body):
        if _PAST_ED_OR_IRR_TF.match(t) or (t.lower().endswith("ed") and "-" in t):
            # Allow prenominal -ed adjective before a noun/adj (not followed by a preposition or determiner/pronoun)
            is_prenom_ed = (
                t.lower().endswith("ed")
                and i < len(body) - 1
                and body[i + 1].lower() not in (_APPOS_PREP_TF | _APPOS_DET_TF | {"it", "them", "him", "us", "me"})
            )
            is_postnom_part = False
            if allow_postnom_part and (i > 0 or allow_i0_part):
                if i == len(body) - 1:
                    is_postnom_part = True
                elif body[i + 1].lower() in _APPOS_PREP_TF:
                    is_postnom_part = True
                elif t.lower() in _APPOS_NP_PART_TF:
                    is_postnom_part = True
                elif (
                    i + 2 < len(body)
                    and body[i + 1].lower() in _APPOS_PARTICLE_TF
                    and body[i + 2].lower() in _APPOS_PREP_TF
                ):
                    is_postnom_part = True
            if not (is_prenom_ed or is_postnom_part):
                return False
    return True

def _is_nonfinite_paren_TF(seg, allow_postnom_part=False):
    if _FINITE_AUX_TF.search(seg):
        return False
    if _INIT_PARTICIPLE_END_TF.search(seg):
        return True
    if _INIT_HAVING_BEING_TF.search(seg) or _INIT_UNAMBIG_PART_TF.search(seg) or _INIT_TRANS_IRR_PART_END_TF.search(seg):
        return True
    if _INIT_PASSIVE_PART_BY_TF.search(seg) or _INIT_BARE_SG_PART_PP_TF.match(seg):
        return True
    m_pp = _BARE_PAST_PART_INIT_TF.match(seg)
    if m_pp and not _FINITE_ONLY_PAST_TF.search(seg):
        after_toks = re.findall(r"[A-Za-z0-9'/-]+", seg[m_pp.end():])
        if not _has_3sg_s_tok_TF(after_toks, allow_plural_noun=allow_postnom_part):
            if not after_toks or after_toks[0].lower() in _BARE_PAST_PART_COMP_TF:
                return True
            if allow_postnom_part and (
                after_toks[0].lower() in _APPOS_DET_TF
                or m_pp.group(1).lower() in _APPOS_NP_PART_TF
            ):
                return True
    m_bp = _BARE_PRES_PART_INIT_TF.match(seg)
    if m_bp:
        ing_w, comp = m_bp.group(1).lower(), m_bp.group(2)
        comp_toks = re.findall(r"[A-Za-z0-9'/-]+", comp)
        if comp_toks and not _FINITE_ONLY_PAST_TF.search(comp):
            if not _has_3sg_s_tok_TF(comp_toks, allow_plural_noun=allow_postnom_part):
                c0 = comp_toks[0]
                c0_is_ed_prenom = (
                    c0.lower().endswith("ed")
                    and len(comp_toks) >= 2
                    and comp_toks[1].lower() not in (_APPOS_PREP_TF | _APPOS_DET_TF)
                )
                c0_is_postural_ed = ing_w in _POSTURAL_ING_TF and _is_participle_tok_TF(c0)
                c0_is_fin = (
                    (not allow_postnom_part and c0.endswith("s") and not c0.endswith("'s") and not _NON_3SG_S_TF.match(c0))
                    or (bool(_PAST_ED_OR_IRR_TF.match(c0)) and not c0_is_ed_prenom and not c0_is_postural_ed)
                )
                if not c0_is_fin:
                    return True
    m_po = _INIT_PART_OBJ_TF.match(seg)
    if m_po:
        comp = m_po.group(2)
        comp_toks = re.findall(r"[A-Za-z0-9'/-]+", comp)
        has_pred_s = any(
            t.endswith("s") and not t.endswith("'s") and not _NON_3SG_S_TF.match(t) and i < len(comp_toks) - 1
            and comp_toks[i + 1].lower() in (_APPOS_PREP_TF | {"the", "a", "an", "it", "them", "this", "that"})
            for i, t in enumerate(comp_toks)
        )
        if not _FINITE_ONLY_PAST_TF.search(comp) and not has_pred_s:
            return True
    if _is_appositive_np_TF(seg, allow_postnom_part=allow_postnom_part):
        return True
    return False

def _is_init_paren_TF(seg, allow_postnom_part=False):
    if _INIT_PAREN_INS_TF.match(seg) or len(seg.split()) <= 3:
        return True
    return _is_nonfinite_paren_TF(seg, allow_postnom_part=allow_postnom_part)

def _is_bare_sub_paren_TF(seg):
    if _INIT_PAREN_INS_TF.match(seg):
        return True
    if _is_nonfinite_paren_TF(seg, allow_postnom_part=False):
        return True
    return len(seg.split()) <= 3 and not _INIT_NEW_SUBJ_TF.match(seg)

def _sub_orphan_at_TF(cs, seps, start):
    idx = start
    while idx + 1 < len(cs):
        # E3: advance past coordinated condition clauses ("If A, and B, ..." / "If A, or if B, ...")
        while idx + 2 < len(cs) and seps[idx].strip() == "," and _COORD_COND_TF.match(cs[idx + 1]):
            idx += 1
        bare_sub = bool(_BARE_SUB_TF.match(cs[idx]))
        verbless = (not bare_sub) and _is_verbless_protasis_TF(cs[idx])
        paren_fn = _is_bare_sub_paren_TF if bare_sub else (lambda s, _v=verbless: _is_init_paren_TF(s, _v))
        is_paired_dash = (
            seps[idx].strip() in ("\u2014", "\u2013", "-")
            and idx + 2 < len(cs)
            and seps[idx + 1].strip() == seps[idx].strip()
            and paren_fn(cs[idx + 1])
        )
        if seps[idx].strip() in _MAJOR_SEPS_TF and not is_paired_dash:
            return True
        if not is_paired_dash and (_INIT_BAD_FOLLOW_TF.match(cs[idx + 1]) or _is_cite_fragment_TF(cs[idx + 1]) or _has_bare_cite_lbl_TF(cs[idx + 1])):
            return True
        # v41 Class 2 / v43 Group E: subordinate-only followers; orphan if final or before major sep, otherwise advance past intervening sub-clause
        if not is_paired_dash and not verbless and _INIT_SUB_FOLLOW_TF.match(cs[idx + 1]) and not _is_fronted_pp_main_TF(cs[idx + 1]):
            if idx + 1 == len(cs) - 1 or seps[idx + 1].strip() in _MAJOR_SEPS_TF:
                return True
            idx += 1
            continue
        # D2 / E2 / v41 Class 4 / v42 Groups A-C,F / v43 Group C: internal-comma or paired-dash parentheticals inside protasis (or after bare "If,")
        advanced_coord = False
        if seps[idx].strip() == "," or is_paired_dash:
            open_sep = seps[idx].strip()
            p = idx + 1
            while p + 1 < len(cs) and seps[p].strip() == open_sep and paren_fn(cs[p]):
                if p + 2 == len(cs):
                    if bare_sub:
                        return True
                    break
                tail = cs[p + 1]
                if bare_sub or len(tail.split()) <= 2 or not _INIT_NEW_SUBJ_TF.match(tail):
                    if seps[p + 1].strip() == "," and _COORD_COND_TF.match(cs[p + 2]) and p + 3 < len(cs):
                        idx = p + 2
                        advanced_coord = True
                        break
                    if (
                        seps[p + 1].strip() in _MAJOR_SEPS_TF
                        or _INIT_BAD_FOLLOW_TF.match(cs[p + 2])
                        or _is_cite_fragment_TF(cs[p + 2])
                        or _has_bare_cite_lbl_TF(cs[p + 2])
                    ):
                        return True
                    if _INIT_SUB_FOLLOW_TF.match(cs[p + 2]) and not _is_fronted_pp_main_TF(cs[p + 2]):
                        if p + 2 == len(cs) - 1 or seps[p + 2].strip() in _MAJOR_SEPS_TF:
                            return True
                        idx = p + 2
                        advanced_coord = True
                        break
                    # v42 Group F: bare subordinator + paren + verb-less subject + inner paren(s) + verb + bad follower
                    if bare_sub and _is_verbless_subj_TF(tail) and seps[p + 1].strip() == ",":
                        q = p + 2
                        while q + 1 < len(cs) and seps[q].strip() == "," and _is_init_paren_TF(cs[q], True):
                            if q + 2 == len(cs):
                                break
                            tail2 = cs[q + 1]
                            if len(tail2.split()) <= 2 or not _INIT_NEW_SUBJ_TF.match(tail2):
                                if seps[q + 1].strip() == "," and _COORD_COND_TF.match(cs[q + 2]) and q + 3 < len(cs):
                                    idx = q + 2
                                    advanced_coord = True
                                    break
                                if (
                                    seps[q + 1].strip() in _MAJOR_SEPS_TF
                                    or _INIT_BAD_FOLLOW_TF.match(cs[q + 2])
                                    or _is_cite_fragment_TF(cs[q + 2])
                                    or _has_bare_cite_lbl_TF(cs[q + 2])
                                ):
                                    return True
                                if _INIT_SUB_FOLLOW_TF.match(cs[q + 2]) and not _is_fronted_pp_main_TF(cs[q + 2]):
                                    if q + 2 == len(cs) - 1 or seps[q + 2].strip() in _MAJOR_SEPS_TF:
                                        return True
                                    idx = q + 2
                                    advanced_coord = True
                                    break
                            q += 1
                        if advanced_coord:
                            break
                p += 1
        if not advanced_coord:
            break
    return False

def _init_orphan_TF(sent):
    cs, seps, _ = _clauses_TF(sent)
    if len(cs) < 2 or not _INIT_ORPHAN_START_TF.match(cs[0]):
        return False
    return _sub_orphan_at_TF(cs, seps, 0)

def _mid_orphan_count_TF(sent):
    cs, seps, _ = _clauses_TF(sent)
    cnt = 0
    for i in range(1, len(cs) - 1):
        if (_SUBSTART_TF.match(cs[i]) or (seps[i - 1].strip() in _MAJOR_SEPS_TF and _INIT_ORPHAN_START_TF.match(cs[i]))) and _sub_orphan_at_TF(cs, seps, i):
            cnt += 1
    return cnt

def _has_main_verb_TF(mtoks):
    if len(mtoks) < 2:
        return False
    if mtoks[0].lower() in _APPOS_DET_TF and len(mtoks) < 3:
        return False
    for j in range(1, len(mtoks)):
        t = mtoks[j]
        tl = t.lower()
        if _FINITE_AUX_TF.fullmatch(t) or _FINITE_ONLY_PAST_TF.fullmatch(t):
            return True
        if _PAST_ED_OR_IRR_TF.match(t):
            is_prenom = (
                tl.endswith("ed")
                and j < len(mtoks) - 1
                and mtoks[j + 1].lower() not in (_APPOS_PREP_TF | _APPOS_DET_TF)
            )
            if not is_prenom:
                return True
        if t.endswith("s") and not t.endswith("'s") and not _NON_3SG_S_TF.match(t):
            if mtoks[j - 1].lower() not in (_APPOS_DET_TF | _APPOS_PREP_TF) and not _is_adj_like_TF(mtoks[j - 1]):
                return True
    # Plural/proper/pronoun subject + base-form verb (e.g. "Standing Orders apply", "select committees meet", "bills wait", "the members approve the motion")
    subj_end = 0
    if mtoks[0].lower() in _APPOS_DET_TF:
        k = 1
        while k < len(mtoks) - 1 and _is_adj_like_TF(mtoks[k]):
            k += 1
        if k < len(mtoks) - 1 and mtoks[k].endswith("s") and not mtoks[k].endswith("'s") and not _NON_3SG_S_TF.match(mtoks[k]):
            subj_end = k
    elif mtoks[0].lower() in ("they", "we", "you"):
        subj_end = 0
    elif mtoks[0][0].isupper():
        k = 0
        while k + 1 < len(mtoks) - 1 and mtoks[k + 1][0].isupper():
            k += 1
        subj_end = k
    elif mtoks[0].endswith("s") and not mtoks[0].endswith("'s") and not _NON_3SG_S_TF.match(mtoks[0]):
        subj_end = 0
    elif len(mtoks) >= 3 and _is_adj_like_TF(mtoks[0]) and mtoks[1].endswith("s") and not mtoks[1].endswith("'s") and not _NON_3SG_S_TF.match(mtoks[1]):
        subj_end = 1
    else:
        return False
    v_idx = subj_end + 1
    if v_idx < len(mtoks):
        vt = mtoks[v_idx]
        if vt.islower() and vt not in (_APPOS_PREP_TF | _APPOS_DET_TF | {"and", "or", "it", "them", "him", "her", "us", "me", "not", "so", "too", "very", "also"}):
            return True
    return False

def _is_fronted_pp_main_TF(seg):
    m = _STANDALONE_PREP_SUB_TF.match(seg)
    if not m:
        return False
    prep_w = m.group(0).strip().lower()
    toks = re.findall(r"[A-Za-z0-9'-]+", seg[m.end():])
    if len(toks) < 3:
        return False
    if toks[0].lower() in _NOM_PRON_TF:
        return False
    if prep_w == "once":
        if not (toks[0].lower() in ("again", "more") or (toks[0].lower() in ("a", "per", "every") and len(toks) >= 4)):
            return False
    if prep_w == "as" and toks[0].lower() in ("long", "soon", "far", "though", "if"):
        return False
    for i in range(1, min(len(toks) - 1, 8)):
        prev = toks[i - 1]
        prev_l = prev.lower()
        t = toks[i]
        tl = t.lower()
        if _FINITE_AUX_TF.fullmatch(t) or _FINITE_ONLY_PAST_TF.fullmatch(t):
            return False
        if _PAST_ED_OR_IRR_TF.match(t):
            is_prenom = tl.endswith("ed") and i < len(toks) - 1 and toks[i + 1].lower() not in (_APPOS_PREP_TF | _APPOS_DET_TF)
            if not is_prenom:
                return False
        if t.endswith("s") and not t.endswith("'s") and not _NON_3SG_S_TF.match(t):
            if prev_l not in (_APPOS_DET_TF | _APPOS_PREP_TF) and not _is_adj_like_TF(prev):
                # Could be a bare plural main subject (e.g. "Until next week bills wait") if followed by verb, else 3sg verb in PP
                if not (prev_l not in (_APPOS_DET_TF | _APPOS_PREP_TF | {"and", "or"}) and _has_main_verb_TF(toks[i:])):
                    return False
        if prev_l in (_APPOS_DET_TF | _APPOS_PREP_TF | {"and", "or"}):
            continue
        if i >= 2 and toks[i - 2].lower() in _APPOS_DET_TF and _is_adj_like_TF(prev) and prev_l not in ("sitting", "hearing", "ruling", "meeting", "reading", "voting", "opening", "closing") and t.islower() and t.endswith("s") and not t.endswith("'s") and not _NON_3SG_S_TF.match(t):
            continue
        # Reject PP ending in [plural noun] + [base verb] (e.g. "Until the members approve | the motion")
        if i >= 2 and toks[i - 2].endswith("s") and not toks[i - 2].endswith("'s") and not _NON_3SG_S_TF.match(toks[i - 2]) and prev.islower() and prev_l not in (_APPOS_PREP_TF | _APPOS_DET_TF | {"and", "or"}):
            return False
        is_subj_start = (
            tl in _SUBJ_START_TOKS_TF
            or t[0].isupper()
            or (t.endswith("s") and not t.endswith("'s") and not _NON_3SG_S_TF.match(t))
            or (i + 1 < len(toks) and _is_adj_like_TF(t) and toks[i + 1].endswith("s") and not toks[i + 1].endswith("'s") and not _NON_3SG_S_TF.match(toks[i + 1]))
        )
        if is_subj_start and _has_main_verb_TF(toks[i:]):
            return True
    return False

def _standalone_sub_TF(sent):
    cs, _seps, _ = _clauses_TF(sent)
    if len(cs) != 1 or re.search(r"--|[\u2014\u2013]", cs[0]):
        return False
    if _STANDALONE_SUB_START_TF.match(cs[0]):
        return True
    if _STANDALONE_PREP_SUB_TF.match(cs[0]) and not _is_fronted_pp_main_TF(cs[0]):
        return True
    return False

def _mid_increase_TF(o, n):
    return (
        len(_MID_TF.findall(n)) > len(_MID_TF.findall(o))
        or _mid_orphan_count_TF(n) > _mid_orphan_count_TF(o)
        or (_init_orphan_TF(n) and not _init_orphan_TF(o))
        or (_standalone_sub_TF(n) and not _standalone_sub_TF(o))
    )

def _malformed_cite_TF(o, n):
    if (n.count("[") != n.count("]") and o.count("[") == o.count("]")) or (n.count("(") != n.count(")") and o.count("(") == o.count(")")):
        return True
    o_rest, n_rest = _REF_TF.sub(" ", o), _REF_TF.sub(" ", n)
    if len(_UNPARSED_LBL_TF.findall(n_rest)) > len(_UNPARSED_LBL_TF.findall(o_rest)):
        return True
    if len(_STUB_CITE_TF.findall(n_rest)) > len(_STUB_CITE_TF.findall(o_rest)):
        return True
    if _STUB_CITE_TF.search(n_rest):
        return True
    if any(_has_bare_cite_lbl_TF(seg) for seg in _SPLIT_TF.split(n_rest)[::2]):
        return True
    if len(_GLUED_CITE_TF.findall(n)) > len(_GLUED_CITE_TF.findall(o)):
        return True
    return False

def _post_hits_TF(o, n):
    """every existing post-trim check on the (orig, trimmed) pair, plus ORPHAN_SUB_MID and MALFORMED_CITE. -> (tags, residue)"""
    tags = list(Z.dangling25(o, n))
    if V6.bare_only_increase(o, n):
        tags.append("BARE_ONLY")
    if V7.orphan_if_increase(o, n):
        tags.append("ORPHAN_IF")
    for t in c1_checks(o, n):
        if t not in tags:
            tags.append(t)
    if _mid_increase_TF(_norm_keepcase_TF(o), _norm_keepcase_TF(n)):
        tags.append("ORPHAN_SUB_MID")
    if _malformed_cite_TF(o, n):
        tags.append("MALFORMED_CITE")
    return tags, Z.condition_residue(o, n)

def _closing_sent_TF(text):
    us = G.units_sentences(G.split_prose(text))
    if not us:
        return ""
    if len(us) >= 2 and us[-1][0] == us[-2][0] and _BARE_LBL_START_TF.match(us[-1][1]):
        m = _CITE_ABBREV_TAIL_TF.search(us[-2][1])
        if m:
            sep, tail_str = m.group(1), m.group(2)
            lead = re.sub(r"\b([a-z])\.(?=[a-z](?:\.|\b))", r"\1", tail_str.lower())
            toks = re.findall(r"[a-z']+", lead)
            if toks and all(t in _BARE_CITE_LEAD_TF for t in toks):
                if sep == "," or not any(t in ("cf", "viz") for t in toks):
                    return us[-2][1] + " " + us[-1][1]
    return us[-1][1]

def trimfix_layer(out, answer, body, row_verdicts, trimfix_active=None):
    if trimfix_active is None:
        trimfix_active = TRIMFIX_ACTIVE
    out["trimfix"] = {"applied": False, "residual": False, "reason": "", "orphan_removed": 0, "cite_removed": 0, "cite_filtered": 0, "rejected_tags": [], "stranded_before": [], "stranded_after": []}
    trimfix = out["trimfix"]
    edit = out.get("edit") or {}
    if edit.get("closing") != "trimmed" or edit.get("closing_method") != "clause":
        trimfix["reason"] = "not_clause_trim"
        return out
    if out["status"] not in ("g1v28_edited", "residual") or (out["status"] == "residual" and not set(out.get("causes") or []) <= {"dangling", "condition_residue"}):
        trimfix["reason"] = "status_not_eligible"
        return out
    flagged = {l.lower() for it in out["items"] if it[1] == "closing" and it[4] != "unsupported" for l in (it[3] or ())}
    o_, n_ = _closing_sent_TF(answer), _closing_sent_TF(out["new_answer"])
    trimfix["stranded_before"] = _stranded_cites_TF(n_, body, flagged)
    new_cl, info = trimfix_plan(o_, n_, flagged)
    trimfix["reason"] = info["reason"]
    for k in ("orphan_removed", "cite_removed", "cite_filtered"):
        trimfix[k] = info[k]
    final_cl = n_
    if new_cl is not None and new_cl != n_:
        tags, res = _post_hits_TF(o_, new_cl)
        strand = _stranded_cites_TF(new_cl, body, flagged)
        if tags or res or strand:
            trimfix["reason"] = "repair_rejected"; trimfix["rejected_tags"] = tags + (["condition_residue"] if res else []) + (["STRANDED_CITE"] if strand else [])
        else:
            trimfix["applied"] = True
            final_cl = new_cl
            if trimfix_active:
                idx = out["new_answer"].rfind(n_)
                out["new_answer"] = out["new_answer"][:idx] + new_cl + out["new_answer"][idx + len(n_):]
                out["chars_removed"] = len(answer) - len(out["new_answer"])
                out["status"] = "g1v28_edited"; out["causes"] = []; out["dangling"] = []; out["residue"] = 0; out["bare_only"] = 0; out["orphan_if"] = 0
                out["orphan_sub"] = 0; out["c1_tags"] = []; out["caveat_candidate"] = None
    trimfix["stranded_after"] = _stranded_cites_TF(final_cl, body, flagged)
    tags_after = []
    if trimfix["stranded_after"]:
        tags_after.append("STRANDED_CITE")
    if _mid_increase_TF(_norm_keepcase_TF(o_), _norm_keepcase_TF(final_cl)) or info.get("major_sep_orphan") or (info.get("reason") == "nothing_left" and info.get("orphan_removed", 0) > 0):
        tags_after.append("ORPHAN_SUB_MID")
    if final_cl != o_ and info.get("reason") != "nothing_deleted" and _malformed_cite_TF(o_, final_cl):
        tags_after.append("MALFORMED_CITE")
    if tags_after and out["status"] != "residual":
        trimfix["residual"] = True; trimfix["rejected_tags"] = sorted(set(trimfix["rejected_tags"]) | set(tags_after))
        if trimfix_active:
            out["status"] = "residual"; out["causes"] = sorted(set(out.get("causes") or []) | {"dangling"}); out["caveat_candidate"] = None
            out["dangling"] = list(out.get("dangling") or []) + [t for t in tags_after if t not in (out.get("dangling") or [])]
    return out

NECUNL_ACTIVE = True  # candidate switch; False = record only (necunl_fires, necunl_causes still filled, status and causes untouched)
NECUNL_CAUSE = "attributed_necessity"
NECUNL_UNLESS = re.compile(r"\bunless\b")
NECUNL_NEGMODAL = re.compile(r"\b(?:cannot|can ?not|can't|could not|couldn't|may not|must not|might not|is not permitted|are not permitted|not be permitted|is not allowed|are not allowed|not be allowed|is prohibited|are prohibited|is barred|are barred|unable to|not able to|would not be able to)\b", re.I)  # same text as frozen P730 NEGMODAL

def necunl_layer(out, answer, body, row_verdicts, necunl_active=None):
    """NECUNL layer. Applies to any act output dict. Fills necunl_fires (closing, action) and necunl_causes. When active and the closing fires, sets status residual and adds the cause. Never edits new_answer, items, edit or chars_removed."""
    if necunl_active is None:
        necunl_active = NECUNL_ACTIVE
    out["necunl_fires"] = []
    out["necunl_causes"] = []
    text = out.get("new_answer") or answer
    if not text:
        return out
    us = G.units_sentences(G.split_prose(text))
    if not us:
        return out
    last = len(us) - 1
    s = G.norm(us[last][1])
    m = C11_ONLYIF.search(s)
    if not m:
        for mu in NECUNL_UNLESS.finditer(s):
            a0, _ = _c10_clause(s, mu.start())
            if NECUNL_NEGMODAL.search(s[a0:mu.start()]):
                m = mu
                break
    if not m:
        return out
    srcs = G.parse_sources(body)
    cl = set(G.cited(s, srcs))
    if not cl or any(C11_NECMARK.search(C11_NECNEG.sub(" ", srcs[j]["text"])) for j in cl):
        return out
    a, b = _c10_clause(s, m.end())
    cond = s[m.end():b]
    if C11_DISJ.search(cond):
        return out
    ds = _c11_dstems(cond)
    if not ds:
        return out
    hit = None
    for sc in srcs:
        for x in G.sentences_of(sc["text"]):
            xn = G.norm(x)
            mm = C11_NECNEG.search(xn)
            if mm and ds & _c11_dstems(" ".join(C11_WORD.findall(xn[mm.end():])[:6])):
                hit = sc["label"]
                break
        if hit:
            break
    if not hit:
        return out
    out["necunl_fires"].append(["NECUNL", "closing", last, sorted(srcs[j]["label"] for j in cl), hit])
    out["necunl_causes"] = [NECUNL_CAUSE]
    if necunl_active:
        out["status"] = "residual"
        out["causes"] = sorted(set(out.get("causes", [])) | {NECUNL_CAUSE})
        out["caveat_candidate"] = None
    return out

def act_v43_p761_v42_orphans(answer, body, row_verdicts, c2_active=None, c10_active=None, c11_active=None, trimfix_active=None, necunl_active=None):
    """Candidate G1 v4.3-P761-V42-ORPHANS combined act function: act_v28_fa4 (unchanged), then TRIMFIX (with C1/C2/C3 + C2-R1/C3-R1 + C2-R2/C3-R2 + D1/D2/D3 + E2/E3/E4/E5 + v39-orphan + v40-orphan + v41-orphan + v42-orphan fixes), then C10, then C11, then NECUNL."""
    out = act_v28_fa4(answer, body, row_verdicts, c2_active)
    out = trimfix_layer(out, answer, body, row_verdicts, trimfix_active)
    out = c10_layer(out, answer, body, row_verdicts, c10_active)
    out = c11_layer(out, answer, body, row_verdicts, c11_active)
    out = necunl_layer(out, answer, body, row_verdicts, necunl_active)
    return out

# ---- NLC5 (P-758(3)): non-local C5 negative-modal detection (no P730 module import) ----
NLC5_ACTIVE = True  # candidate switch; False = record only (nlc5_fires, nlc5_causes still filled, status and causes untouched)
NLC5_CAUSE = "attributed_nonlocal_negmodal"
NLC5_NEGMODAL = re.compile(
    r"\b(?:cannot|can ?not|can't|could not|couldn't|may not|must not|might not|is not permitted|are not permitted|not be permitted|is not allowed|are not allowed|not be allowed|is prohibited|are prohibited|is barred|are barred|unable to|not able to|would not be able to)\b",
    re.I,
)
NLC5_HEADSKIP = frozenset(
    "be|been|have|has|the|a|an|then|further|simply|lawfully|properly|validly|legitimately|formally|now|still|yet|so|to|in|that|this|it|they|he|she|its|their".split("|")
)
NLC5_NEGOP = re.compile(r"\b(?:not|cannot|no|never|nor|without)\b|n't\b", re.I)
NLC5_CLAUSE_SPLIT = re.compile(r",?\s+(?:though|although|but|while|whereas|however|noting)\b|;\s+", re.I)
NLC5_GENERIC = frozenset(
    "member|members|speaker|house|chair|chairperson|their|there|which|would|could|should|other|these|those|where|being|given|under|about|after|before|question|debate|speech|continue|address|directly|remarks|whether|answer".split("|")
)
NLC5_QUALIFIER = re.compile(r"\b(?:unless|except|only if|subject to|discretion)\b", re.I)
NLC5_MIN_DSTEMS = 3
NLC5_WORD = re.compile(r"[a-z]+")
NLC5_WORD_APOS = re.compile(r"[a-z']+")

def _nlc5_clause(s, pos):
    a, b = 0, len(s)
    for m in NLC5_CLAUSE_SPLIT.finditer(s):
        if m.end() <= pos:
            a = m.end()
        elif m.start() >= pos:
            b = m.start()
            break
    return a, b

def _nlc5_dstems(t):
    return {w[:5] for w in NLC5_WORD.findall(t) if len(w) >= 5 and w not in NLC5_GENERIC}

def nlc5_layer(out, answer, body, row_verdicts=None, nlc5_active=None):
    """P-758(3) NLC5 detection layer. Runs after NECUNL on G1 output text; only adds residual status and never edits text."""
    if nlc5_active is None:
        nlc5_active = NLC5_ACTIVE
    out["nlc5_fires"] = []
    out["nlc5_causes"] = []
    if out.get("status") == "residual":
        return out
    ans = out.get("new_answer") or answer
    us = G.units_sentences(G.split_prose(ans))
    if not us:
        return out
    srcs = G.parse_sources(body)
    ssent = [[x for x in G.sentences_of(sc["text"])] for sc in srcs]
    sn = [G.norm(x) for _, x in us]
    cites = [set(G.cited(x, srcs)) for x in sn]
    last = len(us) - 1
    diff = {str(k).lower() for k, v in (row_verdicts or {}).items() if v == "different act"}
    D = {j for j in range(len(srcs)) if srcs[j]["kind"] == "SR" and srcs[j]["label"] in diff}
    s_ans = set()
    for i in range(last):
        s_ans |= cites[i]
    s_ans -= D
    for i, s in enumerate(sn):
        m = NLC5_NEGMODAL.search(s)
        if not m:
            continue
        a, b = _nlc5_clause(s, m.start())
        cl = s[a:b]
        C = set(G.cited(cl, srcs))
        if C and C <= D:
            continue
        locS = (C | cites[i] | (cites[i - 1] if i > 0 else set())) - D
        if not locS:
            continue
        S1 = (locS | s_ans) - D
        nonlocS = S1 - locS
        if not nonlocS:
            continue
        toks = [w for w in NLC5_WORD_APOS.findall(s[m.end():]) if w not in NLC5_HEADSKIP]
        head = toks[0][:5] if toks else None
        head_ok = False
        if head:
            for j in S1:
                if any(NLC5_NEGOP.search(x) and head in {w[:5] for w in NLC5_WORD.findall(x)} for x in ssent[j]):
                    head_ok = True
                    break
        if head_ok:
            continue
        cl_ds = _nlc5_dstems(cl)
        if len(cl_ds) < NLC5_MIN_DSTEMS:
            continue
        cl_q = bool(NLC5_QUALIFIER.search(cl))
        def _c5_hits(Sset):
            matched = []
            for j in sorted(Sset):
                for x in ssent[j]:
                    if not NLC5_NEGOP.search(x):
                        continue
                    if len(cl_ds & _nlc5_dstems(x)) < NLC5_MIN_DSTEMS:
                        continue
                    if NLC5_QUALIFIER.search(x) and not cl_q:
                        continue
                    matched.append(j)
                    break
            return matched
        if _c5_hits(locS):
            continue
        nl_hits = _c5_hits(nonlocS)
        if not nl_hits:
            continue
        loc = "closing" if i == last else "body"
        out["nlc5_fires"].append(["NLC5", loc, i, sorted(srcs[j]["label"] for j in locS), sorted(srcs[j]["label"] for j in nl_hits)])
    if out["nlc5_fires"]:
        out["nlc5_causes"] = [NLC5_CAUSE]
        if nlc5_active:
            out["status"] = "residual"
            out["causes"] = sorted(set(out.get("causes", [])) | {NLC5_CAUSE})
            out["caveat_candidate"] = None
    return out

def act_v45_p766_nlc5_v43(answer, body, row_verdicts, c2_active=None, c10_active=None, c11_active=None, trimfix_active=None, necunl_active=None, nlc5_active=None):
    """Candidate G1 v4.5-P766 act function: act_v43_p761_v42_orphans (unchanged: act_v28_fa4, TRIMFIX through v43, C10, C11, NECUNL) -> NLC5 (P-758(3) non-local C5 negative-modal detection, unchanged)."""
    out = act_v43_p761_v42_orphans(answer, body, row_verdicts, c2_active, c10_active, c11_active, trimfix_active, necunl_active)
    out = nlc5_layer(out, answer, body, row_verdicts, nlc5_active)
    return out

act_v27 = act_v45_p766_nlc5_v43
