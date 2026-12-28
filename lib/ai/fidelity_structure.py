"""Whether a claim kept a condition, exception or duty in the dependency structure.

The tokens come from lib/ai/dependency_parser.py. This module does not load a
second parser. When the parser cannot run, a structured source is withheld.
"""
import json
import os
import platform
import re
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))


def _vendor_packages():
    """The cp313 tree the combined reader loads when the interpreter has no pinned spaCy."""
    current = os.path.dirname(os.path.abspath(__file__))
    while True:
        root = os.path.join(current, "vendor", "spacy-3.8.21")
        if os.path.isdir(root):
            folder = os.path.join(root, f"cp{sys.version_info.major}{sys.version_info.minor}")
            if os.path.isdir(os.path.join(folder, "spacy")) and os.path.isdir(os.path.join(folder, "en_core_web_sm")):
                machine = platform.machine().lower()
                arch = "x86_64" if machine in {"x86_64", "amd64"} else machine
                tag = f"cpython-{sys.version_info.major}{sys.version_info.minor}-{arch}"
                if any(name.endswith(".so") and tag in name for _dir, _names, names in os.walk(folder) for name in names):
                    return folder
            return None
        parent = os.path.dirname(current)
        if parent == current:
            return None
        current = parent


_packages = _vendor_packages()
if _packages and _packages not in sys.path:
    sys.path.insert(0, _packages)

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
    morph: str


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
    cursor = 0
    for row in rows:
        token = Tok.__new__(Tok)
        token.i = row["i"]
        token.text = row["text"]
        token.lemma = str(row["lemma"]).lower()
        token.pos = row["pos"]
        token.dep = row["dep"]
        token.head = row["head"]
        token.morph = str(row.get("morph") or "")
        found = text.find(token.text, cursor)
        token.gap_before = ""
        if found >= 0:
            token.gap_before = text[cursor:found]
            cursor = found + len(token.text)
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
    if (verb.lemma == "be" or verb.pos == "AUX") and not (has("must") or has("shall") or has("should") or has("may") or has("can") or has("will")):
        complement = next((child for child in kids(tokens, verb.i) if child.lemma == "responsible" and child.dep in ("acomp", "attr")), None)
        if complement:
            link = next((child for child in kids(tokens, complement.i) if child.dep == "prep" and child.lemma == "for" and any(item.pos == "VERB" for item in kids(tokens, child.i))), None)
            if link:
                return "prohibition" if neg else "obligation"
    head = tokens[verb.head] if 0 <= verb.head < len(tokens) else verb
    if verb.dep == "xcomp" and head.lemma in ("require", "need"):
        head_neg = any(k.dep == "neg" for k in kids(tokens, head.i))
        return "no_duty" if head_neg else "obligation"
    # "is to be" is a duty on the infinitive, read from the auxiliaries of that verb.
    if verb.dep == "xcomp" and head.lemma == "be" and has("to"):
        return "prohibition" if neg else "obligation"
    return "declarative"


def part_ids(tokens, node, sibling_ids):
    ids = set()

    def walk(index):
        if index in ids:
            return
        ids.add(index)
        for token in tokens:
            if token.head != index or token.i == index:
                continue
            if token.dep == "conj" and token.i in sibling_ids:
                continue
            walk(token.i)

    walk(node.i)
    return ids


def conjunct_nodes(tokens, head):
    # Every conjunct inside the qualifier is its own part, including a nested
    # infinitive, gerund, adverb or prepositional phrase.
    nodes = [head]
    seen = {head.i}

    def walk(index):
        for child in kids(tokens, index):
            if child.i in seen:
                continue
            if child.dep == "conj":
                seen.add(child.i)
                nodes.append(child)
            walk(child.i)

    walk(head.i)
    return nodes


def parts_of(tokens, head):
    # Each conjunct of the qualifier is its own part. A conjunct's subtree is not
    # also the head's subtree, or the later part is emptied.
    nodes = conjunct_nodes(tokens, head)
    sibling_ids = {node.i for node in nodes}
    parts = []
    for node in nodes:
        if outside_later_clause(tokens, head, node):
            continue
        lemmas = []
        texts = []
        for token in tokens:
            if token.i not in part_ids(tokens, node, sibling_ids):
                continue
            if token.dep in ("mark", "punct", "cc"):
                continue
            lemmas.append(token.lemma)
            texts.append(token.text)
        if not content_lemmas(lemmas):
            # A conjunct of a pronoun stays a part even when the pronoun is shorter than three letters.
            parent = tokens[node.head] if node.dep == "conj" and 0 <= node.head < len(tokens) else None
            if node.pos == "PRON" or (node.dep == "conj" and parent and parent.pos == "PRON"):
                parts.append((lemmas, " ".join(texts), "PRON"))
            continue
        parts.append((lemmas, " ".join(texts), node.pos))
    return parts


def mark_in(tokens, head):
    for t in subtree(tokens, head.i):
        if t.dep in ("mark", "advmod", "prep") and kind_of(t.lemma):
            return t.lemma
    return None


def outside_later_clause(tokens, head, node):
    """A later clause with its own subject and a duty is not a part of this qualifier."""
    if node.i == head.i:
        return False
    if node.pos not in ("VERB", "AUX"):
        return False
    if not own_subject(tokens, node):
        return False
    return duty_modal(tokens, node)


def add_qual(out, tokens, head, kind):
    ps = parts_of(tokens, head)
    lemmas = [word for part in ps for word in part[0]]
    if opinion_only(lemmas):
        return
    exclusive = any(token.dep == "advmod" and token.lemma == "only" for token in subtree(tokens, head.i))
    out.append({"kind": kind, "parts": ps, "carry": "attached", "exclusive": exclusive, "at": head.i})


def local_subtree(tokens, verb):
    """The verb's subtree, without a later coordinated predicate that has its own subject."""
    ids = set()

    def walk(index):
        if index in ids:
            return
        ids.add(index)
        for token in tokens:
            if token.head != index or token.i == index:
                continue
            if token.dep == "conj" and any(child.dep in ("nsubj", "nsubjpass") for child in kids(tokens, token.i)):
                continue
            walk(token.i)

    walk(verb.i)
    return [token for token in tokens if token.i in ids]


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
        elif child.lemma == "provide" and child.dep in ("prep", "advcl", "acl"):
            # "provided that" keeps the complement. A bare "provided" is decided
            # from the words immediately after it, once the predicates are known.
            clause = next((item for item in kids(tokens, child.i) if item.dep in ("pcomp", "ccomp", "advcl") and any(k.dep == "mark" and k.lemma == "that" for k in kids(tokens, child.i))), None)
            if clause:
                add_qual(out, tokens, clause, "condition")
                for token in subtree(tokens, child.i):
                    covered.add(token.i)
        elif child.dep == "advmod":
            # A finite clause hanging from a degree modifier ("as … as") is a condition.
            for item in kids(tokens, child.i):
                if item.dep != "advcl" or item.pos != "VERB":
                    continue
                if not any(token.dep == "mark" for token in kids(tokens, item.i)):
                    continue
                add_qual(out, tokens, item, "condition")
                for token in subtree(tokens, item.i):
                    covered.add(token.i)
        elif child.dep == "prep":
            for obj in kids(tokens, child.i):
                if obj.dep != "pobj":
                    continue
                for rel in kids(tokens, obj.i):
                    if rel.dep != "relcl":
                        continue
                    mark = mark_in(tokens, rel)
                    kind = kind_of(mark) if mark else None
                    if not kind:
                        continue
                    add_qual(out, tokens, rel, kind)
                    for token in subtree(tokens, rel.i):
                        covered.add(token.i)
        elif child.dep == "conj" and child.pos == "AUX" and not any(item.lemma == "provide" and item.i < child.i for item in tokens):
            # A copular continuation keeps its circumstance, except where bare "provided" already names the clause.
            add_qual(out, tokens, child, "condition")
    for t in local_subtree(tokens, verb):
        if t.i in covered:
            continue
        if t.dep == "prep" and t.lemma in EXC_MARK:
            host = t
            host_lemmas = [item.lemma for item in subtree(tokens, t.i)]
            if opinion_only(host_lemmas):
                nxt = next((item for item in kids(tokens, verb.i) if item.i > t.i and item.dep == "prep"), None)
                if nxt:
                    host = nxt
            add_qual(out, tokens, host, "exception")
            for item in subtree(tokens, host.i):
                covered.add(item.i)
            continue
        if t.dep == "prep" and t.lemma == "on":
            pobj = next((k for k in kids(tokens, t.i) if k.dep in ("pobj", "pcomp")), None)
            if pobj and (pobj.lemma.endswith("ing") or pobj.text.lower().endswith("ing")):
                add_qual(out, tokens, t, "condition")
                covered.add(t.i)
        if t.lemma == "subject" and any(k.lemma == "to" and k.dep == "prep" for k in kids(tokens, t.i)):
            ps = parts_of(tokens, t)
            cleaned = [([word for word in part[0] if word != "subject"], part[1], part[2] if len(part) > 2 else "") for part in ps]
            if not opinion_only([word for part in cleaned for word in part[0]]):
                out.append({"kind": "exception", "parts": cleaned, "carry": "attached", "at": t.i})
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
    def modal(tok):
        return any(child.dep in ("aux", "auxpass") and child.lemma in {"must", "shall", "should", "may", "can", "will", "need"} for child in kids(tokens, tok.i))

    def add(tok):
        if tok.pos not in ("VERB", "AUX"):
            return
        compelled = next((child for child in kids(tokens, tok.i) if child.dep == "xcomp" and child.pos == "VERB" and tok.lemma in ("require", "need")), None)
        scheduled = next((child for child in kids(tokens, tok.i) if child.dep == "xcomp" and child.pos == "VERB" and tok.lemma == "be" and any(item.lemma == "to" and item.dep == "aux" for item in kids(tokens, child.i))), None)
        carried = next((child for child in kids(tokens, tok.i) if child.dep == "ccomp" and child.pos == "VERB" and modal(child) and not modal(tok)), None)
        verbs.append(compelled or scheduled or carried or tok)
        for child in kids(tokens, tok.i):
            if child.dep == "conj" and child.pos == "VERB":
                add(child)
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
        for token in subtree(tokens, verb.i):
            skip.add(token.i)
    nodes = [node for node in conjunct_nodes(tokens, root) if node.i not in skip]
    sibling = {node.i for node in nodes}
    parts = []
    for node in nodes:
        if node.i in skip:
            continue
        lemmas = []
        texts = []
        for token in tokens:
            if token.i not in part_ids(tokens, node, sibling) or token.i in skip:
                continue
            if token.dep in ("mark", "punct", "cc"):
                continue
            lemmas.append(token.lemma)
            texts.append(token.text)
        if content_lemmas(lemmas):
            parts.append((lemmas, " ".join(texts), node.pos))
    if not parts or opinion_only([word for part in parts for word in part[0]]):
        return None
    exclusive = any(token.dep == "advmod" and token.lemma == "only" and token.i not in skip for token in subtree(tokens, root.i))
    return {"kind": "condition", "parts": parts, "carry": "attached", "exclusive": exclusive}


def next_content(tokens, index):
    for token in tokens:
        if token.i <= index or token.pos == "PUNCT" or token.dep == "punct":
            continue
        return token
    return None


def nonfinite(token):
    morph = getattr(token, "morph", "") or ""
    return any(form in morph for form in ("VerbForm=Inf", "VerbForm=Part", "VerbForm=Ger"))


CLOSERS = {",", ";", ":", "—", "–", "--", "-", ")", "]", "}"}
DUTY_MODALS = {"must", "shall", "should", "may", "can", "could", "might", "will"}


def duty_modal(tokens, token):
    return any(child.dep in ("aux", "auxpass") and child.lemma in DUTY_MODALS for child in kids(tokens, token.i))


def is_closer(tokens, token):
    """An ASCII hyphen is a dash only when it is not a range between numerals."""
    if token.text not in CLOSERS:
        return False
    if token.text == "-":
        before = tokens[token.i - 1] if token.i > 0 else None
        after = tokens[token.i + 1] if token.i + 1 < len(tokens) else None
        if before is not None and after is not None and before.pos == "NUM" and after.pos == "NUM":
            return False
        if before is not None and before.pos == "NUM" and (after is None or after.pos == "NUM"):
            return False
        if before is not None and after is not None and before.text[-1:].isalpha() and after.text[:1].isalpha():
            joined_before = getattr(token, "gap_before", " ") == ""
            joined_after = getattr(after, "gap_before", " ") == ""
            if joined_before and joined_after:
                return False
    return True


def clause_follows(tokens, marker):
    """The words after this marker are a clause with its own subject and predicate."""
    subject = None
    for token in tokens:
        if token.i <= marker.i or token.pos in ("PUNCT", "SPACE"):
            continue
        if token.text == "." or is_closer(tokens, token):
            return False
        if subject is None and token.pos in ("NOUN", "PROPN", "PRON"):
            subject = token
            continue
        if subject is not None and token.pos in ("VERB", "AUX") and token.dep not in ("aux", "auxpass"):
            return True
        if subject is not None and token.pos in ("NOUN", "ADJ") and finite_form(token):
            return True
    return False


def finite_form(token):
    morph = getattr(token, "morph", "") or ""
    return "Tense=" in morph or "VerbForm=Fin" in morph


def finite_provided(tokens, marker):
    """A "provided" with its own subject before it is the finite verb of providing.
    A closed parenthetical between that subject and this "provided" means the
    subject belongs to a later predicate."""
    subject = next((k for k in kids(tokens, marker.i) if k.dep in ("nsubj", "nsubjpass") and k.i < marker.i), None)
    if subject is None:
        return False
    earlier_closed = any(token.text.lower() == "provided" and token.i < marker.i and colon_closed_finite(tokens, token) for token in tokens)
    if earlier_closed and clause_follows(tokens, marker):
        return False
    for token in tokens:
        if subject.i < token.i < marker.i and is_closer(tokens, token):
            return False
    after = next((token for token in tokens if token.i > marker.i), None)
    if after is not None and after.text == ":":
        return False
    return True


def own_subject(tokens, token):
    return any(k.dep in ("nsubj", "nsubjpass", "expl") for k in kids(tokens, token.i))


def participle_closed(tokens, marker):
    """An adjunct of a participle "provided" does not open a condition."""
    if not (0 <= marker.head < len(tokens)) or marker.head == marker.i:
        return False
    noun = tokens[marker.head]
    if noun.i > marker.i or noun.pos not in ("NOUN", "PROPN", "PRON", "ADJ"):
        return False
    index = marker.i
    while True:
        nxt = next((token for token in tokens if token.i > index), None)
        if nxt is None:
            return True
        if is_closer(tokens, nxt):
            return True
        if nxt.pos == "PUNCT" or nxt.dep == "punct":
            index = nxt.i
            continue
        if nxt.head == marker.i and nxt.dep in ("advmod", "npadvmod", "prep", "agent"):
            index = max(token.i for token in subtree(tokens, nxt.i))
            continue
        if nxt.pos in ("VERB", "AUX"):
            subject = next((k for k in kids(tokens, nxt.i) if k.dep in ("nsubj", "nsubjpass")), None)
            if subject is None or subject.i <= marker.i or subject.i == noun.i:
                return True
        # An adjunct already closed the participle. A following clause with its own
        # subject is the matrix, not a condition opened by that participle.
        if index > marker.i and nxt.pos in ("DET", "NOUN", "PROPN", "PRON"):
            later = next((token for token in tokens if token.i >= nxt.i and token.pos in ("VERB", "AUX") and token.dep not in ("aux", "auxpass")), None)
            if later is not None and noun.dep in ("nsubj", "nsubjpass") and noun.head == later.i:
                return True
        return False


def nominal_predicate_after(tokens, marker, obj):
    """A joined-noun condition can end in a predicate the parser tagged as a noun."""
    last = None
    for token in tokens:
        if token.i <= obj.i:
            continue
        if token.text == "." or token.text in {",", ";", ":"}:
            break
        if token.pos in ("PUNCT", "SYM", "DET", "CCONJ", "NUM") or token.dep in ("punct", "det", "cc", "amod", "compound"):
            continue
        last = token
    if last is None:
        return False
    if last.pos in ("VERB", "AUX"):
        return True
    if last.pos in ("NOUN", "ADJ") and last.dep in ("conj", "dobj", "ROOT", "ccomp", "xcomp", "advcl"):
        # A plural or bare noun that closes the phrase after another noun is read as its predicate
        # only when it is not itself introduced as a coordinated noun.
        before = tokens[last.i - 1] if last.i > 0 else None
        if before is not None and before.dep == "cc":
            return False
        if before is not None and before.pos == "DET":
            return False
        return True
    return False


def object_only(tokens, marker):
    """An object of "provided" and its conjuncts are not a condition clause."""
    obj = next((k for k in kids(tokens, marker.i) if k.i > marker.i and k.dep in ("dobj", "pobj")), None)
    if obj is None or obj.pos not in ("PRON", "NOUN", "PROPN"):
        return False
    first = next_content(tokens, marker.i)
    if first is None or first.i != obj.i and first.head != obj.i:
        return False
    inside = {item.i for item in subtree(tokens, obj.i)}
    for token in tokens:
        if token.i <= marker.i:
            continue
        if token.text == ".":
            break
        if token.pos in ("VERB", "AUX") and token.i not in inside:
            return False
    if nominal_predicate_after(tokens, marker, obj):
        return False
    for token in tokens:
        if token.i in inside and token.pos in ("VERB", "AUX") and token.dep in ("relcl", "acl", "ccomp", "xcomp"):
            return False
    return True


def clause_after_provided(tokens, marker):
    """The earliest predicate of the clause that begins immediately after bare "provided".

    A participle, including one with an adverbial adjunct, does not open a condition.
    A later coordinated predicate is not chosen over the first one.
    """
    if finite_provided(tokens, marker) or participle_closed(tokens, marker):
        return None
    if object_only(tokens, marker):
        obj = next((k for k in kids(tokens, marker.i) if k.i > marker.i and k.dep in ("dobj", "pobj")), None)
        if obj is None:
            return None
        determined = any(k.dep == "det" for k in kids(tokens, obj.i))
        joined = any(k.dep == "conj" for k in kids(tokens, obj.i))
        if not determined and not joined:
            return None
        return obj
    after = next((token for token in tokens if token.i > marker.i), None)
    # A colon immediately after "provided" closes that word. The clause follows it.
    if after is not None and is_closer(tokens, after) and after.text != ":":
        return None
    nxt = next_content(tokens, marker.i)
    if nxt is None:
        return None
    if nxt.dep == "mark" or nxt.lemma == "that":
        nxt = next_content(tokens, nxt.i)
        if nxt is None:
            return None
    if nxt.pos == "PART" and nxt.dep == "aux" and 0 <= nxt.head < len(tokens):
        host = tokens[nxt.head]
        if host.i > marker.i and host.pos in ("VERB", "AUX"):
            nxt = host
    if nxt.pos == "ADP" or nxt.dep in ("prep", "agent", "dative"):
        return None
    if nxt.pos in ("VERB", "AUX"):
        subject = next((k for k in kids(tokens, nxt.i) if k.dep in ("nsubj", "nsubjpass", "expl")), None)
        if subject and subject.i < marker.i:
            return None
        if subject and subject.i > marker.i:
            return nxt
        follows = None
        for token in tokens:
            if token.i <= nxt.i:
                continue
            if token.text == "." or is_closer(tokens, token):
                break
            if token.pos in ("NOUN", "PROPN", "PRON"):
                follows = token
                break
        if follows and follows.head == nxt.i:
            return nxt
        complement = next((k for k in kids(tokens, nxt.i) if k.i > nxt.i and k.dep in ("acomp", "xcomp", "ccomp", "attr", "oprd")), None)
        if nonfinite(nxt) and complement:
            return nxt
        return None
    if nxt.lemma == "there" or nxt.dep == "expl":
        return next((token for token in tokens if token.i > nxt.i and token.lemma == "be" and token.pos in ("VERB", "AUX")), None)
    subject = None
    for token in tokens:
        if token.i <= marker.i or token.pos == "PUNCT":
            continue
        if token.text == ".":
            break
        if token.pos in ("NOUN", "PROPN", "PRON") and token.lemma != "there":
            subject = token
            break
    if subject is None:
        return None
    head = tokens[subject.head] if 0 <= subject.head < len(tokens) else None
    if head and head.i > subject.i and head.dep in ("relcl", "acl"):
        later = next((item for item in tokens if item.i > head.i and item.pos in ("VERB", "AUX") and item.dep not in ("aux", "auxpass", "relcl", "acl") and not duty_modal(tokens, item)), None)
        if later is not None:
            head = None
    if head and head.i > subject.i and head.i != marker.i and head.pos in ("VERB", "AUX", "NOUN", "ADJ", "PROPN"):
        # A leading joined-noun condition can close on a predicate the parser tagged as a noun,
        # while the subject noun is hung from the later matrix.
        if earlier_matrix(tokens, marker) is None:
            comma = next((token for token in tokens if subject.i < token.i < head.i and token.text in {",", ";", ":"}), None)
            if comma is not None or (duty_modal(tokens, head) and own_subject(tokens, head)):
                limit = comma.i if comma is not None else clause_start(tokens, head)
                inner = None
                for token in tokens:
                    if subject.i < token.i < limit and token.pos in ("NOUN", "VERB", "AUX", "ADJ"):
                        before = tokens[token.i - 1]
                        if before.dep == "cc" or before.pos == "DET":
                            continue
                        if token.dep == "compound" and token.pos == "NOUN":
                            continue
                        inner = token
                if inner is not None and any(item.dep == "cc" and subject.i < item.i < inner.i for item in tokens):
                    return inner
        return head
    for token in tokens:
        if token.i <= subject.i:
            continue
        if token.text == ".":
            break
        if token.pos in ("VERB", "AUX") and token.i != marker.i:
            if token.dep in ("relcl", "acl"):
                later = next((item for item in tokens if item.i > token.i and item.pos in ("VERB", "AUX") and item.dep not in ("aux", "auxpass", "relcl", "acl") and not duty_modal(tokens, item)), None)
                if later is not None:
                    continue
            return token
    for token in tokens:
        if token.i <= subject.i:
            continue
        if token.text == ".":
            break
        if token.pos == "NOUN" and token.dep in ("conj", "ccomp", "ROOT", "xcomp", "dobj") and token.i != marker.i:
            return token
    return None


def marker_outside(tokens, marker, mark):
    """A following clause whose marker attaches to a verb before "provided"."""
    seen = set()
    cursor = mark.head
    while 0 <= cursor < len(tokens) and cursor not in seen:
        seen.add(cursor)
        if cursor == marker.i:
            return False
        if tokens[cursor].i < marker.i:
            return True
        cursor = tokens[cursor].head
    return False


def embedded_clause(tokens, predicate, token):
    """A relative or complement clause inside the condition."""
    if predicate is None or token.i <= predicate.i:
        return False
    if duty_modal(tokens, token):
        return False
    if token.dep in ("relcl", "acl", "ccomp", "xcomp"):
        return True
    seen = set()
    cursor = token.head
    while 0 <= cursor < len(tokens) and cursor not in seen and cursor != predicate.i:
        seen.add(cursor)
        host = tokens[cursor]
        if host.dep in ("relcl", "acl"):
            return True
        cursor = host.head
    # A relative pronoun before this verb, inside the condition, marks a relative clause.
    for item in tokens:
        if predicate.i < item.i < token.i and item.lemma in {"which", "who", "whom", "whose"}:
            return True
    return False


def coordinated_with(tokens, predicate, token):
    """A conjunct whose head chain stays inside this predicate and is itself a condition."""
    if token.dep != "conj" or predicate is None:
        return False
    if duty_modal(tokens, token):
        return False
    seen = set()
    cursor = token.head
    while 0 <= cursor < len(tokens) and cursor not in seen:
        seen.add(cursor)
        if cursor == predicate.i:
            return True
        if tokens[cursor].dep != "conj":
            return False
        cursor = tokens[cursor].head
    return False


def later_duty(tokens, marker, token, predicate=None):
    """A later predicate with its own subject is a separate duty.

    A coordinated predicate of the provided-clause itself stays inside that clause.
    """
    if token.pos not in ("VERB", "AUX") or token.i <= marker.i:
        return False
    if token.text.lower() == "provided" or token.dep in ("aux", "auxpass"):
        return False
    if not own_subject(tokens, token):
        return False
    if token.dep == "conj" and token.head == marker.i and not duty_modal(tokens, token) and predicate is not None and token.i > predicate.i:
        comma = any(item.text in {",", ";"} and predicate.i < item.i < token.i for item in tokens)
        if not comma and any(item.dep == "cc" and predicate.i < item.i < token.i for item in tokens):
            return False
    if token.dep == "advcl" and not duty_modal(tokens, token) and predicate is not None and token.head in (predicate.i, marker.i):
        return False
    if coordinated_with(tokens, predicate, token):
        leading = earlier_matrix(tokens, marker) is None
        if leading and not any(item.dep == "cc" and predicate.i < item.i < token.i for item in tokens):
            return True
        return False
    if embedded_clause(tokens, predicate, token):
        if token.dep == "ccomp" and duty_modal(tokens, token) and earlier_matrix(tokens, marker) is None:
            return True
        if token.dep == "ccomp" and duty_modal(tokens, token):
            introduced = any(item.lemma == "that" and predicate is not None and predicate.i < item.i < token.i for item in tokens)
            if not introduced:
                return True
        return False
    if passive_completion(tokens, predicate, token):
        return False
    # The passive participle of the condition's own auxiliary stays in the condition.
    if predicate is not None and predicate.pos == "AUX" and (token.head == predicate.i or predicate.head == token.i):
        subject = next((k for k in kids(tokens, token.i) if k.dep in ("nsubj", "nsubjpass")), None)
        own = next((k for k in kids(tokens, predicate.i) if k.dep in ("nsubj", "nsubjpass")), None)
        if subject is None or (own is not None and subject.i == own.i) or predicate.dep in ("aux", "auxpass"):
            return False
    return True


def clause_start(tokens, predicate):
    """The first token of the clause whose predicate is this token."""
    start = predicate.i
    for token in tokens:
        if token.i >= predicate.i:
            break
        if token.head == predicate.i and token.dep in ("nsubj", "nsubjpass", "expl", "aux", "auxpass", "neg", "det"):
            start = min(start, min(item.i for item in subtree(tokens, token.i)))
    for token in tokens:
        if token.i >= start:
            break
        if token.dep == "cc" and token.head == predicate.i:
            start = min(start, token.i)
    return start


RELATIVE_WORDS = {"which", "who", "whom", "whose"}


def passive_completion(tokens, predicate, token):
    """The passive predicate of a leading condition after a relative inside its subject."""
    if predicate is None or token.i <= predicate.i:
        return False
    if token.pos not in ("VERB", "AUX") or duty_modal(tokens, token):
        return False
    passive = any(k.dep == "auxpass" and k.i < token.i for k in kids(tokens, token.i))
    if not passive:
        return False
    # The relative verb of the subject was chosen as the condition's predicate.
    relative = any(item.lemma in RELATIVE_WORDS or (item.lemma == "that" and item.dep in ("mark", "nsubj", "dobj")) for item in tokens if item.i < predicate.i and item.i > 0)
    if not relative:
        return False
    between = [item for item in tokens if predicate.i < item.i < token.i and item.pos not in ("PUNCT", "SPACE")]
    return all(item.dep in ("aux", "auxpass", "neg", "advmod") for item in between)


def later_matrix_clause(tokens, marker, predicate):
    """A later matrix clause after a relative or complement inside a leading condition.
    The parser may tag its predicate as an object or as a noun."""
    if predicate is None or earlier_matrix(tokens, marker) is not None:
        return None
    relative_at = None
    for item in tokens:
        if item.i <= marker.i:
            continue
        if item.text == "." or is_closer(tokens, item):
            break
        if item.lemma in RELATIVE_WORDS:
            relative_at = item.i
            break
    if relative_at is None:
        return None
    # The embedded clause needs its own predicate before a later matrix can begin.
    embedded_pred = None
    for item in tokens:
        if item.i <= relative_at:
            continue
        if item.text == "." or is_closer(tokens, item):
            return None
        if item.dep in ("aux", "auxpass"):
            continue
        inflected = item.pos == "NOUN" and item.text.lower() != item.lemma and item.text.lower().endswith("s")
        if item.pos in ("VERB", "AUX") or (item.pos in ("NOUN", "ADJ") and finite_form(item)) or inflected:
            embedded_pred = item
            break
    if embedded_pred is None:
        return None
    start = max(embedded_pred.i, predicate.i)
    for item in tokens:
        if item.i <= start:
            continue
        if item.text == "." or is_closer(tokens, item):
            return None
        if item.dep in ("aux", "auxpass") or item.pos in ("PUNCT", "SPACE"):
            continue
        inflected = item.pos == "NOUN" and item.text.lower() != item.lemma and item.text.lower().endswith("s")
        finite = (item.pos in ("VERB", "AUX") and finite_form(item)) or (item.pos == "NOUN" and (finite_form(item) or inflected))
        if not finite or duty_modal(tokens, item):
            continue
        before = tokens[item.i - 1]
        if before.pos not in ("NOUN", "PROPN", "PRON") or before.lemma in RELATIVE_WORDS:
            continue
        determiner = tokens[before.i - 1] if before.i > 0 else None
        if before.pos != "PRON" and (determiner is None or determiner.pos != "DET"):
            continue
        if before.i <= start:
            continue
        # A passive completion of the condition itself is not the later matrix.
        if passive_completion(tokens, predicate, item):
            continue
        if any(k.dep == "auxpass" for k in kids(tokens, item.i)):
            continue
        return item
    return None


def provided_span(tokens, marker):
    ids = set()
    leading = earlier_matrix(tokens, marker) is None
    predicate = clause_after_provided(tokens, marker)
    opened = False
    stop = len(tokens)
    matrix = later_matrix_clause(tokens, marker, predicate) if leading else None
    if matrix is not None:
        subject = tokens[matrix.i - 1]
        begin = subject.i
        if begin > 0 and tokens[begin - 1].pos == "DET":
            begin -= 1
        stop = begin
    for token in tokens:
        if token.i <= marker.i:
            continue
        if token.text == ".":
            stop = token.i
            break
        if predicate is not None and token.i > predicate.i:
            opened = True
        subordinate = token.dep in ("mark", "advmod") and 0 <= token.head < len(tokens) and tokens[token.head].dep == "advcl"
        if opened and (kind_of(token.lemma) or subordinate) and token.dep in ("mark", "prep", "advmod") and token.text.lower() != "provided":
            clause = tokens[token.head] if 0 <= token.head < len(tokens) else None
            if clause is not None and clause.i > token.i and clause.pos in ("VERB", "AUX") and not duty_modal(tokens, clause) and predicate is not None:
                host = clause.head
                if host == predicate.i or host == marker.i or (0 <= host < len(tokens) and tokens[host].head == predicate.i):
                    continue
            stop = token.i
            break
        if later_duty(tokens, marker, token, predicate) and predicate is not None and token.i > predicate.i:
            stop = min(stop, clause_start(tokens, token))
            break
        if token.i >= stop:
            break
        if leading and opened and token.head == token.i and token.pos in ("VERB", "AUX"):
            if passive_completion(tokens, predicate, token):
                ids.add(token.i)
                continue
            if predicate is not None and predicate.pos == "AUX" and predicate.head == token.i and not duty_modal(tokens, token):
                ids.add(token.i)
                continue
            if predicate is not None and not duty_modal(tokens, token) and predicate.dep in ("relcl", "acl", "aux", "auxpass"):
                ids.add(token.i)
                continue
            stop = min(stop, clause_start(tokens, token))
            break
        if opened and token.i == marker.head and token.pos in ("VERB", "AUX") and token.i != predicate.i:
            stop = min(stop, clause_start(tokens, token))
            break
        if opened and token.text in {";", ":"} or (leading and opened and is_closer(tokens, token)):
            if leading and token.text in {"-", "—", "–", "--"}:
                paired = next((item for item in tokens if item.i > token.i and item.text == token.text), None)
                if paired is not None:
                    continue
            rest = [item for item in tokens if item.i > token.i and item.pos in ("VERB", "AUX") and item.text.lower() != "provided"]
            if rest:
                stop = token.i
                break
        if token.pos == "PUNCT" or token.dep == "punct":
            continue
        ids.add(token.i)
    return {i for i in ids if i < stop}


def provided_condition(tokens, marker):
    predicate = clause_after_provided(tokens, marker)
    if predicate is None:
        return None
    # The first predicate of the condition is the earliest one after "provided".
    if predicate.dep == "conj":
        earlier_pred = next((token for token in tokens if marker.i < token.i < predicate.i and token.i != predicate.i and (token.pos in ("VERB", "AUX") or (token.pos == "NOUN" and token.head == marker.i and any(item.dep == "cc" and token.i < item.i < predicate.i for item in tokens)))), None)
        if earlier_pred is not None and earlier_pred.dep not in ("aux", "auxpass"):
            # Keep a subject noun from being taken as that predicate.
            nxt = tokens[earlier_pred.i + 1] if earlier_pred.i + 1 < len(tokens) else None
            if earlier_pred.pos in ("VERB", "AUX") or (nxt is not None and nxt.dep == "cc"):
                predicate = earlier_pred
    ids = provided_span(tokens, marker)
    if predicate.i not in ids:
        ids.add(predicate.i)
    nodes = [predicate]
    seen = {predicate.i}
    if predicate.dep == "conj" and 0 <= predicate.head < len(tokens):
        head = tokens[predicate.head]
        if head.i > marker.i and head.i not in seen:
            seen.add(head.i)
            nodes.insert(0, head)
    for token in tokens:
        if token.i in ids and token.dep == "conj" and token.i not in seen:
            seen.add(token.i)
            nodes.append(token)
    # A coordinated predicate inside a leading provided-clause is its own part
    # even when the parser hangs it from "provided".
    for token in tokens:
        if token.i in ids and token.i not in seen and token.i > predicate.i and token.head == marker.i and token.pos in ("VERB", "AUX", "NOUN"):
            if any(item.dep == "cc" and predicate.i < item.i < token.i for item in tokens):
                seen.add(token.i)
                nodes.append(token)
    sibling = {node.i for node in nodes}
    owned = set()
    for node in nodes:
        if node.i == predicate.i:
            continue
        owned.update(token.i for token in tokens if token.i in part_ids(tokens, node, sibling))
    parts = []
    for node in nodes:
        lemmas = []
        texts = []
        for token in tokens:
            if token.i not in ids or token.dep in ("mark", "punct", "cc"):
                continue
            in_part = token.i in part_ids(tokens, node, sibling)
            if node.i == predicate.i and token.i not in owned:
                in_part = True
            if not in_part:
                continue
            lemmas.append(token.lemma)
            texts.append(token.text)
        pronoun = node.pos == "PRON" or (node.dep == "conj" and 0 <= node.head < len(tokens) and tokens[node.head].pos == "PRON")
        if content_lemmas(lemmas) and not opinion_only(lemmas):
            parts.append((lemmas, " ".join(texts), node.pos))
        elif pronoun and lemmas:
            parts.append((lemmas, " ".join(texts), "PRON"))
    if not parts:
        return None
    return {"kind": "condition", "parts": parts, "carry": "attached", "exclusive": False, "at": marker.i, "object": object_only(tokens, marker)}


def earlier_matrix(tokens, marker):
    """The verb before a root "provided", including one tagged AUX, that has its own subject."""
    found = None
    for token in tokens:
        if token.i >= marker.i:
            break
        if token.pos not in ("VERB", "AUX"):
            continue
        if token.dep in ("aux", "auxpass") and 0 <= token.head < len(tokens) and tokens[token.head].text.lower() != "provided":
            continue
        if any(child.dep in ("nsubj", "nsubjpass") for child in kids(tokens, token.i)):
            found = token
    return found


def following_duty(tokens, marker, span):
    """The duty after a leading provided-clause."""
    end = max(span) if span else marker.i
    predicate = clause_after_provided(tokens, marker)
    matrix = later_matrix_clause(tokens, marker, predicate)
    if matrix is not None and matrix.i > end:
        return matrix
    for token in tokens:
        if token.i <= end or token.pos not in ("VERB", "AUX"):
            continue
        if token.text.lower() == "provided":
            continue
        if token.dep in ("aux", "auxpass") and 0 <= token.head < len(tokens) and tokens[token.head].pos in ("VERB", "AUX") and tokens[token.head].text.lower() != "provided":
            continue
        return token
    return None


def following_qualifiers(tokens, marker, span):
    """A condition or exception marker after the provided-clause is its own qualifier."""
    out = []
    end = max(span) if span else marker.i
    for token in tokens:
        if token.i <= end:
            continue
        if token.text == ".":
            break
        kind = kind_of(token.lemma)
        if not kind or token.dep not in ("mark", "prep", "advmod") or token.text.lower() == "provided":
            continue
        head = token if token.dep == "prep" else (tokens[token.head] if 0 <= token.head < len(tokens) else token)
        add_qual(out, tokens, head, kind)
    return out


def colon_closed_finite(tokens, marker):
    """A colon immediately after a finite "provided" closes that "provided".
    The word before it may be its subject, or an adjunct or expletive of it."""
    after = next((token for token in tokens if token.i > marker.i), None)
    if after is None or after.text != ":":
        return False
    subject = next((k for k in kids(tokens, marker.i) if k.dep in ("nsubj", "nsubjpass") and k.i < marker.i), None)
    if subject is not None:
        return True
    before = [token for token in tokens if token.i < marker.i and token.pos not in ("PUNCT", "SPACE")]
    if not before:
        return False
    if any(token.pos in ("VERB", "AUX") for token in before):
        return False
    return any(token.head == marker.i and token.dep in ("npadvmod", "advmod", "expl", "prep", "csubj", "nsubj", "nsubjpass") for token in before)


def bare_object_host(tokens, marker):
    """A bare single object after "provided" does not make "provided" the predicate
    of an earlier duty that the parser hung from it."""
    if not object_only(tokens, marker):
        return None
    obj = next((k for k in kids(tokens, marker.i) if k.i > marker.i and k.dep in ("dobj", "pobj")), None)
    if obj is None:
        return None
    if any(k.dep in ("det", "conj") for k in kids(tokens, obj.i)):
        return None
    if any(k.dep in ("nsubj", "nsubjpass", "expl") and k.i < marker.i for k in kids(tokens, marker.i)):
        return None
    host = earlier_matrix(tokens, marker)
    if host is None or not duty_modal(tokens, host):
        return None
    seen = set()
    cursor = host.i
    while 0 <= cursor < len(tokens) and cursor not in seen:
        seen.add(cursor)
        if cursor == marker.i:
            return host
        if tokens[cursor].head == cursor:
            break
        cursor = tokens[cursor].head
    return None


def attach_provided(tokens, preds):
    for marker in tokens:
        if marker.text.lower() != "provided":
            continue
        if colon_closed_finite(tokens, marker):
            continue
        qualifier = provided_condition(tokens, marker)
        if not qualifier:
            continue
        span = provided_span(tokens, marker)
        hosts = []
        seen = set()
        cursor = marker.head
        while 0 <= cursor < len(tokens) and cursor not in seen and cursor != marker.i:
            seen.add(cursor)
            if any(pred["verb"].i == cursor for pred in preds):
                hosts.append(cursor)
                break
            cursor = tokens[cursor].head
        hosts = [h for h in hosts if h not in span]
        earlier = earlier_matrix(tokens, marker)
        if earlier is not None and hosts:
            end = max(span) if span else marker.i
            separated = any(token.text in {";", ":"} and end <= token.i < hosts[0] for token in tokens)
            if separated and hosts[0] > marker.i:
                hosts = [earlier.i]
        if not hosts:
            earlier = earlier_matrix(tokens, marker)
            if earlier is not None and any(pred["verb"].i == earlier.i for pred in preds):
                hosts = [earlier.i]
            else:
                later = following_duty(tokens, marker, span)
                if later is not None:
                    hosts = [pred["verb"].i for pred in preds if pred["verb"].i == later.i]
        if not hosts and marker.dep in ("ROOT", "conj"):
            hosts = [pred["verb"].i for pred in preds if pred["verb"].i < marker.i and pred["verb"].lemma != "provide"]
        extras = following_qualifiers(tokens, marker, span)
        for pred in preds:
            if pred["verb"].i not in hosts:
                continue
            if not any(item["kind"] == "condition" and item["parts"] == qualifier["parts"] for item in pred["quals"]):
                pred["quals"].append(qualifier)
            for extra in extras:
                if not any(item["kind"] == extra["kind"] and item["parts"] == extra["parts"] for item in pred["quals"]):
                    pred["quals"].append(extra)


def analyse(text):
    tokens = parse(text)
    root, mark = root_mark(tokens)
    forced = []
    inherited = None
    if root and mark and kind_of(mark.lemma) == "condition":
        forced = matrix_verbs(tokens, root)
        if forced:
            inherited = condition_from_root(tokens, root, forced)
    verbs = list(forced or main_verbs(tokens))
    chosen = {verb.i for verb in verbs}
    stray = []
    for token in tokens:
        if token.i in chosen or token.pos != "VERB":
            continue
        if any(child.dep == "aux" and child.lemma in {"must", "shall", "should"} for child in kids(tokens, token.i)):
            stray.append(token)
            verbs.append(token)
            chosen.add(token.i)
    if inherited is None and root and mark and kind_of(mark.lemma) == "condition" and stray:
        inherited = condition_from_root(tokens, root, stray)
    for token in tokens:
        if token.text.lower() == "provided":
            host = bare_object_host(tokens, token)
            if host is not None:
                verbs = [verb for verb in verbs if verb.i != token.i]
                chosen = {verb.i for verb in verbs}
                if host.i not in chosen:
                    verbs.append(host)
                    chosen.add(host.i)
                continue
        if token.text.lower() == "provided" and colon_closed_finite(tokens, token):
            later = next((item for item in tokens if item.i > token.i and item.pos in ("VERB", "AUX") and item.dep not in ("aux", "auxpass")), None)
            verbs = [verb for verb in verbs if verb.i != token.i]
            chosen = {verb.i for verb in verbs}
            if later is not None and later.i not in chosen:
                verbs.append(later)
                chosen.add(later.i)
            continue
        if token.text.lower() != "provided" or not clause_after_provided(tokens, token):
            continue
        host = earlier_matrix(tokens, token)
        if host and host.i not in chosen:
            verbs.append(host)
            chosen.add(host.i)
        span = provided_span(tokens, token)
        # Only the conditional "provided" and the predicates inside its own clause are not duties.
        verbs = [verb for verb in verbs if verb.i != token.i and verb.i not in span]
        chosen = {verb.i for verb in verbs}
        later = following_duty(tokens, token, span)
        matrix = later_matrix_clause(tokens, token, clause_after_provided(tokens, token)) if host is None else None
        if matrix is not None and later is not None and later.i == matrix.i:
            verbs = [verb for verb in verbs if verb.i == matrix.i or verb.i not in span and verb.i != token.i]
            chosen = {verb.i for verb in verbs}
        if host is None and later is not None and later.i not in chosen:
            verbs.append(later)
            chosen.add(later.i)
        for item in tokens:
            if item.i > token.i and later_duty(tokens, token, item) and item.i not in span and item.i not in chosen:
                verbs.append(item)
                chosen.add(item.i)
    preds = []
    for verb in verbs:
        qids = qual_ids(tokens, verb)
        quals = qualifiers_of(tokens, verb)
        if inherited and not any(qualifier.get("parts") == inherited["parts"] for qualifier in quals):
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
    attach_provided(tokens, preds)
    attach_if_object(tokens, preds)
    carry_from_provided(tokens, preds)
    attach_exception_clauses(tokens, preds)
    separate_later_qualifiers(tokens, preds)
    require_embedded(tokens, preds)
    require_if_embedded(tokens, preds)
    keep_coordinated_alternatives(tokens, preds)
    return preds


def require_embedded(tokens, preds):
    """A relative, complement or subordinate clause inside a condition is its own required part."""
    for pred in preds:
        for qualifier in pred["quals"]:
            if qualifier.get("kind") != "condition" or qualifier.get("object"):
                continue
            start = qualifier.get("at")
            if not isinstance(start, int):
                continue
            present = {word.lower() for part in qualifier["parts"] for word in part[1].split()}
            end = len(tokens)
            opener_mark = tokens[start] if 0 <= start < len(tokens) else None
            if opener_mark is not None and opener_mark.text.lower() == "provided":
                matrix = later_matrix_clause(tokens, opener_mark, clause_after_provided(tokens, opener_mark))
                if matrix is not None:
                    begin = matrix.i - 1
                    if begin > 0 and tokens[begin - 1].pos == "DET":
                        begin -= 1
                    end = begin
            for token in tokens:
                if token.i <= start:
                    continue
                if token.text == ".":
                    end = min(end, token.i)
                    break
                if token.pos in ("VERB", "AUX") and duty_modal(tokens, token) and own_subject(tokens, token) and token.i != pred["verb"].i:
                    end = clause_start(tokens, token)
                    break
            for token in tokens:
                if not (start < token.i < end):
                    continue
                if token.pos not in ("VERB", "AUX") or token.dep in ("aux", "auxpass"):
                    continue
                embedded = token.dep in ("relcl", "acl", "ccomp", "xcomp")
                if token.dep == "advcl" and any(item.dep in ("mark", "advmod") and item.pos == "SCONJ" for item in kids(tokens, token.i)):
                    embedded = True
                if not embedded or duty_modal(tokens, token):
                    continue
                # The qualifier's own predicate is not an embedded clause.
                if token.i == start:
                    continue
                # The predicate that opens this qualifier is not embedded in it.
                opener = next((item for item in tokens if start < item.i < end and item.pos in ("VERB", "AUX") and item.dep not in ("aux", "auxpass", "relcl", "acl")), None)
                if opener is not None and opener.i == token.i:
                    continue
                ids = set()
                for item in subtree(tokens, token.i):
                    if item.i >= end:
                        continue
                    if item.pos in ("VERB", "AUX") and duty_modal(tokens, item) and own_subject(tokens, item):
                        continue
                    ids.add(item.i)
                cut = [item.i for item in subtree(tokens, token.i) if item.pos in ("VERB", "AUX") and duty_modal(tokens, item) and own_subject(tokens, item)]
                if cut:
                    boundary = min(clause_start(tokens, tokens[i]) for i in cut)
                    ids = {i for i in ids if i < boundary}
                lemmas = []
                texts = []
                for item in tokens:
                    if item.i in ids and item.dep not in ("mark", "punct", "cc"):
                        lemmas.append(item.lemma)
                        texts.append(item.text)
                content = content_lemmas(lemmas)
                if not content:
                    continue
                if not all(item.lower() in present for item in texts if item.isalpha() and len(item) > 3):
                    # Only a clause already inside this qualifier is required.
                    if token.text.lower() not in present:
                        continue
                qualifier["parts"].append((lemmas, " ".join(texts), "EMBED"))
            if opener_mark is None or opener_mark.text.lower() != "provided":
                continue
            # A relative whose verb the parser did not tag as a relative clause.
            for token in tokens:
                if not (start < token.i < end) or token.lemma not in RELATIVE_WORDS:
                    continue
                inner = next((item for item in tokens if token.i < item.i < end and item.dep not in ("aux", "auxpass") and item.pos in ("VERB", "AUX")), None)
                if inner is None or duty_modal(tokens, inner) or inner.dep in ("relcl", "acl", "ccomp", "xcomp"):
                    continue
                stop = inner.i
                for item in subtree(tokens, inner.i):
                    if item.i < end and item.i > stop and item.dep not in ("auxpass",):
                        stop = item.i
                # Stop before the condition's own passive predicate.
                for item in tokens:
                    if inner.i < item.i <= stop and item.dep == "auxpass":
                        stop = item.i - 1
                        break
                lemmas = []
                texts = []
                for item in tokens:
                    if token.i <= item.i <= stop and item.dep not in ("mark", "punct", "cc") and item.pos not in ("SPACE", "PUNCT"):
                        lemmas.append(item.lemma)
                        texts.append(item.text)
                if not content_lemmas(lemmas) or opinion_only(lemmas):
                    continue
                if not all(item.lower() in present for item in texts if item.isalpha() and len(item) > 3):
                    continue
                part = (lemmas, " ".join(texts), "EMBED")
                if any(len(item) > 2 and item[2] == "EMBED" and item[1] == part[1] for item in qualifier["parts"]):
                    continue
                qualifier["parts"].append(part)


def later_clause_start(tokens, predicate, ids):
    """The start of a later clause after this condition's predicate that has its own subject."""
    for token in tokens:
        if token.i <= predicate.i or token.i not in ids:
            continue
        if token.pos in ("VERB", "AUX") and own_subject(tokens, token) and token.dep not in ("aux", "auxpass"):
            if duty_modal(tokens, token):
                return clause_start(tokens, token)
            # A later finite clause that is not embedded in the condition.
            if token.dep in ("conj", "parataxis") and not any(item.dep == "cc" and item.head == token.i for item in kids(tokens, token.i)):
                return clause_start(tokens, token)
    return None


def if_condition_region(tokens, marker):
    """The predicate and the token span of the clause that "if" introduces."""
    head = tokens[marker.head] if 0 <= marker.head < len(tokens) and marker.head != marker.i else None
    predicate = None
    if head is not None and head.i > marker.i and head.pos in ("VERB", "AUX"):
        predicate = head
    if predicate is None:
        # "if" parsed as a preposition: the clause's predicate is the finite verb after its object.
        for token in tokens:
            if token.i <= marker.i:
                continue
            if token.text == "." or is_closer(tokens, token):
                break
            if token.pos in ("VERB", "AUX") and token.dep not in ("aux", "auxpass"):
                predicate = token
                rel = any(item.lemma in RELATIVE_WORDS or item.lemma == "that" for item in tokens if marker.i < item.i < token.i)
                if rel and token.dep in ("relcl", "acl"):
                    later = next((item for item in tokens if item.i > token.i and item.pos in ("VERB", "AUX") and item.dep not in ("aux", "auxpass") and not duty_modal(tokens, item)), None)
                    if later is not None and later.i - token.i <= 3:
                        continue
                break
    if predicate is None:
        return None, set()
    ids = {token.i for token in subtree(tokens, predicate.i)}
    for token in tokens:
        if marker.i < token.i <= predicate.i:
            ids.add(token.i)
    end = len(tokens)
    for token in tokens:
        if token.i > marker.i and (token.text == "." or token.text in {",", ";", ":", "—", "–"}):
            end = token.i
            break
    # An exception marker ends this condition.
    for token in tokens:
        if marker.i < token.i < end and token.lemma in EXC_MARK:
            end = token.i
            break
    ids = {i for i in ids if marker.i < i < end}
    later = later_clause_start(tokens, predicate, ids)
    if later is not None:
        ids = {i for i in ids if i < later}
    return predicate, ids


def finite_clause_verb(token):
    if token.dep in ("aux", "auxpass"):
        return False
    if token.pos in ("VERB", "AUX"):
        return not nonfinite(token)
    return token.pos in ("NOUN", "ADJ") and finite_form(token)


def embedded_in_if(tokens, marker, predicate, ids):
    """Relative, complement and subordinate clauses inside an "if" condition."""
    found = []
    region = [token for token in tokens if token.i in ids]
    for token in region:
        relative = token.lemma in RELATIVE_WORDS
        complement = token.lemma == "that" and token.dep in ("mark", "nsubj", "dobj", "nsubjpass")
        if not (relative or complement):
            continue
        inner = None
        for item in region:
            if item.i <= token.i or item.dep in ("aux", "auxpass"):
                continue
            if item.pos in ("VERB", "AUX") or (item.pos in ("NOUN", "ADJ") and finite_form(item)):
                inner = item
                break
        if inner is None:
            continue
        if inner.i == predicate.i:
            inner = None
            for item in region:
                if token.i < item.i < predicate.i and item.pos in ("NOUN", "VERB", "ADJ") and item.dep != "det":
                    inner = item
            if inner is None:
                continue
        if duty_modal(tokens, inner):
            continue
        if nonfinite(inner):
            # A past participle that is the relative's verb inside an exception clause is still that clause.
            if not (marker.lemma in EXC_MARK and inner.i < predicate.i and inner.pos == "VERB" and "Tense=Past" in (getattr(inner, "morph", "") or "")):
                continue
        stop = inner.i
        for item in subtree(tokens, inner.i):
            if item.i in ids and item.i != predicate.i and item.i > stop:
                if item.i >= predicate.i and inner.i < predicate.i:
                    continue
                stop = max(stop, item.i)
        if inner.i < predicate.i:
            stop = min(stop, predicate.i - 1)
            while stop > inner.i and tokens[stop].dep in ("aux", "auxpass"):
                stop -= 1
        found.append((token.i, stop))
    for token in region:
        if token.i <= predicate.i or not finite_clause_verb(token):
            continue
        if duty_modal(tokens, token):
            continue
        subordinate = token.dep == "advcl" and any(item.dep in ("mark", "advmod", "prep") and item.pos in ("SCONJ", "ADP", "ADV") for item in kids(tokens, token.i))
        complement = token.dep == "ccomp" and own_subject(tokens, token)
        relative = token.dep == "relcl"
        if not (subordinate or complement or relative):
            continue
        members = [item.i for item in subtree(tokens, token.i) if item.i in ids]
        if not members:
            continue
        found.append((min(members), max(members)))
    for token in region:
        if token.i <= predicate.i or token.dep != "prep" or not kind_of(token.lemma):
            continue
        inner = next((item for item in region if item.i > token.i and finite_clause_verb(item)), None)
        if inner is None or duty_modal(tokens, inner):
            continue
        members = [item.i for item in subtree(tokens, token.i) if item.i in ids]
        if inner.i not in members:
            continue
        found.append((token.i, max(members)))
    unique = []
    for begin, stop in found:
        if stop < begin:
            continue
        if any(b == begin and e == stop for b, e in unique):
            continue
        unique.append((begin, stop))
    return unique


def content_after(tokens, index):
    for token in tokens:
        if token.i <= index or token.pos in ("PUNCT", "SPACE") or token.dep == "punct":
            continue
        return token
    return None


def content_before(tokens, index):
    for token in reversed(tokens):
        if token.i >= index or token.pos in ("PUNCT", "SPACE") or token.dep == "punct":
            continue
        return token
    return None


def predicate_like(token):
    if token.dep in ("aux", "auxpass"):
        return False
    if token.pos in ("VERB", "AUX"):
        return True
    return token.pos in ("NOUN", "ADJ") and finite_form(token)


def inflected_noun(token):
    return token.pos == "NOUN" and token.text.lower() != token.lemma and token.text.lower().endswith("s")


def clause_opener(token):
    """A subordinating word that opens the clause after except or save."""
    return token.lemma == "that" or (token.lemma in COND_MARK and token.text.lower() != "provided")


def is_coordinator(token):
    return token is not None and (token.dep == "cc" or token.pos == "CCONJ")


def marker_opens_clause(tokens, marker):
    """except, save or unless opens a clause of its own, without deciding a verbal use."""
    if marker.lemma not in EXC_MARK:
        return False
    if marker.text.lower() != marker.lemma and marker.lemma != "unless":
        return False
    if any(k.dep in ("aux", "auxpass") for k in kids(tokens, marker.i)):
        return False
    if any(k.dep in ("nsubj", "nsubjpass", "expl") and k.i < marker.i for k in kids(tokens, marker.i)):
        return False
    nxt = content_after(tokens, marker.i)
    if nxt is None:
        return False
    if marker.lemma == "unless":
        return True
    if clause_opener(nxt):
        return True
    if nxt.pos == "ADP" or nxt.dep == "prep":
        return False
    # A bare finite clause: a subject, then its own predicate, before any closer.
    subject = None
    for token in tokens:
        if token.i <= marker.i:
            continue
        if token.text == "." or is_closer(tokens, token):
            break
        if subject is None and token.pos in ("NOUN", "PROPN", "PRON") and not relative_introducer(tokens, token):
            subject = token
            continue
        if subject is not None and relative_introducer(tokens, token):
            return False
        if predicate_like(token):
            if subject is None or duty_modal(tokens, token):
                return False
            if token.dep in ("relcl", "acl"):
                return False
            return True
        if subject is not None and alternative_mistag(tokens, marker, subject, token, len(tokens)):
            return True
    return False


def opens_sentence(tokens, marker):
    """Nothing but punctuation stands before this marker."""
    for token in tokens:
        if token.i >= marker.i:
            break
        if token.pos in ("PUNCT", "SPACE") or token.dep == "punct":
            continue
        return False
    return True


def bare_exception_marker(tokens, marker):
    """except or save with no subordinating opener after it."""
    if marker.lemma not in EXC_MARK or marker.lemma == "unless":
        return False
    if marker.text.lower() != marker.lemma:
        return False
    nxt = content_after(tokens, marker.i)
    if nxt is None or clause_opener(nxt):
        return False
    if nxt.pos == "ADP" or nxt.dep == "prep":
        return False
    return True


def leading_bare_exception(tokens, marker):
    """A bare except or save that opens the sentence with a finite clause."""
    if not opens_sentence(tokens, marker) or not bare_exception_marker(tokens, marker):
        return False
    return exception_introduces_clause(tokens, marker)


def earlier_leading_bare(tokens, marker):
    """The sentence opens with a leading bare exception before this marker."""
    for token in tokens:
        if token.i >= marker.i:
            return None
        if token.pos in ("PUNCT", "SPACE") or token.dep == "punct":
            continue
        if bare_exception_marker(tokens, token) and marker_opens_clause(tokens, token) and not verbal_exception_word(tokens, token):
            return token
        return None
    return None


def singular_subject(token):
    morph = getattr(token, "morph", "") or ""
    if "Number=Plur" in morph:
        return False
    return token.pos in ("NOUN", "PROPN", "PRON")


def mistagged_finite(tokens, subject, token, end):
    """A third-person verb the parser tagged as a noun after a singular subject."""
    if subject is None or not singular_subject(subject):
        return False
    if not inflected_noun(token) or token.dep in ("compound", "amod"):
        return False
    if any(child.dep in ("det", "poss") and child.i > subject.i for child in kids(tokens, token.i)):
        return False
    for item in tokens:
        if item.i <= token.i or item.i >= end:
            continue
        if item.text == "." or is_closer(tokens, item) or is_coordinator(item):
            break
        if predicate_like(item) or duty_modal(tokens, item):
            return False
    return True


def alternative_mistag(tokens, marker, subject, token, end):
    """The predicate of a coordinated bare alternative of a leading bare exception."""
    if not bare_exception_marker(tokens, marker):
        return False
    before = content_before(tokens, marker.i)
    if not is_coordinator(before):
        return False
    if earlier_leading_bare(tokens, marker) is None:
        return False
    return mistagged_finite(tokens, subject, token, end)


def coordinated_clausal_exception(tokens, marker, coordinator):
    """An except or save after a coordinator opens another alternative of an earlier exception."""
    if not marker_opens_clause(tokens, marker):
        return False
    earlier = None
    for token in tokens:
        if token.i >= coordinator.i:
            break
        if token.text == ".":
            earlier = None
            continue
        if token.lemma in EXC_MARK and marker_opens_clause(tokens, token):
            earlier = token
    if earlier is None:
        return False
    # The coordinator still belongs to that earlier exception. A matrix duty between them ends it.
    seen_predicate = False
    for token in tokens:
        if token.i <= earlier.i or token.i >= coordinator.i:
            continue
        if duty_modal(tokens, token) and predicate_like(token):
            return False
        if not seen_predicate and token.lemma not in EXC_MARK and earlier_mistag(tokens, earlier, token):
            seen_predicate = True
            continue
        if predicate_like(token) and token.dep not in ("relcl", "acl"):
            if seen_predicate and own_subject(tokens, token) and token.dep in ("ROOT", "conj", "parataxis"):
                before = content_before(tokens, token.i)
                if before is not None and before.pos in ("NOUN", "PROPN", "PRON"):
                    return False
            seen_predicate = True
    return seen_predicate


def earlier_mistag(tokens, earlier, token):
    """The leading bare exception's own predicate was tagged as a noun."""
    if not opens_sentence(tokens, earlier) or not bare_exception_marker(tokens, earlier):
        return False
    subject = next((item for item in tokens if earlier.i < item.i < token.i and item.pos in ("NOUN", "PROPN", "PRON")), None)
    return mistagged_finite(tokens, subject, token, len(tokens))


def joins_alternative(tokens, coordinator):
    """The coordinator introduces a further exception clause."""
    if not is_coordinator(coordinator):
        return None
    alt = content_after(tokens, coordinator.i)
    if alt is None or alt.lemma not in EXC_MARK:
        return None
    if alt.lemma == "unless":
        return alt if marker_opens_clause(tokens, alt) else None
    return alt if coordinated_clausal_exception(tokens, alt, coordinator) else None


def coordination_comma(tokens, token):
    """A comma before a coordinator that joins a further exception clause."""
    if token.text != ",":
        return False
    coordinator = content_after(tokens, token.i)
    return joins_alternative(tokens, coordinator) is not None


def inside_coordinated_alternative(tokens, marker, predicate, token):
    """This later token belongs to an alternative joined to the exception at marker."""
    for item in tokens:
        if item.i <= predicate.i or item.i >= token.i:
            continue
        alt = joins_alternative(tokens, item)
        if alt is not None and alt.i < token.i:
            return True
    return False


def verbal_exception_word(tokens, marker):
    """except or save used as the verb of a duty is not an exception marker."""
    if marker.lemma not in EXC_MARK or marker.lemma == "unless":
        return False
    if marker.text.lower() != marker.lemma:
        return True
    if any(k.dep in ("aux", "auxpass") for k in kids(tokens, marker.i)):
        return True
    if any(k.dep in ("nsubj", "nsubjpass", "expl") and k.i < marker.i for k in kids(tokens, marker.i)):
        return True
    before = content_before(tokens, marker.i)
    if before is not None and before.lemma == "to":
        return True
    if before is not None and (before.dep == "cc" or before.pos == "CCONJ"):
        # A coordinated except or save that opens its own clause stays an exception marker.
        return not coordinated_clausal_exception(tokens, marker, before)
    if marker.lemma == "save" and (marker.dep == "ROOT" or marker.head == marker.i):
        earlier = any(token.i < marker.i and predicate_like(token) for token in tokens)
        nxt = content_after(tokens, marker.i)
        if not earlier and (nxt is None or not clause_opener(nxt)):
            return True
    return False


def later_duty_at(tokens, token, predicate):
    if token.pos not in ("VERB", "AUX") or token.dep in ("aux", "auxpass"):
        return False
    if predicate is not None and token.i <= predicate.i:
        return False
    if not duty_modal(tokens, token):
        return False
    return own_subject(tokens, token) or any(item.pos in ("NOUN", "PROPN", "PRON") and predicate is not None and predicate.i < item.i < token.i for item in tokens)


def relative_introducer(tokens, token):
    if token.lemma in RELATIVE_WORDS:
        return True
    if token.lemma == "that" and token.i > 0:
        before = content_before(tokens, token.i)
        return before is not None and before.pos in ("NOUN", "PROPN", "PRON")
    return False


def exception_scan(tokens, marker):
    """Read the clause after an exception marker.

    Returns the clause predicate, the token span, and whether the marker opens a clause.
    """
    start = marker.i
    nxt = content_after(tokens, marker.i)
    opener = nxt if nxt is not None and clause_opener(nxt) and marker.lemma != "unless" else None
    end = len(tokens)
    for token in tokens:
        if token.i <= marker.i:
            continue
        if token.text == "." or (is_closer(tokens, token) and not coordination_comma(tokens, token)):
            end = token.i
            break
    predicate = None
    subject = None
    relative = None
    relative_verb = None
    leading = not any(token.i < marker.i and predicate_like(token) for token in tokens)
    for token in tokens:
        if token.i <= start or token.i >= end:
            continue
        if opener is not None and token.i == opener.i:
            continue
        if predicate is not None and token.i > predicate.i:
            if inside_coordinated_alternative(tokens, marker, predicate, token) and not duty_modal(tokens, token):
                continue
            if later_duty_at(tokens, token, predicate):
                end = clause_start(tokens, token)
                if end <= predicate.i or not own_subject(tokens, token):
                    # The later duty begins after this exception's own predicate.
                    begin = token.i
                    for item in tokens:
                        if predicate.i < item.i < token.i and item.pos in ("DET", "NOUN", "PROPN", "PRON"):
                            begin = item.i
                            break
                    end = begin if end <= predicate.i else min(end, begin)
                break
            if leading and predicate_like(token) and token.dep not in ("relcl", "acl", "advcl", "ccomp", "xcomp"):
                before = content_before(tokens, token.i)
                if before is not None and before.i > predicate.i and before.pos in ("NOUN", "PROPN", "PRON") and own_subject(tokens, token):
                    end = clause_start(tokens, token)
                    break
            if separates_qualifier(tokens, token):
                end = token.i
                break
            continue
        if subject is None and token.pos in ("NOUN", "PROPN", "PRON") and not relative_introducer(tokens, token):
            subject = token
            continue
        if relative is None and relative_introducer(tokens, token) and (opener is None or token.i > opener.i):
            relative = token
            continue
        if relative is not None and relative_verb is None:
            if predicate_like(token):
                # A later predicate after this verb means this verb belongs to the relative.
                later = None
                for item in tokens:
                    if item.i <= token.i or item.i >= end:
                        continue
                    if predicate_like(item) or (inflected_noun(item) and item.i == token.i + 1):
                        later = item
                        break
                if later is not None and not later_duty_at(tokens, later, token):
                    relative_verb = token
                    continue
                if later is not None and later_duty_at(tokens, later, token) and token.dep in ("relcl", "acl"):
                    # The relative verb is the only verb before a later duty.
                    relative_verb = token
                    continue
                predicate = token
                continue
            if inflected_noun(token):
                inner_subject = any(item.pos in ("NOUN", "PROPN", "PRON") for item in tokens if relative.i < item.i < token.i)
                later = next((item for item in tokens if token.i < item.i < end and predicate_like(item)), None)
                if inner_subject and later is not None and not later_duty_at(tokens, later, token):
                    relative_verb = token
                    continue
            continue
        if predicate_like(token) or (relative_verb is not None and token.i == relative_verb.i + 1 and inflected_noun(token)):
            if subject is None and opener is None and marker.lemma != "unless":
                continue
            predicate = token
            continue
        if subject is not None and relative is None and alternative_mistag(tokens, marker, subject, token, end):
            predicate = token
            continue
    ids = {token.i for token in tokens if marker.i < token.i < end}
    return predicate, ids, opener


def bare_exception_clause(tokens, marker):
    """except or save followed by a bare finite clause, not by a noun phrase."""
    predicate, ids, opener = exception_scan(tokens, marker)
    if predicate is None or predicate.i not in ids:
        return False
    if duty_modal(tokens, predicate):
        return False
    subject = next((token for token in tokens if token.i in ids and token.pos in ("NOUN", "PROPN", "PRON")), None)
    if subject is None:
        return False
    between = [token for token in tokens if subject.i < token.i < predicate.i]
    relative = next((token for token in between if relative_introducer(tokens, token)), None)
    if relative is not None:
        earlier_verb = None
        for token in between:
            if token.i <= relative.i:
                continue
            if predicate_like(token):
                earlier_verb = token
                break
            if inflected_noun(token) and any(item.pos in ("NOUN", "PROPN", "PRON") for item in between if relative.i < item.i < token.i):
                earlier_verb = token
                break
        if earlier_verb is None:
            # The only predicate after the relative is the relative's own verb.
            return False
    if any(token.pos in ("NOUN", "PROPN", "PRON") and token.dep in ("nsubj", "nsubjpass") for token in between) and predicate.dep in ("relcl", "acl"):
        return False
    return True


def exception_introduces_clause(tokens, marker):
    if marker.lemma not in EXC_MARK:
        return False
    if verbal_exception_word(tokens, marker):
        return False
    nxt = content_after(tokens, marker.i)
    if nxt is None:
        return False
    if marker.lemma == "unless":
        predicate, ids, _opener = exception_scan(tokens, marker)
        return predicate is not None and predicate.i in ids
    if clause_opener(nxt):
        predicate, ids, _opener = exception_scan(tokens, marker)
        return predicate is not None and predicate.i in ids
    if nxt.pos == "ADP" or nxt.dep == "prep":
        return False
    return bare_exception_clause(tokens, marker)


def coordinated_alternative(tokens, token):
    """An alternative joined by a coordinator stays with the qualifier before it."""
    before = content_before(tokens, token.i)
    return before is not None and (before.dep == "cc" or before.pos == "CCONJ")


def separates_qualifier(tokens, token):
    """A later exception or condition marker that opens its own qualifier."""
    if coordinated_alternative(tokens, token):
        return False
    if token.lemma in EXC_MARK:
        return exception_introduces_clause(tokens, token)
    if token.lemma == "if":
        before = content_before(tokens, token.i)
        if before is not None and before.lemma in EXC_MARK:
            return False
        return True
    if token.text.lower() == "provided":
        clause = clause_after_provided(tokens, token)
        return clause is not None and not object_only(tokens, token)
    return False


def qualifier_opener(tokens, token):
    if token.lemma in EXC_MARK:
        return exception_introduces_clause(tokens, token)
    if token.lemma == "if" or token.text.lower() == "provided":
        return separates_qualifier(tokens, token)
    if token.lemma in COND_MARK and token.dep in ("mark", "advmod"):
        before = content_before(tokens, token.i)
        if before is not None and before.lemma in EXC_MARK:
            return False
        return True
    return False


def span_part(tokens, ids, head_pos):
    lemmas = []
    texts = []
    for token in tokens:
        if token.i in ids and token.dep not in ("mark", "punct", "cc") and token.pos not in ("SPACE", "PUNCT"):
            lemmas.append(token.lemma)
            texts.append(token.text)
    if not content_lemmas(lemmas) or opinion_only(lemmas):
        return None
    return (lemmas, " ".join(texts), head_pos)


def matrix_host(tokens, preds, marker):
    earlier = [pred for pred in preds if pred["verb"].i < marker.i and not (pred["verb"].lemma in EXC_MARK)]
    if earlier:
        duties = [pred for pred in earlier if pred["duty"] != "declarative"]
        return (duties or earlier)[-1]
    later = [pred for pred in preds if pred["verb"].i > marker.i]
    if later:
        duties = [pred for pred in later if pred["duty"] != "declarative"]
        return (duties or later)[0]
    return None


def attach_exception_clauses(tokens, preds):
    """An exception marker that introduces a clause is its own exception qualifier."""
    for marker in tokens:
        if marker.lemma not in EXC_MARK:
            continue
        if not exception_introduces_clause(tokens, marker):
            continue
        if marker.dep == "mark":
            head = tokens[marker.head] if 0 <= marker.head < len(tokens) and marker.head != marker.i else None
            scanned, scanned_ids, _o = exception_scan(tokens, marker)
            stored = any(q.get("kind") == "exception" and q.get("at") in (marker.i, getattr(head, "i", -1)) for pred in preds for q in pred["quals"])
            if stored and head is not None and scanned is not None and head.i == scanned.i:
                continue
        predicate, ids, _opener = exception_scan(tokens, marker)
        if predicate is None or not ids:
            continue
        # The clause's own predicate is not a separate duty.
        keep = []
        for pred in preds:
            if pred["verb"].i in ids and pred["duty"] == "declarative" and not duty_modal(tokens, pred["verb"]):
                continue
            if pred["verb"].i == marker.i:
                continue
            keep.append(pred)
        if keep:
            moved = [pred for pred in preds if pred not in keep]
            preds[:] = keep
        else:
            moved = []
        host = matrix_host(tokens, preds, marker)
        if host is None:
            continue
        existing = None
        for pred in preds:
            for qualifier in pred["quals"]:
                if qualifier.get("kind") == "exception" and qualifier.get("at") in (marker.i, predicate.i):
                    existing = qualifier
                    host = pred
                    break
            if existing is not None:
                break
        if existing is None:
            # A new exception is stored to hold an embedded clause, or a leading bare
            # except or save that opens a finite clause.
            if not embedded_in_if(tokens, marker, predicate, ids) and not leading_bare_exception(tokens, marker):
                continue
            part = span_part(tokens, ids, predicate.pos)
            if part is None:
                continue
            existing = {"kind": "exception", "parts": [part], "carry": "attached", "exclusive": False, "at": marker.i}
            host["quals"].append(existing)
        else:
            # The stored exception does not run into a later duty or a later qualifier.
            trimmed = []
            for part in existing["parts"]:
                trimmed.append(trim_part(part, tokens, ids, marker))
            existing["parts"] = [part for part in trimmed if part is not None] or existing["parts"]
        for pred in moved:
            for qualifier in pred["quals"]:
                at = qualifier.get("at")
                if isinstance(at, int) and at in ids:
                    continue
                if not any(item["kind"] == qualifier["kind"] and item["parts"] == qualifier["parts"] for item in host["quals"]):
                    host["quals"].append(qualifier)


def trim_part(part, tokens, ids, marker):
    """Drop words of this part that lie after the exception clause."""
    lemmas, text = list(part[0]), part[1]
    words = text.split()
    if len(words) != len(lemmas):
        return part
    boundary = None
    for token in tokens:
        if token.i > marker.i and token.i not in ids:
            boundary = token.i
            break
    if boundary is None:
        return part
    later = [token.text.lower() for token in tokens if token.i >= boundary and token.pos not in ("SPACE", "PUNCT") and token.dep not in ("punct", "cc")]
    later_body = [token.text.lower() for token in tokens if token.i > boundary and token.pos not in ("SPACE", "PUNCT") and token.dep not in ("mark", "punct", "cc")]
    lowered = [word.lower() for word in words]
    cut = None
    for index in range(len(lowered)):
        tail = lowered[index:]
        if not tail:
            continue
        for seq in (later, later_body):
            if seq and tail[0] == seq[0] and tail == seq[:len(tail)]:
                cut = index
                break
        if cut is not None:
            break
    if cut is None:
        return part
    kept_l, kept_t = lemmas[:cut], words[:cut]
    if not content_lemmas(kept_l):
        return None
    return (kept_l, " ".join(kept_t), part[2] if len(part) > 2 else "VERB")


def later_span(tokens, marker):
    if marker.lemma in EXC_MARK:
        predicate, ids, _opener = exception_scan(tokens, marker)
        return predicate, ids
    if marker.text.lower() == "provided":
        predicate = clause_after_provided(tokens, marker)
        if predicate is None:
            return None, set()
        ids = set(provided_span(tokens, marker))
        ids.add(predicate.i)
        return predicate, {i for i in ids if i > marker.i}
    predicate, ids = if_condition_region(tokens, marker)
    return predicate, ids


def separate_later_qualifiers(tokens, preds):
    """A later exception or condition stays separate from the qualifier before it."""
    openers = [token for token in tokens if qualifier_opener(tokens, token)]
    for index, marker in enumerate(openers):
        if index == 0 or not separates_qualifier(tokens, marker):
            continue
        earlier = openers[index - 1]
        if any(token.text == "." and earlier.i < token.i < marker.i for token in tokens):
            continue
        predicate, ids = later_span(tokens, marker)
        if predicate is None or not ids:
            continue
        kind = "exception" if marker.lemma in EXC_MARK else "condition"
        host = matrix_host(tokens, preds, earlier)
        if host is None:
            continue
        # Strip the later clause from the qualifier before it.
        for pred in preds:
            for qualifier in pred["quals"]:
                at = qualifier.get("at")
                if not isinstance(at, int) or at >= marker.i:
                    continue
                if qualifier.get("object"):
                    continue
                before_ids = {token.i for token in tokens if token.i < marker.i}
                anchor = tokens[at] if 0 <= at < len(tokens) else earlier
                start_marker = earlier if at >= earlier.i else anchor
                trimmed = [trim_part(part, tokens, before_ids, start_marker) for part in qualifier["parts"]]
                qualifier["parts"] = [part for part in trimmed if part is not None] or qualifier["parts"]
        present = False
        for qualifier in host["quals"]:
            at = qualifier.get("at")
            if qualifier.get("kind") == kind and isinstance(at, int) and (at == marker.i or at in ids):
                present = True
                break
        if present:
            continue
        carried = None
        for pred in preds:
            if pred is host:
                continue
            for qualifier in pred["quals"]:
                at = qualifier.get("at")
                if qualifier.get("kind") == kind and isinstance(at, int) and (at == marker.i or at in ids):
                    carried = qualifier
                    break
            if carried is not None:
                break
        if carried is None:
            part = span_part(tokens, ids, predicate.pos)
            if part is None:
                continue
            carried = {"kind": kind, "parts": [part], "carry": "attached", "exclusive": False, "at": marker.i}
        host["quals"].append({"kind": kind, "parts": list(carried["parts"]), "carry": "attached", "exclusive": carried.get("exclusive", False), "at": marker.i})

def alternative_body(tokens, marker, stop):
    """The words of one exception alternative, without its marker or opener."""
    nxt = content_after(tokens, marker.i)
    opener = nxt if nxt is not None and clause_opener(nxt) and marker.lemma != "unless" else None
    lemmas = []
    texts = []
    head_pos = "VERB"
    for token in tokens:
        if token.i <= marker.i or token.i >= stop:
            continue
        if opener is not None and token.i == opener.i:
            continue
        if token.dep in ("mark", "punct", "cc") or token.pos in ("SPACE", "PUNCT"):
            continue
        if token.lemma in EXC_MARK:
            continue
        lemmas.append(token.lemma)
        texts.append(token.text)
        if predicate_like(token) and head_pos == "VERB":
            head_pos = token.pos
    if not content_lemmas(lemmas):
        return None
    return (lemmas, " ".join(texts), head_pos)


def alternative_chain(tokens, marker):
    """The exception marker and each coordinated exception clause that follows it."""
    predicate, ids, _opener = exception_scan(tokens, marker)
    if predicate is None or not ids:
        return []
    chain = [marker]
    for token in tokens:
        if token.i <= predicate.i:
            continue
        if token.i not in ids:
            # A coordination comma is outside the scanned ids only when the scan stopped.
            if token.text == "," and coordination_comma(tokens, token):
                continue
            if not is_coordinator(token):
                break
        alt = joins_alternative(tokens, token)
        if alt is not None:
            chain.append(alt)
    return chain if len(chain) > 1 else []


def chain_stops(tokens, chain):
    """The end of each alternative in the chain, and the end of the whole chain."""
    last = chain[-1]
    predicate, ids, _opener = exception_scan(tokens, last)
    end = (max(ids) + 1) if ids else last.i + 1
    # Do not run into the later duty.
    if predicate is not None:
        for token in tokens:
            if token.i <= predicate.i or token.i >= end:
                continue
            if duty_modal(tokens, token) and predicate_like(token):
                begin = clause_start(tokens, token)
                if begin <= predicate.i:
                    begin = token.i
                    for item in tokens:
                        if predicate.i < item.i < token.i and item.pos in ("DET", "NOUN", "PROPN", "PRON"):
                            begin = item.i
                            break
                end = begin
                break
    stops = []
    for index, marker in enumerate(chain):
        if index + 1 < len(chain):
            nxt = chain[index + 1]
            coordinator = content_before(tokens, nxt.i)
            stops.append(coordinator.i if coordinator is not None else nxt.i)
        else:
            stops.append(end)
    return stops, end


def keep_coordinated_alternatives(tokens, preds):
    """A coordinated alternative stays with the exception before it."""
    used = set()
    for marker in tokens:
        if marker.i in used or marker.lemma not in EXC_MARK:
            continue
        before = content_before(tokens, marker.i)
        if is_coordinator(before) and joins_alternative(tokens, before) is not None:
            continue
        if not exception_introduces_clause(tokens, marker):
            continue
        chain = alternative_chain(tokens, marker)
        if not chain:
            continue
        for item in chain:
            used.add(item.i)
        stops, end = chain_stops(tokens, chain)
        region = {token.i for token in tokens if marker.i <= token.i < end}
        parts = []
        for item, stop in zip(chain, stops):
            part = alternative_body(tokens, item, stop)
            if part is not None:
                parts.append(part)
        if len(parts) < 2:
            continue
        holders = []
        for pred in preds:
            for qualifier in pred["quals"]:
                at = qualifier.get("at")
                if qualifier.get("kind") != "exception" or qualifier.get("object"):
                    continue
                if isinstance(at, int) and at in region:
                    holders.append((pred, qualifier))
        host = None
        for pred, _qualifier in holders:
            if pred["verb"].i not in region:
                host = pred
                break
        if host is None:
            host = matrix_host(tokens, preds, marker)
            if host is not None and host["verb"].i in region:
                later = [pred for pred in preds if pred["verb"].i >= end]
                duties = [pred for pred in later if pred["duty"] != "declarative"]
                host = (duties or later or [None])[0]
        if host is None:
            continue
        kept_parts = []
        exclusive = False
        for pred, qualifier in holders:
            exclusive = exclusive or bool(qualifier.get("exclusive"))
            for part in qualifier["parts"]:
                if len(part) > 2 and part[2] in ("EMBED", "IFEMBED"):
                    kept_parts.append(part)
            pred["quals"] = [item for item in pred["quals"] if item is not qualifier]
        host["quals"].append({
            "kind": "exception",
            "chain": True,
            "parts": parts + kept_parts,
            "carry": "attached",
            "exclusive": exclusive,
            "at": marker.i,
        })


def embedded_clause_kind(marker, tokens=None):
    """An "if" condition, or an exception marker that introduces a clause."""
    if marker.lemma == "if":
        return "condition"
    if marker.lemma in EXC_MARK and marker.dep == "mark":
        return "exception"
    if tokens is not None and marker.lemma in EXC_MARK and exception_introduces_clause(tokens, marker):
        return "exception"
    return None


def require_if_embedded(tokens, preds):
    """An embedded clause inside an "if" or "unless" condition is its own required part."""
    for marker in tokens:
        wanted = embedded_clause_kind(marker, tokens)
        if wanted is None:
            continue
        if marker.lemma in EXC_MARK and marker.dep != "mark":
            predicate, ids, _opener = exception_scan(tokens, marker)
        else:
            predicate, ids = if_condition_region(tokens, marker)
        if predicate is not None and ids:
            for token in tokens:
                if token.i > predicate.i and token.i in ids and separates_qualifier(tokens, token):
                    ids = {i for i in ids if i < token.i}
                    break
        if predicate is None or not ids:
            continue
        clauses = embedded_in_if(tokens, marker, predicate, ids)
        if not clauses:
            continue
        holders = []
        for pred in preds:
            for qualifier in pred["quals"]:
                if qualifier.get("kind") != wanted or qualifier.get("object"):
                    continue
                at = qualifier.get("at")
                if not isinstance(at, int):
                    continue
                if at == predicate.i or at == marker.i:
                    holders.append((pred, qualifier))
        if not holders:
            # An "if" clause the parser hung as a preposition is stored only when it holds an embedded clause.
            if marker.dep != "prep":
                continue
            covered = False
            for pred in preds:
                for qualifier in pred["quals"]:
                    present = {word.lower() for part in qualifier["parts"] for word in part[1].split()}
                    if predicate.text.lower() in present:
                        covered = True
            if covered:
                continue
            host = None
            seen = set()
            cursor = marker.head
            while 0 <= cursor < len(tokens) and cursor not in seen:
                seen.add(cursor)
                host = next((pred for pred in preds if pred["verb"].i == cursor and pred["verb"].i not in ids), None)
                if host is not None:
                    break
                if tokens[cursor].head == cursor:
                    break
                cursor = tokens[cursor].head
            if host is None:
                continue
            lemmas = []
            texts = []
            for token in tokens:
                if token.i in ids and token.dep not in ("mark", "punct", "cc") and token.pos != "SPACE":
                    lemmas.append(token.lemma)
                    texts.append(token.text)
            if not content_lemmas(lemmas) or opinion_only(lemmas):
                continue
            qualifier = {"kind": wanted, "parts": [(lemmas, " ".join(texts), predicate.pos)], "carry": "attached", "exclusive": False, "at": predicate.i}
            host["quals"].append(qualifier)
            holders.append((host, qualifier))
        for pred, qualifier in holders:
            for begin, stop in clauses:
                lemmas = []
                texts = []
                for token in tokens:
                    if begin <= token.i <= stop and token.i in ids and token.dep not in ("mark", "punct", "cc") and token.pos not in ("SPACE", "PUNCT"):
                        lemmas.append(token.lemma)
                        texts.append(token.text)
                content = content_lemmas(lemmas)
                if not content or opinion_only(lemmas):
                    continue
                part = (lemmas, " ".join(texts), "IFEMBED")
                if any(len(item) > 2 and item[2] in ("EMBED", "IFEMBED") and item[1] == part[1] for item in qualifier["parts"]):
                    continue
                qualifier["parts"].append(part)


def attach_if_object(tokens, preds):
    """An object phrase after "if" keeps the same object phrase as "provided"."""
    for marker in tokens:
        if marker.text.lower() != "if":
            continue
        obj = next((k for k in kids(tokens, marker.i) if k.i > marker.i and k.pos in ("PRON", "NOUN", "PROPN")), None)
        if obj is None:
            obj = next((k for k in tokens if k.i == marker.i + 1 and k.pos in ("PRON", "NOUN", "PROPN")), None)
        if obj is None:
            continue
        determined = any(k.dep == "det" for k in kids(tokens, obj.i))
        joined = any(k.dep == "conj" for k in kids(tokens, obj.i))
        if not determined and not joined:
            continue
        inside = {item.i for item in subtree(tokens, obj.i)}
        if any(token.i in inside and token.pos in ("VERB", "AUX") for token in tokens):
            continue
        if any(token.i > marker.i and token.pos in ("VERB", "AUX") and token.i not in inside and token.dep not in ("aux", "auxpass") for token in tokens):
            continue
        parts = parts_of(tokens, obj)
        if not parts:
            continue
        qualifier = {"kind": "condition", "parts": parts, "carry": "attached", "exclusive": False, "at": marker.i, "object": True}
        host = earlier_matrix(tokens, marker)
        for pred in preds:
            if host is not None and pred["verb"].i != host.i:
                continue
            if host is None and pred["verb"].i > marker.i:
                continue
            if not any(item["kind"] == "condition" for item in pred["quals"]):
                pred["quals"].append(qualifier)
            break


def carry_from_provided(tokens, preds):
    """A qualifier hanging from a finite or passive "provided" that is inside
    another predicate belongs to that predicate."""
    by_index = {pred["verb"].i: pred for pred in preds}
    for marker in tokens:
        if marker.text.lower() != "provided" or marker.i in by_index:
            continue
        if clause_after_provided(tokens, marker):
            continue
        hung = qualifiers_of(tokens, marker)
        if not hung:
            continue
        seen = set()
        cursor = marker.head
        host = None
        while 0 <= cursor < len(tokens) and cursor not in seen:
            seen.add(cursor)
            if cursor in by_index:
                host = by_index[cursor]
                break
            cursor = tokens[cursor].head
        if host is None:
            continue
        for qualifier in hung:
            if not any(item["kind"] == qualifier["kind"] and item["parts"] == qualifier["parts"] for item in host["quals"]):
                host["quals"].append(qualifier)


def carry_earlier_exception(preds):
    """An exception on an earlier coordinated verb also qualifies the later verb.

    An exception placed between the two verbs qualifies the earlier verb only.
    Copying it onto the later verb would accept a claim that moved a later source
    exception onto an earlier verb.
    """
    by_index = {pred["verb"].i: pred for pred in preds}
    for pred in preds:
        if pred["verb"].dep != "conj":
            continue
        earlier = by_index.get(pred["verb"].head)
        if not earlier:
            continue
        for qualifier in earlier["quals"]:
            if qualifier["kind"] != "exception":
                continue
            at = qualifier.get("at")
            if at is not None and earlier["verb"].i < at < pred["verb"].i:
                continue
            if any(item["kind"] == "exception" and item["parts"] == qualifier["parts"] for item in pred["quals"]):
                continue
            pred["quals"].append(qualifier)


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


def present_duty_relaxed(source, claim):
    """A present-tense statement of what an office does is not kept by a permission."""
    if source["duty"] != "declarative" or claim["duty"] != "permission":
        return False
    verb = source["verb"]
    if verb.pos != "VERB" or verb.lemma == "be" or claim["lemma"] != source["lemma"]:
        return False
    morph = getattr(verb, "morph", "") or ""
    if "Tense=Pres" not in morph or "VerbForm=Fin" not in morph:
        return False
    tokens = source["tokens"]
    if any(k.dep in ("aux", "auxpass", "neg") for k in kids(tokens, verb.i)):
        return False
    return own_subject(tokens, verb)


def broken(text):
    return bool(re.search(r"\b(?:if|unless|except|when|where|subject\s+to)\s*,\s*;", text, re.I))


def carry_attached(source_q, claim_pred):
    if broken(claim_pred["text"]):
        return False
    same = [qualifier for qualifier in claim_pred["quals"] if qualifier["kind"] == source_q["kind"]]
    if not same:
        return False
    # "only if" is not kept by a bare "if", and the marker has to be on the claim's own qualifier.
    if source_q.get("exclusive") and not any(qualifier.get("exclusive") for qualifier in same):
        return False
    have_lemmas = [word for qualifier in same for part in qualifier["parts"] for word in part[0]]
    have_text = " ".join(part[1] for qualifier in same for part in qualifier["parts"])
    # A conjunct is held from this qualifier, including the clause it opens.
    # A matrix word before that clause does not keep the conjunct.
    span = []
    starts = [qualifier.get("at") for qualifier in same if isinstance(qualifier.get("at"), int)]
    if starts:
        start = min(starts)
        claim_tokens = claim_pred["tokens"]
        limit = len(claim_tokens)
        for token in claim_tokens:
            if token.i <= start:
                continue
            if token.pos in ("VERB", "AUX") and own_subject(claim_tokens, token) and token.dep not in ("aux", "auxpass"):
                if duty_modal(claim_tokens, token) and not duty_modal(claim_tokens, claim_tokens[start] if 0 <= start < len(claim_tokens) else token):
                    limit = min(limit, clause_start(claim_tokens, token))
                    break
                if token.dep == "conj" and not duty_modal(claim_tokens, token):
                    continue
                if token.dep in ("relcl", "acl", "ccomp", "xcomp", "advcl") and not duty_modal(claim_tokens, token):
                    continue
                limit = min(limit, clause_start(claim_tokens, token))
                break
        for token in claim_pred["tokens"]:
            if token.i >= limit:
                break
            if token.text == "." and token.i > start:
                break
            if token.pos == "PUNCT":
                continue
            if token.i >= start or (token.head == start and token.dep == "mark"):
                span.append(token.lemma)
    have_content = set(content_lemmas(have_lemmas)) | set(content_lemmas(span))
    raw_have = {word.lower() for word in have_lemmas} | {word.lower() for word in span}

    def word_held(word):
        if word in have_content:
            return True
        return any(len(word) >= 5 and len(other) >= 5 and (other.startswith(word) or word.startswith(other)) for other in have_content)

    claim_object_heads = [qualifier["parts"][0][2] for qualifier in same if qualifier.get("object") and qualifier["parts"] and len(qualifier["parts"][0]) > 2]
    for index, part in enumerate(source_q["parts"]):
        lemmas, text = part[0], part[1]
        head_pos = part[2] if len(part) > 2 else "VERB"
        if source_q.get("object") and index == 0 and claim_object_heads and (head_pos == "PRON" or "PRON" in claim_object_heads):
            continue
        if head_pos == "EMBED":
            if any(not word_held(word) for word in content_lemmas(lemmas)):
                return False
            continue
        if head_pos == "IFEMBED":
            # A paraphrase may keep most of an embedded clause inside an "if" condition.
            required = content_lemmas(lemmas)
            kept = sum(1 for word in required if word_held(word))
            if required and kept * 2 < len(required):
                return False
            if not numbers(text) <= numbers(have_text):
                return False
            continue
        if head_pos == "PRON":
            if not all(word.lower() in raw_have for word in lemmas):
                return False
            continue
        # A non-finite joined part is kept only when its own words are kept.
        if len(source_q["parts"]) >= 2 and head_pos not in ("VERB", "AUX"):
            if any(not word_held(word) for word in content_lemmas(lemmas)):
                return False
            continue
        if not held(lemmas, have_lemmas, text, have_text):
            return False
        if source_q.get("chain"):
            # A word that belongs only to this alternative is not kept by a shared word.
            others = set()
            for other_index, other in enumerate(source_q["parts"]):
                if other_index != index:
                    others.update(content_lemmas(other[0]))
            for word in content_lemmas(lemmas):
                if word not in others and not word_held(word):
                    return False
    return True


def carry_any(source_q, claim_preds):
    have_lemmas = []
    have_text_parts = []
    for pred in claim_preds:
        have_lemmas.extend(pred["args"])
        for q in pred["quals"]:
            for part in q["parts"]:
                have_lemmas.extend(part[0])
                have_text_parts.append(part[1])
        have_text_parts.append(pred["text"])
    have_text = " ".join(have_text_parts)
    for part in source_q["parts"]:
        if not held(part[0], have_lemmas, part[1], have_text):
            return False
    return True


def predicate_words(pred):
    words = list(pred["args"])
    for qualifier in pred["quals"]:
        for part in qualifier["parts"]:
            words.extend(part[0])
    return set(content_lemmas(words))


def align_score(claim, source):
    if claim["lemma"] == source["lemma"]:
        base = 12
    else:
        base = 0
    shared = set(claim["args"]) & set(source["args"])
    # Overlap uses this predicate's own arguments and qualifiers, not the whole sentence.
    overlap = len(predicate_words(claim) & predicate_words(source))
    if base == 0 and len(shared) < 2 and overlap < 3:
        return 0
    return base + len(shared) + overlap + (4 if claim["duty"] == source["duty"] else 0)


def stated_condition_predicate(source, qualifier):
    """The predicate of a condition that the source states as its own clause."""
    tokens = source["tokens"]
    at = qualifier.get("at")
    if not isinstance(at, int) or not (0 <= at < len(tokens)):
        return None
    token = tokens[at]
    if predicate_like(token) and not (token.lemma in EXC_MARK and not verbal_exception_word(tokens, token)):
        return token
    for item in tokens:
        if item.i <= at:
            continue
        if item.text == "." or is_closer(tokens, item):
            break
        if predicate_like(item) and item.dep not in ("aux", "auxpass"):
            return item
    return None


def condition_subject(tokens, predicate):
    subject = next((k for k in kids(tokens, predicate.i) if k.dep in ("nsubj", "nsubjpass", "expl")), None)
    if subject is not None and not (subject.lemma in EXC_MARK and not verbal_exception_word(tokens, subject)):
        return subject
    return next((item for item in reversed(tokens) if item.i < predicate.i and item.pos in ("NOUN", "PROPN", "PRON")), None)


def presupposed_by_modifier(claim, source, qualifier):
    """A definite participial modifier repeats a condition the claim does not state."""
    predicate = stated_condition_predicate(source, qualifier)
    if predicate is None:
        return False
    subject = condition_subject(source["tokens"], predicate)
    tokens = claim["tokens"]
    for token in tokens:
        if token.dep not in ("amod", "acl") or token.lemma != predicate.lemma:
            continue
        morph = getattr(token, "morph", "") or ""
        if "VerbForm=Part" not in morph:
            continue
        if not (0 <= token.head < len(tokens)) or token.head == token.i:
            continue
        noun = tokens[token.head]
        if noun.pos not in ("NOUN", "PROPN"):
            continue
        if subject is not None and subject.pos in ("NOUN", "PROPN") and noun.lemma != subject.lemma:
            continue
        definite = any(k.dep == "det" and "Definite=Def" in (getattr(k, "morph", "") or "") for k in kids(tokens, noun.i))
        if definite:
            return True
    return False


def stated_exception(source, qualifier):
    """An exception the source states as its own clause."""
    if qualifier.get("kind") != "exception" or qualifier.get("object"):
        return False
    if qualifier.get("carry") != "attached":
        return False
    tokens = source["tokens"]
    at = qualifier.get("at")
    if not isinstance(at, int) or not (0 <= at < len(tokens)):
        return False
    predicate = stated_condition_predicate(source, qualifier)
    if predicate is None or duty_modal(tokens, predicate):
        return False
    marker = None
    for token in reversed(tokens):
        if token.i > predicate.i:
            continue
        if token.text == "." or is_closer(tokens, token):
            break
        if token.lemma in EXC_MARK and not verbal_exception_word(tokens, token):
            marker = token
            break
    if marker is None:
        return False
    return exception_introduces_clause(tokens, marker)


def source_order(source_preds, target):
    for index, preds in enumerate(source_preds):
        for position, source in enumerate(preds):
            if source is target:
                return (index, position)
    return None


def conditioned_twin(claim, best, best_score, source_preds):
    """A tied source duty whose stated condition or exception the claim only presupposes."""
    if best is None:
        return best
    if any(q.get("kind") == "condition" for q in best["quals"]):
        return best
    unconditional = not any(q.get("kind") == "exception" for q in best["quals"])
    best_at = source_order(source_preds, best)
    for preds in source_preds:
        for source in preds:
            if source is best or source["lemma"] != best["lemma"]:
                continue
            if align_score(claim, source) != best_score:
                continue
            later = best_at is not None and source_order(source_preds, source) > best_at
            for qualifier in source["quals"]:
                if qualifier.get("object"):
                    continue
                kind = qualifier.get("kind")
                if kind == "exception":
                    if not (unconditional and later and stated_exception(source, qualifier)):
                        continue
                elif kind != "condition":
                    continue
                if presupposed_by_modifier(claim, source, qualifier):
                    return source
    return best


def verbal_conjuncts(pred):
    """Genuine verbal except or save coordinated with this duty verb."""
    tokens = pred["tokens"]
    verb = pred["verb"]
    found = []
    if pred["duty"] == "declarative" and not duty_modal(tokens, verb):
        return found
    for token in tokens:
        if token.i <= verb.i or token.lemma not in EXC_MARK or token.lemma == "unless":
            continue
        if not verbal_exception_word(tokens, token):
            continue
        before = content_before(tokens, token.i)
        if not is_coordinator(before):
            continue
        # The coordinator joins this verb to the duty verb, with no other clause between.
        joined = token.head == verb.i or (token.dep == "conj" and tokens[token.head].i == verb.i)
        if not joined:
            between = [item for item in tokens if verb.i < item.i < token.i]
            if any(item.text == "." or is_closer(tokens, item) for item in between):
                continue
            if any(predicate_like(item) and own_subject(tokens, item) for item in between):
                continue
            joined = True
        if joined:
            found.append(token)
    return found


def verbal_conjunct_dropped(source, claim):
    """A coordinated verbal except or save of the source duty is missing from the claim."""
    needed = verbal_conjuncts(source)
    if not needed:
        return False
    tokens = claim["tokens"]
    for token in needed:
        kept = any(item.lemma == token.lemma and verbal_exception_word(tokens, item) for item in tokens)
        if not kept:
            return True
    return False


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
        carry_earlier_exception(preds)
        sent_preds.append(preds)
        source_preds.append(preds)
    # A preceding sentence that is only a condition qualifies the next sentence.
    for index, preds in enumerate(sent_preds):
        if index == 0 or not preds:
            continue
        previous = parse(sources[index - 1])
        root, mark = root_mark(previous)
        if not root or not mark or not kind_of(mark.lemma) or matrix_verbs(previous, root):
            continue
        qualifier = condition_from_root(previous, root, [])
        if not qualifier:
            qualifier = {"kind": "condition", "parts": [([token.lemma for token in previous], sources[index - 1])], "carry": "attached", "exclusive": False}
        # A bare following statement is its own sentence. The fragment qualifies a later duty.
        for pred in preds:
            if pred["duty"] == "declarative":
                continue
            if any(item["kind"] == "condition" for item in pred["quals"]):
                continue
            pred["quals"].append(qualifier)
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
        preds = analyse(sent)
        carry_earlier_exception(preds)
        claim_preds.extend(preds)
    def source_scope():
        duties = [pred["duty"] for preds in source_preds for pred in preds]
        quals = [qual for preds in source_preds for pred in preds for qual in pred["quals"]]
        return duties, quals

    if not claim_preds:
        duties, quals = source_scope()
        if any(duty in ("obligation", "prohibition", "future", "no_duty") for duty in duties):
            return "fidelity_duty", 0
        if quals:
            return "fidelity_condition", 0
        return None, 0
    codes = []
    aligned = False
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
        best = conditioned_twin(claim, best, best_score, source_preds)
        aligned = True
        if duty_dropped(best["duty"], claim["duty"]) or present_duty_relaxed(best, claim) or verbal_conjunct_dropped(best, claim):
            codes.append("fidelity_duty")
            continue
        for qual in best["quals"]:
            if qual["carry"] == "any":
                ok = carry_any(qual, claim_preds)
            else:
                ok = carry_attached(qual, claim)
            if not ok:
                codes.append("fidelity_condition" if qual["kind"] == "condition" else "fidelity_exception")
    if not aligned:
        duties, quals = source_scope()
        if any(duty in ("obligation", "prohibition", "future", "no_duty") for duty in duties) or quals:
            codes.append("fidelity_duty" if any(duty != "declarative" for duty in duties) else "fidelity_condition")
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
            result = {"ok": False, "claims": 0, "codes": ["fidelity_unparsed"]}
        sys.stdout.write(json.dumps(result, ensure_ascii=False))
        sys.stdout.write("\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
