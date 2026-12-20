"""g1_p807_abstention_dropped_citation_cand.py: P-807(5) targeted follow-up fix.

Starts from the P806CQ candidate (g1_p806_unsupplied_citation_cand.py, sha256
0bbeb34fb6318da4248ee1a224b2a516a066fb624a4491dc58dcc49b1e10a4f8) so its handling of
unsupplied Appendix table rows and Standing Orders is kept unchanged, and targets only
the two confirmed live cases from P-807(3):
  1. Confirmed live false abstention on P806CQ-Q11-d3 (draw-0, k=1, k=2): LEAVE-class
     false fires in body and closing where no leave requirement is asserted (procedural
     purpose/limits of seeking leave, clause-separated Standing Order requirements after
     ", which", non-settlement "do not state whether ... operates only within", and
     "setting aside a requirement by leave" / "subject to ... suspension" under SO).
  2. Confirmed dropped unflagged citations on P806CQ-OO-GEN20F-09-d1: when a body-level
     sentence replacement replaces a flagged Speaker ruling inside a compound sentence
     of authority-led clauses, preserve the unflagged supplied authority clauses as
     standalone sentences alongside the complete attributed holding quote.

Does not modify Part 2 handling, does not modify earlier candidates or frozen P730,
and does not alter the P806 unsupplied-citation path.
"""

import hashlib
import importlib.util
import os
import re

_SP = "/workspace/oo-delivery/scratch-p708"
P806_PATH = os.path.join(_SP, "p806-unsupplied-citation-followup", "g1_p806_unsupplied_citation_cand.py")
P806_EXPECTED_SHA = "0bbeb34fb6318da4248ee1a224b2a516a066fb624a4491dc58dcc49b1e10a4f8"


def _load_p806():
    raw = open(P806_PATH, "rb").read()
    got = hashlib.sha256(raw).hexdigest()
    if got != P806_EXPECTED_SHA:
        raise RuntimeError(f"p806 sha256 mismatch: expected {P806_EXPECTED_SHA}, got {got}")
    spec = importlib.util.spec_from_file_location("g1_p806_unsupplied_citation_cand", P806_PATH)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


P806 = _load_p806()
P794 = P806.P794
V87 = P806.V87
V47 = P806.V47
V46 = P806.V46
V45 = P806.V45
G = P806.G
S = P806.S
W = P806.W
Z = P806.Z
V7 = P806.V7
ABSTAIN_TEXT = P806.ABSTAIN_TEXT
RULES_SHA = P806.RULES_SHA

P807_ACTIVE = True
P806_ACTIVE = P806.P806_ACTIVE
P794_ACTIVE = P806.P794_ACTIVE
load_verdicts = P806.load_verdicts

# --- Fix 1: Narrow LEAVE false-fire masks for P806CQ-Q11-d3 (draw-0, k=1, k=2) ---
# Extends P782's LEAVE non-requirement checks without altering any non-LEAVE class.
_ANTI_SEEK_LEAVE_P807 = re.compile(
    r"\b(?:(?:primary\s+)?purpose\s+of|limits?\s+(?:for|who\s+may))\s+"
    r"seek(?:s|ing)?\s+(?:the\s+)?(?:leave|consent|permission|approval)\b",
    re.I,
)
_EPIST_ONLY_WITHIN_P807 = re.compile(
    r"\bdo\s+not\s+(?:state|specify|establish|set\s+out|resolve|answer)\s+whether\b"
    r"[^.;,:]*?\boperates?\s+only\s+within\b",
    re.I,
)
_SETASIDE_REQ_BY_LEAVE_P807 = re.compile(
    r"\bset(?:ting)?\s+aside\s+(?:a|the)\s+requirement\s+by\s+leave\b",
    re.I,
)
_SUBJ_SUSPENSION_SO_P807 = re.compile(
    r"\bsubject\s+to\b[^.;,:]*?\bsuspension\b[^.;,:]*?\b(?:standing\s+order|so)\s+\d+",
    re.I,
)
_CLAUSE_SPLIT_P807 = re.compile(
    V46.CLAUSE_SPLIT_V46.pattern + r"|(,\s*which\b)",
    re.I,
)


def _has_real_leave_req_p807(s_norm, loc, srcs):
    s_m = V46.NEG_REQ_RE.sub(" ", s_norm)
    s_m = V46.ANTI_SEEK_LEAVE_RE.sub(" ", s_m)
    s_m = _ANTI_SEEK_LEAVE_P807.sub(" ", s_m)
    if loc == "closing":
        s_m = _EPIST_ONLY_WITHIN_P807.sub(" ", s_m)
        s_m = _SETASIDE_REQ_BY_LEAVE_P807.sub(" ", s_m)
        s_m = _SUBJ_SUSPENSION_SO_P807.sub(" ", s_m)
    if not (G.REQ.search(s_m) or (G.REQ_WITHOUT.search(s_m) and G.PROHIB.search(s_m))):
        return False
    if loc == "closing":
        raw_parts = _CLAUSE_SPLIT_P807.split(s_m)
        # re.split with multiple capture groups produces None for non-matching groups
        parts = [p for p in raw_parts if p is not None]
        if len(parts) >= 3:
            clauses = [parts[0]]
            for idx in range(1, len(parts), 2):
                clauses.append(parts[idx] + (parts[idx + 1] if idx + 1 < len(parts) else ""))
            has_same_clause = any(
                G.CUE["LEAVE"].search(c) and (G.REQ.search(c) or (G.REQ_WITHOUT.search(c) and G.PROHIB.search(c)))
                for c in clauses
            )
            if not has_same_clause:
                req_clauses = [
                    c for c in clauses
                    if (G.REQ.search(c) or (G.REQ_WITHOUT.search(c) and G.PROHIB.search(c)))
                ]
                if req_clauses and all(
                    any(srcs[j]["kind"] == "SO" for j in G.cited(c, srcs))
                    for c in req_clauses
                ):
                    return False
    return True


_ORIG_FILTER_V46 = V46._filter_items_v46


def _filter_items_p807(items, srcs, us, rec_p807_sup):
    kept46, sup46 = _ORIG_FILTER_V46(items, srcs, us)
    sn = [G.norm(s) for _, s in us]
    kept = []
    for x in kept46:
        if x["K"] == "LEAVE" and x.get("form") == "v1":
            s = sn[x["i"]]
            if not _has_real_leave_req_p807(s, x["loc"], srcs):
                rec_p807_sup.append(("p807_leave_nonreq", x["K"], x["loc"], x["level"], x["labels"]))
                continue
        kept.append(x)
    return kept, sup46


# --- Fix 2: Preserve unflagged supplied authority clauses in compound body replacements ---
# Matches clause boundaries introducing another Speaker ruling clause in a compound sentence,
# e.g. ", Speaker ruling 20/2 ..." or ", and Speaker ruling 62/3 ..." or "; [Speaker ruling 42/3] ...".
_AUTH_CLAUSE_SPLIT_RE = re.compile(
    r"(?:,\s*(?:and\s+|while\s+|whereas\s+)?|;\s*(?:and\s+)?)?(?=\[?Speaker\s+ruling\s+\d+/\d+\]?\b)",
    re.I,
)
_LEAD_ADVERB_RE = re.compile(
    r"^(?:Furthermore|Additionally|Moreover|Also|Finally|In\s+addition|However|Separately)\s*,\s*",
    re.I,
)
_LEAD_CONJ_RE = re.compile(r"^(?:and|or|while|whereas)\s+", re.I)


def _split_authority_clauses(sent):
    """Split a compound sentence into authority-led clauses if it is a sequence of >=2
    clauses each anchored by a Speaker ruling citation (with optional initial adverbial lead-in).
    Returns list of raw clause strings (without trailing period) or None if not this structure.
    """
    s = sent.strip()
    if s.endswith("."):
        s = s[:-1].rstrip()
    # Find all Speaker ruling starts that are either at sentence start (after optional adverbial)
    # or immediately preceded by a comma/semicolon (+ optional coordinating conjunction).
    starts = []
    lead_m = _LEAD_ADVERB_RE.match(s)
    first_pos = lead_m.end() if lead_m else 0
    sr_head = re.compile(r"\[?Speaker\s+ruling\s+\d+/\d+\]?\b", re.I)
    if not sr_head.match(s, first_pos):
        return None
    starts.append((0, 0))  # (sep_start, clause_start)

    sep_sr = re.compile(
        r"(?:,\s*(?:and\s+|while\s+|whereas\s+)?|;\s*(?:and\s+)?)\[?Speaker\s+ruling\s+\d+/\d+\]?\b",
        re.I,
    )
    for m in sep_sr.finditer(s, first_pos + 1):
        sr_m = sr_head.search(s, m.start())
        if sr_m:
            starts.append((m.start(), sr_m.start()))

    if len(starts) < 2:
        return None

    clauses = []
    for idx, (sep_a, cl_a) in enumerate(starts):
        cl_b = starts[idx + 1][0] if idx + 1 < len(starts) else len(s)
        c = s[cl_a:cl_b].strip().rstrip(",;").strip()
        if not c:
            return None
        clauses.append(c)
    return clauses


def _clean_unflagged_clause_sentence(clause):
    c = _LEAD_CONJ_RE.sub("", clause.strip()).strip()
    if not c:
        return ""
    if c[0].islower():
        c = c[0].upper() + c[1:]
    if not c.endswith((".", "!", "?")):
        c += "."
    return c


def _preserve_unflagged_clauses_in_body_edits(orig_answer, out, body, row_verdicts):
    """If P806/G1 replaced a compound authority-led body sentence and thereby dropped
    unflagged supplied Speaker ruling clauses, restore those unflagged clauses as standalone
    sentences around the attributed holding quote (preserving order and full quote).
    Only applies if the resulting answer has 0 residual G1 flags and 0 unsupplied citations.
    """
    if out.get("status") != "g1v28_edited":
        return []
    new_ans = out.get("new_answer")
    if not new_ans or new_ans == orig_answer:
        return []
    if not out.get("inserted"):
        return []

    code_same = frozenset(l for l, v in (row_verdicts or {}).items() if v == "same act")
    srcs = G.parse_sources(body)
    orig_prose = G.split_prose(orig_answer)
    orig_us = G.units_sentences(orig_prose)

    # Identify body sentences in orig_answer that were flagged (with P782+P807 filters)
    with W.ext():
        _raw_it, _raw_srcs, _raw_us, _, _ = V7.annotated27(orig_answer, body, code_same)
        orig_items, _ = _filter_items_p807(_raw_it, _raw_srcs, _raw_us, [])
    flagged_by_i = {}
    for x in orig_items:
        if x["loc"] == "body":
            flagged_by_i.setdefault(x["i"], set()).update(x["labels"])

    if not flagged_by_i:
        return []

    # Check each replaced sentence: did its replacement drop unflagged supplied SR clauses?
    updated_ans = new_ans
    preserved_log = []

    for i in sorted(flagged_by_i):
        orig_sent = orig_us[i][1]
        flagged_labels = flagged_by_i[i]
        clauses = _split_authority_clauses(orig_sent)
        if not clauses:
            continue

        # Classify each clause as flagged vs unflagged
        before_unflagged = []
        after_unflagged = []
        seen_flagged = False
        unflagged_labels = []
        ok = True

        for cl in clauses:
            cl_norm = G.norm(cl)
            cites = [srcs[j] for j in G.cited(cl_norm, srcs)]
            if not cites:
                ok = False
                break
            cl_labels = [c["label"] for c in cites]
            is_flagged = any(lab in flagged_labels for lab in cl_labels)
            if is_flagged:
                seen_flagged = True
            else:
                # Only preserve if all cited labels are supplied (guaranteed by G.cited on srcs)
                # and no unsupplied SR/SO/App citation appears in the clause
                if P806._find_unsupplied_so_in_text(cl, P806._supplied_so_set(body), body):
                    ok = False
                    break
                if P806._remaining_unsupplied_app_rows(cl, body):
                    ok = False
                    break
                if P794._find_unsupplied_sr(cl, P794._supplied_sr_set(body)) if hasattr(P794, "_find_unsupplied_sr") else False:
                    ok = False
                    break
                sent_cl = _clean_unflagged_clause_sentence(cl)
                if not sent_cl:
                    ok = False
                    break
                if not seen_flagged:
                    before_unflagged.append(sent_cl)
                else:
                    after_unflagged.append(sent_cl)
                unflagged_labels.extend(cl_labels)

        if not ok or not seen_flagged or not (before_unflagged or after_unflagged):
            continue

        # Find the corresponding inserted attributed quote string in updated_ans
        matched_ins = None
        for ins in out.get("inserted", []):
            if all(f"(Speaker ruling {lab})" in ins or f"Speaker ruling {lab}" in ins for lab in flagged_labels):
                if ins in updated_ans:
                    matched_ins = ins
                    break
        if not matched_ins:
            continue

        # Only restore labels that are actually missing from served Part 3
        _, cur_p3 = P806._locate_part3(updated_ans)
        if not cur_p3:
            continue
        cur_p3_cites = {srcs[j]["label"] for j in G.cited(G.norm(cur_p3), srcs)}
        missing = [lab for lab in unflagged_labels if lab not in cur_p3_cites]
        if not missing:
            continue

        parts = before_unflagged + [matched_ins] + after_unflagged
        replacement_block = " ".join(parts)
        candidate_ans = updated_ans.replace(matched_ins, replacement_block, 1)

        # Verify zero residual G1 flags on candidate_ans (with P782+P807 filters)
        with W.ext():
            _it2_raw, _s2_raw, us2, _, _ = V7.annotated27(candidate_ans, body, code_same)
            it2, _ = _filter_items_p807(_it2_raw, _s2_raw, us2, [])
        res = [x for x in it2 if not S.ATTRIB_RE.match(us2[x["i"]][1].strip())]
        if res:
            continue

        updated_ans = candidate_ans
        preserved_log.append({
            "flagged_labels": sorted(flagged_labels),
            "preserved_labels": sorted(set(unflagged_labels)),
            "before_count": len(before_unflagged),
            "after_count": len(after_unflagged),
        })

    if preserved_log:
        out["new_answer"] = updated_ans
        causes = list(out.get("causes") or [])
        if "p807_preserved_unflagged_cite" not in causes:
            causes.append("p807_preserved_unflagged_cite")
        out["causes"] = causes
    return preserved_log


def act_p807_abstention_dropped_citation_fix(
    answer,
    body,
    row_verdicts=None,
    *,
    c2_active=True,
    c10_active=True,
    c11_active=True,
    trimfix_active=True,
    necunl_active=True,
    nlc5_active=True,
    p782_active=True,
    p785_active=True,
    p787_active=True,
    p794_active=None,
    p806_active=None,
    p807_active=None,
):
    if p807_active is None:
        p807_active = P807_ACTIVE

    if not p807_active:
        out = P806.act_p806_unsupplied_citation_fix(
            answer,
            body,
            row_verdicts,
            c2_active=c2_active,
            c10_active=c10_active,
            c11_active=c11_active,
            trimfix_active=trimfix_active,
            necunl_active=necunl_active,
            nlc5_active=nlc5_active,
            p782_active=p782_active,
            p785_active=p785_active,
            p787_active=p787_active,
            p794_active=p794_active,
            p806_active=p806_active,
        )
        out["p807_followup"] = {
            "active": False,
            "leave_suppressed": [],
            "preserved_unflagged": [],
        }
        return out

    rec_p807_sup = []

    def _wrapped_filter_v46(items, srcs, us):
        return _filter_items_p807(items, srcs, us, rec_p807_sup)

    V46._filter_items_v46 = _wrapped_filter_v46
    try:
        out = P806.act_p806_unsupplied_citation_fix(
            answer,
            body,
            row_verdicts,
            c2_active=c2_active,
            c10_active=c10_active,
            c11_active=c11_active,
            trimfix_active=trimfix_active,
            necunl_active=necunl_active,
            nlc5_active=nlc5_active,
            p782_active=p782_active,
            p785_active=p785_active,
            p787_active=p787_active,
            p794_active=p794_active,
            p806_active=p806_active,
        )
        # Apply Fix 2 while the P807 filter is still active so re-evaluation uses the same rules
        preserved_log = _preserve_unflagged_clauses_in_body_edits(answer, out, body, row_verdicts)
    finally:
        V46._filter_items_v46 = _ORIG_FILTER_V46

    out["p807_followup"] = {
        "active": True,
        "leave_suppressed": list(rec_p807_sup),
        "preserved_unflagged": preserved_log,
    }
    return out


act_v27 = act_p807_abstention_dropped_citation_fix
