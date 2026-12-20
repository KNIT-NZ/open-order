r"""g1_guard.py: G1, a model-free post-generation guard for ARCH-BX v3. Implements G1-RULES-v1.md exactly (patterns are read from
that frozen file after checking its sha256 against G1-FREEZE-v1.txt). Flags a stated LEAVE / CONSENT / PERMISSION / NOTICE / TIME
requirement in the answer prose (body or closing) when the only condition-bearing cited sources are Speaker's rulings the code did not
mark same act. No model call, no network, no file written. Output carries labels, classes and counts, never sentence text.
Run from scratch-p708 under /usr/bin/env -u OO_SEALED_ARCHIVE_PASS -u OO_SEALED_ARCHIVE_PASS_NEXT.
"""
import hashlib, json, re, sys, unicodedata
sys.dont_write_bytecode = True
RULES, FREEZE, TABLE = "G1-RULES-v1.md", "G1-FREEZE-v1.txt", "BX-VERDICT-TABLE-v2.tsv"
CLASSES = ("LEAVE", "CONSENT", "PERMISSION", "NOTICE", "TIME")

def _load():
    raw = open(RULES, "rb").read()
    frozen = dict(l.split("\t", 1) for l in open(FREEZE, encoding="utf-8").read().strip().split("\n"))
    if hashlib.sha256(raw).hexdigest() != frozen["sha256"]:
        raise SystemExit("G1 rules file does not match the frozen sha256")
    block = raw.decode("utf-8").split("```g1-patterns", 1)[1].split("```", 1)[0]
    pats = {}
    for l in block.strip().split("\n"):
        k, r = l.split(" ::: ", 1)
        pats.setdefault(k, []).append(r)
    return pats, hashlib.sha256(raw).hexdigest()

PATS, RULES_SHA = _load()

def _any(name, flags=re.I):
    return re.compile("|".join("(?:%s)" % r for r in PATS[name]), flags)

HDR = re.compile(PATS["HDR"][0], re.I)
SECTION_END = re.compile(PATS["SECTION_END"][0], re.I)
LABEL_LINE = re.compile(PATS["LABEL_LINE"][0], re.M)          # case-sensitive, raw
LIST_MARKER = re.compile(PATS["LIST_MARKER"][0])
ABBREV = re.compile("(?:%s)" % PATS["ABBREV"][0])
CUE = {k: _any(k) for k in CLASSES}
REQ, REQ_WITHOUT, PROHIB, NEGREQ, SETASIDE = (_any(k) for k in ("REQ", "REQ_WITHOUT", "PROHIB", "NEGREQ", "SETASIDE"))

def norm(s):
    s = unicodedata.normalize("NFKC", s)
    s = s.replace("\u2018", "'").replace("\u2019", "'").replace("\u201c", '"').replace("\u201d", '"')
    s = re.sub(r"[*_`]", "", s).replace("\u00a0", " ")
    return re.sub(r"\s+", " ", s).strip().lower()

def parse_sources(body):
    """-> list of dicts kind(SO|SR|APP), label, app(letter), text(normalised)"""
    srcs, cur = [], None
    for line in body.split("\n"):
        m = HDR.match(line)
        if m:
            if cur: srcs.append(cur)
            if m.group(1): kind, app = "SO", None
            elif m.group(2): kind, app = "SR", None
            else: kind, app = "APP", m.group(4).lower()
            cur = {"kind": kind, "label": m.group(5).strip().lower(), "app": app, "lines": [line]}
        elif SECTION_END.match(line):
            if cur: srcs.append(cur); cur = None
        elif cur is not None:
            cur["lines"].append(line)
    if cur: srcs.append(cur)
    for s in srcs: s["text"] = norm("\n".join(s.pop("lines")))
    return srcs

def split_prose(text):
    last = None
    for m in LABEL_LINE.finditer(text): last = m
    if last is None: return text
    e = text.find("\n", last.start())
    return text[len(text) if e < 0 else e + 1:]

def sentences_of(unit):
    out, start = [], 0
    for m in re.finditer(r"[.!?]+(?=\s+[A-Z0-9\"'(\[*])", unit):
        before = unit[start:m.start()].split()
        tok = re.sub(r"[^a-z.]", "", before[-1].lower()) if before else ""
        if tok and ABBREV.fullmatch(tok): continue
        out.append(unit[start:m.end()].strip()); start = m.end()
    tail = unit[start:].strip()
    if tail: out.append(tail)
    return out

def units_sentences(prose):
    """-> list of (unit_index, sentence_raw); closing = last sentence overall"""
    res, ui = [], 0
    for para in re.split(r"\n\s*\n", prose.strip()):
        if not para.strip(): continue
        units, cur = [], None
        for line in para.split("\n"):
            if LIST_MARKER.match(line):
                if cur is not None: units.append(cur)
                cur = LIST_MARKER.sub("", line, count=1)
            else:
                cur = line if cur is None else cur + " " + line
        if cur is not None: units.append(cur)
        for u in units:
            for s in sentences_of(u.strip()): res.append((ui, s))
            ui += 1
    return res

_SO_PREFIX = re.compile(r"\b(?:sos|so|s\.o\.|standing orders?)\s*(?:no\.?\s*)?(?=\d)")
_SO_LIST = re.compile(r"\d+[a-z]?(?:\([^)]*\))*(?:\s*(?:,|and|or|&|to|-|\u2013)\s*\d+[a-z]?(?:\([^)]*\))*)*")
_SO_TOK = re.compile(r"(?<![\d/a-z])(\d+[a-z]?)(?![\d/a-z])")
_BRK_WORDS = re.compile(r"\b(?:sos|so|sr|srs|standing|orders?|speaker's|speakers|speaker|rulings?|and|or|to|cl|clauses?|para|paragraph)\b")
_BRK_TOK = re.compile(r"\d+[a-z]?(?:\([^)]*\))*|\d+/\d+(?:\([^)]*\))*|\([^)]*\)")

def cited(sent_norm, srcs):
    got = set()
    so_labels = set()
    for m in _SO_PREFIX.finditer(sent_norm):
        c = _SO_LIST.match(sent_norm, m.end())
        if c: so_labels.update(_SO_TOK.findall(re.sub(r"\([^)]*\)", "", c.group(0))))
    for g in re.findall(r"\[([^\]]*)\]", sent_norm):
        c = re.sub(r"[;,&:.\-\u2013]", " ", _BRK_WORDS.sub(" ", g)).split()
        if c and all(_BRK_TOK.fullmatch(t) for t in c):
            for t in c:
                if "/" not in t and not t.startswith("("):
                    mm = re.match(r"\d+[a-z]?", t)
                    if mm: so_labels.add(mm.group(0))
    apps = set(re.findall(r"\bappendix\s+([a-f])\b", sent_norm))
    for i, s in enumerate(srcs):
        if s["kind"] == "SR":
            if re.search(r"(?<![\w/])(?<!\d\.)%s(?![\w/])(?!\.\d)" % re.escape(s["label"]), sent_norm): got.add(i)
        elif s["kind"] == "SO":
            if s["label"] in so_labels: got.add(i)
        elif s["app"] in apps: got.add(i)
    return got

def load_code_same(path=TABLE):
    t = {}
    for l in open(path, encoding="utf-8").read().rstrip("\n").split("\n")[1:]:
        rid, sr, v = l.split("\t")[:3]
        if v == "same act": t.setdefault(rid, set()).add(sr.lower())
    return t

def evaluate(answer, body, code_same=frozenset()):
    """-> dict(flags=[(cls, loc, level, labels)], exempt=[(cls, loc)], untied=[(cls, loc)], supported=[(cls, loc)], n_sent, n_stated)"""
    srcs = parse_sources(body)
    prose = split_prose(answer)
    us = units_sentences(prose)
    res = {"flags": [], "exempt": [], "untied": [], "supported": [], "n_sent": len(us), "n_stated": 0, "n_resolved": 0}
    if not us: return res
    sn = [norm(s) for _, s in us]
    cites = [cited(x, srcs) for x in sn]
    allc = set().union(*cites)
    last = len(us) - 1
    for i, (ui, _) in enumerate(us):
        s = sn[i]; loc = "closing" if i == last else "body"
        for K in CLASSES:
            if not CUE[K].search(s): continue
            if not (REQ.search(s) or (REQ_WITHOUT.search(s) and PROHIB.search(s))): continue
            if NEGREQ.search(s): continue
            res["n_stated"] += 1
            if SETASIDE.search(s): res["exempt"].append((K, loc)); continue
            levels = [(1, cites[i])]
            if i > 0 and us[i - 1][0] == ui: levels.append((2, cites[i - 1]))
            if loc == "closing": levels.append((3, allc))
            C, lv = [], None
            for L, cs in levels:
                kept = [j for j in cs if CUE[K].search(srcs[j]["text"])]
                if kept: C, lv = kept, L; break
            if not C: res["untied"].append((K, loc)); continue
            res["n_resolved"] += 1
            if all(srcs[j]["kind"] == "SR" and srcs[j]["label"] not in code_same for j in C):
                res["flags"].append((K, loc, lv, tuple(sorted(srcs[j]["label"] for j in C))))
            else: res["supported"].append((K, loc))
    return res
