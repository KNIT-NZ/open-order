r"""g1_v46_p782_fix_cand.py: OFFLINE CANDIDATE (P-782(5), not staged, not merged, nothing launched, not wired into any sender or launcher).
Composes on top of unchanged g1_v45_p766_nlc5_v43_cand.py (sha256 864fda0574fd61b9e5a12a5da0a4edb0f24ed861aae27c7ed1d9c10d3fb86c7a)
and unchanged P730 v1.3-FA4 overlay (run separately). No existing file is modified. No new user-visible wording is introduced.

Targeted general guard fixes for the served G1 defects found in the P-781(5) carryover comparison (P-782(5)):
  1. Negated-prohibition PERMISSION guard: when K == "PERMISSION", a negated prohibition "not [be|being] permitted"
     (already a PROHIB form, not a permission-requiring condition) is masked before testing CUE["PERMISSION"].
     Fixes the four Q08 g1_closing false-fire conjunct trims (P781BASE-Q08-d2/d3, P781OL-Q08-d1/d2) that cut the SR 111/5
     calendar-year limiting condition.
  2. Hansard citation hygiene in holding_quote_v46: splits after sentence-ending punctuation inside closing parentheses/quotes,
     treats citation abbreviations (vol., p., pp., no.) as non-splitting, strips trailing Hansard citation metadata
     (e.g. "2016, Vol. 717, p. 13993..."), and rejects bare citation-abbreviation tails (Vol./p./pp./No.) as fragments.
     Eliminates the "2016, Vol." bare citation stub on SR 10/2.
  3. Plural SETASIDE recognition: extends body SETASIDE_V27 to match plural forms of the existing G1-RULES-v1 set-aside
     nouns ("different acts/procedures/proceedings/motions/stages/situations/settings/contexts" and "not the same acts/...").
     Fixes P781BASE-Q11-d1 regen k=1 ("concern different acts") and prevents body false fires on plural set-aside sentences.
  4. Anti-leave / negated-require and clause-separated SO-requirement LEAVE guards:
     (a) Masks negated "require" ("cannot ... require", "not a way of ... requiring") and prohibited/limited/procedural
         "seek(ing) leave" ("cannot/may not/no member may seek leave", "declines to allow ... to seek leave",
         "restricts ... seeking leave", "limits on / guidelines for / procedure for seeking leave") before testing LEAVE REQ.
         Fixes the Q11 body LEAVE false fires on SR 1/5, 1/6, 167/1, 10/2 that cut SR 1/5 substance and caused the
         P781BASE-Q11-d1 regen k=2 level-4 closing false fire.
     (b) In closings, when a LEAVE cue and REQ occur only in separate clauses across a whereas/while/unless/however/though/although
         boundary and every REQ-bearing clause cites a Standing Order and carries no LEAVE cue, does not flag LEAVE.
         Fixes the P781OL-Q11-d2 draw-0 closing false fire (eliminating unnecessary regeneration) and P781BASE-Q11-d1 regen k=2.

Entry point: act_v27 = act_v46_p782_fix. Setting p782_active=False runs in record-only mode and reproduces v45 identically.
Zero model calls, zero network. No question, answer, source or prompt text is logged or written.
"""
import hashlib
import importlib.util
import os
import re
import sys

sys.dont_write_bytecode = True

_HERE = os.path.dirname(os.path.abspath(__file__))
_SP = "/workspace/oo-delivery/scratch-p708"
if _SP not in sys.path:
    sys.path.insert(0, _SP)

V45_PATH = os.path.join(_SP, "p766-nlc5-v43-combined", "g1_v45_p766_nlc5_v43_cand.py")
V45_EXPECTED_SHA = "864fda0574fd61b9e5a12a5da0a4edb0f24ed861aae27c7ed1d9c10d3fb86c7a"


def _load_v45():
    got = hashlib.sha256(open(V45_PATH, "rb").read()).hexdigest()
    if got != V45_EXPECTED_SHA:
        raise SystemExit(f"g1_v45_p766_nlc5_v43_cand.py sha256 mismatch: {got} != {V45_EXPECTED_SHA}")
    spec = importlib.util.spec_from_file_location("g1_v45_p766_nlc5_v43_cand_base", V45_PATH)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


V45 = _load_v45()
G = V45.G
W = V45.W
Z = V45.Z
V7 = V45.V7

ABSTAIN_TEXT = V45.ABSTAIN_TEXT
load_verdicts = V45.load_verdicts
RULES_SHA = V45.RULES_SHA

_ORIG_ANN27 = V7.annotated27
_ORIG_HQ27 = V7.holding_quote_v27

# --- Fix 1: Negated-prohibition PERMISSION mask ---
NEG_PERM_RE = re.compile(r"\bnot\s+(?:be\s+|being\s+)?permitted\b", re.I)

# --- Fix 2: Hansard citation hygiene for holding_quote ---
HANSARD_TAIL_RE = re.compile(r"\s+(?:18|19|20)\d{2},\s*Vol\.?\s*(?:\d+.*)?$", re.I)
BARE_CITE_END_RE = re.compile(r"\b(?:Vol|pp?|No)\.$", re.I)
ABBREV_V46 = re.compile(r"(?:%s|vol\.|pp?\.|no\.)" % G.PATS["ABBREV"][0], re.I)

# --- Fix 3: Plural SETASIDE forms ---
SETASIDE_PLURAL_RE = re.compile(
    r"\bdifferent\s+(?:acts|procedures|proceedings|motions|stages|situations|settings|contexts)\b"
    r"|\bnot\s+the\s+same\s+(?:acts|procedures|proceedings|motions|situations)\b",
    re.I,
)
SETASIDE_V46 = re.compile(V7.SETASIDE_V27.pattern + "|" + SETASIDE_PLURAL_RE.pattern, re.I)

# --- Fix 4: Anti-leave / negated-require and clause-separated SO-requirement LEAVE guards ---
# Mask negated-require FIRST so "cannot seek leave to require ..." is masked cleanly as one span.
NEG_REQ_RE = re.compile(
    r"\b(?:cannot|can not|can't|may not|not a way of)\b[^.;,:]{0,60}?\brequir(?:e|es|ed|ing)\b",
    re.I,
)
ANTI_SEEK_LEAVE_RE = re.compile(
    r"\b(?:cannot|can not|can't|may not|must not|no member may"
    r"|declines? to allow\b[^.;,:]{0,40}?\bto"
    r"|restricts?\b[^.;,:]{0,40}?\b(?:from|how\b[^.;,:]{0,30}?\bmay)"
    r"|limits? on(?: the)?|guidelines? for|procedure for)\s+"
    r"seek(?:s|ing)?\s+(?:the\s+)?(?:leave|consent|permission|approval)\b",
    re.I,
)
CLAUSE_SPLIT_V46 = re.compile(
    r"(,\s*(?:whereas|while|however|though|although)\b|\s+(?:unless|whereas)\b)",
    re.I,
)

P782_ACTIVE = True


def _has_real_perm_cue(s_norm):
    s_m = NEG_PERM_RE.sub(" ", s_norm)
    with W.ext():
        return bool(G.CUE["PERMISSION"].search(s_m))


def _has_real_leave_req(s_norm, loc, srcs):
    s_m = NEG_REQ_RE.sub(" ", s_norm)
    s_m = ANTI_SEEK_LEAVE_RE.sub(" ", s_m)
    if not (G.REQ.search(s_m) or (G.REQ_WITHOUT.search(s_m) and G.PROHIB.search(s_m))):
        return False
    if loc == "closing":
        raw_parts = CLAUSE_SPLIT_V46.split(s_m)
        if len(raw_parts) >= 3:
            clauses = [raw_parts[0]]
            for idx in range(1, len(raw_parts), 2):
                clauses.append(raw_parts[idx] + (raw_parts[idx + 1] if idx + 1 < len(raw_parts) else ""))
            has_same_clause = any(
                G.CUE["LEAVE"].search(c) and (G.REQ.search(c) or (G.REQ_WITHOUT.search(c) and G.PROHIB.search(c)))
                for c in clauses
            )
            if not has_same_clause:
                req_clauses = [
                    c for c in clauses
                    if (G.REQ.search(c) or (G.REQ_WITHOUT.search(c) and G.PROHIB.search(c)))
                ]
                if req_clauses and all(
                    any(srcs[j]["kind"] == "SO" for j in G.cited(c, srcs))
                    for c in req_clauses
                ):
                    return False
    return True


def sentences_of_v46(unit):
    out, start = [], 0
    for m in re.finditer(r"[.!?]+[)\"'\]]*(?=\s+[A-Z0-9\"'(\[*])", unit):
        before = unit[start:m.start()].split()
        tok = re.sub(r"[^a-z.]", "", before[-1].lower()) if before else ""
        if tok and ABBREV_V46.fullmatch(tok):
            continue
        out.append(unit[start:m.end()].strip())
        start = m.end()
    tail = unit[start:].strip()
    if tail:
        out.append(tail)
    return out


def holding_quote_v46(raw_text, label, K):
    t = re.sub(r"^\s*\[[^\]]+\]\s*", "", raw_text, count=1)
    t = re.sub(r"^" + re.escape(label) + r"\s+", "", t, flags=re.I)
    t = re.sub(r"\s+", " ", t).strip()
    sents = [HANSARD_TAIL_RE.sub("", s).strip() for s in sentences_of_v46(t)]
    clean = [
        s for s in sents
        if s and V7.quote_class(s)[0] == "other" and not BARE_CITE_END_RE.search(s)
    ]
    for s in clean:
        if G.CUE[K].search(G.norm(s)):
            return s, False
    if clean:
        return clean[0], True
    V7._NO_CLEAN.append((label, K))
    return "", True


def _filter_items_v46(items, srcs, us):
    sn = [G.norm(s) for _, s in us]
    kept = []
    suppressed = []
    for x in items:
        s = sn[x["i"]]
        reason = None
        if x["K"] == "PERMISSION" and not _has_real_perm_cue(s):
            reason = "neg_perm_prohib"
        elif x["loc"] == "body" and SETASIDE_V46.search(s):
            reason = "setaside_plural"
        elif x["K"] == "LEAVE" and x.get("form") == "v1" and not _has_real_leave_req(s, x["loc"], srcs):
            reason = "leave_nonreq_or_so_clause"
        if reason is not None:
            suppressed.append((reason, x["K"], x["loc"], x["level"], x["labels"]))
        else:
            kept.append(x)
    return kept, suppressed


def act_v46_p782_fix(
    answer,
    body,
    row_verdicts,
    c2_active=None,
    c10_active=None,
    c11_active=None,
    trimfix_active=None,
    necunl_active=None,
    nlc5_active=None,
    p782_active=None,
):
    if p782_active is None:
        p782_active = P782_ACTIVE
    rec_suppressed = []

    def _ann46(ans, bdy, cs=frozenset()):
        items, srcs, us, prose, untied = _ORIG_ANN27(ans, bdy, cs)
        kept, sup = _filter_items_v46(items, srcs, us)
        if not rec_suppressed and sup:
            rec_suppressed.extend(sup)
        return (kept if p782_active else items), srcs, us, prose, untied

    if p782_active:
        V7.annotated27 = _ann46
        V7.holding_quote_v27 = holding_quote_v46
    else:
        V7.annotated27 = _ann46
        V7.holding_quote_v27 = _ORIG_HQ27
    try:
        out = V45.act_v45_p766_nlc5_v43(
            answer,
            body,
            row_verdicts,
            c2_active=c2_active,
            c10_active=c10_active,
            c11_active=c11_active,
            trimfix_active=trimfix_active,
            necunl_active=necunl_active,
            nlc5_active=nlc5_active,
        )
    finally:
        V7.annotated27 = _ORIG_ANN27
        V7.holding_quote_v27 = _ORIG_HQ27

    out["p782"] = {
        "active": bool(p782_active),
        "suppressed": list(rec_suppressed),
    }
    return out


act_v27 = act_v46_p782_fix
