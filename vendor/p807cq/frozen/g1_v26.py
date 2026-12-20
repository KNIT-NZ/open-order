r"""g1_v26.py: G1 v2.6 = v2.5 (g1_v25.py, imported unchanged, sha pinned) + B10 (h)(v) BARE_ONLY, exactly as the AK text appended in G1-RULES-v2.6.md (frozen; see G1-FREEZE-v2.6.txt). Label: tuned on H13.
(v): whenever the closing sentence was trimmed (any ladder step, incl. a (g) negsplit clause removal and a B8 lead-in cut), the trimmed closing is also a residual (cause "dangling") when it has more BARE_ONLY matches than the original closing (both G.norm-normalised, as for (iii)). Untrimmed closings are never tested.
Order and causes: B9 (dangling25, which also carries (h)(iii)/(iv)), then (h)(i) condition_residue and (v), ALL evaluated; any one makes the closing a residual; all causes found are recorded ("dangling" once, then "condition_residue"). Status for a served edit: g1v26_edited."""
import hashlib, os, re, sys
sys.dont_write_bytecode = True
_D = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, _D)
import g1_guard as G, g1_strip as S, g1_v22 as W, g1_v24 as Y, g1_v25 as Z
G1V25_PY_SHA = "fc414ae48bb71da3187d5e852607371aff17bfc1ba7e76ad9d2c9312d4a5f30e"
AK26_SHA = "d927cbcd810283ac8d53a6200bd93ad5c529ac76014c0036ac3f4f03c553f1bc"; V25_BYTES = 6257
def _load():
    if hashlib.sha256(open(os.path.join(_D, "g1_v25.py"), "rb").read()).hexdigest() != G1V25_PY_SHA: raise SystemExit("g1_v25.py changed")
    raw = open(os.path.join(_D, "G1-RULES-v2.6.md"), "rb").read(); s = hashlib.sha256(raw).hexdigest()
    frz = dict(l.split("\t", 1) for l in open(os.path.join(_D, "G1-FREEZE-v2.6.txt")).read().strip().split("\n"))
    if frz["sha256"] != s or frz["v25_rules_sha256"] != Z.RULES_SHA or hashlib.sha256(raw[:V25_BYTES]).hexdigest() != Z.RULES_SHA or hashlib.sha256(raw[V25_BYTES:]).hexdigest() != AK26_SHA or frz["ak_v26_rule_text_sha256"] != AK26_SHA: raise SystemExit("G1 v2.6 freeze mismatch")
    pats = [l.split(" ::: ", 1)[1] for l in raw[V25_BYTES:].decode("utf-8").splitlines() if l.startswith("BARE_ONLY ::: ")]
    if len(pats) != 1: raise SystemExit("BARE_ONLY pattern line not found exactly once")
    return s, pats[0]
RULES_SHA, BARE_ONLY_SRC = _load()
FROZEN = True
BARE_ONLY = re.compile(BARE_ONLY_SRC, re.I)
ABSTAIN_TEXT = Z.ABSTAIN_TEXT
load_verdicts = Z.load_verdicts   # used by the sender's load_g1 (as in g1_v25)
def bare_only_increase(orig_closing, new_closing):
    """(v): True when the trimmed closing has MORE BARE_ONLY matches than the original (normalised as for (iii))"""
    return len(BARE_ONLY.findall(G.norm(new_closing))) > len(BARE_ONLY.findall(G.norm(orig_closing)))
def act_v26(answer, body, row_verdicts):
    """-> as g1_v25.act_v25 (same in-act wiring) with status g1v26_edited; post-trim checks B9, (h)(i), (iii)/(iv) and (v) all evaluated; adds bare_only (0/1)"""
    s1, s2, s3 = W.annotated22, S.LEAD, W.closing_ladder22
    Z._PLAN.clear(); W.annotated22 = Z.annotated25; S.LEAD = Y.LEAD24; W.closing_ladder22 = Z.ladder25
    try: out = W.act_v22(answer, body, row_verdicts)
    finally: W.annotated22 = s1; S.LEAD = s2; W.closing_ladder22 = s3; Z._PLAN.clear()
    cs = frozenset(l for l, v in row_verdicts.items() if v == "same act")
    its = Z.annotated25(answer, body, cs)[0]; Z._PLAN.clear()
    out["g1e_items"] = sum(1 for x in its if x.get("g1e")); out["g1g_items"] = sum(1 for x in its if x.get("g1g")); out["dangling"] = []; out["residue"] = 0; out["bare_only"] = 0
    if out["status"] == "g1v22_edited":
        out["status"] = "g1v26_edited"
        if out["edit"]["closing"] == "trimmed":
            o_, n_ = Z._last_sentence(answer), Z._last_sentence(out["new_answer"])
            h = list(Z.dangling25(o_, n_)); r = Z.condition_residue(o_, n_); b = bare_only_increase(o_, n_)
            if b: h.append("BARE_ONLY"); out["bare_only"] = 1
            causes = (["dangling"] if h else []) + (["condition_residue"] if r else [])
            if causes: out["dangling"] = h; out["residue"] = r; out["status"] = "residual"; out["causes"] = causes; out["caveat_candidate"] = None
    return out
