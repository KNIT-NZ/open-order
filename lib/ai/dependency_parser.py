"""Token record for a question with no stored dependency tree.

Parser: spaCy 3.8.21 with en_core_web_sm 3.8.0.
Each token record is i, text, lemma, pos, tag, dep, head, morph.
The pinned packages sit in vendor/spacy-3.8.21, next to this file's project.
"""
import json
import os
import sys

sys.dont_write_bytecode = True


def pinned_packages():
    current = os.path.dirname(os.path.abspath(__file__))
    while True:
        candidate = os.path.join(current, "vendor", "spacy-3.8.21")
        if os.path.isdir(os.path.join(candidate, "spacy")) and os.path.isdir(os.path.join(candidate, "en_core_web_sm")):
            return candidate
        parent = os.path.dirname(current)
        if parent == current:
            return None
        current = parent


packages = pinned_packages()
if packages:
    sys.path.insert(0, packages)

import spacy


def load_parser():
    nlp = spacy.load("en_core_web_sm")
    if spacy.__version__ != "3.8.21" or nlp.meta.get("version") != "3.8.0":
        raise RuntimeError("parser version")
    return nlp


def record(doc):
    return [
        {
            "i": t.i,
            "text": t.text,
            "lemma": t.lemma_,
            "pos": t.pos_,
            "tag": t.tag_,
            "dep": t.dep_,
            "head": t.head.i,
            "morph": str(t.morph),
        }
        for t in doc
    ]


def main():
    nlp = load_parser()
    question = json.load(sys.stdin)["question"]
    json.dump({"tokens": record(nlp(question))}, sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    main()
