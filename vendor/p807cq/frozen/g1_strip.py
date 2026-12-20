r"""g1_strip.py: strip-with-attribution for G1-flagged answers (new file; g1_guard.py and the frozen rules are untouched).
BODY: each flagged sentence is replaced by the ruling's own holding, quoted word for word from that ruling's supplied source text in the PROMPT
(never from keys or answers) and attributed to it:  "<quote>" (Speaker ruling <label>).   The quote is the first sentence of the ruling's
source text that carries the flagged cue class (fallback: its first sentence, counted).
CLOSING: only the condition clause is deleted (tier 1: whole clause(s) carrying the cue; tier 2: from a trailing condition lead-in to the end
of a single clause). If neither applies the closing is left unchanged and counted as not trimmable (it stays a residual G1 flag).
annotated() re-runs the frozen G1 loop with sentence indices and ASSERTS its flags equal g1_guard.evaluate(), so it cannot drift.
No text is printed. Run from scratch-p708 under /usr/bin/env -u OO_SEALED_ARCHIVE_PASS -u OO_SEALED_ARCHIVE_PASS_NEXT.
"""
import re, sys
sys.dont_write_bytecode = True
import g1_guard as G

ATTRIB_RE = re.compile(r'^"[^"]*"\s*\(Speaker ruling [^)]*\)\.$')
LEAD = re.compile(r"\b(?:but )?(?:only (?:if|with|when|where|after|once|upon|by|on|following|before|during|at|within)|unless|subject to|provided that|conditional (?:on|upon)|depends? (?:on|upon)|if|when|where|until|without)\b", re.I)

def annotated(answer, body, code_same=frozenset()):
    srcs = G.parse_sources(body); prose = G.split_prose(answer); us = G.units_sentences(prose); items = []
    if us:
        sn = [G.norm(s) for _, s in us]; cites = [G.cited(x, srcs) for x in sn]; allc = set().union(*cites); last = len(us) - 1
        for i, (ui, _) in enumerate(us):
            s = sn[i]; loc = "closing" if i == last else "body"
            for K in G.CLASSES:
                if not G.CUE[K].search(s): continue
                if not (G.REQ.search(s) or (G.REQ_WITHOUT.search(s) and G.PROHIB.search(s))): continue
                if G.NEGREQ.search(s) or G.SETASIDE.search(s): continue
                levels = [(1, cites[i])]
                if i > 0 and us[i - 1][0] == ui: levels.append((2, cites[i - 1]))
                if loc == "closing": levels.append((3, allc))
                C, lv = [], None
                for L, cs in levels:
                    kept = [j for j in cs if G.CUE[K].search(srcs[j]["text"])]
                    if kept: C, lv = kept, L; break
                if C and all(srcs[j]["kind"] == "SR" and srcs[j]["label"] not in code_same for j in C):
                    items.append({"i": i, "K": K, "loc": loc, "level": lv, "labels": tuple(sorted(srcs[j]["label"] for j in C))})
    res = G.evaluate(answer, body, code_same)
    assert [(x["K"], x["loc"], x["level"], x["labels"]) for x in items] == [tuple(f) for f in res["flags"]], "annotated() disagrees with g1_guard.evaluate"
    return res, items, srcs, us, prose

def raw_blocks(body):
    out, cur = [], None
    for line in body.split("\n"):
        m = G.HDR.match(line)
        if m:
            if cur: out.append(cur)
            cur = ["SO" if m.group(1) else "SR" if m.group(2) else "APP", m.group(5).strip().lower(), [line]]
        elif G.SECTION_END.match(line):
            if cur: out.append(cur); cur = None
        elif cur is not None: cur[2].append(line)
    if cur: out.append(cur)
    return [(k, l, "\n".join(ls)) for k, l, ls in out]

def holding_quote(raw_text, label, K):
    t = re.sub(r"^\s*\[[^\]]+\]\s*", "", raw_text, count=1)
    t = re.sub(r"^" + re.escape(label) + r"\s+", "", t, flags=re.I)
    t = re.sub(r"\s+", " ", t).strip()
    sents = G.sentences_of(t)
    for s in sents:
        if G.CUE[K].search(G.norm(s)): return s, False
    return (sents[0] if sents else t), True

def attributed(pairs):
    out = []
    for lab, q in pairs:
        q = q.replace('"', "'").strip()
        out.append('"%s" (Speaker ruling %s).' % (q, lab))
    return " ".join(out)

def trim_closing(sent, Ks):
    m = re.search(r"([.!?]+[\"')\]]*)\s*$", sent)
    tail = m.group(1) if m else "."; core = sent[:m.start()] if m else sent
    pieces = re.split(r"([,;:]\s+|\s+[\u2014\u2013-]\s+)", core)
    clauses, seps = pieces[0::2], pieces[1::2]
    cue = lambda c: any(G.CUE[K].search(G.norm(c)) for K in Ks)
    req = lambda c: bool(G.REQ.search(G.norm(c)) or (G.REQ_WITHOUT.search(G.norm(c)) and G.PROHIB.search(G.norm(c))))
    cand = [i for i, c in enumerate(clauses) if cue(c) and req(c)] or [i for i, c in enumerate(clauses) if cue(c)]
    def tidy(out):
        out = re.sub(r"[\s,;:\u2014\u2013-]*(?:\b(?:but|and|or|though|although|however|while|whereas)\b)?[\s,;:\u2014\u2013-]*$", "", out, flags=re.I).strip()
        return out
    def finish(out):
        out = tidy(out)
        return None if len(out.split()) < 3 else out + (tail if not out.endswith((".", "!", "?")) else "")
    def join(parts):
        out = ""
        for j, (i, txt) in enumerate(parts):
            out += txt
            if j < len(parts) - 1: out += seps[i] if parts[j + 1][0] == i + 1 else ", "
        return out
    if not cand: return None, "none"
    if len(cand) < len(clauses):                       # tier 1: delete the whole condition clause(s)
        res = finish(join([(i, clauses[i]) for i in range(len(clauses)) if i not in cand]))
        if res: return res, "clause"
    parts = []                                          # tier 2: cut a trailing condition lead-in to the end of its clause
    for i, c in enumerate(clauses):
        if i in cand:
            lead = None
            for mm in LEAD.finditer(c):
                if any(G.CUE[K].search(G.norm(c[mm.start():])) for K in Ks): lead = mm; break
            if lead is None or len(c[:lead.start()].split()) < 2: return None, "none"
            c = c[:lead.start()]
        parts.append((i, c))
    res = finish(join(parts))
    return (res, "lead_in") if res else (None, "none")

def _locate(prose, sent, cursor):
    pat = r"\s+".join(re.escape(t) for t in sent.split())
    m = re.compile(pat).search(prose, cursor)
    return (m.start(), m.end()) if m else None

def strip_text(answer, body, code_same=frozenset()):
    res, items, srcs, us, prose = annotated(answer, body, code_same)
    out = {"flags_raw": res["flags"], "new_answer": answer, "replaced": 0, "closing": "none", "closing_method": "none", "quote_fallbacks": 0,
           "failed": "", "inserted": []}
    if not items: return out
    raw = raw_blocks(body); assert [(k, l) for k, l, _ in raw] == [(s["kind"], s["label"]) for s in srcs]
    rawmap = {l: t for k, l, t in raw if k == "SR"}
    by_i = {}
    for it in items: by_i.setdefault(it["i"], []).append(it)
    edits = []   # (start, end, replacement)
    cursor = 0
    for i, (ui, s) in enumerate(us):
        loc = _locate(prose, s, cursor)
        if loc is None:
            if i in by_i: out["failed"] = "locate"; return out
            continue
        cursor = loc[1]
        if i not in by_i: continue
        its = by_i[i]
        if its[0]["loc"] == "closing":
            new, method = trim_closing(s, sorted({x["K"] for x in its}))
            if new is None: out["closing"] = "not_trimmable"; continue
            edits.append((loc[0], loc[1], new)); out["closing"] = "trimmed"; out["closing_method"] = method
        else:
            pairs, seen = [], set()
            for x in its:
                for lab in x["labels"]:
                    if (lab, x["K"]) in seen: continue
                    seen.add((lab, x["K"]))
                    q, fb = holding_quote(rawmap[lab], lab, x["K"]); out["quote_fallbacks"] += fb
                    if (lab, q) not in pairs: pairs.append((lab, q))
            rep = attributed(pairs); edits.append((loc[0], loc[1], rep)); out["replaced"] += 1; out["inserted"].append(rep)
    new_prose = prose
    for a, b, r in sorted(edits, reverse=True): new_prose = new_prose[:a] + r + new_prose[b:]
    out["new_answer"] = answer[:len(answer) - len(prose)] + new_prose
    return out

def post_summary(new_answer, body, code_same=frozenset()):
    res, items, srcs, us, prose = annotated(new_answer, body, code_same)
    att = sum(1 for it in items if ATTRIB_RE.match(us[it["i"]][1].strip()))
    return {"flags": len(items), "attrib_quote_flags": att, "other_flags": len(items) - att,
            "classes": sorted({"%s:%s" % (it["K"], it["loc"]) for it in items}), "other_classes": sorted({"%s:%s" % (it["K"], it["loc"]) for it in items if not ATTRIB_RE.match(us[it["i"]][1].strip())})}
