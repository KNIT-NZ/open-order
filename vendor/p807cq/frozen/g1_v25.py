r"""g1_v25.py: G1 v2.5 (rules G1-RULES-v2.5.md, sha256 checked against G1-FREEZE-v2.5.txt; written AFTER the freeze at 2026-12-17 11:18:02 NZDT). Label: tuned on H13. CANDIDATE until the AK GO.
= G1 v2.4 (g1_v24 imported UNCHANGED) + A10 (g) negated-closing clause split (form "negsplit"; DL rulings Q1 (a) tie (3) unchanged, Q2 (a) remove the flagged clause, Q3 (b) sentence-level ties)
+ B10 (h) post-trim condition residue (cause "condition_residue") + DANGLE_LEFTOVER25 / DANGLE_MID25 replacing DANGLE_LEFTOVER / DANGLE_MID in B9.
CF (report-only counterfactual switches, all False = the frozen behaviour): q3a (tie (1) from the clause's own citations), q1b (SETASIDE body sentences join tie (3) with Speaker's rulings only), q2b (ladder run on the clause text and put back).
No model call, no network, no file written. Returns counts/labels; new_answer is for the caller and must not be printed."""
import difflib, hashlib, re, sys
sys.dont_write_bytecode = True
import g1_guard as G
import g1_strip as S
import g1_v2 as V2
import g1_v22 as W
import g1_v23 as X
import g1_v24 as Y
FINAL, FREEZE = "G1-RULES-v2.5.md", "G1-FREEZE-v2.5.txt"
AK_SHA = "bcc70e1cd267729a19e82c06e70474c0a3beeb2c21c0bc00fc3bcab60eaff170"
def _load():
    raw = open(FINAL, "rb").read(); frozen = dict(l.split("\t", 1) for l in open(FREEZE, encoding="utf-8").read().strip().split("\n"))
    if hashlib.sha256(raw).hexdigest() != frozen["sha256"]: raise SystemExit("G1 rules v2.5 file does not match the frozen sha256")
    if hashlib.sha256(raw[:4689]).hexdigest() != AK_SHA or frozen["ak_rule_text_sha256"] != AK_SHA: raise SystemExit("v2.5 file does not start with the AK rule text bcc70e1c")
    if frozen["v24_rules_sha256"] != Y.RULES_SHA or frozen["v23_rules_sha256"] != X.RULES_SHA: raise SystemExit("v2.4 / v2.3 rules sha mismatch")
    P = {}
    for l in raw.decode("utf-8").split("\n"):
        if " ::: " in l:
            k, v = l.split(" ::: ", 1); P[k.split(" ")[0]] = v
    assert set(P) == {"HLEAD", "HREQ_EXTRA", "NEGSPLIT", "DANGLE_LEFTOVER25", "DANGLE_MID25"}, sorted(P)
    return hashlib.sha256(raw).hexdigest(), P
RULES_SHA, PAT = _load()
FROZEN = True
HLEAD = re.compile(PAT["HLEAD"], re.I); HREQ_EXTRA = re.compile(PAT["HREQ_EXTRA"], re.I); NEGSPLIT = re.compile("(" + PAT["NEGSPLIT"] + ")", re.I)
DANGLE_LEFTOVER25 = re.compile(PAT["DANGLE_LEFTOVER25"], re.I); DANGLE_MID25 = re.compile(PAT["DANGLE_MID25"], re.I)
CONN = re.compile(r",\s*(?=(?:%s)\b)" % W.PAT["CONNECTORS"], re.I)
ABSTAIN_TEXT = Y.ABSTAIN_TEXT
load_verdicts = Y.load_verdicts
CF = {"q3a": False, "q1b": False, "q2b": False}
_PLAN = {}     # raw closing sentence -> negsplit plan (set by annotated25, read by the ladder in the same act call)

def _split(sent):
    tail, core = V2._tail_core(sent); parts = NEGSPLIT.split(core)
    # re.split with one capturing group around an alternation that itself has no groups -> [c0, sep0, c1, sep1, ...]
    return tail, parts[0::2], parts[1::2]

def _negsplit_items(sent, sn_all, cites, us, srcs, st, code_same, last):
    """A10: items for a NEGREQ closing. -> (items, plan, untied)"""
    tail, cl, seps = _split(sent); items = []; untied = 0; flagged = set()
    with W.ext():
        for ci, c in enumerate(cl):
            cn = G.norm(c)
            if not cn or G.NEGREQ.search(cn) or G.SETASIDE.search(cn): continue
            for K in G.CLASSES:
                if not G.CUE[K].search(cn): continue
                if not (G.REQ.search(cn) or any(P.search(cn) for P in Y.LEAVEFORM)): continue
                lv1 = G.cited(cn, srcs) if CF["q3a"] else cites[last]
                levels = [(1, lv1)]
                if last > 0 and us[last - 1][0] == us[last][0]: levels.append((2, cites[last - 1]))
                C, lv = [], None
                for L, cs in levels:
                    kept = [j for j in cs if G.CUE[K].search(srcs[j]["text"])]
                    if kept: C, lv = kept, L; break
                if not C:
                    bs = set()
                    for j in range(last):
                        if st[j][K]: bs |= cites[j]
                        elif CF["q1b"] and G.SETASIDE.search(sn_all[j]) and G.CUE[K].search(sn_all[j]) and (G.REQ.search(sn_all[j]) or (G.REQ_WITHOUT.search(sn_all[j]) and G.PROHIB.search(sn_all[j]))) and not G.NEGREQ.search(sn_all[j]):
                            bs |= {q for q in cites[j] if srcs[q]["kind"] == "SR"}
                    if bs: C, lv = sorted(bs), 4
                if not C:
                    t3 = set()
                    for j in range(last):
                        if G.CUE[K].search(sn_all[j]) and not G.NEGREQ.search(sn_all[j]):
                            exempt = bool(G.SETASIDE.search(sn_all[j]))
                            for q in cites[j]:
                                if G.CUE[K].search(srcs[q]["text"]) and (not exempt or srcs[q]["kind"] == "SR"): t3.add(q)
                    if t3: C, lv = sorted(t3), 5
                if not C:
                    untied += 1; items.append({"i": last, "K": K, "loc": "closing", "level": 0, "form": "unsupported", "labels": (), "g1e": False, "g1g": True, "clause": ci, "support": "unsupported"}); continue
                if all(srcs[j]["kind"] == "SR" and srcs[j]["label"] not in code_same for j in C):
                    flagged.add(ci); items.append({"i": last, "K": K, "loc": "closing", "level": lv, "form": "negsplit", "labels": tuple(sorted(srcs[j]["label"] for j in C)), "g1e": False, "g1g": True, "clause": ci, "support": "flagged"})
                else: items.append(None) or None   # supported: no item (as A8); recorded below for the report
    return [x for x in items if x], {"tail": tail, "clauses": cl, "seps": seps, "flagged": flagged}, untied

def support_trace(answer, body, code_same=frozenset()):
    """report helper: per negsplit clause/class the support result ('flagged', 'supported', 'unsupported'), as a sorted tuple"""
    with W.ext():
        srcs = G.parse_sources(body); us = G.units_sentences(G.split_prose(answer))
        if not us: return ()
        sn = [G.norm(s) for _, s in us]; last = len(us) - 1
        if not G.NEGREQ.search(sn[last]): return ()
        cites = [G.cited(x, srcs) for x in sn]; st = [V2._stated(s) for s in sn]
        its, plan, _ = _negsplit_items(us[last][1], sn, cites, us, srcs, st, code_same, last)
        tail, cl, seps = plan["tail"], plan["clauses"], plan["seps"]; out = []
        got = {(x["clause"], x["K"]): x["support"] for x in its}
        for ci, c in enumerate(cl):
            cn = G.norm(c)
            if not cn or G.NEGREQ.search(cn) or G.SETASIDE.search(cn): continue
            for K in G.CLASSES:
                if G.CUE[K].search(cn) and (G.REQ.search(cn) or any(P.search(cn) for P in Y.LEAVEFORM)): out.append((ci, K, got.get((ci, K), "supported")))
        return tuple(out)

def annotated25(answer, body, code_same=frozenset()):
    """v2.4 items + A10 negsplit items for a closing that matches NEGREQ"""
    items, srcs, us, prose, untied = Y.annotated24(answer, body, code_same)
    for x in items: x.setdefault("g1g", False)
    if us:
        with W.ext():
            sn = [G.norm(s) for _, s in us]; last = len(us) - 1
            if G.NEGREQ.search(sn[last]):
                assert not [x for x in items if x["loc"] == "closing"], "a NEGREQ closing carried a v2.4 item"
                cites = [G.cited(x, srcs) for x in sn]; st = [V2._stated(s) for s in sn]
                its, plan, u = _negsplit_items(us[last][1], sn, cites, us, srcs, st, code_same, last)
                items = items + its; untied += u
                if plan["flagged"]: _PLAN[us[last][1]] = plan
    return items, srcs, us, prose, untied

def _tidy_finish(out, tail):
    out = re.sub(r"[\s,;:\u2014\u2013-]*(?:\b(?:but|and|or|though|although|however|while|whereas)\b)?[\s,;:\u2014\u2013-]*$", "", out, flags=re.I).strip()
    return None if len(out.split()) < 3 else out + (tail if not out.endswith((".", "!", "?")) else "")

def clause_remove(plan):
    """Q2 (a): remove every flagged clause (with the separator before it, or after it for the first clause)"""
    cl, seps, fl = plan["clauses"], plan["seps"], plan["flagged"]
    if len(fl) >= len(cl): return None
    toks = []
    for j, c in enumerate(cl):
        toks.append(["c", j, c])
        if j < len(seps): toks.append(["s", j, seps[j]])
    drop = set()
    for j in fl:
        drop.add(("c", j))
        if j > 0: drop.add(("s", j - 1))
        elif seps: drop.add(("s", 0))
    out = "".join(t[2] for t in toks if (t[0], t[1]) not in drop)
    return _tidy_finish(out.strip(), plan["tail"])

def clause_ladder_q2b(plan, Ks):
    """counterfactual Q2 (b): the v2.4 ladder on each flagged clause's text alone, put back"""
    cl = list(plan["clauses"])
    for j in sorted(plan["flagged"]):
        new, meth, ref = W.closing_ladder22(cl[j].strip() + ".", Ks)
        if new is None: return None, ref or "none"
        cl[j] = (" " if cl[j].startswith(" ") else "") + new.rstrip(".!?")
    out = cl[0]
    for j in range(1, len(cl)): out += plan["seps"][j - 1] + cl[j]
    return _tidy_finish(out.strip(), plan["tail"]), ""

_ORIG_LADDER = W.closing_ladder22
def ladder25(sent, Ks):
    plan = _PLAN.get(sent)
    if plan is None: return _ORIG_LADDER(sent, Ks)
    if CF["q2b"]:
        new, ref = clause_ladder_q2b(plan, Ks)
        if new is None: return None, "negsplit_q2b", ref if ref in ("orphan", "condition_free") else ""
    else: new = clause_remove(plan)
    if new is None: return None, "none", ""
    if V2.orphan(new): return None, "negsplit_clause", "orphan"
    if W.condition_free_removal(sent, new): return None, "negsplit_clause", "condition_free"
    return new, "negsplit_clause", ""

_TAIL = re.compile(r"[.!?]+[\"')\]]*\s*$")
def dangling25(orig_closing, new_closing):
    """B9 with DANGLE_MID25 and DANGLE_LEFTOVER25 (B10 (iii), (iv))"""
    o, n = G.norm(orig_closing), G.norm(new_closing); core = _TAIL.sub("", n).rstrip(); hits = []
    if Y.DANGLE_END.search(core): hits.append("DANGLE_END")
    for k, P in (("DANGLE_MID25", DANGLE_MID25), ("DANGLE_DOUBLE", Y.DANGLE_CMP["DANGLE_DOUBLE"]), ("DANGLE_LEFTOVER25", DANGLE_LEFTOVER25)):
        if len(P.findall(n)) > len(P.findall(o)): hits.append(k)
    return hits

def _bounds(n):
    b = {0, len(n)}
    for m in re.finditer(r"[;:]", n): b.add(m.start()); b.add(m.end())
    for m in CONN.finditer(n): b.add(m.start())
    for m in HLEAD.finditer(n): b.add(m.start())
    return sorted(b)
def condition_residue(orig_closing, new_closing):
    """B10 (i): -> number of touched clauses of the trimmed closing that hold an HLEAD and, outside the HLEAD words, a REQ or HREQ_EXTRA word"""
    o, n = G.norm(orig_closing), G.norm(new_closing)
    pts = [j1 for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, o, n, autojunk=False).get_opcodes() if tag in ("delete", "replace")]
    if not pts: return 0
    B = _bounds(n); spans = [(B[k], B[k + 1]) for k in range(len(B) - 1)]; hit = set()
    for p in pts:
        for a, b in spans:
            if a <= p <= b: hit.add((a, b))
    bad = 0
    for a, b in hit:
        c = n[a:b]
        if not HLEAD.search(c): continue
        masked = HLEAD.sub(lambda m: " " * len(m.group(0)), c)
        if G.REQ.search(masked) or HREQ_EXTRA.search(masked): bad += 1
    return bad

def _last_sentence(text):
    us = G.units_sentences(G.split_prose(text)); return us[-1][1] if us else ""

def act_v25(answer, body, row_verdicts):
    """-> as g1_v24.act_v24 with status g1v25_edited, plus g1g_items, dangling, residue"""
    s1, s2, s3 = W.annotated22, S.LEAD, W.closing_ladder22
    _PLAN.clear(); W.annotated22 = annotated25; S.LEAD = Y.LEAD24; W.closing_ladder22 = ladder25
    try: out = W.act_v22(answer, body, row_verdicts)
    finally: W.annotated22 = s1; S.LEAD = s2; W.closing_ladder22 = s3; _PLAN.clear()
    cs = frozenset(l for l, v in row_verdicts.items() if v == "same act")
    its = annotated25(answer, body, cs)[0]; _PLAN.clear()
    out["g1e_items"] = sum(1 for x in its if x.get("g1e")); out["g1g_items"] = sum(1 for x in its if x.get("g1g")); out["dangling"] = []; out["residue"] = 0
    if out["status"] == "g1v22_edited":
        out["status"] = "g1v25_edited"
        if out["edit"]["closing"] == "trimmed":
            o_, n_ = _last_sentence(answer), _last_sentence(out["new_answer"])
            h = dangling25(o_, n_)
            if h: out["dangling"] = h; out["status"] = "residual"; out["causes"] = ["dangling"]; out["caveat_candidate"] = None
            else:
                r = condition_residue(o_, n_)
                if r: out["residue"] = r; out["status"] = "residual"; out["causes"] = ["condition_residue"]; out["caveat_candidate"] = None
    return out
