r"""guard_p730_v13_fa4.py: P730 guard v1.3-FA4 (Following Architecture Design v4, C5), a model-free post-G1 check.
Implements P730-GUARD-RULES-v1.3-FA4.md exactly (patterns read from that frozen file after checking its sha256 against P730-GUARD-FREEZE-v1.3-FA4.txt). Label: tuned on H13, in-sample.
g1_guard names used: parse_sources, sentences_of, units_sentences, split_prose, norm, cited, CUE (LEAVE, CONSENT only).
No A11 or G1 set-aside cue list is imported or referenced. C5 does not call or copy G1's support check.
No model call, no network, no file written. Import with cwd = /workspace/oo-delivery/scratch-p708."""
import hashlib, os, re, sys
sys.dont_write_bytecode = True
_D = os.path.dirname(os.path.abspath(__file__)); _P = os.path.dirname(_D)
if _P not in sys.path: sys.path.insert(0, _P)
from g1_guard import parse_sources, sentences_of, units_sentences, split_prose, norm, cited, CUE
VERSION = "v1.3-FA4"
RULES_FILE, FREEZE_FILE = os.path.join(_D, "P730-GUARD-RULES-v1.3-FA4.md"), os.path.join(_D, "P730-GUARD-FREEZE-v1.3-FA4.txt")
def _load():
    raw = open(RULES_FILE, "rb").read(); s = hashlib.sha256(raw).hexdigest()
    frz = dict(l.split("\t", 1) for l in open(FREEZE_FILE, encoding="utf-8").read().strip().split("\n"))
    if frz["sha256"] != s or frz["version"] != VERSION: raise SystemExit("P730 v1.3-FA4 rules do not match the frozen sha256")
    block = raw.decode("utf-8").split("\x60\x60\x60p730-patterns", 1)[1].split("\x60\x60\x60", 1)[0]
    P = {}
    for l in block.strip().split("\n"):
        k, v = l.split(" ::: ", 1); P[k] = v
    return P, s
P, RULES_SHA = _load()
FROZEN = True
NEGMODAL, NEGOP, RESTRICT, EXCLMARK, ONLYIF, NECMARK, NECNEG, AUTHPERM, CLAUSE_SPLIT, QUALIFIER = (
    re.compile(P[k], re.I) for k in ("NEGMODAL", "NEGOP", "RESTRICT", "EXCLMARK", "ONLYIF", "NECMARK", "NECNEG", "AUTHPERM", "CLAUSE_SPLIT", "QUALIFIER")
)
HEADSKIP = set(P["HEADSKIP"].split("|")); GENERIC = set(P["GENERIC"].split("|"))
GRANTMAP = {k: v.split(",") for k, v in (e.split("=") for e in P["GRANTMAP"].split("|"))}
C5_MIN_DSTEMS = int(P["C5_MIN_DSTEMS"])
_W = re.compile(r"[a-z]+")
def _stems(t): return {w[:5] for w in _W.findall(t) if len(w) >= 5}
def _dstems(t): return {w[:5] for w in _W.findall(t) if len(w) >= 5 and w not in GENERIC}
def _clause(s, pos):
    a = 0; b = len(s)
    for m in CLAUSE_SPLIT.finditer(s):
        if m.end() <= pos: a = m.end()
        elif m.start() >= pos: b = m.start(); break
    return a, b
def evaluate(answer, body, row_verdicts=None):
    """-> dict(fires=[(rule, loc, sent_index, labels_tuple)], n_sent, supported=[(rule, loc, sent_index)], c5_suppressed=[(rule, loc, sent_index)], exempt=0, described=[(rule, loc, sent_index)])"""
    srcs = parse_sources(body)
    ssent = [[x for x in sentences_of(s["text"])] for s in srcs]
    us = units_sentences(split_prose(answer))
    out = {"fires": [], "supported": [], "c5_suppressed": [], "exempt": 0, "described": [], "n_sent": len(us)}
    if not us: return out
    sn = [norm(x) for _, x in us]; cites = [set(cited(x, srcs)) for x in sn]; last = len(us) - 1
    diff = {str(k).lower() for k, v in (row_verdicts or {}).items() if v == "different act"}
    D = {j for j in range(len(srcs)) if srcs[j]["kind"] == "SR" and srcs[j]["label"] in diff}
    s_ans = set()
    for i in range(last): s_ans |= cites[i]
    s_ans -= D
    lab = lambda S: tuple(sorted(srcs[j]["label"] for j in S))
    def claim(i, pos):
        a, b = _clause(sn[i], pos); return set(cited(sn[i][a:b], srcs))
    def support1(i, pos):
        C = claim(i, pos)
        if C and C <= D: return C, True
        S = C | cites[i] | s_ans | (cites[i - 1] if i > 0 else set())
        return S - D, False
    def support(i, pos):
        C = claim(i, pos)
        if C and C <= D: return C, True
        for S in (C - D, cites[i] - D, (cites[i - 1] - D) if i > 0 else set()):
            if S: return S, False
        return (set(s_ans) if i == last else set()), False
    for i, s in enumerate(sn):
        loc = "closing" if i == last else "body"
        m = NEGMODAL.search(s)                                   # R1 (v1.2 + C5 stem match within S1)
        if m:
            S, dsc = support1(i, m.start()); toks = [w for w in re.findall(r"[a-z']+", s[m.end():]) if w not in HEADSKIP]
            head = toks[0][:5] if toks else None; ok = False; c5_hit = False
            if head:
                for j in S:
                    if any(NEGOP.search(x) and head in {w[:5] for w in _W.findall(x)} for x in ssent[j]): ok = True; break
            if not ok:
                a, b = _clause(s, m.start()); cl = s[a:b]
                cl_ds = _dstems(cl); cl_q = bool(QUALIFIER.search(cl))
                if len(cl_ds) >= C5_MIN_DSTEMS:
                    for j in S:
                        for x in ssent[j]:
                            if not NEGOP.search(x): continue
                            if len(cl_ds & _dstems(x)) < C5_MIN_DSTEMS: continue
                            if QUALIFIER.search(x) and not cl_q: continue
                            ok = True; c5_hit = True; break
                        if ok: break
            if dsc: out["described"].append(("R1", loc, i))
            if c5_hit: out["c5_suppressed"].append(("R1", loc, i))
            (out["supported"].append(("R1", loc, i)) if ok else out["fires"].append(("R1", loc, i, lab(S))))
        m = RESTRICT.search(s)                                   # R2 (unchanged from v1.2)
        if m:
            S, dsc = support(i, m.start()); ok = any(EXCLMARK.search(srcs[j]["text"]) for j in S)
            if dsc: out["described"].append(("R2", loc, i))
            (out["supported"].append(("R2", loc, i)) if ok else out["fires"].append(("R2", loc, i, lab(S))))
        m = ONLYIF.search(s)                                     # R3 (unchanged from v1.2)
        if m:
            a, b = _clause(s, m.end()); cond = s[m.end():b]
            if not (CUE["LEAVE"].search(cond) or CUE["CONSENT"].search(cond)):
                ds = _dstems(cond)
                if ds:
                    ok = False
                    for j in range(len(srcs)):
                        for x in ssent[j]:
                            if NECMARK.search(NECNEG.sub(" ", x)) and (ds & _stems(x)): ok = True; break
                        if ok: break
                    (out["supported"].append(("R3", loc, i)) if ok else out["fires"].append(("R3", loc, i, ())))
        m = AUTHPERM.search(s)                                   # R4 (unchanged from v1.2)
        if m:
            g = next(x for x in m.groups() if x); stems = GRANTMAP.get(g.lower()[:5], [g.lower()[:5]])
            ok = any(st in srcs[j]["text"] for j in range(len(srcs)) for st in stems)
            (out["supported"].append(("R4", loc, i)) if ok else out["fires"].append(("R4", loc, i, ())))
    return out
def causes(ev):
    """-> (action_causes, record_only_causes) per the action table (unchanged from v1.2)"""
    act, rec = [], []
    for r in ("R1", "R2", "R3", "R4"):
        fs = [f for f in ev["fires"] if f[0] == r]
        if not fs: continue
        if r == "R2" and all(f[1] == "body" for f in fs): rec.append("p730_R2_body")
        elif r == "R3": rec.append("p730_R3_record")
        else: act.append("p730_" + r)
    return act, rec
def act_after_g1(g1_out, body, row_verdicts=None):
    """Compose after G1 (v2.8-FA4) output. -> dict(status, causes, record_only, ev). status: g1_residual | p730_residual | pass"""
    if g1_out["status"] == "residual":
        ev = evaluate(g1_out.get("new_answer") or "", body, row_verdicts) if g1_out.get("new_answer") else {"fires": [], "supported": [], "c5_suppressed": [], "exempt": 0, "described": [], "n_sent": 0}
        a, r = causes(ev); return {"status": "g1_residual", "causes": a, "record_only": r, "ev": ev}
    ev = evaluate(g1_out["new_answer"], body, row_verdicts); a, r = causes(ev)
    return {"status": "p730_residual" if a else "pass", "causes": a, "record_only": r, "ev": ev}
