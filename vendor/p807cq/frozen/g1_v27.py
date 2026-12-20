r"""g1_v27.py: G1 v2.7 = v2.6 (g1_v26.py, imported unchanged, sha pinned) + EXACTLY three hygiene fixes from Principal ruling P-731, as frozen in G1-RULES-v2.7.md / G1-FREEZE-v2.7.txt. Label: tuned on H13.
  (a) B11 Quote hygiene: holding_quote_v27 rejects page headers, running heads and mid-entry fragments; falls back to first clean sentence; if none exists, marks residual cause "no_clean_quote".
  (b) A11 Body set-aside / distinguishing exemption: body sentences matching SETASIDE_V27 are exempt from flagging and quote replacement (closing sentences and tie (3)/(3') unchanged).
  (c) B10 (h)(vi) Post-trim orphan if-clause: whenever the closing was trimmed, more ORPHAN_IF matches than in the original closing marks residual cause "dangling" (tag "ORPHAN_IF").
Status for a served edit: g1v27_edited."""
import hashlib, os, re, sys
sys.dont_write_bytecode = True
_D = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, _D)
import g1_guard as G, g1_strip as S, g1_v22 as W, g1_v24 as Y, g1_v25 as Z, g1_v26 as V6

G1V26_PY_SHA = "fe20b10ad3251fa67a901f125858c398c396816656d429ac08e13374d588a676"
V27_TAIL_SHA = "f1a8c878a16f039b7320a3843d1504c14c9a102a7f6b4877e6be8068722dc5a0"
V26_BYTES = 9338

def _load():
    if hashlib.sha256(open(os.path.join(_D, "g1_v26.py"), "rb").read()).hexdigest() != G1V26_PY_SHA:
        raise SystemExit("g1_v26.py changed")
    raw = open(os.path.join(_D, "G1-RULES-v2.7.md"), "rb").read()
    s = hashlib.sha256(raw).hexdigest()
    frz = dict(l.split("\t", 1) for l in open(os.path.join(_D, "G1-FREEZE-v2.7.txt"), encoding="utf-8").read().strip().split("\n"))
    if (frz["sha256"] != s or frz["v26_rules_sha256"] != V6.RULES_SHA
            or hashlib.sha256(raw[:V26_BYTES]).hexdigest() != V6.RULES_SHA
            or hashlib.sha256(raw[V26_BYTES:]).hexdigest() != V27_TAIL_SHA
            or frz["v27_tail_sha256"] != V27_TAIL_SHA):
        raise SystemExit("G1 v2.7 freeze mismatch")
    pats = {}
    for l in raw[V26_BYTES:].decode("utf-8").splitlines():
        if " ::: " in l:
            k, v = l.split(" ::: ", 1)
            k = k.strip()
            if k in pats:
                raise SystemExit("duplicate pattern key: " + k)
            pats[k] = v
    want = {"RH_TITLE", "PAGE_NUM", "FRAG_CONN", "SENT_END", "SETASIDE_V27_EXTRA", "ORPHAN_IF"}
    if set(pats) != want:
        raise SystemExit("G1 v2.7 pattern set mismatch: " + str(sorted(pats)))
    return s, pats

RULES_SHA, PAT = _load()
FROZEN = True
RH_TITLE = re.compile(PAT["RH_TITLE"], re.I)
PAGE_NUM = re.compile(PAT["PAGE_NUM"], re.I)
FRAG_CONN = frozenset(x.strip().lower() for x in PAT["FRAG_CONN"].split(",") if x.strip())
SENT_END = re.compile(PAT["SENT_END"])
SETASIDE_V27 = re.compile(G.SETASIDE.pattern + "|" + PAT["SETASIDE_V27_EXTRA"], re.I)
ORPHAN_IF = re.compile(PAT["ORPHAN_IF"], re.I)
ABSTAIN_TEXT = V6.ABSTAIN_TEXT
load_verdicts = V6.load_verdicts
_NO_CLEAN = []

def _caps_run(q):
    best = cur = 0
    for t in re.findall(r"[A-Za-z][A-Za-z'\u2019\-]*", q):
        if len(t) >= 2 and t.upper() == t:
            cur += 1
            if cur > best: best = cur
        else:
            cur = 0
    return best

def quote_class(q):
    """B11: -> ('header'|'fragment'|'other', reasons)"""
    t = q.strip()
    if not t:
        return "fragment", ["empty"]
    toks = t.split()
    head = " ".join(toks[:8])
    r = []
    if RH_TITLE.search(t) and (PAGE_NUM.search(t) or _caps_run(t) >= 3):
        r.append("rh_title+page_or_caps")
    if _caps_run(head) >= 3:
        r.append("caps_run_head")
    if r:
        return "header", r
    first = t[:1]
    if first.islower():
        r.append("starts_lower")
    elif not (first.isalpha() or first in "\"'\u2018\u201c(["):
        r.append("starts_nonalpha")
    if toks and toks[0].lower().strip(",;:") in FRAG_CONN:
        r.append("starts_connector")
    if not SENT_END.search(t):
        r.append("no_sentence_end")
    if r:
        return "fragment", r
    return "other", []

def holding_quote_v27(raw_text, label, K):
    """B11: extract first clean cue-bearing sentence; fallback first clean sentence; if none, record no_clean_quote"""
    t = re.sub(r"^\s*\[[^\]]+\]\s*", "", raw_text, count=1)
    t = re.sub(r"^" + re.escape(label) + r"\s+", "", t, flags=re.I)
    t = re.sub(r"\s+", " ", t).strip()
    sents = G.sentences_of(t)
    clean = [s for s in sents if quote_class(s)[0] == "other"]
    for s in clean:
        if G.CUE[K].search(G.norm(s)):
            return s, False
    if clean:
        return clean[0], True
    _NO_CLEAN.append((label, K))
    return "", True

def annotated27(answer, body, code_same=frozenset()):
    """A11: v2.5/v2.6 annotated minus body items whose sentence matches SETASIDE_V27"""
    items, srcs, us, prose, untied = Z.annotated25(answer, body, code_same)
    kept = [x for x in items if not (x["loc"] == "body" and SETASIDE_V27.search(G.norm(us[x["i"]][1])))]
    return kept, srcs, us, prose, untied

def orphan_if_increase(orig_closing, new_closing):
    """B10 (h)(vi): True when the trimmed closing has MORE ORPHAN_IF matches than the original (G.norm-normalised)"""
    return len(ORPHAN_IF.findall(G.norm(new_closing))) > len(ORPHAN_IF.findall(G.norm(orig_closing)))

def act_v27(answer, body, row_verdicts):
    """-> as g1_v26.act_v26 with status g1v27_edited + B11 quote hygiene + A11 body set-aside + B10 (h)(vi) orphan_if"""
    s1, s2, s3, s4 = W.annotated22, S.LEAD, W.closing_ladder22, S.holding_quote
    Z._PLAN.clear(); _NO_CLEAN.clear()
    W.annotated22 = annotated27; S.LEAD = Y.LEAD24; W.closing_ladder22 = Z.ladder25; S.holding_quote = holding_quote_v27
    try:
        out = W.act_v22(answer, body, row_verdicts)
    finally:
        W.annotated22 = s1; S.LEAD = s2; W.closing_ladder22 = s3; S.holding_quote = s4; Z._PLAN.clear()
    no_clean = list(_NO_CLEAN); _NO_CLEAN.clear()
    cs = frozenset(l for l, v in row_verdicts.items() if v == "same act")
    its = annotated27(answer, body, cs)[0]; Z._PLAN.clear()
    out["g1e_items"] = sum(1 for x in its if x.get("g1e"))
    out["g1g_items"] = sum(1 for x in its if x.get("g1g"))
    out["dangling"] = []; out["residue"] = 0; out["bare_only"] = 0; out["orphan_if"] = 0; out["no_clean_quote"] = len(no_clean)
    if no_clean:
        out["status"] = "residual"
        out["causes"] = sorted(set(out["causes"]) | {"no_clean_quote"})
        out["caveat_candidate"] = None
        out["new_answer"] = answer
        out["inserted"] = []
        return out
    if out["status"] == "g1v22_edited":
        out["status"] = "g1v27_edited"
        if out["edit"]["closing"] == "trimmed":
            o_, n_ = Z._last_sentence(answer), Z._last_sentence(out["new_answer"])
            h = list(Z.dangling25(o_, n_))
            r = Z.condition_residue(o_, n_)
            b = V6.bare_only_increase(o_, n_)
            oi = orphan_if_increase(o_, n_)
            if b: h.append("BARE_ONLY"); out["bare_only"] = 1
            if oi: h.append("ORPHAN_IF"); out["orphan_if"] = 1
            causes = (["dangling"] if h else []) + (["condition_residue"] if r else [])
            if causes:
                out["dangling"] = h; out["residue"] = r; out["status"] = "residual"
                out["causes"] = causes; out["caveat_candidate"] = None
    return out
