r"""g1_v24.py: G1 v2.4 (rules G1-RULES-v2.4.md, sha256 checked against G1-FREEZE-v2.4.txt; written AFTER the freeze at 2026-12-17 10:51:51 NZDT). Label: tuned on H13. CANDIDATE until the AK GO.
= G1 v2.3 (g1_v23 imported UNCHANGED) + A9/B8 (G1-e: closing LEAVE/CONSENT participle and noun forms, "with ..." clauses; LEAVEFORM (i)/(iii) starts are extra tier-2 lead-ins)
+ B9 (G1-f: post-trim re-scan of the trimmed closing; a leftover condition fragment or dangling connective is a residual, cause "dangling", regenerate cap 2 then abstain).
Implementation: annotated24 replaces g1_v22.annotated22 and LEAD24 replaces g1_strip.LEAD for the duration of one act_v24 call (module globals swapped and restored).
No model call, no network, no file written. Returns counts/labels; new_answer is for the caller and must not be printed."""
import hashlib, os, re, sys
sys.dont_write_bytecode = True
import g1_guard as G
import g1_strip as S
import g1_v2 as V2
import g1_v22 as W
import g1_v23 as X
FINAL, FREEZE = "G1-RULES-v2.4.md", "G1-FREEZE-v2.4.txt"
def _load():
    raw = open(FINAL, "rb").read(); frozen = dict(l.split("\t", 1) for l in open(FREEZE, encoding="utf-8").read().strip().split("\n"))
    if hashlib.sha256(raw).hexdigest() != frozen["sha256"]: raise SystemExit("G1 rules v2.4 file does not match the frozen sha256")
    if frozen["v23_rules_sha256"] != X.RULES_SHA or not X.FROZEN: raise SystemExit("v2.3 rules sha mismatch")
    if frozen["v22_rules_sha256"] != W.RULES_SHA: raise SystemExit("v2.2 rules sha mismatch")
    blk = raw.decode("utf-8").split("```g1v24-patterns", 1)[1].split("```", 1)[0]
    mine, new = {}, {}
    for l in blk.strip().split("\n"):
        if l.startswith("CLASSWORD"): continue
        k, v = l.split(" ::: ", 1)
        if k in ("LEAVEFORM", "DANGLE_END", "DANGLE_MID", "DANGLE_DOUBLE", "DANGLE_LEFTOVER"): new.setdefault(k, []).append(v)
        else: mine[k] = v
    if mine != dict(W.PAT): raise SystemExit("v2.4 repeated pattern block differs from v2.2")
    assert len(new["LEAVEFORM"]) == 3 and all(len(new[k]) == 1 for k in ("DANGLE_END", "DANGLE_MID", "DANGLE_DOUBLE", "DANGLE_LEFTOVER"))
    return hashlib.sha256(raw).hexdigest(), new
RULES_SHA, NEW = _load()
FROZEN = True
LEAVEFORM = [re.compile(p, re.I) for p in NEW["LEAVEFORM"]]
DANGLE_END = re.compile(NEW["DANGLE_END"][0], re.I)
DANGLE_CMP = {k: re.compile(NEW[k][0], re.I) for k in ("DANGLE_MID", "DANGLE_DOUBLE", "DANGLE_LEFTOVER")}
LFCLASSES = ("LEAVE", "CONSENT")
LEAD24 = re.compile(S.LEAD.pattern + "|" + NEW["LEAVEFORM"][0] + "|" + NEW["LEAVEFORM"][2], re.I)   # B8: tier-2 lead-ins = v1 lead-ins + LEAVEFORM (i) and (iii)
ABSTAIN_TEXT = W.ABSTAIN_TEXT
load_verdicts = W.load_verdicts

def leaveform(s, K):
    """A9: normalised closing sentence s has a LEAVEFORM match whose span holds a v1 cue of K (K in LEAVE, CONSENT); not NEGREQ, not SETASIDE"""
    if K not in LFCLASSES or G.NEGREQ.search(s) or G.SETASIDE.search(s): return False
    for P in LEAVEFORM:
        for m in P.finditer(s):
            for c in G.CUE[K].finditer(s, m.start()):
                if c.start() >= m.end(): break
                return True
    return False

def annotated24(answer, body, code_same=frozenset()):
    """as g1_v23.annotated23 plus A9: a closing LEAVEFORM is a requirement of its class (form 'leaveform' when not otherwise stated / lead form)"""
    with W.ext():
        srcs = G.parse_sources(body); prose = G.split_prose(answer); us = G.units_sentences(prose); items = []; untied = 0
        if us:
            sn = [G.norm(s) for _, s in us]; cites = [G.cited(x, srcs) for x in sn]; last = len(us) - 1
            st = [V2._stated(s) for s in sn]
            for i, (ui, _) in enumerate(us):
                loc = "closing" if i == last else "body"
                for K in G.CLASSES:
                    form = "v1"; g1e = False
                    if not st[i][K]:
                        if loc == "closing" and W.lead_form(sn[i], K): form = "lead"
                        elif loc == "closing" and leaveform(sn[i], K): form = "leaveform"; g1e = True
                        else: continue
                    levels = [(1, cites[i])]
                    if i > 0 and us[i - 1][0] == ui: levels.append((2, cites[i - 1]))
                    C, lv = [], None
                    for L, cs in levels:
                        kept = [j for j in cs if G.CUE[K].search(srcs[j]["text"])]
                        if kept: C, lv = kept, L; break
                    if not C and loc == "closing":
                        bs = set()
                        for j in range(last):
                            if st[j][K]: bs |= cites[j]
                        if bs: C, lv = sorted(bs), 4
                        if not C:
                            t3 = set()
                            for j in range(last):
                                if G.CUE[K].search(sn[j]) and not G.NEGREQ.search(sn[j]):
                                    exempt = bool(G.SETASIDE.search(sn[j]))
                                    for q in cites[j]:
                                        if G.CUE[K].search(srcs[q]["text"]) and (not exempt or srcs[q]["kind"] == "SR"): t3.add(q)
                            if t3: C, lv = sorted(t3), 5
                    if not C:
                        untied += 1
                        if loc == "closing": items.append({"i": i, "K": K, "loc": loc, "level": 0, "form": "unsupported", "labels": (), "g1e": g1e})
                        continue
                    if all(srcs[j]["kind"] == "SR" and srcs[j]["label"] not in code_same for j in C):
                        items.append({"i": i, "K": K, "loc": loc, "level": lv, "form": form, "labels": tuple(sorted(srcs[j]["label"] for j in C)), "g1e": g1e})
    # consistency: every item not created by A9 equals g1_v23's
    a = sorted((x["i"], x["K"], x["loc"], x["level"], x["form"], x["labels"]) for x in items if not x["g1e"])
    b = sorted((x["i"], x["K"], x["loc"], x["level"], x["form"], x["labels"]) for x in X.annotated23(answer, body, code_same)[0])
    assert a == b, "g1_v24 non-leaveform items disagree with g1_v23"
    return items, srcs, us, prose, untied

_TAIL = re.compile(r"[.!?]+[\"')\]]*\s*$")
def dangling(orig_closing, new_closing):
    """B9: -> list of pattern names that make the trimmed closing a residual (empty = clean)"""
    o, n = G.norm(orig_closing), G.norm(new_closing); core = _TAIL.sub("", n).rstrip()
    hits = []
    if DANGLE_END.search(core): hits.append("DANGLE_END")
    for k, P in DANGLE_CMP.items():
        if len(P.findall(n)) > len(P.findall(o)): hits.append(k)
    return hits

def _last_sentence(text):
    us = G.units_sentences(G.split_prose(text)); return us[-1][1] if us else ""

def act_v24(answer, body, row_verdicts):
    """-> as g1_v23.act_v23 with status g1v24_edited, plus keys g1e_items (count of A9 items on the input answer, supported-flagged or unsupported) and dangling (B9 pattern names)"""
    s1, s2 = W.annotated22, S.LEAD
    W.annotated22 = annotated24; S.LEAD = LEAD24
    try: out = W.act_v22(answer, body, row_verdicts)
    finally: W.annotated22 = s1; S.LEAD = s2
    out["g1e_items"] = sum(1 for x in annotated24(answer, body, frozenset(l for l, v in row_verdicts.items() if v == "same act"))[0] if x["g1e"]); out["dangling"] = []
    if out["status"] == "g1v22_edited":
        out["status"] = "g1v24_edited"
        if out["edit"]["closing"] == "trimmed":
            h = dangling(_last_sentence(answer), _last_sentence(out["new_answer"]))
            if h:
                out["dangling"] = h; out["status"] = "residual"; out["causes"] = ["dangling"]; out["caveat_candidate"] = None
    return out
def evaluate24(answer, body, code_same=frozenset()):
    items, srcs, us, prose, untied = annotated24(answer, body, code_same)
    return {"flags": [(x["K"], x["loc"], x["level"], x["labels"], x["form"]) for x in items], "untied": untied}
