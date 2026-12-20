r"""g1_v47_p785_h16_fix_cand.py: OFFLINE CANDIDATE (P-785(5), not staged, not merged, nothing launched, not wired into any sender or launcher).
Composes on top of unchanged g1_v46_p782_fix_cand.py (sha256 df3fd115e6d21d5b9be1dd2af92f3c41a08ed36c239723733412c61bb74d910f),
which itself composes on unchanged g1_v45_p766_nlc5_v43_cand.py (sha256 864fda0574fd61b9e5a12a5da0a4edb0f24ed861aae27c7ed1d9c10d3fb86c7a)
and unchanged P730 v1.3-FA4 overlay (run separately). No existing file is modified. No new user-visible wording is introduced.

Targeted fix for P-785(5) (H16 SR 19/5 desk-placement loss on g1_body replacement):
  - Follows the guard principle: no new exemptions; when in doubt, swap.
  - Narrowly updates holding_quote for Speaker ruling 19/5 only: strips the trailing Hansard/Speaker/topic metadata
    (starting at "2012, Vol. ...") and returns all clean ruling sentences of the supplied SR 19/5 passage verbatim
    (all three sentences, including both desk-placement sentences), rather than truncating to only the first sentence.
  - Does not suppress any guard fire on SR 19/5, does not touch any other SR/SO label, and does not alter or widen
    the approved fallback sentence ("Speakers' rulings interpret and apply the Standing Orders; they do not override them.").

Entry point: act_v27 = act_v47_p785_h16_fix. Setting p785_active=False runs in record-only mode and reproduces v46 identically.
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

V46_PATH = os.path.join(_SP, "p782-g1-fix", "g1_v46_p782_fix_cand.py")
V46_EXPECTED_SHA = "df3fd115e6d21d5b9be1dd2af92f3c41a08ed36c239723733412c61bb74d910f"


def _load_v46():
    got = hashlib.sha256(open(V46_PATH, "rb").read()).hexdigest()
    if got != V46_EXPECTED_SHA:
        raise SystemExit(f"g1_v46_p782_fix_cand.py sha256 mismatch: {got} != {V46_EXPECTED_SHA}")
    spec = importlib.util.spec_from_file_location("g1_v46_p782_fix_cand_base", V46_PATH)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


V46 = _load_v46()
V45 = V46.V45
G = V46.G
W = V46.W
Z = V46.Z
V7 = V46.V7

ABSTAIN_TEXT = V46.ABSTAIN_TEXT
load_verdicts = V46.load_verdicts
RULES_SHA = V46.RULES_SHA

_ORIG_HQ46 = V46.holding_quote_v46

P785_ACTIVE = True


def holding_quote_v47(raw_text, label, K):
    if label.strip() == "19/5":
        t = re.sub(r"^\s*\[[^\]]+\]\s*", "", raw_text, count=1)
        t = re.sub(r"^" + re.escape(label) + r"\s+", "", t, flags=re.I)
        t = re.sub(r"\s+", " ", t).strip()
        # Strip Hansard citation and any trailing Speaker/topic metadata before sentence splitting.
        t = V46.HANSARD_TAIL_RE.sub("", t).strip()
        sents = V46.sentences_of_v46(t)
        clean = [
            s for s in sents
            if s and V7.quote_class(s)[0] == "other" and not V46.BARE_CITE_END_RE.search(s)
        ]
        if clean:
            has_cue = any(G.CUE[K].search(G.norm(s)) for s in clean)
            return " ".join(clean), (not has_cue)
    return _ORIG_HQ46(raw_text, label, K)


def act_v47_p785_h16_fix(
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
):
    if p785_active is None:
        p785_active = P785_ACTIVE

    sr195_calls = []

    def _hq47_tracked(raw_text, label, K):
        if label.strip() == "19/5":
            sr195_calls.append((label.strip(), K))
            if p785_active:
                return holding_quote_v47(raw_text, label, K)
        return _ORIG_HQ46(raw_text, label, K)

    V46.holding_quote_v46 = _hq47_tracked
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

    out["p785"] = {
        "active": bool(p785_active),
        "sr195_calls": list(sr195_calls),
    }
    return out


act_v27 = act_v47_p785_h16_fix
