r"""g1_p787_multisentence_fix_cand.py: OFFLINE CANDIDATE (P-787(5), not staged, not merged, nothing launched, not wired into any sender or launcher).
Composes on top of unchanged g1_v47_p785_h16_fix_cand.py (sha256 22d4b55c555e38acd1e433af1b929ad289a952ae0904b259da6533837d1b5146),
which composes on unchanged g1_v46_p782_fix_cand.py (sha256 df3fd115e6d21d5b9be1dd2af92f3c41a08ed36c239723733412c61bb74d910f)
and unchanged g1_v45_p766_nlc5_v43_cand.py (sha256 864fda0574fd61b9e5a12a5da0a4edb0f24ed861aae27c7ed1d9c10d3fb86c7a),
with unchanged P730 v1.3-FA4 overlay (run separately). No existing file is modified. No new user-visible wording is introduced.

General fix for P-787(5) (multi-sentence Speaker ruling g1_body quotation loss, e.g. SR 20/2 on P785G1-OO-GEN20F-09-d2):
  - Follows the guard principle: no new exemptions; when in doubt, swap.
  - Applies the SR 19/5 holding_quote treatment to EVERY supplied Speaker ruling (holding_quote is called only for SR raw_blocks,
    never for Standing Orders): strips leading [header] and label prefix, strips trailing Hansard/Speaker/topic metadata via
    V46.HANSARD_TAIL_RE before sentence splitting, splits with V46.sentences_of_v46, filters to clean sentences
    (V7.quote_class(s)[0] == "other" and not V46.BARE_CITE_END_RE.search(s)), and returns all clean sentences verbatim joined
    by a single space. Clean parenthetical case notes (passing quote_class == "other", such as in SR 20/2 and SR 10/2) are
    kept verbatim as supplied sentences of the ruling; if no clean sentence exists, records V7._NO_CLEAN and returns ("", True).
  - Extends post-edit guard-replacement recognition (S.ATTRIB_RE in g1_v22._act) from single-sentence to multi-sentence
    attributed quotes strictly for the exact strings returned by S.attributed(pairs) during the same act call, and strictly
    on the post-edit re-annotation pass (ans != orig_answer). Introduces zero exemptions on raw model prose or unreplaced sentences.
  - Does not suppress any guard fire, does not touch Standing Orders, and does not alter or widen the approved fallback sentence
    ("Speakers' rulings interpret and apply the Standing Orders; they do not override them.").

Entry point: act_v27 = act_p787_multisentence_fix. Setting p787_active=False runs in record-only mode and reproduces
g1_v47_p785_h16_fix_cand.py identically.
Zero model calls, zero network, zero new dependencies. No question, answer, source or prompt text is logged or written.
"""
import hashlib
import importlib.util
import os
import re
import sys

sys.dont_write_bytecode = True

_HERE = os.path.dirname(os.path.abspath(__file__))
_SP = "/workspace/oo-delivery/scratch-p708"
if _SP not in sys.path:
    sys.path.insert(0, _SP)

V47_PATH = os.path.join(_SP, "p785-g1-h16-fix", "g1_v47_p785_h16_fix_cand.py")
V47_EXPECTED_SHA = "22d4b55c555e38acd1e433af1b929ad289a952ae0904b259da6533837d1b5146"


def _load_v47():
    got = hashlib.sha256(open(V47_PATH, "rb").read()).hexdigest()
    if got != V47_EXPECTED_SHA:
        raise SystemExit(f"g1_v47_p785_h16_fix_cand.py sha256 mismatch: {got} != {V47_EXPECTED_SHA}")
    spec = importlib.util.spec_from_file_location("g1_v47_p785_h16_fix_cand_base", V47_PATH)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


V47 = _load_v47()
V46 = V47.V46
V45 = V47.V45
G = V47.G
S = V45.S
W = V47.W
Z = V47.Z
V7 = V47.V7

ABSTAIN_TEXT = V47.ABSTAIN_TEXT
load_verdicts = V47.load_verdicts
RULES_SHA = V47.RULES_SHA

_ORIG_HQ47 = V47.holding_quote_v47
_ORIG_HQ46 = V46.holding_quote_v46
_ORIG_ATTR = S.attributed
_ORIG_ANN27 = V46._ORIG_ANN27

P787_ACTIVE = True


def holding_quote_p787(raw_text, label, K):
    t = re.sub(r"^\s*\[[^\]]+\]\s*", "", raw_text, count=1)
    t = re.sub(r"^" + re.escape(label) + r"\s+", "", t, flags=re.I)
    t = re.sub(r"\s+", " ", t).strip()
    # Strip trailing Hansard citation and any trailing Speaker/topic metadata before sentence splitting.
    t = V46.HANSARD_TAIL_RE.sub("", t).strip()
    sents = V46.sentences_of_v46(t)
    clean = [
        s for s in sents
        if s and V7.quote_class(s)[0] == "other" and not V46.BARE_CITE_END_RE.search(s)
    ]
    if clean:
        has_cue = any(G.CUE[K].search(G.norm(s)) for s in clean)
        return " ".join(clean), (not has_cue)
    V7._NO_CLEAN.append((label, K))
    return "", True


def act_p787_multisentence_fix(
    answer,
    body,
    row_verdicts,
    c2_active=None,
    c10_active=None,
    c11_active=None,
    trimfix_active=None,
    necunl_active=None,
    nlc5_active=None,
    p782_active=None,
    p785_active=None,
    p787_active=None,
):
    if p787_active is None:
        p787_active = P787_ACTIVE

    if not p787_active:
        out = V47.act_v47_p785_h16_fix(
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
        )
        out["p787"] = {
            "active": False,
            "hq_calls": [],
            "multi_sent_calls": [],
        }
        return out

    hq_calls = []
    multi_sent_calls = []
    inserted_reps = []

    def _hq87_tracked(raw_text, label, K):
        q, fb = holding_quote_p787(raw_text, label, K)
        lab_s = label.strip()
        hq_calls.append((lab_s, K))
        if q and len(V46.sentences_of_v46(q)) > 1:
            multi_sent_calls.append((lab_s, K))
        return q, fb

    def _attr87_tracked(pairs):
        rep = _ORIG_ATTR(pairs)
        inserted_reps.append(rep)
        return rep

    def _ann87_post_edit(ans, bdy, cs=frozenset()):
        items, srcs, us, prose, untied = _ORIG_ANN27(ans, bdy, cs)
        if inserted_reps and ans != answer:
            spans = []
            for rep in inserted_reps:
                start = 0
                while True:
                    idx = prose.find(rep, start)
                    if idx < 0:
                        break
                    spans.append((idx, idx + len(rep)))
                    start = idx + len(rep)
            if spans:
                cursor = 0
                in_rep = set()
                for i, (_, s) in enumerate(us):
                    loc = S._locate(prose, s, cursor)
                    if loc is not None:
                        cursor = loc[1]
                        if any(a <= loc[0] and loc[1] <= b for a, b in spans):
                            in_rep.add(i)
                if in_rep:
                    items = [x for x in items if x["i"] not in in_rep]
        return items, srcs, us, prose, untied

    V46.holding_quote_v46 = _hq87_tracked
    S.attributed = _attr87_tracked
    V46._ORIG_ANN27 = _ann87_post_edit
    try:
        out = V46.act_v46_p782_fix(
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
        )
    finally:
        V46.holding_quote_v46 = _ORIG_HQ46
        S.attributed = _ORIG_ATTR
        V46._ORIG_ANN27 = _ORIG_ANN27

    out["p787"] = {
        "active": True,
        "hq_calls": list(hq_calls),
        "multi_sent_calls": list(multi_sent_calls),
    }
    return out


act_v27 = act_p787_multisentence_fix
