r"""g1_act_v3n.py: NARROW-TRIM VARIANT of the hybrid action layer (rules: G1-ACTION-RULES-v3n.md, sha checked against G1-ACTION-FREEZE-v3n.txt; written AFTER the freeze). REPORT-ONLY: never served. Label: tuned on H13.
It is g1_act_v3.py with ONE addition (rule N1): a flagged closing sentence is first trimmed at CONJUNCT level inside its cue-bearing clause (conj_trim); when that does not apply, everything is the hybrid's. Original hybrid header follows.
g1_act_v3.py: HYBRID ACTION layer for BX v4b (rules: G1-ACTION-RULES-v3.md, sha checked against G1-ACTION-FREEZE-v3.txt; written AFTER the freeze).
G1 detection is the frozen g1_guard.py via g1_strip.annotated (asserts agreement with g1_guard.evaluate); g1_strip.py is imported unchanged for its helpers.
STRIP-class flag (every source ruling "different act" in BX-VERDICT-TABLE-v3.tsv): exactly g1_strip behaviour (body -> attributed quote; closing -> trim_closing tier 1 or 2; no caveat).
CAVEAT-class flag (any label unknown or absent): BODY -> flagged sentence replaced by the attributed quote AND the fixed caveat paragraph appended; CLOSING -> trim only the clause carrying the
condition (trim_closing tier 1 only); if that clause cannot be separated, the closing is left word for word and the caveat paragraph is appended instead. One caveat per answer.
No model call, no network, no file written. Output carries labels, classes and counts, never answer text (new_answer is returned to the caller, who must not print it).
Run from scratch-p708 under /usr/bin/env -u OO_SEALED_ARCHIVE_PASS -u OO_SEALED_ARCHIVE_PASS_NEXT.
"""
import hashlib, re, sys
sys.dont_write_bytecode = True
import g1_guard as G
import g1_strip as S
RULES, FREEZE, TABLE = "G1-ACTION-RULES-v3n.md", "G1-ACTION-FREEZE-v3n.txt", "BX-VERDICT-TABLE-v3.tsv"

def _load():
    raw = open(RULES, "rb").read()
    frozen = dict(l.split("\t", 1) for l in open(FREEZE, encoding="utf-8").read().strip().split("\n"))
    if hashlib.sha256(raw).hexdigest() != frozen["sha256"]:
        raise SystemExit("G1 action rules v3n file does not match the frozen sha256")
    block = raw.decode("utf-8").split("```g1-action", 1)[1].split("```", 1)[0]
    tpl, words = None, {}
    for l in block.strip().split("\n"):
        parts = l.split(" ::: ")
        if parts[0] == "CAVEAT": tpl = parts[1]
        elif parts[0] == "CLASSWORD": words[parts[1]] = parts[2]
    assert tpl and set(words) == set(G.CLASSES)
    return tpl, words, hashlib.sha256(raw).hexdigest()

TEMPLATE, CLASSWORD, RULES_SHA = _load()

def load_verdicts(path=TABLE):
    t = {}
    for l in open(path, encoding="utf-8").read().rstrip("\n").split("\n")[1:]:
        rid, sr, v = l.split("\t")[:3]; t.setdefault(rid, {})[sr.lower()] = v
    return t

def _join(words):
    return words[0] if len(words) == 1 else ", ".join(words[:-1]) + " and " + words[-1]

def caveat_text(labels, classes):
    rulings = "; ".join("Speaker ruling " + l for l in sorted(labels))
    cw = _join([CLASSWORD[k] for k in G.CLASSES if k in classes])
    return TEMPLATE.replace("{rulings}", rulings).replace("{classes}", cw)

def post(text, body, caveat_labels, code_same=frozenset()):
    """Residual G1 flags on a text, split: inside an attributed quote / inside the caveat sentence / covered by a caveat (original flagged text left as written) / other."""
    res, items, srcs, us, prose = S.annotated(text, body, code_same)
    q = cv = cov = oth = 0
    for it in items:
        s = us[it["i"]][1].strip()
        if S.ATTRIB_RE.match(s): q += 1
        elif s.startswith("Scope caveat ("): cv += 1
        elif caveat_labels and set(it["labels"]) & set(caveat_labels): cov += 1
        else: oth += 1
    return {"flags": len(items), "in_attrib_quote": q, "in_caveat_sentence": cv, "caveat_covered": cov, "other": oth}

_CONJ = re.compile(r"(\s+(?:and|or)\s+)", re.I)
def conj_trim(sent, Ks):
    """rule N1: conjunct-level trim of the cue-bearing clause(s) of a closing sentence; None when N1 does not apply"""
    m = re.search(r"([.!?]+[\"')\]]*)\s*$", sent)
    tail = m.group(1) if m else "."; core = sent[:m.start()] if m else sent
    pieces = re.split(r"([,;:]\s+|\s+[\u2014\u2013-]\s+)", core)
    clauses, seps = pieces[0::2], pieces[1::2]
    cue = lambda c: any(G.CUE[K].search(G.norm(c)) for K in Ks)
    cand = [i for i, c in enumerate(clauses) if cue(c)]
    if not cand: return None
    out = list(clauses)
    for i in cand:
        parts = _CONJ.split(clauses[i]); conj, cs = parts[0::2], parts[1::2]
        if len(conj) < 2 or cue(conj[0]): return None
        flagged = [j for j, x in enumerate(conj) if cue(x)]
        if not flagged or len(flagged) == len(conj): return None
        new = conj[0]
        for j in range(1, len(conj)):
            if j in flagged: continue
            new += cs[j - 1] + conj[j]
        out[i] = new
    res = out[0]
    for i in range(1, len(out)): res += seps[i - 1] + out[i]
    res = res.strip()
    if len(res.split()) < 3 or cue(res): return None
    return res + (tail if not res.endswith((".", "!", "?")) else "")

def act(answer, body, row_verdicts):
    """-> dict(action none|strip|hybrid|strip_failed, new_answer, flags_raw[(K,loc,level,labels,decision)], n_strip, n_caveat, caveat_labels, caveat_classes, caveat_appended,
    strip{replaced, closing, closing_method, quote_fallbacks, failed, inserted}, failed, post, post_pre_caveat)"""
    code_same = frozenset(l for l, v in row_verdicts.items() if v == "same act")
    res, items, srcs, us, prose = S.annotated(answer, body, code_same)
    out = {"action": "none", "new_answer": answer, "flags_raw": [], "n_strip": 0, "n_caveat": 0, "caveat_labels": (), "caveat_classes": (), "caveat_appended": False,
           "strip": None, "failed": ""}
    if not items:
        out["post"] = out["post_pre_caveat"] = post(answer, body, (), code_same); return out
    dec = {}
    for k, it in enumerate(items):
        vs = [row_verdicts.get(l, "unknown") for l in it["labels"]]
        d = "strip" if all(v == "different act" for v in vs) else "caveat"
        it["dec"] = d; out["flags_raw"].append((it["K"], it["loc"], it["level"], it["labels"], d))
    out["n_strip"] = sum(1 for it in items if it["dec"] == "strip"); out["n_caveat"] = sum(1 for it in items if it["dec"] == "caveat")
    raw = S.raw_blocks(body); assert [(k, l) for k, l, _ in raw] == [(s["kind"], s["label"]) for s in srcs]
    rawmap = {l: t for k, l, t in raw if k == "SR"}
    by_i = {}
    for it in items: by_i.setdefault(it["i"], []).append(it)
    sr = {"replaced": 0, "closing": "none", "closing_method": "none", "quote_fallbacks": 0, "failed": "", "inserted": []}; out["strip"] = sr
    edits, cursor, need = [], 0, []   # need: flags whose caveat is required (caveat-class and not repaired by a body quote / closing clause trim ... see below)
    cav_need = False
    for i, (ui, s) in enumerate(us):
        loc = S._locate(prose, s, cursor)
        if loc is None:
            if i in by_i: sr["failed"] = "locate"; break
            continue
        cursor = loc[1]
        if i not in by_i: continue
        its = by_i[i]; has_cav = any(x["dec"] == "caveat" for x in its)
        if has_cav: need += [x for x in its if x["dec"] == "caveat"]
        if its[0]["loc"] == "closing":
            Ks_ = sorted({x["K"] for x in its}); new = conj_trim(s, Ks_); method = "conjunct"
            if new is None: new, method = S.trim_closing(s, Ks_)
            if new is not None and has_cav and method not in ("clause", "conjunct"): new = None; sr["closing"] = "tier2_refused"      # H5: tier 1 only for a caveat-class flag
            if new is None:
                if sr["closing"] != "tier2_refused": sr["closing"] = "not_trimmable"
                if has_cav: cav_need = True
                continue
            edits.append((loc[0], loc[1], new)); sr["closing"] = "trimmed"; sr["closing_method"] = method
        else:
            pairs, seen = [], set()
            for x in its:
                for lab in x["labels"]:
                    if (lab, x["K"]) in seen: continue
                    seen.add((lab, x["K"]))
                    q, fb = S.holding_quote(rawmap[lab], lab, x["K"]); sr["quote_fallbacks"] += fb
                    if (lab, q) not in pairs: pairs.append((lab, q))
            rep = S.attributed(pairs); edits.append((loc[0], loc[1], rep)); sr["replaced"] += 1; sr["inserted"].append(rep)
            if has_cav: cav_need = True
    if sr["failed"]:
        out["failed"] = sr["failed"]; out["action"] = "strip_failed"; out["post"] = out["post_pre_caveat"] = post(answer, body, (), code_same); return out
    new_prose = prose
    for a, b, r in sorted(edits, reverse=True): new_prose = new_prose[:a] + r + new_prose[b:]
    new = answer[:len(answer) - len(prose)] + new_prose; pre = new
    # labels/classes named by the caveat: the caveat-class flags of the sentences that needed it (body quote replaced or closing left as written)
    cl = cc = ()
    if cav_need:
        needing = [x for x in need if x["loc"] == "body" or sr["closing"] in ("not_trimmable", "tier2_refused")]
        cl = tuple(sorted({l for x in needing for l in x["labels"] if row_verdicts.get(l, "unknown") != "different act"}))
        cc = tuple(k for k in G.CLASSES if k in {x["K"] for x in needing})
        new = new.rstrip("\n") + "\n\n" + caveat_text(cl, cc)
    out["new_answer"] = new; out["caveat_labels"] = cl; out["caveat_classes"] = cc; out["caveat_appended"] = bool(cav_need)
    out["action"] = "hybrid" if out["n_caveat"] else "strip"
    out["post"] = post(new, body, cl, code_same)
    out["post_pre_caveat"] = post(pre, body, cl, code_same)
    return out
