r"""g1_v22.py: G1 v2.2 (rules G1-RULES-v2.2.md, sha256 checked against G1-FREEZE-v2.2.txt; written AFTER the freeze at 2026-12-17 09:14:34 NZDT). Label: tuned on H13.
Detection = G1 v2 (g1_v2) + v2.1 A3 lead form + A4 unscanned (as g1_v21) + A5 PERMISSION wording (cue extended while the module runs) + A6 unsupported closing requirement (a residual flag, never trimmed) + A7 wholly-scaffold report.
Action = v2 body quote + B2' closing ladder (conjunct, extended item split, tier 1, tier 2) with guards E (orphan) and E2 (condition-free removal); a guard refusal ENDS the ladder and is a residual (decision e); B3/B4/B7 as v2.1.
No model call, no network, no file written. Returns counts/labels; new_answer is for the caller and must not be printed."""
import difflib, hashlib, re, sys
sys.dont_write_bytecode = True
import g1_guard as G
import g1_strip as S
import g1_act_v3n as N
import g1_v2 as V2
import g1_v21 as V21
RULES, FREEZE = "G1-RULES-v2.2.md", "G1-FREEZE-v2.2.txt"
def _load():
    raw = open(RULES, "rb").read()
    frozen = dict(l.split("\t", 1) for l in open(FREEZE, encoding="utf-8").read().strip().split("\n"))
    if hashlib.sha256(raw).hexdigest() != frozen["sha256"]: raise SystemExit("G1 rules v2.2 file does not match the frozen sha256")
    if frozen["v21_rules_sha256"] != V21.RULES_SHA or frozen["v2_rules_sha256"] != V2.RULES_SHA: raise SystemExit("v2/v2.1 rules sha mismatch")
    block = raw.decode("utf-8").split("```g1v22-patterns", 1)[1].split("```", 1)[0]
    pat = {}
    for l in block.strip().split("\n"):
        k, v = l.split(" ::: ", 1)
        if k != "CLASSWORD": pat[k] = v
    if pat["LEADFORM"] != V21.LEADFORM.pattern or "(?:%s)" % pat["ORPHAN_START"] != V2.ORPHAN_START.pattern or pat["ABSTAIN"] != V2.ABSTAIN_TEXT: raise SystemExit("v2.2 repeated pattern differs from v2/v2.1")
    return pat, hashlib.sha256(raw).hexdigest()
PAT, RULES_SHA = _load()
LEADFORM = re.compile(PAT["LEADFORM"], re.I); LISTLEAD22 = re.compile(PAT["LISTLEAD22"], re.I); CONNECTORS = set(PAT["CONNECTORS"].split("|")); ABSTAIN_TEXT = PAT["ABSTAIN"]
_PERM_EXTRA = PAT["PERMISSION_EXTRA"]; _ORIG_PERM = G.CUE["PERMISSION"]; _EXT_PERM = re.compile(_ORIG_PERM.pattern + "|" + _PERM_EXTRA, _ORIG_PERM.flags)
load_verdicts = V2.load_verdicts

class _ext:
    """A5: while active, the PERMISSION cue in g1_guard.CUE is the extended one (restored on exit; re-entrant)."""
    depth = 0
    def __enter__(self):
        if _ext.depth == 0: G.CUE["PERMISSION"] = _EXT_PERM
        _ext.depth += 1
    def __exit__(self, *a):
        _ext.depth -= 1
        if _ext.depth == 0: G.CUE["PERMISSION"] = _ORIG_PERM
ext = _ext

def lead_form(s, K):
    if G.NEGREQ.search(s) or G.SETASIDE.search(s): return False
    return any(G.CUE[K].search(s[m.end():]) for m in LEADFORM.finditer(s))

def unscanned(answer):
    with ext():
        us = G.units_sentences(G.split_prose(answer)); cl = [K for K in G.CLASSES if G.CUE[K].search(G.norm(answer))]
    return (len(us) == 0 and bool(cl)), len(us), cl

def wholly_scaffold(answer):
    """A7 (report only): every non-blank line starts with a scaffold label"""
    ls = [l for l in answer.split("\n") if l.strip()]
    return bool(ls) and all(G.LABEL_LINE.match(l) for l in ls)

def annotated22(answer, body, code_same=frozenset()):
    """-> (items, srcs, us, prose, untied). item forms: v1, lead, unsupported (A6). Asserted: v1-form items equal g1_v2's under the same extended cue."""
    with ext():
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
                    if not C:
                        untied += 1
                        if loc == "closing": items.append({"i": i, "K": K, "loc": loc, "level": 0, "form": "unsupported", "labels": ()})
                        continue
                    if all(srcs[j]["kind"] == "SR" and srcs[j]["label"] not in code_same for j in C):
                        items.append({"i": i, "K": K, "loc": loc, "level": lv, "form": form, "labels": tuple(sorted(srcs[j]["label"] for j in C))})
        v2items, _, _, _, _ = V2.annotated2(answer, body, code_same)
    a = sorted((x["i"], x["K"], x["loc"], x["level"], x["labels"]) for x in items if x["form"] == "v1"); b = sorted((x["i"], x["K"], x["loc"], x["level"], x["labels"]) for x in v2items)
    assert a == b, "g1_v22 v1-form items disagree with g1_v2"
    return items, srcs, us, prose, untied

def evaluate22(answer, body, code_same=frozenset()):
    items, srcs, us, prose, untied = annotated22(answer, body, code_same)
    return {"flags": [(x["K"], x["loc"], x["level"], x["labels"], x["form"]) for x in items], "untied": untied, "unscanned": unscanned(answer)[0]}

# ---- B2' ladder
_AND = V2._AND
def list_lead_trim22(sent, Ks):
    """B2' (ii): V2.list_lead_trim with LISTLEAD22 (provided that, provided, subject to, only if, only with, if)"""
    tail, core = V2._tail_core(sent); clauses, seps = V2._clauses(core)
    cue = lambda c: any(G.CUE[K].search(G.norm(c)) for K in Ks)
    cand = [i for i, c in enumerate(clauses) if cue(c)]
    if not cand: return None
    out = list(clauses)
    for i in cand:
        c = clauses[i]; leads = list(LISTLEAD22.finditer(c))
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

def _tok(s):
    out = []
    for t in re.findall(r"[,;:]|[^\s,;:]+", s.lower()):
        t = t.strip(".!?\"')(\u2018\u2019\u201c\u201d")
        if t: out.append(t)
    return out
def condition_free_removal(orig, cand):
    """GUARD E2 -> True when a removed token run holds an item (after dropping leading connectors/lead-ins) that carries no class cue of any class"""
    a, b = _tok(orig), _tok(cand)
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if tag not in ("delete", "replace"): continue
        run = a[i1:i2]; k = 0
        while k < len(run) and (run[k] in CONNECTORS or run[k] in (",", ";", ":")): k += 1
        rest = " ".join(run[k:]).strip()
        for it in re.split(r"\s+(?:and|or)\s+|\s*[,;:]\s*", rest):
            it = it.strip()
            if it and not any(G.CUE[K].search(it) for K in G.CLASSES): return True
    return False

def closing_ladder22(sent, Ks):
    """-> (new, method, refusal) with refusal in '', 'orphan', 'condition_free'. A guard refusal ENDS the ladder (decision e): new None."""
    for meth, f in (("conjunct", lambda: N.conj_trim(sent, Ks)), ("itemsplit", lambda: list_lead_trim22(sent, Ks)), ("clause", lambda: V2.trim_tier(sent, Ks, 1)), ("lead_in", lambda: V2.trim_tier(sent, Ks, 2))):
        new = f()
        if new is None: continue
        if V2.orphan(new): return None, meth, "orphan"
        if condition_free_removal(sent, new): return None, meth, "condition_free"
        return new, meth, ""
    return None, "none", ""

def act_v22(answer, body, row_verdicts):
    """-> dict(status clean|g1v22_edited|residual, unscanned, scanned_sentences, new_answer, items[(K,loc,level,labels,form)], edit{...,guard}, residual{flags,closing,body,unsupported,classes,labels}, causes[...], caveat_candidate (never served), failed, chars_removed, inserted)"""
    code_same = frozenset(l for l, v in row_verdicts.items() if v == "same act")
    with ext():
        return _act(answer, body, code_same)
def _act(answer, body, code_same):
    items, srcs, us, prose, untied = annotated22(answer, body, code_same)
    uns, nsent, cl = unscanned(answer)
    out = {"status": "clean", "unscanned": uns, "scanned_sentences": nsent, "new_answer": answer, "items": [(x["K"], x["loc"], x["level"], x["labels"], x["form"]) for x in items], "untied": untied,
           "edit": {"replaced": 0, "closing": "none", "closing_method": "none", "guard": "", "quote_fallbacks": 0}, "inserted": [],
           "residual": {"flags": 0, "closing": 0, "body": 0, "unsupported": 0, "classes": [], "labels": []}, "causes": [], "caveat_candidate": None, "failed": "", "chars_removed": 0}
    if uns: out["status"] = "residual"; out["causes"] = ["unscanned"]; return out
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
            Ks = sorted({x["K"] for x in its if x["form"] != "unsupported"})
            if not Ks: ed["closing"] = "unsupported_not_edited"; continue
            new, meth, ref = closing_ladder22(s, Ks)
            if new is None: ed["closing"] = "not_trimmable"; ed["guard"] = ref; ed["closing_method"] = meth if ref else "none"; continue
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
        return {"flags": len(r), "closing": sum(1 for x in r if x["loc"] == "closing"), "body": sum(1 for x in r if x["loc"] == "body"), "unsupported": sum(1 for x in r if x["form"] == "unsupported"),
                "classes": sorted({x["K"] for x in r}), "labels": sorted({l for x in r for l in x["labels"]})}
    def causes(r, guard, failed):
        c = []
        if failed: c.append("locate_failure")
        if guard: c.append("guard_" + guard)
        if r["unsupported"]: c.append("unsupported")
        if r["body"]: c.append("residual_body")
        if r["closing"] - r["unsupported"] > 0 and not guard: c.append("residual_closing")
        return c
    def cav(r): return V2.caveat_text(r["labels"], r["classes"]) if r["labels"] else None
    if out["failed"]:
        out["status"] = "residual"; out["residual"] = resid(items, us); out["causes"] = causes(out["residual"], "", True); out["caveat_candidate"] = cav(out["residual"]); return out
    new_prose = prose
    for a, b, r in sorted(edits, reverse=True): new_prose = new_prose[:a] + r + new_prose[b:]
    new = answer[:len(answer) - len(prose)] + new_prose; out["new_answer"] = new; out["chars_removed"] = len(answer) - len(new)
    it2, s2, us2, pr2, _ = annotated22(new, body, code_same); out["residual"] = resid(it2, us2)
    if out["residual"]["flags"]:
        out["status"] = "residual"; out["causes"] = causes(out["residual"], ed["guard"], False); out["caveat_candidate"] = cav(out["residual"])
    else: out["status"] = "g1v22_edited"
    return out
