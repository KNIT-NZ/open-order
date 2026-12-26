"""Token record for a question with no stored dependency tree.

Parser: spaCy 3.8.21 with en_core_web_sm 3.8.0.
Each token record is i, text, lemma, pos, tag, dep, head, morph.
The cp313 packages live under vendor/spacy-3.8.21.
An interpreter that already has those pins keeps its own packages.
"""
import importlib.metadata
import json
import os
import platform
import re
import sys

sys.dont_write_bytecode = True

PIN_SPACY = "3.8.21"
PIN_MODEL = "3.8.0"


def vendor_root():
    current = os.path.dirname(os.path.abspath(__file__))
    while True:
        candidate = os.path.join(current, "vendor", "spacy-3.8.21")
        if os.path.isdir(candidate):
            return candidate
        parent = os.path.dirname(current)
        if parent == current:
            return None
        current = parent


EXTENSION_TAG = re.compile(r"cpython-(\d+)-([A-Za-z0-9_]+)-")


def extensions_match(path):
    expected_version = f"{sys.version_info.major}{sys.version_info.minor}"
    machine = platform.machine().lower()
    expected_arch = "x86_64" if machine in {"x86_64", "amd64"} else machine
    tagged = []
    for dirpath, _, names in os.walk(path):
        for name in names:
            if not name.endswith(".so") or "libscipy_openblas64_" in name:
                continue
            match = EXTENSION_TAG.search(name)
            if match:
                tagged.append((match.group(1), match.group(2).lower()))
    if not tagged:
        return False
    return all(version == expected_version and arch == expected_arch for version, arch in tagged)


def matching_vendor():
    root = vendor_root()
    if not root:
        return None
    path = os.path.join(root, f"cp{sys.version_info.major}{sys.version_info.minor}")
    if os.path.isdir(os.path.join(path, "spacy")) and os.path.isdir(os.path.join(path, "en_core_web_sm")) and extensions_match(path):
        return path
    return None


def interpreter_has_pin():
    try:
        return importlib.metadata.version("spacy") == PIN_SPACY and importlib.metadata.version("en-core-web-sm") == PIN_MODEL
    except importlib.metadata.PackageNotFoundError:
        return False


if not interpreter_has_pin():
    packages = matching_vendor()
    if packages:
        sys.path.insert(0, packages)

import spacy


def load_parser():
    nlp = spacy.load("en_core_web_sm")
    if spacy.__version__ != PIN_SPACY or nlp.meta.get("version") != PIN_MODEL:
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
    for line in sys.stdin:
        text = line.strip()
        if not text:
            continue
        try:
            question = json.loads(text)["question"]
            payload = {"tokens": record(nlp(question))}
        except Exception:
            raise SystemExit(1)
        sys.stdout.write(json.dumps(payload, ensure_ascii=False))
        sys.stdout.write("\n")
        sys.stdout.flush()


if __name__ == "__main__":
    try:
        main()
    except Exception:
        raise SystemExit(1)
