r"""g1_v21.py: G1 v2.1 (rules G1-RULES-v2.1.md, sha256 checked against G1-FREEZE-v2.1.txt; written AFTER the freeze at 2026-12-17 09:09:20 NZDT). Label: tuned on H13.
Detection = G1 v2 (g1_v2.py imported UNCHANGED: v1 levels 1-3 via g1_guard, v2 level 4) + A3 (lead form: "provided (that)" / "subject to" followed by a class cue, closing only) + A4 (unscanned answer: no scanned sentence and a cue word anywhere in the raw text).
Action = G1 v2 action (B1-B6) unchanged + B7 (an unscanned answer is a residual state: never served, regenerate cap 2, then abstain). No model call, no network, no file written. Returns counts/labels; new_answer is for the caller and must not be printed."""
import hashlib, re, sys
sys.dont_write_bytecode = True
import g1_guard as G
import g1_strip as S
import g1_v2 as V2
RULES, FREEZE = "G1-RULES-v2.1.md", "G1-FREEZE-v2.1.txt"
V2_SHA = "e4d961f03f44133e0a41500dbc792faf7c2fa9cde8154c12b195c8718a300c96"
def _load():
    raw = open(RULES, "rb").read()
    frozen = dict(l.split("\t", 1) for l in open(FREEZE, encoding="utf-8").read().strip().split("\n"))
    if hashlib.sha256(raw).hexdigest() != frozen["sha256"]: raise SystemExit("G1 rules v2.1 file does not match the frozen sha256")
    if V2.RULES_SHA != V2_SHA or frozen["v2_rules_sha256"] != V2_SHA: raise SystemExit("G1 v2 rules sha mismatch")
    block = raw.decode("utf-8").split("```g1v21-patterns", 1)[1].split("```", 1)[0]
    pat = {}
    for l in block.strip().split("\n"):
        k, v = l.split(" ::: ", 1)
        if k != "CLASSWORD": pat[k] = v
    for k in ("LISTLEAD", "ORPHAN_START", "CAVEAT", "ABSTAIN"):                          # the v2 patterns repeated here must equal the v2 module's
        want = {"LISTLEAD": V2.LISTLEAD.pattern, "ORPHAN_START": V2.ORPHAN_START.pattern, "ABSTAIN": V2.ABSTAIN_TEXT}.get(k)
        have = pat[k] if k == "ABSTAIN" else "(?:%s)" % pat[k]
        if want is not None and want != have: raise SystemExit("v2.1 pattern %s differs from v2" % k)
    return re.compile(pat["LEADFORM"], re.I), pat["ABSTAIN"], hashlib.sha256(raw).hexdigest()
LEADFORM, ABSTAIN_TEXT, RULES_SHA = _load()
load_verdicts = V2.load_verdicts

def lead_form(s, K):
    """A3: normalised sentence s is a lead-form stated requirement of class K (cue of K AFTER a LEADFORM match; not NEGREQ, not SETASIDE)"""
    if G.NEGREQ.search(s) or G.SETASIDE.search(s): return False
    return any(G.CUE[K].search(s[m.end():]) for m in LEADFORM.finditer(s))

def unscanned(answer):
    """A4: -> (is_unscanned, scanned_prose_sentences, cue_classes_in_raw)"""
    us = G.units_sentences(G.split_prose(answer)); cl = [K for K in G.CLASSES if G.CUE[K].search(G.norm(answer))]
    return (len(us) == 0 and bool(cl)), len(us), cl

def annotated21(answer, body, code_same=frozenset()):
    """-> (items, srcs, us, prose, untied). items carry form 'v1' (v1/v2 stated form) or 'lead' (A3). Asserted: every G1 v2 item is among the v2.1 items."""
    srcs = G.parse_sources(body); prose = G.split_prose(answer); us = G.units_sentences(prose); items = []; untied = 0
    if us:
        sn = [G.norm(s) for _, s in us]; cites = [G.cited(x, srcs) for x in sn]; allc = set().union(*cites); last = len(us) - 1
        st = [V2._stated(s) for s in sn]
        for i, (ui, _) in enumerate(us):
            loc = "closing" if i == last else "body"
            for K in G.CLASSES:
                form = "v1"
                if not st[i][K]:
                    if loc == "closing" and lead_form(sn[i], K): form = "lead"
                    else: continue
                levels = [(1, cites[i])]
                if i > 0 and us[i - 1][0] == ui: levels.append((2, cites[i - 1]))
                if loc == "closing": levels.append((3, allc))
                C, lv = [], None
                for L, cs in levels:
                    kept = [j for j in cs if G.CUE[K].search(srcs[j]["text"])]
                    if kept: C, lv = kept, L; break
                if not C and loc == "closing":
                    bs = set()
                    for j in range(last):
                        if st[j][K]: bs |= cites[j]
                    if bs: C, lv = sorted(bs), 4
                if not C: untied += 1; continue
                if all(srcs[j]["kind"] == "SR" and srcs[j]["label"] not in code_same for j in C):
                    items.append({"i": i, "K": K, "loc": loc, "level": lv, "form": form, "labels": tuple(sorted(srcs[j]["label"] for j in C))})
    v2items, _, _, _, _ = V2.annotated2(answer, body, code_same)
    a = sorted((x["i"], x["K"], x["loc"], x["level"], x["labels"]) for x in items if x["form"] == "v1"); b = sorted((x["i"], x["K"], x["loc"], x["level"], x["labels"]) for x in v2items)
    assert a == b, "g1_v21 v1-form items disagree with g1_v2"
    return items, srcs, us, prose, untied

def evaluate21(answer, body, code_same=frozenset()):
    items, srcs, us, prose, untied = annotated21(answer, body, code_same)
    return {"flags": [(x["K"], x["loc"], x["level"], x["labels"], x["form"]) for x in items], "untied": untied, "unscanned": unscanned(answer)[0]}

def act_v21(answer, body, row_verdicts):
    """-> dict(status clean|g1v21_edited|residual, unscanned bool, new_answer, items[(K,loc,level,labels,form)], edit{...}, residual{...}, caveat_candidate (never served), failed, chars_removed, inserted)"""
    code_same = frozenset(l for l, v in row_verdicts.items() if v == "same act")
    items, srcs, us, prose, untied = annotated21(answer, body, code_same)
    uns, nsent, cl = unscanned(answer)
    out = {"status": "clean", "unscanned": uns, "scanned_sentences": nsent, "new_answer": answer, "items": [(x["K"], x["loc"], x["level"], x["labels"], x["form"]) for x in items], "untied": untied,
           "edit": {"replaced": 0, "closing": "none", "closing_method": "none", "refused": 0, "quote_fallbacks": 0}, "inserted": [],
           "residual": {"flags": 0, "closing": 0, "body": 0, "classes": [], "labels": []}, "caveat_candidate": None, "failed": "", "chars_removed": 0}
    if uns: out["status"] = "residual"; return out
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
            new, meth, ref = V2.closing_ladder(s, sorted({x["K"] for x in its})); ed["refused"] += ref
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
    def resid(its_, us_):
        r = [x for x in its_ if not S.ATTRIB_RE.match(us_[x["i"]][1].strip())]
        return {"flags": len(r), "closing": sum(1 for x in r if x["loc"] == "closing"), "body": sum(1 for x in r if x["loc"] == "body"), "classes": sorted({x["K"] for x in r}), "labels": sorted({l for x in r for l in x["labels"]})}
    if out["failed"]:
        out["status"] = "residual"; out["residual"] = resid(items, us); out["caveat_candidate"] = V2.caveat_text(out["residual"]["labels"], out["residual"]["classes"]); return out
    new_prose = prose
    for a, b, r in sorted(edits, reverse=True): new_prose = new_prose[:a] + r + new_prose[b:]
    new = answer[:len(answer) - len(prose)] + new_prose; out["new_answer"] = new; out["chars_removed"] = len(answer) - len(new)
    it2, s2, us2, pr2, _ = annotated21(new, body, code_same); out["residual"] = resid(it2, us2)
    if out["residual"]["flags"]: out["status"] = "residual"; out["caveat_candidate"] = V2.caveat_text(out["residual"]["labels"], out["residual"]["classes"])
    else: out["status"] = "g1v21_edited"
    return out
