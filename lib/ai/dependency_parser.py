"""Token record for a question with no stored dependency tree.

Parser: spaCy 3.8.21 with en_core_web_sm 3.8.0.
Each token record is i, text, lemma, pos, tag, dep, head, morph.
"""
import json
import sys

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
