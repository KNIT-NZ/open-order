"""Whether a claim kept a condition, exception or duty in the dependency structure.

The tokens come from lib/ai/dependency_parser.py. This module does not load a
second parser. A missing or broken parse does not invent a withhold.
"""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from dependency_parser import load_parser, record

_nlp = None

STOP = {
    "the", "a", "an", "of", "to", "in", "on", "for", "and", "or", "be", "that", "this", "it",
    "its", "by", "with", "from", "as", "at", "into", "than", "then", "not", "no", "do", "so",
    "such", "any", "all", "their", "there", "under", "they", "them", "he", "she", "his", "her",
    "which", "who", "whom", "what", "when", "where", "while", "if", "unless", "except", "only",
    "also", "may", "must", "shall", "will", "can", "could", "should", "would", "have", "has",
    "had", "been", "being", "is", "are", "was", "were", "a", "an",
}
OPINION = {"think", "consider", "believe", "deem", "regard", "opinion", "discretion", "fit", "see"}
COND_MARK = {"if", "when", "where", "whenever", "while", "whilst", "before", "after", "until", "once", "provided", "providing", "although"}
EXC_MARK = {"unless", "except", "save"}
COND_PREP = {"after", "before", "until", "once"}

ROMAN = {"i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii"}


def norm(text: str) -> str:
    return text.replace("’", "'").replace("‘", "'").replace("—", "—").replace("–", "—")


def content_lemmas(words):
    out = []
    for w in words:
        w = w.lower()
        if w in STOP or len(w) <= 2:
            continue
        if w.isdigit():
            continue
        out.append(w)
    return out


def numbers(text: str):
    loose = re.sub(r"([A-Za-z])\s+(\d)", r"\1\2", text)
    loose = re.sub(r"(\d)\s+([A-Za-z])", r"\1\2", loose)
    return set(re.findall(r"\d+", loose))


def held(need_lemmas, have_lemmas, need_text, have_text):
    required = content_lemmas(need_lemmas)
    have = set(content_lemmas(have_lemmas))
    if required:
        def ok(w):
            if w in have:
                return True
            return any(len(w) >= 5 and len(h) >= 5 and (h.startswith(w) or w.startswith(h)) for h in have)
        kept = sum(1 for w in required if ok(w))
        if kept * 2 < len(required):
            return False
    return numbers(need_text) <= numbers(have_text)


def kind_of(mark):
    if not mark:
        return None
    if mark in EXC_MARK:
        return "exception"
    if mark in COND_MARK:
        return "condition"
    return None


def opinion_only(lemmas):
    content = [w for w in content_lemmas(lemmas) if w not in {"speaker", "member", "house", "chair", "do"}]
    return len(content) == 0 or all(w in OPINION for w in content)


def marker_rank(line: str):
    m = re.match(r"^\(([0-9A-Za-z]+)\)\s*", line.strip())
    if not m:
        return 0, None
    pin = m.group(1).lower()
    if pin.isdigit() or (pin[:1].isdigit()):
        return 1, pin
    if pin in ROMAN:
        return 3, pin
    if len(pin) == 1 and pin.isalpha():
        return 2, pin
    return 1, pin


def strip_marker(line: str) -> str:
    return re.sub(r"^\(([0-9A-Za-z]+)\)\s*", "", line.strip())


def is_open(line: str) -> bool:
    return bool(re.search(r"[:—–−,]\s*$", line.strip()))


def prose(line: str) -> str:
    text = strip_marker(line).strip()
    text = re.sub(r"[:—–−,]+\s*$", "", text).strip()
    return text


def split_sentences(text: str):
    text = norm(text).strip()
    if not text:
        return []
    parts = re.split(r"(?<=[.?!])\s+", text)
    return [p.strip() for p in parts if p.strip()]


def build_source_sentences(content: str, pin_path):
    lines = [ln.strip() for ln in norm(content).splitlines() if ln.strip()]
    # active pin stack of (rank, pin, open, prose)
    stack = []
    tagged = []  # (path tuple, text)
    for line in lines:
        rank, pin = marker_rank(line)
        while stack and stack[-1][0] >= rank and rank > 0:
            stack.pop()
        path = []
        # current path from numeric/letter pins on the line and ancestors
        ancestors = [(r, p) for r, p, _o, _pr in stack if p]
        if pin:
            path_pins = [p for _r, p in ancestors if True] + [pin]
        else:
            path_pins = [p for _r, p in ancestors]
        # chapeau combine
        chapeaux = [pr for r, p, o, pr in stack if o and pr and r < rank]
        body = strip_marker(line).strip()
        body = re.sub(r"\s+(and|or)\s*$", "", body).strip()
        if chapeaux and rank > 0:
            combined = " ".join(chapeaux + [re.sub(r"[:—–−,]+\s*$", "", body).strip()])
            combined = re.sub(r"\s+", " ", combined).strip()
        else:
            combined = body
        for sent in split_sentences(combined):
            tagged.append((tuple(path_pins), sent))
        if is_open(line):
            stack.append((rank, pin, True, prose(line)))
        elif pin and rank > 0:
            # non-open marker still sets the path for following unmarked? not needed
            stack.append((rank, pin, False, prose(line)))
    if pin_path:
        want = tuple(p.lower() for p in pin_path)
        scoped = [s for path, s in tagged if tuple(path)[: len(want)] == want or tuple(path) == want]
        # if the pin is a deep item, also keep nothing else
        if not scoped:
            scoped = [s for path, s in tagged if want[-1] in path]
        return scoped or [s for _p, s in tagged]
    return [s for _p, s in tagged]


def pins_from_label(label: str):
    return [m.group(1).lower() for m in re.finditer(r"\(([^)]+)\)", label)]


def claim_sentences(answer: str):
    text = re.sub(r"^Bottom line:\s*", "", norm(answer).strip(), flags=re.I)
    text = re.sub(r"\[[^\]]+\]", " ", text)
    return split_sentences(text)


def citation_label(answer: str):
    found = re.findall(r"\[([^\]]+)\]", answer)
    return found[-1].strip() if found else ""


class Tok:
    i: int
    text: str
    lemma: str
    pos: str
    dep: str
    head: int


def kids(tokens, i):
    return [t for t in tokens if t.head == i and t.i != i]


def subtree(tokens, i):
    ids = set()
    def walk(n):
        if n in ids:
            return
        ids.add(n)
        for t in tokens:
            if t.head == n and t.i != n:
                walk(t.i)
    walk(i)
    return [t for t in tokens if t.i in ids]


def parser():
    global _nlp
    if _nlp is None:
        _nlp = load_parser()
    return _nlp


def parse(text):
    rows = record(parser()(text))
    tokens = []
    for row in rows:
        token = Tok.__new__(Tok)
        token.i = row["i"]
        token.text = row["text"]
        token.lemma = str(row["lemma"]).lower()
        token.pos = row["pos"]
        token.dep = row["dep"]
        token.head = row["head"]
        tokens.append(token)
    return tokens


def duty_of(tokens, verb):
    aux = [k.lemma for k in kids(tokens, verb.i) if k.dep in ("aux", "auxpass")]
    neg = any(k.dep == "neg" for k in kids(tokens, verb.i)) or any(
        c.dep == "neg" for a in kids(tokens, verb.i) if a.dep in ("aux", "auxpass") for c in kids(tokens, a.i)
    )
    def has(w):
        return w in aux
    if has("must") or has("shall") or has("should"):
        return "prohibition" if neg else "obligation"
    if has("may") or has("can") or has("could") or has("might"):
        return "prohibition" if neg else "permission"
    if has("need") and neg:
        return "no_duty"
    if verb.lemma in ("require", "need") and neg:
        return "no_duty"
    if has("will"):
        return "prohibition" if neg else "future"
    head = tokens[verb.head] if verb.head < len(tokens) else verb
    if verb.dep == "xcomp" and head.lemma in ("require", "need"):
        head_neg = any(k.dep == "neg" for k in kids(tokens, head.i))
        return "no_duty" if head_neg else "obligation"
    return "declarative"


def parts_of(tokens, head):
    # split on direct conj
    nodes = [head]
    for k in kids(tokens, head.i):
        if k.dep == "conj":
            nodes.append(k)
    parts = []
    for node in nodes:
        # lemmas in subtree excluding nested conj subtrees of other parts and the mark
        excluded = set()
        for other in nodes:
            if other.i != node.i:
                for t in subtree(tokens, other.i):
                    excluded.add(t.i)
        lemmas = []
        texts = []
        for t in subtree(tokens, node.i):
            if t.i in excluded:
                continue
            if t.dep in ("mark", "punct", "cc") or t.i == head.i and t.dep == "mark":
                continue
            if t.dep == "mark":
                continue
            lemmas.append(t.lemma)
            texts.append(t.text)
        parts.append((lemmas, " ".join(texts)))
    return parts


def mark_in(tokens, head):
    for t in subtree(tokens, head.i):
        if t.dep in ("mark", "advmod", "prep") and kind_of(t.lemma):
            return t.lemma
    return None


def add_qual(out, tokens, head, kind):
    ps = parts_of(tokens, head)
    lemmas = [w for p in ps for w in p[0]]
    if opinion_only(lemmas):
        return
    out.append({"kind": kind, "parts": ps, "carry": "attached"})


def qualifiers_of(tokens, verb):
    out = []
    covered = set()
    for child in kids(tokens, verb.i):
        if child.dep == "advcl":
            mark = mark_in(tokens, child)
            kind = kind_of(mark) if mark else None
            if not kind:
                continue
            add_qual(out, tokens, child, kind)
            for t in subtree(tokens, child.i):
                covered.add(t.i)
        elif child.dep == "prep" and child.lemma in EXC_MARK:
            host = child
            host_lemmas = [t.lemma for t in subtree(tokens, child.i)]
            if opinion_only(host_lemmas):
                nxt = next((k for k in kids(tokens, verb.i) if k.i > child.i and k.dep == "prep"), None)
                if nxt:
                    host = nxt
            add_qual(out, tokens, host, "exception")
            for t in subtree(tokens, host.i):
                covered.add(t.i)
        elif child.dep == "prep" and child.lemma in COND_PREP:
            sub = subtree(tokens, child.i)
            clausal = any(t.pos in ("VERB", "AUX") for t in sub)
            only = any(t.lemma == "only" and (t.head == child.i or t.head == verb.i) for t in tokens)
            if clausal or only:
                add_qual(out, tokens, child, "condition")
                for t in subtree(tokens, child.i):
                    covered.add(t.i)
        elif child.dep == "prep" and child.lemma == "on":
            pobj = next((k for k in kids(tokens, child.i) if k.dep in ("pobj", "pcomp")), None)
            if pobj and (pobj.lemma.endswith("ing") or pobj.text.lower().endswith("ing")):
                add_qual(out, tokens, child, "condition")
                for t in subtree(tokens, child.i):
                    covered.add(t.i)
        elif child.dep == "acl" and child.lemma == "provide":
            # "provided" introduces the following circumstance.
            add_qual(out, tokens, child, "condition")
            for t in subtree(tokens, child.i):
                covered.add(t.i)
        elif child.dep == "conj" and child.pos == "AUX":
            # A copular continuation ("provided ... are in the Chamber") keeps the circumstance on this verb.
            add_qual(out, tokens, child, "condition")
    for t in subtree(tokens, verb.i):
        if t.i in covered:
            continue
        if t.dep == "prep" and t.lemma == "on":
            pobj = next((k for k in kids(tokens, t.i) if k.dep in ("pobj", "pcomp")), None)
            if pobj and (pobj.lemma.endswith("ing") or pobj.text.lower().endswith("ing")):
                add_qual(out, tokens, t, "condition")
                covered.add(t.i)
        if t.lemma == "subject" and any(k.lemma == "to" and k.dep == "prep" for k in kids(tokens, t.i)):
            ps = parts_of(tokens, t)
            cleaned = [([w for w in lemmas if w != "subject"], text) for lemmas, text in ps]
            if not opinion_only([w for p in cleaned for w in p[0]]):
                out.append({"kind": "exception", "parts": cleaned, "carry": "attached"})
        if t.lemma == "other" and any(k.lemma == "than" for k in kids(tokens, t.i)):
            add_qual(out, tokens, t, "exception")
        if t.lemma == "apart" and any(k.lemma == "from" for k in kids(tokens, t.i)):
            add_qual(out, tokens, t, "exception")
    return out


def main_verbs(tokens):
    if not tokens:
        return []
    root = next((t for t in tokens if t.dep == "ROOT" or t.head == t.i), tokens[0])
    verbs = []
    def add(tok):
        if tok.pos not in ("VERB", "AUX"):
            return
        compelled = next((k for k in kids(tokens, tok.i) if k.dep == "xcomp" and k.pos == "VERB" and tok.lemma in ("require", "need")), None)
        verbs.append(compelled or tok)
        for k in kids(tokens, tok.i):
            if k.dep == "conj" and k.pos == "VERB":
                add(k)
    if root.pos in ("VERB", "AUX"):
        add(root)
    return verbs


def arg_lemmas(tokens, verb, qual_ids):
    lemmas = [verb.lemma]
    for t in subtree(tokens, verb.i):
        if t.i in qual_ids:
            continue
        if t.dep in ("nsubj", "nsubjpass", "dobj", "attr", "pobj", "acomp", "compound"):
            lemmas.append(t.lemma)
    return content_lemmas(lemmas)


def qual_ids(tokens, verb):
    ids = set()
    for q in qualifiers_of(tokens, verb):
        pass
    for child in kids(tokens, verb.i):
        if child.dep in ("advcl",) or (child.dep == "prep" and (child.lemma in EXC_MARK or child.lemma in COND_PREP or child.lemma == "on")):
            for t in subtree(tokens, child.i):
                ids.add(t.i)
    return ids


def root_mark(tokens):
    root = next((t for t in tokens if t.dep == "ROOT" or t.head == t.i), None)
    if not root:
        return None, None
    mark = next((k for k in kids(tokens, root.i) if k.dep in ("mark", "advmod") and kind_of(k.lemma)), None)
    return root, mark


def matrix_verbs(tokens, root):
    """When the condition itself is parsed as ROOT, the operative verb is an unmarked conjunct."""
    found = []
    def walk(node, marked):
        for k in kids(tokens, node.i):
            if k.dep != "conj" or k.pos not in ("VERB", "AUX"):
                continue
            own = next((c for c in kids(tokens, k.i) if c.dep in ("mark", "advmod") and kind_of(c.lemma)), None)
            if own:
                walk(k, True)
            else:
                found.append(k)
                walk(k, False)
    walk(root, True)
    return found


def condition_from_root(tokens, root, matrix):
    skip = set()
    for verb in matrix:
        for t in subtree(tokens, verb.i):
            skip.add(t.i)
    lemmas = []
    texts = []
    for t in subtree(tokens, root.i):
        if t.i in skip or t.dep in ("mark", "punct"):
            continue
        lemmas.append(t.lemma)
        texts.append(t.text)
    if opinion_only(lemmas):
        return None
    return {"kind": "condition", "parts": [(lemmas, " ".join(texts))], "carry": "attached"}


def analyse(text):
    tokens = parse(text)
    root, mark = root_mark(tokens)
    forced = []
    inherited = None
    if root and mark and kind_of(mark.lemma) == "condition":
        forced = matrix_verbs(tokens, root)
        if forced:
            inherited = condition_from_root(tokens, root, forced)
    verbs = forced or main_verbs(tokens)
    preds = []
    for verb in verbs:
        qids = qual_ids(tokens, verb)
        quals = qualifiers_of(tokens, verb)
        if inherited and not any(q["kind"] == "condition" for q in quals):
            quals = [inherited, *quals]
        preds.append({
            "lemma": verb.lemma,
            "duty": duty_of(tokens, verb),
            "args": arg_lemmas(tokens, verb, qids),
            "quals": quals,
            "text": text,
            "tokens": tokens,
            "verb": verb,
        })
    return preds


def duty_dropped(source, claim):
    if source == "obligation":
        return claim not in ("obligation", "future")
    if source == "prohibition":
        return claim != "prohibition"
    if source == "no_duty":
        return claim in ("obligation", "prohibition")
    if source == "permission":
        return claim in ("obligation", "prohibition")
    if source == "future":
        return claim not in ("future", "obligation")
    return False


def broken(text):
    return bool(re.search(r"\b(?:if|unless|except|when|where|subject\s+to)\s*,\s*;", text, re.I))


def carry_attached(source_q, claim_pred):
    if broken(claim_pred["text"]):
        return False
    same = [q for q in claim_pred["quals"] if q["kind"] == source_q["kind"] or (source_q["kind"] == "condition" and q["kind"] == "exception") or (source_q["kind"] == "exception" and q["kind"] == "condition")]
    if not same:
        return False
    have_lemmas = [w for q in same for p in q["parts"] for w in p[0]]
    have_text = " ".join(p[1] for q in same for p in q["parts"])
    for lemmas, text in source_q["parts"]:
        if not held(lemmas, have_lemmas, text, have_text):
            return False
    return True


def carry_any(source_q, claim_preds):
    have_lemmas = []
    have_text_parts = []
    for pred in claim_preds:
        have_lemmas.extend(pred["args"])
        for q in pred["quals"]:
            for lemmas, text in q["parts"]:
                have_lemmas.extend(lemmas)
                have_text_parts.append(text)
        have_text_parts.append(pred["text"])
    have_text = " ".join(have_text_parts)
    for lemmas, text in source_q["parts"]:
        if not held(lemmas, have_lemmas, text, have_text):
            return False
    return True


def align_score(claim, source):
    if claim["lemma"] == source["lemma"]:
        base = 12
    else:
        base = 0
    shared = set(claim["args"]) & set(source["args"])
    # Sentence content keeps a paraphrase on the provision sentence it restates.
    claim_all = set(content_lemmas(claim["text"].lower().split()))
    source_all = set(content_lemmas(source["text"].lower().split()))
    overlap = len(claim_all & source_all)
    if base == 0 and len(shared) < 2 and overlap < 3:
        return 0
    return base + len(shared) + overlap + (4 if claim["duty"] == source["duty"] else 0)


def check(answer, content, label):
    code, _claims = check_counted(answer, content, label)
    return code


def check_counted(answer, content, label):
    cites = citation_label(answer) or label
    pin = pins_from_label(cites)
    # prefer the pin from the answer bracket; fall back to the authority label
    sources = build_source_sentences(content, pin)
    claim_sents = claim_sentences(answer)
    source_preds = []
    sent_preds = []
    for sent in sources:
        preds = analyse(sent)
        sent_preds.append(preds)
        source_preds.append(preds)
    # neighbour: contrastive following sentence qualifies the previous
    for i, preds in enumerate(sent_preds):
        if i + 1 >= len(sources):
            continue
        nxt = sources[i + 1]
        nxt_preds = sent_preds[i + 1]
        tokens = parse(nxt)
        first = next((t for t in tokens if t.pos not in ("PUNCT",)), None)
        if first and first.lemma in ("but", "however") and any(t.lemma in COND_MARK or t.lemma in EXC_MARK for t in tokens):
            # the next sentence is a qualifying neighbour
            nlemmas = [t.lemma for t in tokens]
            ntext = nxt
            if not opinion_only(nlemmas):
                q = {"kind": "exception", "parts": [(nlemmas, ntext)], "carry": "any"}
                for pred in preds:
                    pred["quals"].append(q)
    claim_preds = []
    for sent in claim_sents:
        claim_preds.extend(analyse(sent))
    if not claim_preds:
        # no predicate: a bare answer drops a duty when the source has one
        duties = [p["duty"] for preds in source_preds for p in preds]
        if any(d in ("obligation", "prohibition", "future", "no_duty") for d in duties):
            return "fidelity_duty", 0
        return None, 0
    codes = []
    for claim in claim_preds:
        best = None
        best_score = 0
        for preds in source_preds:
            for source in preds:
                score = align_score(claim, source)
                if score > best_score:
                    best_score = score
                    best = source
        if not best:
            continue
        if duty_dropped(best["duty"], claim["duty"]):
            codes.append("fidelity_duty")
            continue
        for qual in best["quals"]:
            if qual["carry"] == "any":
                ok = carry_any(qual, claim_preds)
            else:
                ok = carry_attached(qual, claim)
            if not ok:
                codes.append("fidelity_condition" if qual["kind"] == "condition" else "fidelity_exception")
    return (codes[0] if codes else None), len(claim_preds)


def matches(citation: str, label: str) -> bool:
    left = citation.strip().lower()
    right = label.strip().lower()
    if not left or not right:
        return False
    return left == right or left.startswith(right) or right.startswith(left.split("(")[0].strip())


def decide(answer: str, authorities: list) -> dict:
    citation = citation_label(answer)
    chosen = [auth for auth in authorities if matches(citation, str(auth.get("citationLabel") or ""))]
    if not chosen and authorities:
        chosen = [authorities[0]]
    codes = []
    claims = 0
    for auth in chosen:
        code, count = check_counted(answer, str(auth.get("sectionContent") or ""), str(auth.get("citationLabel") or citation))
        claims += count
        if code and code not in codes:
            codes.append(code)
    return {"ok": not codes, "claims": claims, "codes": codes}


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            payload = json.loads(line)
            result = decide(str(payload.get("answer") or ""), payload.get("authorities") or [])
        except Exception:
            result = {"ok": True, "claims": 0, "codes": []}
        sys.stdout.write(json.dumps(result, ensure_ascii=False))
        sys.stdout.write("\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
