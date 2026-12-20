r"""g1_v2.py: G1 v2 (rules G1-RULES-v2.md, sha256 checked against G1-FREEZE-v2.txt; written AFTER the freeze at 08:51:43 NZDT). Label: tuned on H13.
Detection = g1_guard.py (G1-RULES-v1, imported UNCHANGED, its rules sha asserted) + rule A1 (level 4: an uncited closing condition inherits the body's sources for that condition type).
Action = B1 body attributed quote (g1_strip), B2 closing trim ladder (conjunct N1 of g1_act_v3n, list-lead trim for "provided that" / "subject to" lists, g1_strip clause tier 1, lead-in tier 2) with the orphan guard,
B3 residual re-scan, B5 diagnostic caveat on a candidate that still has a residual flag. A candidate with a residual flag is NEVER served (the harness regenerates, cap 2, then abstains: rule B4).
No model call, no network, no file written. Output carries labels, classes and counts; new_answer and the caveat candidate are returned to the caller, who must not print them.
Run from scratch-p708 under /usr/bin/env -u OO_SEALED_ARCHIVE_PASS -u OO_SEALED_ARCHIVE_PASS_NEXT."""
import hashlib, re, sys
sys.dont_write_bytecode = True
import g1_guard as G
import g1_strip as S
import g1_act_v3n as N
RULES, FREEZE = "G1-RULES-v2.md", "G1-FREEZE-v2.txt"
V1_SHA = "a0129c544f071f48c4efdaae1b8004613ea62e6e5f49dc93e1e8b282ca78fe72"

def _load():
    raw = open(RULES, "rb").read()
    frozen = dict(l.split("\t", 1) for l in open(FREEZE, encoding="utf-8").read().strip().split("\n"))
    if hashlib.sha256(raw).hexdigest() != frozen["sha256"]: raise SystemExit("G1 rules v2 file does not match the frozen sha256")
    if G.RULES_SHA != V1_SHA: raise SystemExit("G1 v1 rules sha mismatch")
    block = raw.decode("utf-8").split("```g1v2-patterns", 1)[1].split("```", 1)[0]
    P = {"LISTLEAD": [], "ORPHAN_START": [], "CLASSWORD": {}}
    for l in block.strip().split("\n"):
        parts = l.split(" ::: ")
        if parts[0] == "CLASSWORD": P["CLASSWORD"][parts[1]] = parts[2]
        elif parts[0] in ("CAVEAT", "ABSTAIN"): P[parts[0]] = parts[1]
        else: P[parts[0]].append(parts[1])
    assert set(P["CLASSWORD"]) == set(G.CLASSES) and P["CAVEAT"] and P["ABSTAIN"]
    return P, hashlib.sha256(raw).hexdigest()
P, RULES_SHA = _load()
LISTLEAD = re.compile("|".join("(?:%s)" % r for r in P["LISTLEAD"]), re.I)
ORPHAN_START = re.compile("|".join("(?:%s)" % r for r in P["ORPHAN_START"]), re.I)
ABSTAIN_TEXT = P["ABSTAIN"]
load_verdicts = N.load_verdicts

def _stated(s):
    """cue-class -> True if the normalised sentence is a stated, non-exempt requirement of that class (v1 section 7 tests)"""
    out = {}
    for K in G.CLASSES:
        out[K] = bool(G.CUE[K].search(s) and (G.REQ.search(s) or (G.REQ_WITHOUT.search(s) and G.PROHIB.search(s))) and not G.NEGREQ.search(s) and not G.SETASIDE.search(s))
    return out

def annotated2(answer, body, code_same=frozenset()):
    """-> (items, srcs, us, prose, untied). items = flags with sentence index i, class K, loc, level 1..4, labels. Levels 1 to 3 are asserted equal to g1_strip.annotated (v1)."""
    srcs = G.parse_sources(body); prose = G.split_prose(answer); us = G.units_sentences(prose); items = []; untied = 0
    if us:
        sn = [G.norm(s) for _, s in us]; cites = [G.cited(x, srcs) for x in sn]; allc = set().union(*cites); last = len(us) - 1
        st = [_stated(s) for s in sn]
        for i, (ui, _) in enumerate(us):
            loc = "closing" if i == last else "body"
            for K in G.CLASSES:
                if not st[i][K]: continue
                levels = [(1, cites[i])]
                if i > 0 and us[i - 1][0] == ui: levels.append((2, cites[i - 1]))
                if loc == "closing": levels.append((3, allc))
                C, lv = [], None
                for L, cs in levels:
                    kept = [j for j in cs if G.CUE[K].search(srcs[j]["text"])]
                    if kept: C, lv = kept, L; break
                if not C and loc == "closing":                      # rule A1, level 4
                    bs = set()
                    for j in range(last):
                        if st[j][K]: bs |= cites[j]
                    if bs: C, lv = sorted(bs), 4
                if not C: untied += 1; continue
                if all(srcs[j]["kind"] == "SR" and srcs[j]["label"] not in code_same for j in C):
                    items.append({"i": i, "K": K, "loc": loc, "level": lv, "labels": tuple(sorted(srcs[j]["label"] for j in C))})
    _, v1, _, _, _ = S.annotated(answer, body, code_same)
    assert [(x["K"], x["loc"], x["level"], x["labels"]) for x in items if x["level"] < 4] == [(x["K"], x["loc"], x["level"], x["labels"]) for x in v1], "g1_v2 levels 1-3 disagree with v1"
    return items, srcs, us, prose, untied

def evaluate2(answer, body, code_same=frozenset()):
    items, srcs, us, prose, untied = annotated2(answer, body, code_same)
    return {"flags": [(x["K"], x["loc"], x["level"], x["labels"]) for x in items], "untied": untied}

# ---- closing trims
def _tail_core(sent):
    m = re.search(r"([.!?]+[\"')\]]*)\s*$", sent)
    return (m.group(1) if m else "."), (sent[:m.start()] if m else sent)
def _clauses(core):
    pieces = re.split(r"([,;:]\s+|\s+[\u2014\u2013-]\s+)", core); return pieces[0::2], pieces[1::2]
_AND = re.compile(r"(\s+(?:and|or)\s+)", re.I)
def list_lead_trim(sent, Ks):
    """rule B2 (ii)"""
    tail, core = _tail_core(sent); clauses, seps = _clauses(core)
    cue = lambda c: any(G.CUE[K].search(G.norm(c)) for K in Ks)
    cand = [i for i, c in enumerate(clauses) if cue(c)]
    if not cand: return None
    out = list(clauses)
    for i in cand:
        c = clauses[i]; leads = list(LISTLEAD.finditer(c))
        if not leads: return None
        L = leads[-1]; head = c[:L.end()].rstrip() + " "; parts = _AND.split(c[L.end():]); items = [x.strip() for x in parts[0::2]]; conj = parts[1::2]
        if len(items) < 2: return None
        flagged = [j for j, x in enumerate(items) if cue(x)]
        if not flagged or len(flagged) == len(items): return None
        keep = [j for j in range(len(items)) if j not in flagged]
        new = items[keep[0]]
        for j in keep[1:]: new += conj[j - 1] + items[j]
        out[i] = head + new
    res = out[0]
    for i in range(1, len(out)): res += seps[i - 1] + out[i]
    res = res.strip()
    if len(res.split()) < 3 or cue(res): return None
    return res + (tail if not res.endswith((".", "!", "?")) else "")
def trim_tier(sent, Ks, tier):
    """g1_strip.trim_closing split into its two tiers (identical logic)"""
    tail, core = _tail_core(sent); clauses, seps = _clauses(core)
    cue = lambda c: any(G.CUE[K].search(G.norm(c)) for K in Ks)
    req = lambda c: bool(G.REQ.search(G.norm(c)) or (G.REQ_WITHOUT.search(G.norm(c)) and G.PROHIB.search(G.norm(c))))
    cand = [i for i, c in enumerate(clauses) if cue(c) and req(c)] or [i for i, c in enumerate(clauses) if cue(c)]
    def tidy(out): return re.sub(r"[\s,;:\u2014\u2013-]*(?:\b(?:but|and|or|though|although|however|while|whereas)\b)?[\s,;:\u2014\u2013-]*$", "", out, flags=re.I).strip()
    def finish(out):
        out = tidy(out); return None if len(out.split()) < 3 else out + (tail if not out.endswith((".", "!", "?")) else "")
    def join(parts):
        o = ""
        for j, (i, txt) in enumerate(parts):
            o += txt
            if j < len(parts) - 1: o += seps[i] if parts[j + 1][0] == i + 1 else ", "
        return o
    if not cand: return None
    if tier == 1:
        return finish(join([(i, clauses[i]) for i in range(len(clauses)) if i not in cand])) if len(cand) < len(clauses) else None
    parts = []
    for i, c in enumerate(clauses):
        if i in cand:
            lead = None
            for mm in S.LEAD.finditer(c):
                if any(G.CUE[K].search(G.norm(c[mm.start():])) for K in Ks): lead = mm; break
            if lead is None or len(c[:lead.start()].split()) < 2: return None
            c = c[:lead.start()]
        parts.append((i, c))
    return finish(join(parts))
def orphan(new):
    s = new.strip()
    return bool(s) and (s[0].islower() or bool(ORPHAN_START.match(s)))
def closing_ladder(sent, Ks):
    """-> (new, method, refused). rule B2 (i)-(iv) with the orphan guard E"""
    refused = 0
    for meth, f in (("conjunct", lambda: N.conj_trim(sent, Ks)), ("listlead", lambda: list_lead_trim(sent, Ks)), ("clause", lambda: trim_tier(sent, Ks, 1)), ("lead_in", lambda: trim_tier(sent, Ks, 2))):
        new = f()
        if new is None: continue
        if orphan(new): refused += 1; continue
        return new, meth, refused
    return None, "none", refused

def caveat_text(labels, classes):
    rulings = "; ".join("Speaker ruling " + l for l in sorted(labels))
    ws = [P["CLASSWORD"][k] for k in G.CLASSES if k in classes]; cw = ws[0] if len(ws) == 1 else ", ".join(ws[:-1]) + " and " + ws[-1]
    return P["CAVEAT"].replace("{rulings}", rulings).replace("{classes}", cw)

def act_v2(answer, body, row_verdicts):
    """-> dict(status clean|g1v2_edited|residual, new_answer, items[(K,loc,level,labels)], edit{replaced,closing,closing_method,refused,quote_fallbacks}, residual{flags,closing,body,classes,labels}, caveat_candidate (text or None, NEVER served),
    failed, chars_removed, inserted)"""
    code_same = frozenset(l for l, v in row_verdicts.items() if v == "same act")
    items, srcs, us, prose, untied = annotated2(answer, body, code_same)
    out = {"status": "clean", "new_answer": answer, "items": [(x["K"], x["loc"], x["level"], x["labels"]) for x in items], "untied": untied,
           "edit": {"replaced": 0, "closing": "none", "closing_method": "none", "refused": 0, "quote_fallbacks": 0}, "inserted": [],
           "residual": {"flags": 0, "closing": 0, "body": 0, "classes": [], "labels": []}, "caveat_candidate": None, "failed": "", "chars_removed": 0}
    if not items: return out
    raw = S.raw_blocks(body); assert [(k, l) for k, l, _ in raw] == [(s["kind"], s["label"]) for s in srcs]
    rawmap = {l: t for k, l, t in raw if k == "SR"}; by_i = {}
    for it in items: by_i.setdefault(it["i"], []).append(it)
    ed = out["edit"]; edits, cursor = [], 0
    for i, (ui, s) in enumerate(us):
        loc = S._locate(prose, s, cursor)
        if loc is None:
            if i in by_i: out["failed"] = "locate"; break
            continue
        cursor = loc[1]
        if i not in by_i: continue
        its = by_i[i]
        if its[0]["loc"] == "closing":
            new, meth, ref = closing_ladder(s, sorted({x["K"] for x in its})); ed["refused"] += ref
            if new is None: ed["closing"] = "not_trimmable"; continue
            edits.append((loc[0], loc[1], new)); ed["closing"] = "trimmed"; ed["closing_method"] = meth
        else:
            pairs, seen = [], set()
            for x in its:
                for lab in x["labels"]:
                    if (lab, x["K"]) in seen: continue
                    seen.add((lab, x["K"])); q, fb = S.holding_quote(rawmap[lab], lab, x["K"]); ed["quote_fallbacks"] += fb
                    if (lab, q) not in pairs: pairs.append((lab, q))
            rep = S.attributed(pairs); edits.append((loc[0], loc[1], rep)); ed["replaced"] += 1; out["inserted"].append(rep)
    if out["failed"]:
        out["status"] = "residual"; out["residual"] = {"flags": len(items), "closing": sum(1 for x in items if x["loc"] == "closing"), "body": sum(1 for x in items if x["loc"] == "body"),
            "classes": sorted({x["K"] for x in items}), "labels": sorted({l for x in items for l in x["labels"]})}
        out["caveat_candidate"] = caveat_text(out["residual"]["labels"], out["residual"]["classes"]); return out
    new_prose = prose
    for a, b, r in sorted(edits, reverse=True): new_prose = new_prose[:a] + r + new_prose[b:]
    new = answer[:len(answer) - len(prose)] + new_prose; out["new_answer"] = new; out["chars_removed"] = len(answer) - len(new)
    it2, s2, us2, pr2, _ = annotated2(new, body, code_same)
    res = [x for x in it2 if not S.ATTRIB_RE.match(us2[x["i"]][1].strip())]
    out["residual"] = {"flags": len(res), "closing": sum(1 for x in res if x["loc"] == "closing"), "body": sum(1 for x in res if x["loc"] == "body"),
                       "classes": sorted({x["K"] for x in res}), "labels": sorted({l for x in res for l in x["labels"]})}
    if res: out["status"] = "residual"; out["caveat_candidate"] = caveat_text(out["residual"]["labels"], out["residual"]["classes"])
    else: out["status"] = "g1v2_edited"
    return out
