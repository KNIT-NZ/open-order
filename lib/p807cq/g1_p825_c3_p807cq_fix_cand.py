"""g1_p825_c3_p807cq_fix_cand.py: OFFLINE CANDIDATE (P-759(3)/(4) + P-825(4) + P-826(2) C3 fix).

Not staged, not merged, not wired, zero model calls.
Composes onto the unchanged P807CQ candidate
  /workspace/oo-delivery/scratch-p708/p807-abstention-dropped-citation-followup/g1_p807_abstention_dropped_citation_cand.py
  sha256 24fffcdcfb4e8cf094168666e66c4a692cd1d75bc1923f39e31dfa0a92499cc6
and leaves it and its entire dependency chain unchanged on disk.

Structural C3 fix (no closed word lists):
1. trimfix_plan_c3 never deletes a subordinate condition clause (where/when/whenever/if)
   preceding a deleted clause (orphan_removed is always 0). Forward flagged-citation
   removal and filtering remain identical to V45.trimfix_plan.
2. Any kept subordinate condition clause whose following apodosis was deleted is checked
   structurally for orphan junctions at ALL positions (both a - 1 == 0 and a - 1 > 0):
   - major_sep_orphan: separated from the next retained non-subordinate clause by a major
     separator (;, :, em-dash, en-dash, hyphen).
   - trailing_sub_orphan: left at the end of the sentence (with at most citation fragments
     after it), covering semicolon, colon, dash, comma, whenever, subintro, bare-intro,
     and standalone sentence-initial forms.
   - detached_sub_orphan: collapsed directly before another subordinate clause.
3. _trailing_sub_increase_c3 extends _mid_increase_TF / _post_hits_TF structurally so that
   a newly sentence-final subordinate clause after any separator (including em-dash,
   en-dash, hyphen, and 'whenever', which V45.ORPHAN_SUB did not match) is flagged
   ORPHAN_SUB_MID and fails safe to residual rather than being served silently.
4. Conditions attached to a retained claim (integrated conditions, retained direct main
   clauses after a sentence-initial condition, or pre-existing trailing conditions) stay
   kept and served without false orphan hits.
"""
from contextlib import contextmanager
import hashlib
import importlib.util
import os
import re

_HERE = os.path.dirname(os.path.abspath(__file__))
P807_PATH = os.path.normpath(os.path.join(
    _HERE,
    "..",
    "..",
    "vendor",
    "p807cq",
    "frozen",
    "p807-abstention-dropped-citation-followup",
    "g1_p807_abstention_dropped_citation_cand.py",
))
P807_EXPECTED_SHA = "24fffcdcfb4e8cf094168666e66c4a692cd1d75bc1923f39e31dfa0a92499cc6"


def _load_p807():
    raw = open(P807_PATH, "rb").read()
    got = hashlib.sha256(raw).hexdigest()
    if got != P807_EXPECTED_SHA:
        raise RuntimeError(f"p807 sha256 mismatch: expected {P807_EXPECTED_SHA}, got {got}")
    spec = importlib.util.spec_from_file_location(
        "g1_p807_abstention_dropped_citation_cand", P807_PATH
    )
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


P807 = _load_p807()
P806 = P807.P806
P794 = P807.P794
V87 = P807.V87
V47 = P807.V47
V46 = P807.V46
V45 = P807.V45
G = P807.G
S = P807.S
W = P807.W
Z = P807.Z
V7 = P807.V7

ABSTAIN_TEXT = P807.ABSTAIN_TEXT
RULES_SHA = P807.RULES_SHA
P807_ACTIVE = P807.P807_ACTIVE
P806_ACTIVE = P807.P806_ACTIVE
P794_ACTIVE = P807.P794_ACTIVE
P825_C3_ACTIVE = True
load_verdicts = P807.load_verdicts

# Re-export unchanged C1/C2 citation filter from V45 for check parity
_filter_refs_TF = V45._filter_refs_TF


def _has_trailing_sub_c3(sent):
    """True when the last non-citation clause of sent begins with a subordinate condition
    (if/where/when/whenever, with optional leading conjunction/adverb) either after a clause
    separator or as the sole non-citation clause."""
    cs, _seps, _ = V45._clauses_TF(sent)
    non_cite = [i for i, c in enumerate(cs) if c.strip() and not V45._is_cite_fragment_TF(c)]
    if not non_cite:
        return False
    last_i = non_cite[-1]
    if not V45._SUBSTART_TF.match(cs[last_i]):
        return False
    return last_i > 0 or len(non_cite) == 1


def _trailing_sub_increase_c3(o, n):
    return _has_trailing_sub_c3(n) and not _has_trailing_sub_c3(o)


def _mid_increase_c3(o, n):
    return V45._mid_increase_TF(o, n) or _trailing_sub_increase_c3(o, n)


def _post_hits_c3(o, n):
    tags, res = V45._post_hits_TF(o, n)
    if _trailing_sub_increase_c3(V45._norm_keepcase_TF(o), V45._norm_keepcase_TF(n)):
        if "ORPHAN_SUB_MID" not in tags:
            tags.append("ORPHAN_SUB_MID")
    return tags, res


def trimfix_plan_c3(orig_closing, new_closing, flagged):
    """C3-safe trimfix_plan -> (repaired_closing or None, info dict).

    Never deletes a subordinate condition clause (orphan_removed is always 0).
    Flags structural orphan junctions (major_sep_orphan, trailing_sub_orphan,
    detached_sub_orphan) when deleting a clause strands a kept condition clause.
    Forward flagged-citation removal and filtering are identical to V45.trimfix_plan.
    """
    info = {
        "reason": "",
        "orphan_removed": 0,
        "cite_removed": 0,
        "cite_filtered": 0,
        "major_sep_orphan": False,
        "trailing_sub_orphan": False,
        "detached_sub_orphan": False,
    }
    oc, os_, otail = V45._clauses_TF(orig_closing)
    nc, _ns, _nt = V45._clauses_TF(new_closing)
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

    # C3-safe backward scan: NEVER remove oc[a - 1]; only detect structural orphan junctions
    # left behind when a subordinate condition clause's apodosis oc[a..b] was deleted.
    for a in sorted(D):
        if a - 1 < 0 or (a - 1) in D or not V45._SUBSTART_TF.match(oc[a - 1]):
            continue
        if V45._ORSTART_TF.match(oc[a - 1]) or V45._LEADIN_TF.match(oc[a]) or V45._CONNSTART_TF.match(oc[a]):
            continue
        if os_[a - 1].strip() != ",":
            continue
        b = a
        while (b + 1) in D:
            b += 1
        nxt2 = b + 1
        while nxt2 < len(oc) and (nxt2 in D or V45._is_cite_fragment_TF(oc[nxt2])):
            nxt2 += 1
        if nxt2 >= len(oc):
            info["trailing_sub_orphan"] = True
        elif V45._SUBSTART_TF.match(oc[nxt2]):
            info["detached_sub_orphan"] = True
        elif any(os_[k].strip() in V45._MAJOR_SEPS_TF for k in range(b, nxt2)):
            info["major_sep_orphan"] = True

    # Forward: citation fragment of the deleted claim, unchanged from V45.trimfix_plan
    rewritten = {}
    for b in sorted(i for i in D if (i + 1) not in D):
        j = b + 1
        while j < len(oc) and j not in D and V45._is_cite_fragment_TF(oc[j]):
            labs = V45._refs_TF(oc[j])
            if labs and all(l in flagged for l in labs):
                if (
                    j + 1 < len(oc)
                    and (j + 1) not in D
                    and (
                        V45._BARE_LBL_START_TF.match(oc[j + 1])
                        or V45._has_bare_cite_lbl_TF(oc[j + 1])
                        or V45._UNPARSED_LBL_TF.search(V45._REF_TF.sub(" ", oc[j + 1]))
                    )
                ):
                    break
                D.add(j)
                info["cite_removed"] += 1
                j += 1
                continue
            if any(l in flagged for l in labs):
                rep = V45._filter_refs_TF(oc[j], flagged)
                if rep != oc[j]:
                    rewritten[j] = rep
                    info["cite_filtered"] += 1
            break

    if D == D0 and not rewritten:
        info["reason"] = "nothing_to_repair"
        return None, info
    keep_idx = [i for i in range(len(oc)) if i not in D]
    if not keep_idx or all(V45._is_cite_fragment_TF(rewritten.get(i, oc[i])) for i in keep_idx):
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
                out += prev_sep if prev_sep.strip() in V45._MAJOR_SEPS_TF else ", "
    out = V45._tidy_TF(out)
    out = re.sub(r"^\s*(?:and|but|or)\s+", "", out, flags=re.I)
    if out and out[0].islower() and orig_closing[:1].isupper():
        out = out[0].upper() + out[1:]
    if len(out.split()) < 3:
        info["reason"] = "too_short"
        return None, info
    return out + (otail if not out.endswith((".", "!", "?")) else ""), info


def trimfix_layer_c3(out, answer, body, row_verdicts, trimfix_active=None):
    """C3-safe trimfix_layer matching V45.trimfix_layer contract."""
    if trimfix_active is None:
        trimfix_active = V45.TRIMFIX_ACTIVE
    out["trimfix"] = {
        "applied": False,
        "residual": False,
        "reason": "",
        "orphan_removed": 0,
        "cite_removed": 0,
        "cite_filtered": 0,
        "rejected_tags": [],
        "stranded_before": [],
        "stranded_after": [],
        "c3_fix": True,
    }
    trimfix = out["trimfix"]
    edit = out.get("edit") or {}
    if edit.get("closing") != "trimmed" or edit.get("closing_method") != "clause":
        trimfix["reason"] = "not_clause_trim"
        return out
    if out["status"] not in ("g1v28_edited", "residual") or (
        out["status"] == "residual"
        and not set(out.get("causes") or []) <= {"dangling", "condition_residue"}
    ):
        trimfix["reason"] = "status_not_eligible"
        return out
    flagged = {
        l.lower()
        for it in out["items"]
        if it[1] == "closing" and it[4] != "unsupported"
        for l in (it[3] or ())
    }
    o_, n_ = V45._closing_sent_TF(answer), V45._closing_sent_TF(out["new_answer"])
    trimfix["stranded_before"] = V45._stranded_cites_TF(n_, body, flagged)
    new_cl, info = trimfix_plan_c3(o_, n_, flagged)
    trimfix["reason"] = info["reason"]
    for k in ("orphan_removed", "cite_removed", "cite_filtered"):
        trimfix[k] = info[k]
    final_cl = n_
    c3_orphan_flag = (
        info.get("major_sep_orphan")
        or info.get("trailing_sub_orphan")
        or info.get("detached_sub_orphan")
    )
    if new_cl is not None and new_cl != n_:
        tags, res = _post_hits_c3(o_, new_cl)
        if c3_orphan_flag and "ORPHAN_SUB_MID" not in tags:
            tags.append("ORPHAN_SUB_MID")
        strand = V45._stranded_cites_TF(new_cl, body, flagged)
        if tags or res or strand:
            trimfix["reason"] = "repair_rejected"
            trimfix["rejected_tags"] = (
                tags
                + (["condition_residue"] if res else [])
                + (["STRANDED_CITE"] if strand else [])
            )
        else:
            trimfix["applied"] = True
            final_cl = new_cl
            if trimfix_active:
                idx = out["new_answer"].rfind(n_)
                out["new_answer"] = (
                    out["new_answer"][:idx] + new_cl + out["new_answer"][idx + len(n_):]
                )
                out["chars_removed"] = len(answer) - len(out["new_answer"])
                out["status"] = "g1v28_edited"
                out["causes"] = []
                out["dangling"] = []
                out["residue"] = 0
                out["bare_only"] = 0
                out["orphan_if"] = 0
                out["orphan_sub"] = 0
                out["c1_tags"] = []
                out["caveat_candidate"] = None
    trimfix["stranded_after"] = V45._stranded_cites_TF(final_cl, body, flagged)
    tags_after = []
    if trimfix["stranded_after"]:
        tags_after.append("STRANDED_CITE")
    if (
        _mid_increase_c3(V45._norm_keepcase_TF(o_), V45._norm_keepcase_TF(final_cl))
        or c3_orphan_flag
    ):
        tags_after.append("ORPHAN_SUB_MID")
    if final_cl != o_ and info.get("reason") != "nothing_deleted" and V45._malformed_cite_TF(o_, final_cl):
        tags_after.append("MALFORMED_CITE")
    if tags_after and out["status"] != "residual":
        trimfix["residual"] = True
        trimfix["rejected_tags"] = sorted(set(trimfix["rejected_tags"]) | set(tags_after))
        if trimfix_active:
            out["status"] = "residual"
            out["causes"] = sorted(set(out.get("causes") or []) | {"dangling"})
            out["caveat_candidate"] = None
            out["dangling"] = list(out.get("dangling") or []) + [
                t for t in tags_after if t not in (out.get("dangling") or [])
            ]
    return out


@contextmanager
def _scoped_c3_patch():
    orig_plan = V45.trimfix_plan
    orig_mid = V45._mid_increase_TF
    orig_post = V45._post_hits_TF
    orig_layer = V45.trimfix_layer
    V45.trimfix_plan = trimfix_plan_c3
    V45._mid_increase_TF = _mid_increase_c3
    V45._post_hits_TF = _post_hits_c3
    V45.trimfix_layer = trimfix_layer_c3
    try:
        yield
    finally:
        V45.trimfix_plan = orig_plan
        V45._mid_increase_TF = orig_mid
        V45._post_hits_TF = orig_post
        V45.trimfix_layer = orig_layer


def act_p825_c3_p807cq(answer, body, row_verdicts, *args, c3_fix_active=None, **kwargs):
    """P807CQ candidate composed with the offline P-759(3)/(4) C3 fix."""
    if c3_fix_active is None:
        c3_fix_active = P825_C3_ACTIVE
    if not c3_fix_active:
        return P807.act_v27(answer, body, row_verdicts, *args, **kwargs)
    with _scoped_c3_patch():
        return P807.act_v27(answer, body, row_verdicts, *args, **kwargs)


# Direct exports for callers and check harnesses
trimfix_plan = trimfix_plan_c3
_post_hits_TF = _post_hits_c3
_mid_increase_TF = _mid_increase_c3
trimfix_layer = trimfix_layer_c3
act_v27 = act_p825_c3_p807cq
