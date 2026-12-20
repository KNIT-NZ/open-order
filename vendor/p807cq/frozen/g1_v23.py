r"""g1_v23.py: G1 v2.3 (rules G1-RULES-v2.3.md once frozen, G1-RULES-v2.3-DRAFT.md before: FROZEN says which; the freeze file's sha256 is checked when it exists). CANDIDATE, not adopted. Label: tuned on H13.
= G1 v2.2 (g1_v22 imported UNCHANGED) + A8: a closing requirement is supported only through a citation tie (same-sentence citation, v1 level-2 tie, inheritance from a body sentence stating the same class, or tie (3') from a body sentence using a cue of the class in its own words); v1 level 3 is removed for closings.
Implementation: annotated23 replaces g1_v22.annotated22 for the duration of one act_v23 call (module global swapped and restored). No model call, no network, no file written."""
import hashlib, os, sys
sys.dont_write_bytecode = True
import g1_guard as G
import g1_v2 as V2
import g1_v22 as W
FINAL, FREEZE, DRAFT = "G1-RULES-v2.3.md", "G1-FREEZE-v2.3.txt", "G1-RULES-v2.3-DRAFT2.md"
def _load():
    if os.path.exists(FREEZE):
        raw = open(FINAL, "rb").read(); frozen = dict(l.split("\t", 1) for l in open(FREEZE, encoding="utf-8").read().strip().split("\n"))
        if hashlib.sha256(raw).hexdigest() != frozen["sha256"]: raise SystemExit("G1 rules v2.3 file does not match the frozen sha256")
        if frozen["v22_rules_sha256"] != W.RULES_SHA: raise SystemExit("v2.2 rules sha mismatch")
        fz = True
    else: raw = open(DRAFT, "rb").read(); fz = False
    blk = raw.decode("utf-8").split("```g1v23-patterns", 1)[1].split("```", 1)[0]
    mine = {l.split(" ::: ", 1)[0]: l.split(" ::: ", 1)[1] for l in blk.strip().split("\n") if not l.startswith("CLASSWORD")}
    if mine != dict(W.PAT): raise SystemExit("v2.3 pattern block differs from v2.2")
    return hashlib.sha256(raw).hexdigest(), fz
RULES_SHA, FROZEN = _load()
ABSTAIN_TEXT = W.ABSTAIN_TEXT
load_verdicts = W.load_verdicts

def annotated23(answer, body, code_same=frozenset()):
    """as g1_v22.annotated22 with v1 level 3 removed for closing sentences (A8)"""
    with W.ext():
        srcs = G.parse_sources(body); prose = G.split_prose(answer); us = G.units_sentences(prose); items = []; untied = 0
        if us:
            sn = [G.norm(s) for _, s in us]; cites = [G.cited(x, srcs) for x in sn]; last = len(us) - 1
            st = [V2._stated(s) for s in sn]
            for i, (ui, _) in enumerate(us):
                loc = "closing" if i == last else "body"
                for K in G.CLASSES:
                    form = "v1"
                    if not st[i][K]:
                        if loc == "closing" and W.lead_form(sn[i], K): form = "lead"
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
                        if not C:   # tie (3'): body sentences that use a cue of K in their own words (NEGREQ excluded); cited sources must carry the cue; SETASIDE-exempt sentences: SR only
                            t3 = set()
                            for j in range(last):
                                if G.CUE[K].search(sn[j]) and not G.NEGREQ.search(sn[j]):
                                    exempt = bool(G.SETASIDE.search(sn[j]))
                                    for q in cites[j]:
                                        if G.CUE[K].search(srcs[q]["text"]) and (not exempt or srcs[q]["kind"] == "SR"): t3.add(q)
                            if t3: C, lv = sorted(t3), 5
                    if not C:
                        untied += 1
                        if loc == "closing": items.append({"i": i, "K": K, "loc": loc, "level": 0, "form": "unsupported", "labels": ()})
                        continue
                    if all(srcs[j]["kind"] == "SR" and srcs[j]["label"] not in code_same for j in C):
                        items.append({"i": i, "K": K, "loc": loc, "level": lv, "form": form, "labels": tuple(sorted(srcs[j]["label"] for j in C))})
    return items, srcs, us, prose, untied

def act_v23(answer, body, row_verdicts):
    """-> as g1_v22.act_v22, status g1v23_edited instead of g1v22_edited"""
    saved = W.annotated22
    W.annotated22 = annotated23
    try: out = W.act_v22(answer, body, row_verdicts)
    finally: W.annotated22 = saved
    if out["status"] == "g1v22_edited": out["status"] = "g1v23_edited"
    return out
def evaluate23(answer, body, code_same=frozenset()):
    items, srcs, us, prose, untied = annotated23(answer, body, code_same)
    return {"flags": [(x["K"], x["loc"], x["level"], x["labels"], x["form"]) for x in items], "untied": untied}
