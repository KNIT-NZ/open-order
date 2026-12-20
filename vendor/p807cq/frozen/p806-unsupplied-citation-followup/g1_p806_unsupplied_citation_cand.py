"""g1_p806_unsupplied_citation_cand.py: P-806(4) targeted follow-up fix.

Starts from the P795CQ configuration (g1_p794_unsupplied_sr_fix_cand.py + frozen P730 v1.3-FA4)
and targets only the two confirmed live integrity false authority classes from P805CQ:
  1. Unsupplied Appendix table row citations in Part 3 prose (e.g. P805CQ-Q04-d1:
     "Appendix A table 2 row 1 and row 2" where Q04 supplies rows 1, 5, and 10).
  2. Unsupplied Standing Order citations in Part 3 prose (e.g. P805CQ-Q36-d1:
     "and the Petitions Committee may also transfer a petition under Standing Order 387(1)(a)"
     where Q36 supplies SO 2, 371, 377, 378, 379, 380).

Does not modify Part 2 handling, does not modify earlier candidates or frozen P730,
and does not alter the P794 disclaimer/SR path.
"""

import hashlib
import importlib.util
import os
import re

_SP = "/workspace/oo-delivery/scratch-p708"
P794_PATH = os.path.join(_SP, "p794-disclaimer-citation-fix", "g1_p794_unsupplied_sr_fix_cand.py")
P794_EXPECTED_SHA = "8287b89ea45fd8a492441003bcabecade4b5278789f5d1a406222cbf26afd38b"


def _load_p794():
    raw = open(P794_PATH, "rb").read()
    got = hashlib.sha256(raw).hexdigest()
    if got != P794_EXPECTED_SHA:
        raise RuntimeError(f"p794 sha256 mismatch: expected {P794_EXPECTED_SHA}, got {got}")
    spec = importlib.util.spec_from_file_location("g1_p794_unsupplied_sr_fix_cand", P794_PATH)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


P794 = _load_p794()
V87 = P794.V87
V47 = P794.V47
V46 = P794.V46
V45 = P794.V45
G = P794.G
S = P794.S
W = P794.W
Z = P794.Z
V7 = P794.V7
ABSTAIN_TEXT = P794.ABSTAIN_TEXT
RULES_SHA = P794.RULES_SHA

P806_ACTIVE = True

_PART3_HDR_RE = re.compile(r"(?mi)^(?:Part\s*3\b[^\n]*|#{1,3}\s*Part\s*3\b[^\n]*)\n?")
_PART2_STRUCT_RE = re.compile(
    r"^(?:BEARING|SCOPE|CONDITION|ACTS|PROCEEDING|ACTOR|ACTION|OBJECT|\|)\b",
    re.I,
)

_APP_BLOCK_HDR_RE = re.compile(
    r"Appendix\s+([A-E])\s*,?\s*table\s+(\d+)\s*,?\s*row\s+(\d+)\b", re.I
)

_APP_TABLE_ROW_RE = re.compile(
    r"\bAppendix\s+([A-E])\s*,?\s*table\s+(\d+)\s*,?\s*rows?\s+"
    r"(\d+(?:\s*(?:,|and|or|&)\s*(?:row\s+)?\d+)*)",
    re.I,
)

_SUBCLAUSE = r"(?:\([0-9A-Za-z]+\))*"
_SO_NUM = r"\d+[A-Z]?(?![0-9A-Za-z])"

_SO_CITE_RE = re.compile(
    r"\b(?:Standing\s+Orders?|SOs?)\s+"
    r"(" + _SO_NUM + _SUBCLAUSE
    + r"(?:\s*(?:,|and|or|to|-|\u2013)\s*(?:Standing\s+Orders?\s+|SOs?\s+)?" + _SO_NUM + _SUBCLAUSE + r")*)",
    re.I,
)

_SINGLE_SO_RE = re.compile(
    r"\b(?:Standing\s+Orders?|SOs?)\s+(" + _SO_NUM + r")" + _SUBCLAUSE,
    re.I,
)

_WORD_RE = re.compile(r"[a-z]+")
_STOPWORDS = frozenset({
    "a", "an", "and", "are", "as", "at", "be", "been", "being", "by", "can",
    "could", "do", "does", "for", "from", "has", "have", "in", "into", "is",
    "it", "its", "may", "might", "must", "not", "of", "on", "or", "other",
    "per", "shall", "should", "so", "such", "that", "the", "their", "them",
    "there", "these", "they", "this", "those", "to", "under", "was", "were",
    "which", "who", "will", "with", "would", "appendix", "table", "row",
    "rows", "standing", "order", "orders",
})


def _stems(text):
    out = set()
    for w in _WORD_RE.findall(text.lower()):
        if w in _STOPWORDS or len(w) <= 2:
            continue
        if w.endswith("s") and len(w) > 4 and not w.endswith("ss"):
            w = w[:-1]
        out.add(w)
    return out


def _has_word_token(body, tok):
    return bool(re.search(r"(?<![0-9A-Za-z/])" + re.escape(tok) + r"(?![0-9A-Za-z/])", body, re.I))


def _locate_part3(text):
    """Return (start_idx, part3_text) strictly after the Part 3 header if present,
    falling back to G.split_prose only when no Part 3 header exists.
    Never returns Part 2 lines when a Part 3 header is present.
    """
    m = _PART3_HDR_RE.search(text)
    if m:
        return m.end(), text[m.end():]
    prose = G.split_prose(text)
    if not prose:
        return len(text), ""
    idx = text.rfind(prose)
    if idx < 0:
        return len(text), ""
    return idx, prose


def _is_part2_structured_sentence(sent):
    s = sent.lstrip()
    return bool(_PART2_STRUCT_RE.match(s)) or ("| ACTS " in s) or ("| ACTOR " in s)


def _supplied_app_rows(body):
    """Return dict[(app_letter, table_num, row_num)] -> raw_text for supplied Appendix table rows."""
    out = {}
    for k, _, raw in S.raw_blocks(body):
        if k == "APP":
            m = _APP_BLOCK_HDR_RE.search(raw)
            if m:
                key = (m.group(1).upper(), m.group(2), m.group(3))
                out[key] = raw
    return out


def _body_mentions_app_row(body, app_l, tbl, row):
    pat = rf"\bAppendix\s+{re.escape(app_l)}\s*,?\s*table\s+{re.escape(tbl)}\s*,?\s*row\s+{re.escape(row)}\b"
    return bool(re.search(pat, body, re.I))


def _find_supported_app_replacement(app_l, tbl, bad_row, sent, already_cited_in_sent, sup_app):
    """Return (new_tbl, new_row, overlap) ONLY when a supplied Appendix table row
    in the same Appendix clearly and uniquely supports the exact statement in sent.
    """
    sent_stems = _stems(sent)
    if not sent_stems:
        return None

    # 1. Same Appendix + same table: require >= 3 content-stem overlap and unique winner.
    same_tbl_scored = []
    for (al, t, r), raw in sup_app.items():
        if al != app_l or t != tbl:
            continue
        if (al, t, r) in already_cited_in_sent:
            continue
        clean_raw = re.sub(r"^\s*\[[^\]]+\]\s*", "", raw)
        ov = len(sent_stems & _stems(clean_raw))
        if ov >= 3:
            same_tbl_scored.append((ov, t, r))
    if same_tbl_scored:
        same_tbl_scored.sort(key=lambda x: (-x[0], x[1], x[2]))
        if len(same_tbl_scored) == 1 or same_tbl_scored[0][0] > same_tbl_scored[1][0]:
            ov, new_t, new_r = same_tbl_scored[0]
            return (new_t, new_r, ov)

    # 2. Exact table/row transposition in the same Appendix: (tbl, bad_row) -> (bad_row, tbl)
    trans_key = (app_l, bad_row, tbl)
    if trans_key in sup_app and trans_key not in already_cited_in_sent:
        clean_raw = re.sub(r"^\s*\[[^\]]+\]\s*", "", sup_app[trans_key])
        ov = len(sent_stems & _stems(clean_raw))
        if ov >= 2:
            return (bad_row, tbl, ov)

    return None


def _repair_unsupplied_app_rows_in_part3(part3, body):
    """Detect and repair unsupplied Appendix table row citations in Part 3 prose.
    Returns (new_part3, actions, unresolved).
    """
    sup_app = _supplied_app_rows(body)
    actions = []
    unresolved = []

    new_part3 = part3
    cursor = 0
    edits = []

    for _, sent in G.units_sentences(part3):
        loc = S._locate(part3, sent, cursor)
        if loc is None:
            continue
        s_start, s_end = loc
        cursor = s_end
        if _is_part2_structured_sentence(sent):
            continue

        cited_in_sent = set()
        for m in _APP_TABLE_ROW_RE.finditer(sent):
            al, tbl, rows_str = m.group(1).upper(), m.group(2), m.group(3)
            for rm in re.finditer(r"\b(\d+)\b", rows_str):
                cited_in_sent.add((al, tbl, rm.group(1)))

        for m in _APP_TABLE_ROW_RE.finditer(sent):
            al, tbl, rows_str = m.group(1).upper(), m.group(2), m.group(3)
            row_matches = list(re.finditer(r"\b(\d+)\b", rows_str))
            bad_rows = [
                rm for rm in row_matches
                if (al, tbl, rm.group(1)) not in sup_app
                and not _body_mentions_app_row(body, al, tbl, rm.group(1))
            ]
            if not bad_rows:
                continue

            if len(row_matches) == 1:
                bad_r = bad_rows[0].group(1)
                hit = _find_supported_app_replacement(al, tbl, bad_r, sent, cited_in_sent, sup_app)
                if hit is not None:
                    new_t, new_r, ov = hit
                    orig_span = m.group(0)
                    repl_span = re.sub(
                        rf"(table\s+){re.escape(tbl)}(\s*,?\s*rows?\s+){re.escape(bad_r)}\b",
                        rf"\g<1>{new_t}\g<2>{new_r}",
                        orig_span,
                        count=1,
                        flags=re.I,
                    )
                    abs_a = s_start + m.start()
                    abs_b = s_start + m.end()
                    edits.append((abs_a, abs_b, repl_span, ("app_swap", f"{al}:t{tbl}r{bad_r}->{al}:t{new_t}r{new_r}", ov)))
                    cited_in_sent.add((al, new_t, new_r))
                else:
                    unresolved.append(f"Appendix {al} table {tbl} row {bad_r}")
            else:
                g3_start = m.start(3)
                for rm in bad_rows:
                    bad_r = rm.group(1)
                    hit = _find_supported_app_replacement(al, tbl, bad_r, sent, cited_in_sent, sup_app)
                    if hit is not None and hit[0] == tbl:
                        _, new_r, ov = hit
                        abs_a = s_start + g3_start + rm.start()
                        abs_b = s_start + g3_start + rm.end()
                        edits.append((abs_a, abs_b, new_r, ("app_swap", f"{al}:t{tbl}r{bad_r}->{al}:t{tbl}r{new_r}", ov)))
                        cited_in_sent.add((al, tbl, new_r))
                    else:
                        unresolved.append(f"Appendix {al} table {tbl} row {bad_r}")

    if edits:
        edits.sort(key=lambda x: x[0])
        last_a = len(new_part3) + 1
        for abs_a, abs_b, repl_str, act in reversed(edits):
            if abs_b <= last_a:
                new_part3 = new_part3[:abs_a] + repl_str + new_part3[abs_b:]
                actions.append(act)
                last_a = abs_a
        actions.reverse()

    return new_part3, actions, unresolved


def _remaining_unsupplied_app_rows(part3, body):
    sup_app = _supplied_app_rows(body)
    rem = []
    for _, sent in G.units_sentences(part3):
        if _is_part2_structured_sentence(sent):
            continue
        for m in _APP_TABLE_ROW_RE.finditer(sent):
            al, tbl, rows_str = m.group(1).upper(), m.group(2), m.group(3)
            for rm in re.finditer(r"\b(\d+)\b", rows_str):
                r = rm.group(1)
                if (al, tbl, r) not in sup_app and not _body_mentions_app_row(body, al, tbl, r):
                    rem.append(f"Appendix {al} table {tbl} row {r}")
    return rem


def _supplied_so_set(body):
    return {lab.upper() for k, lab, _ in S.raw_blocks(body) if k == "SO"}


def _is_so_supplied(num, sup_so, body):
    return (num.upper() in sup_so) or _has_word_token(body, num)


def _find_unsupplied_so_in_text(text, sup_so, body):
    """Return list of (so_num, match_obj) for unsupplied Standing Order numbers in text."""
    found = []
    for m in _SO_CITE_RE.finditer(text):
        cleaned = re.sub(r"\([^)]*\)", "", m.group(1))
        for nm in re.finditer(r"\b(" + _SO_NUM + r")", cleaned, re.I):
            num = nm.group(1).upper()
            if not _is_so_supplied(num, sup_so, body):
                found.append((num, m))
    return found


def _try_remove_unsupplied_so_from_sentence(sent, bad_nums, sup_so, body):
    """Attempt a clean, surgical removal of an unsupplied Standing Order reference
    from sent without introducing any new citation or losing supported content.
    Returns (new_sent, action_desc) or (None, None) if not cleanly removable.
    """
    cur = sent
    removed = []

    for bad_num in bad_nums:
        # Pattern 1: Unsupplied SO as an item in a comma/conjunction list of SOs
        pat_tail_list = re.compile(
            r",\s*(?:and|or)\s+(?:Standing\s+Orders?|SOs?)\s+"
            + re.escape(bad_num)
            + r"(?![0-9A-Za-z])" + _SUBCLAUSE + r"(?:\s*\([^)]*\))?",
            re.I,
        )
        m = pat_tail_list.search(cur)
        if m:
            before = cur[:m.start()]
            if _SINGLE_SO_RE.search(before):
                after = cur[m.end():]
                last_comma = before.rfind(",")
                if last_comma >= 0 and " and " not in before[last_comma:]:
                    before = before[:last_comma] + ", and" + before[last_comma + 1:]
                cur = before + after
                removed.append(("so_list_remove", bad_num))
                continue

        pat_mid_list = re.compile(
            r",\s*(?:Standing\s+Orders?|SOs?)\s+"
            + re.escape(bad_num)
            + r"(?![0-9A-Za-z])" + _SUBCLAUSE + r"(?:\s*\([^)]*\))?(?=\s*,)",
            re.I,
        )
        m = pat_mid_list.search(cur)
        if m and _SINGLE_SO_RE.search(cur[:m.start()]):
            cur = cur[:m.start()] + cur[m.end():]
            removed.append(("so_list_remove", bad_num))
            continue

        # Pattern 2: Coordinated trailing clause ending with the unsupplied SO
        pat_coord_clause = re.compile(
            r",\s*(?:and|or)\s+[^,.;:]*?\b(?:under|pursuant\s+to|in\s+accordance\s+with|as\s+provided\s+(?:in|by)|per)\s+"
            r"(?:Standing\s+Orders?|SOs?)\s+"
            + re.escape(bad_num)
            + r"(?![0-9A-Za-z])" + _SUBCLAUSE + r"(?=\s*[.!?]?\s*$)",
            re.I,
        )
        m = pat_coord_clause.search(cur)
        if m:
            prefix = cur[:m.start()].rstrip()
            suffix = cur[m.end():]
            if len(prefix) >= 25:
                cur = prefix + suffix
                removed.append(("so_clause_remove", bad_num))
                continue

    if not removed:
        return None, None

    cur = re.sub(r"  +", " ", cur).strip()
    if _find_unsupplied_so_in_text(cur, sup_so, body):
        return None, None
    return cur, removed


def _repair_unsupplied_so_in_part3(part3, body):
    """Detect and cleanly remove unsupplied Standing Order citations in Part 3 prose.
    Returns (new_part3, actions, unresolved).
    """
    sup_so = _supplied_so_set(body)
    actions = []
    unresolved = []
    edits = []

    cursor = 0
    for _, sent in G.units_sentences(part3):
        loc = S._locate(part3, sent, cursor)
        if loc is None:
            continue
        s_start, s_end = loc
        cursor = s_end
        if _is_part2_structured_sentence(sent):
            continue

        unsup = _find_unsupplied_so_in_text(sent, sup_so, body)
        if not unsup:
            continue

        bad_nums = []
        for num, _ in unsup:
            if num not in bad_nums:
                bad_nums.append(num)

        new_sent, rem_actions = _try_remove_unsupplied_so_from_sentence(sent, bad_nums, sup_so, body)
        if new_sent is not None:
            edits.append((s_start, s_end, new_sent, rem_actions))
        else:
            unresolved.extend(bad_nums)

    new_part3 = part3
    if edits:
        for s_start, s_end, new_sent, rem_actions in reversed(edits):
            assert new_part3[s_start:s_end] == part3[s_start:s_end]
            new_part3 = new_part3[:s_start] + new_sent + new_part3[s_end:]
            actions.extend(rem_actions)

    return new_part3, actions, unresolved


def _remaining_unsupplied_so(part3, body):
    sup_so = _supplied_so_set(body)
    rem = []
    for _, sent in G.units_sentences(part3):
        if _is_part2_structured_sentence(sent):
            continue
        for num, _ in _find_unsupplied_so_in_text(sent, sup_so, body):
            rem.append(num)
    return rem


def act_p806_unsupplied_citation_fix(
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
):
    if p806_active is None:
        p806_active = P806_ACTIVE

    out = P794.act_p794_unsupplied_sr_fix(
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
    )

    if not p806_active:
        out["p806_followup"] = {
            "active": False,
            "app_actions": [],
            "app_unresolved": [],
            "so_actions": [],
            "so_unresolved": [],
        }
        return out

    # Never rescue a candidate already flagged residual by P794/earlier layers (0 lost catches).
    if out.get("status") == "residual":
        out["p806_followup"] = {
            "active": True,
            "app_actions": [],
            "app_unresolved": [],
            "so_actions": [],
            "so_unresolved": [],
        }
        return out

    cur_answer = out.get("new_answer") if out.get("status") == "g1v28_edited" and out.get("new_answer") else answer
    p3_start, part3 = _locate_part3(cur_answer)
    if not part3:
        out["p806_followup"] = {
            "active": True,
            "app_actions": [],
            "app_unresolved": [],
            "so_actions": [],
            "so_unresolved": [],
        }
        return out

    part3_after_app, app_actions, _ = _repair_unsupplied_app_rows_in_part3(part3, body)
    part3_after_so, so_actions, _ = _repair_unsupplied_so_in_part3(part3_after_app, body)

    rem_app = _remaining_unsupplied_app_rows(part3_after_so, body)
    rem_so = _remaining_unsupplied_so(part3_after_so, body)

    changed = (part3_after_so != part3)
    new_answer = (cur_answer[:p3_start] + part3_after_so) if changed else cur_answer

    causes = list(out.get("causes") or [])
    if rem_app or rem_so:
        out["status"] = "residual"
        if rem_app and "unsupplied_app_row_cite" not in causes:
            causes.append("unsupplied_app_row_cite")
        if rem_so and "unsupplied_so_cite" not in causes:
            causes.append("unsupplied_so_cite")
        out["causes"] = causes
    elif changed:
        out["status"] = "g1v28_edited"
        out["new_answer"] = new_answer
        if app_actions and "unsupplied_app_row_fix" not in causes:
            causes.append("unsupplied_app_row_fix")
        if so_actions and "unsupplied_so_fix" not in causes:
            causes.append("unsupplied_so_fix")
        out["causes"] = causes

    out["p806_followup"] = {
        "active": True,
        "app_actions": app_actions,
        "app_unresolved": rem_app,
        "so_actions": so_actions,
        "so_unresolved": rem_so,
    }
    return out


act_v27 = act_p806_unsupplied_citation_fix

load_verdicts = P794.load_verdicts
P794_ACTIVE = P794.P794_ACTIVE
