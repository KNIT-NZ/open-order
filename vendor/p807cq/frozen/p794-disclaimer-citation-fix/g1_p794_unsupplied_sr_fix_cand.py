r"""g1_p794_unsupplied_sr_fix_cand.py: OFFLINE REVISED CANDIDATE (P-794(2), not staged, not merged, nothing launched, not wired).
Built on top of unchanged g1_p787_multisentence_fix_cand.py
(sha256 3d757b465daf923aa15b43576eeb070804cbce8a0fd95abfdd4c443d5341bdbb),
with unchanged P730 v1.3-FA4 overlay (run separately).
Leaves unchanged:
  - g1_p788_unsupplied_sr_fix_cand.py (sha256 bf6fe14d3329e637379f302dca2c4d761f51b44d5197e6d0e17fe5392e9fa55a)
  - g1_p789_unsupplied_sr_fix_cand.py (sha256 eeabeca40999f5518a04cfa4294db929b323a8face811c1a219544477d5d1385)
  - g1_p790_unsupplied_sr_fix_cand.py (sha256 388c4ea7f72ade427868873316ece76f8ae0a54ab162fac6df438f730c0c9d62)
  - g1_p791_unsupplied_sr_fix_cand.py (sha256 4483db7fb032d33d1bc2aa523dcd4cb60e7d8fbe06106ce6117a3405064faf5a)
  - g1_p792_unsupplied_sr_fix_cand.py (sha256 729c19e63e3f66015c627d928ba6400b56ea9666d0b5358bcbb7939dc5db655c)
No existing file is modified.

Revision under P-794(2):
  - Retains the unsupplied Speaker ruling repair & residual logic from P-788(5), the
    attached error-marker removal fix from P-789(2), and the pure-disclaimer exemption
    from P-790(2) / P-791(2) / P-792(2).
  - Replaces the brittle "-ing"-only trailing-phrase check with a semantic recognizer
    that decides whether an added phrase (leading or trailing) only names the
    circumstances, time, place, or topic of the question by what the phrase says:
      * Accepts trailing or leading prepositional phrases (during, in, at, regarding,
        on, in relation to, about, concerning, for, before, after, etc.), participial
        circumstances, finite clauses after while/when/before/after/where, and
        conditional clauses after if, when they only name circumstances, time, place,
        or topic.
      * Rejects any sentence whose added phrase or clause refers to the unsupplied
        ruling or its content ("the ruling", "its rule", "under it", "as per the
        ruling", "according to the ruling", "prescribed by the ruling", "in line with
        the ruling", "the ruling describes", etc.) or adds a substantive statement
        (including deontic/modal claims of what members may/must/must not do,
        normative/evaluative predicates such as compulsory/permitted/accepted practice,
        independent main clauses, or contrastive pivots).
      * Ensures an unsupplied number cited as support in another sentence is never
        exempted.

Entry point: act_v27 = act_p794_unsupplied_sr_fix.
Setting p794_active=False runs in record-only mode and reproduces g1_p787_multisentence_fix_cand.py identically.
Zero model calls, zero network, zero new dependencies. No question, answer, source or prompt text is logged.
"""
import hashlib
import importlib.util
import os
import re
import sys

sys.dont_write_bytecode = True

_SP = "/workspace/oo-delivery/scratch-p708"
if _SP not in sys.path:
    sys.path.insert(0, _SP)

V87_PATH = os.path.join(_SP, "p787-g1-multisentence-fix", "g1_p787_multisentence_fix_cand.py")
V87_EXPECTED_SHA = "3d757b465daf923aa15b43576eeb070804cbce8a0fd95abfdd4c443d5341bdbb"


def _load_v87():
    got = hashlib.sha256(open(V87_PATH, "rb").read()).hexdigest()
    if got != V87_EXPECTED_SHA:
        raise SystemExit(f"g1_p787_multisentence_fix_cand.py sha256 mismatch: {got} != {V87_EXPECTED_SHA}")
    spec = importlib.util.spec_from_file_location("g1_p787_multisentence_fix_cand_base_p794", V87_PATH)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


V87 = _load_v87()
V47 = V87.V47
V46 = V87.V46
V45 = V87.V45
G = V87.G
S = V87.S
W = V87.W
Z = V87.Z
V7 = V87.V7

ABSTAIN_TEXT = V87.ABSTAIN_TEXT
load_verdicts = V87.load_verdicts
RULES_SHA = V87.RULES_SHA

P794_ACTIVE = True

_ERR_BODY = (
    r"(?:sic[\.!]*|sic\s*[:\-][^\]\)\n]{0,40}"
    r"|error|typo|incorrect|wrong|unverified|not\s+supplied|\?)"
)
_ONE_ERR_MARKER = r"[ \t]*(?:\[\s*" + _ERR_BODY + r"\s*\]|\(\s*" + _ERR_BODY + r"\s*\))"
ATTACHED_ERR_MARKER_RE = re.compile(r"(?:" + _ONE_ERR_MARKER + r")+", re.I)

SR_CITE_RE = re.compile(
    r"\b(?:Speakers?['\u2019]?\s+)?rulings?\s+(\d+/\d+(?:" + _ONE_ERR_MARKER + r")*"
    r"(?:\s*(?:,|and|&)\s*\d+/\d+(?:" + _ONE_ERR_MARKER + r")*)*)",
    re.I,
)
SR_NUM_RE = re.compile(r"\d+/\d+")
_WORD_RE = re.compile(r"[a-z]+")

_STOPWORDS = frozenset({
    "speaker", "speakers", "ruling", "rulings", "house", "member", "members",
    "order", "orders", "standing", "different", "acts", "address", "addresses",
    "regulates", "regulate", "states", "state", "stated", "provides", "provide",
    "governs", "govern", "regarding", "concerning", "concerns", "concern",
    "establish", "establishes", "established", "does", "done", "that", "this",
    "these", "those", "with", "from", "when", "used", "into", "onto", "upon",
    "over", "under", "about", "after", "before", "while", "where", "which",
    "whose", "what", "whether", "though", "although", "however", "because",
    "between", "during", "within", "without", "their", "they", "them", "there",
    "here", "have", "been", "being", "will", "would", "could", "should", "must",
    "shall", "cannot", "other", "such", "also", "only", "than", "then", "more",
    "most", "some", "each", "both", "same", "role", "control", "matter", "rule",
    "rules", "question", "answer", "supplied", "source", "sources", "clause",
    "section", "part", "point", "case", "cases", "time", "times", "fact", "facts",
})

# --- Semantic pure-disclaimer sentence recognizer (P-794(2)) ---

# Contrastive / concessive pivots disqualify a sentence from being a pure disclaimer.
_CONTRASTIVE_RE = re.compile(
    r"\b(?:but|however|although|though|yet|nevertheless|nonetheless|whereas|"
    r"except|unless|despite|instead|rather|even\s+though|even\s+if)\b",
    re.I,
)

# Structural punctuation that introduces parentheticals, colons, dashes, or quoted claims.
_DISALLOWED_STRUCT_RE = re.compile(r'[\(\)\[\]:"\u201c\u201d\u2014\u2013]|--')

# References to the unsupplied ruling or its content disqualify a sentence from being a pure disclaimer.
_RULING_REF_NOUN = (
    r"(?:it|them|its\b|their\b|"
    r"(?:the|that|this|these|those|such|said|the\s+said)\s+(?:Speakers?['\u2019]?\s+)?rulings?|"
    r"(?:the\s+)?Speakers?['\u2019]s\s+rulings?|"
    r"(?:the|that|this|such|said)\s+(?:decision|precedent|authority|determination|direction|guidance|order|rule))"
)

_RULING_CONTENT_REF_RE = re.compile(
    r"(?:\b(?:its|their)\s+(?:rules?|requirements?|provisions?|holdings?|terms|"
    r"text|contents?|guidance|scope|effect|directions?|restrictions?|prohibitions?|"
    r"permissions?|standards?|exceptions?|meaning|application|rulings?|precedent|"
    r"authority|wording|language|details?|prescriptions?|conditions?|limits?)\b"
    r"|\b(?:under|pursuant\s+to|according\s+to|following|as\s+per|per|applying|citing|"
    r"invoking|based\s+on|by\s+virtue\s+of|in\s+accordance\s+with|in\s+line\s+with|"
    r"in\s+compliance\s+with|in\s+conformity\s+with|contrary\s+to|observing|obeying|"
    r"complying\s+with|prescribed\s+by|required\s+by|permitted\s+by|allowed\s+by|"
    r"set\s+out\s+in|described\s+(?:in|by)|outlined\s+in|stated\s+in|mentioned\s+in|"
    r"referenced\s+in|contained\s+in|specified\s+(?:in|by)|mandated\s+by|dictated\s+by|"
    r"governed\s+by|regulated\s+by|covered\s+by|established\s+by|directed\s+by|"
    r"recommended\s+by|suggested\s+by)\s+" + _RULING_REF_NOUN
    + r"|\b" + _RULING_REF_NOUN + r"\s+(?:describes?|sets?\s+out|prescribes?|specifies?|"
    r"outlines?|requires?|permits?|allows?|prohibits?|forbids?|bans?|governs?|regulates?|"
    r"states?|says?|provides?|holds?|establishes?|addresses?|covers?|mentions?|directs?|"
    r"mandates?|restricts?|limits?|deals?\s+with|concerns?|applies)\b"
    r"|\b(?:as|what)\s+(?:it|they|the\s+ruling|that\s+ruling|this\s+ruling|the\s+said\s+ruling)\s+[a-z]+\b"
    r"|\b(?:thereunder|therein|thereby|thereof|therefrom|therewith|herein|hereunder)\b)",
    re.I,
)

# Inside any added modifier phrase (outside the disclaimer core), additional ruling/authority
# references are disallowed even without a specific preposition-verb frame.
_MOD_RULING_OR_AUTHORITY_RE = re.compile(
    r"(?:\brulings?\b|\brules?\b|\bits\b|"
    r"\b(?:under|per|as\s+per|according\s+to|pursuant\s+to|by|in|from|through|via|as)\s+it\b|"
    r"\b(?:ruling|rule|speaker)['\u2019]s\b|\bspeakers['\u2019]\b|"
    r"\b(?:under|pursuant\s+to|according\s+to|as\s+per|in\s+accordance\s+with|"
    r"in\s+line\s+with|in\s+compliance\s+with|contrary\s+to)\s+"
    r"(?:(?:the\s+)?standing\s+orders?|the\s+chair|the\s+speaker)\b)",
    re.I,
)

# Relative/causal clause introducers inside an added modifier smuggle substantive claims.
_MOD_DISALLOWED_CLAUSE_INTRO_RE = re.compile(
    r"\b(?:which|who|whom|whose|because|since|therefore|thus|hence|"
    r"so\s+that|such\s+that|given\s+that|provided\s+that|assuming\s+that|"
    r"meaning\s+that|implying\s+that|showing\s+that)\b",
    re.I,
)

# Deontic / epistemic / predictive modals in an added modifier always express a substantive
# or normative claim rather than a bare circumstance, time, place, or topic.
_MOD_MODAL_RE = re.compile(
    r"\b(?:must|mustn['\u2019]t|may|might|shall|shan['\u2019]t|should|shouldn['\u2019]t|"
    r"ought|can|cannot|can['\u2019]t|could|couldn['\u2019]t|will|won['\u2019]t|would|wouldn['\u2019]t)\b",
    re.I,
)

# Deontic / normative periphrastic constructions.
_MOD_DEONTIC_PERIPHRASTIC_RE = re.compile(
    r"(?:\b(?:have|has|had|need|needs|needed)\s+to\b|"
    r"\b(?:supposed|expected|required|permitted|allowed|authorised|authorized|"
    r"entitled|obliged|obligated|bound|free|able|unable|forbidden|prohibited|"
    r"barred|banned|prevented)\s+(?:to|from)\b|"
    r"\b(?:out\s+of\s+order|in\s+order)\b)",
    re.I,
)

# Normative / evaluative / authority adjectives, nouns, and verbs that indicate a substantive
# statement rather than a pure circumstance, time, place, or topic of the question.
_MOD_SUBSTANTIVE_WORDS = frozenset({
    # Normative / deontic / evaluative adjectives and participles
    "compulsory", "mandatory", "obligatory", "required", "necessary", "unnecessary",
    "optional", "discretionary", "permitted", "permissible", "impermissible",
    "allowed", "allowable", "disallowed", "authorised", "authorized",
    "unauthorised", "unauthorized", "entitled", "acceptable", "accepted",
    "unacceptable", "customary", "proper", "improper", "appropriate",
    "inappropriate", "expected", "prohibited", "forbidden", "banned", "barred",
    "unlawful", "illegal", "lawful", "legal", "valid", "invalid", "binding",
    "enforceable", "disorderly", "unparliamentary", "compliant", "noncompliant",
    # Normative / authority nouns
    "obligation", "obligations", "duty", "duties", "prohibition", "prohibitions",
    "ban", "bans", "restriction", "restrictions", "permission", "permissions",
    "requirement", "requirements", "exemption", "exemptions", "offence", "offences",
    "offense", "offenses", "breach", "breaches", "violation", "violations",
    "infringement", "infringements", "penalty", "penalties", "sanction", "sanctions",
    "precedent", "precedents", "authority", "authorities", "basis", "prescription",
    "prescriptions", "mandate", "mandates", "discretion", "provision", "provisions",
    # Normative / legal-effect / authority / epistemic verbs (inflections)
    "require", "requires", "requiring",
    "permit", "permits", "permitting",
    "allow", "allows", "allowing",
    "forbid", "forbids", "forbade", "forbidding",
    "prohibit", "prohibits", "prohibiting",
    "banning", "barring",
    "disallow", "disallows", "disallowing",
    "oblige", "obliges", "obliged", "obliging",
    "mandates", "mandated", "mandating",
    "authorise", "authorises", "authorising",
    "authorize", "authorizes", "authorizing",
    "entitle", "entitles", "entitling",
    "empower", "empowers", "empowered", "empowering",
    "restrict", "restricts", "restricted", "restricting",
    "limit", "limits", "limited", "limiting",
    "govern", "governs", "governed", "governing",
    "regulate", "regulates", "regulated", "regulating",
    "direct", "directs", "directed", "directing",
    "instruct", "instructs", "instructed", "instructing",
    "prescribe", "prescribes", "prescribed", "prescribing",
    "stipulate", "stipulates", "stipulated", "stipulating",
    "establish", "establishes", "established", "establishing",
    "enforce", "enforces", "enforced", "enforcing",
    "comply", "complies", "complied", "complying",
    "obey", "obeys", "obeyed", "obeying",
    "follow", "follows", "followed", "following",
    "violate", "violates", "violated", "violating",
    "breaching", "breached",
    "contravene", "contravenes", "contravened", "contravening",
    "infringe", "infringes", "infringed", "infringing",
    "offend", "offends", "offended", "offending",
    "apply", "applies", "applied", "applying",
    "bind", "binds", "bound",
    "prevail", "prevails", "prevailed", "prevailing",
    "override", "overrides", "overrode", "overridden", "overriding",
    "supersede", "supersedes", "superseded", "superseding",
    "exempt", "exempts", "exempted", "exempting",
    "justify", "justifies", "justified", "justifying",
    "warrant", "warrants", "warranted", "warranting",
    "incur", "incurs", "incurred", "incurring",
    "attract", "attracts", "attracted", "attracting",
    "trigger", "triggers", "triggered", "triggering",
    "constitute", "constitutes", "constituted", "constituting",
    "prove", "proves", "proved", "proven", "proving",
    "demonstrate", "demonstrates", "demonstrated", "demonstrating",
    "confirm", "confirms", "confirmed", "confirming",
    "state", "states", "stated", "stating",
    "say", "says", "said", "saying",
    "provide", "provides", "provided", "providing",
    "specify", "specifies", "specified", "specifying",
    "describe", "describes", "described", "describing",
    "outline", "outlines", "outlined", "outlining",
    "explain", "explains", "explained", "explaining",
    "claim", "claims", "claimed", "claiming",
    "assert", "asserts", "asserted", "asserting",
    "argue", "argues", "argued", "arguing",
    "cite", "cites", "cited", "citing",
    "invoke", "invokes", "invoked", "invoking",
    "rely", "relies", "relied", "relying",
    "impose", "imposes", "imposed", "imposing",
    "grant", "grants", "granted", "granting",
    "confer", "confers", "conferred", "conferring",
    "validate", "validates", "validated", "validating",
    "refuse", "refuses", "refused", "refusing",
    "deny", "denies", "denied", "denying",
    "reject", "rejects", "rejected", "rejecting",
    "prevent", "prevents", "prevented", "preventing",
    "stop", "stops", "stopped", "stopping",
    "block", "blocks", "blocked", "blocking",
    "draw", "draws", "drew", "drawn",
    "carry", "carries", "carried", "carrying",
    "remains", "remain", "remained",
    "becomes", "become", "became",
    "seems", "seem", "seemed",
    "appears", "appear", "appeared",
    "means", "mean", "meant", "meaning",
    "implies", "imply", "implied", "implying",
    "suggests", "suggest", "suggested", "suggesting",
    "indicates", "indicate", "indicated", "indicating",
    # Normative/habitual adverbs and evaluative/approval/sanction terms
    "always", "never", "usually", "normally", "generally", "ordinarily",
    "traditionally", "customarily", "conventionally",
    "approve", "approves", "approved", "approving",
    "disapprove", "disapproves", "disapproved", "disapproving",
    "accept", "accepts", "accepting",
    "object", "objects", "objected", "objecting",
    "expect", "expects", "expecting",
    "insist", "insists", "insisted", "insisting",
    "decide", "decides", "decided", "deciding",
    "determine", "determines", "determined", "determining",
    "qualify", "qualifies", "qualified", "qualifying",
    "suffice", "suffices", "sufficed", "sufficing",
    "count", "counts", "counted", "counting",
    "expulsion", "removal", "suspension", "censure", "discipline", "disciplinary",
    "rebuke", "ejection", "sanction", "reprimand", "warning",
    "invites", "invite", "invited", "inviting",
    "prompts", "prompt", "prompted", "prompting",
    "occurs", "occur", "occurred", "occurring",
    "happens", "happen", "happened", "happening",
    "causes", "cause", "caused", "causing",
    "leads", "lead", "led", "leading",
    "results", "result", "resulted", "resulting",
})

# Copular forms in an added modifier: allowed ONLY for locative/situational states
# ("is in committee", "is in the Chamber"), neutral progressives ("is speaking"),
# or neutral procedural/action passives ("is addressed", "is called", "is raised").
_COPULA_FINITE = frozenset({"is", "are", "was", "were"})
_COPULA_NONFINITE = frozenset({"be", "been", "being"})
_LOCATIVE_PREPS = frozenset({"in", "at", "on", "before", "after", "outside", "within"})
_NEUTRAL_PASSIVE_PARTICIPLES = frozenset({
    "addressed", "called", "raised", "debated", "asked", "answered", "taken",
    "put", "heard", "read", "moved", "seconded", "tabled", "introduced",
    "adjourned", "suspended", "convened", "opened", "closed", "seated",
    "present", "absent", "recognised", "recognized", "named", "spoken",
    "worn", "considered", "discussed", "voted", "conducted", "given",
    "made", "delivered", "presented", "referred", "reported", "committed",
    "passed", "negatived", "withdrawn", "interrupted", "resumed",
    "concluded", "finished", "started", "begun", "ended",
})

_GERUND_SUBJ_COPULA_RE = re.compile(
    r"\b(?:while|when|if|before|after|where)\s+[a-z]+ing\b.*\b(?:is|are|was|were)\b",
    re.I,
)

# Valid introducers for leading or trailing adjunct phrases (circumstance, time, place, topic).
_ADJUNCT_INTRO_RE = re.compile(
    r"^(?:"
    r"in\s+relation\s+to|in\s+respect\s+of|in\s+connection\s+with|in\s+the\s+context\s+of|"
    r"with\s+respect\s+to|with\s+regard\s+to|as\s+to|pertaining\s+to|relating\s+to|"
    r"during|regarding|concerning|about|before|after|until|throughout|within|outside|"
    r"while|when|if|where|in|at|on|for|here"
    r")\b",
    re.I,
)

_MOD_TOKEN_RE = re.compile(r"[a-z\u0101\u0113\u012b\u014d\u016b\u00e0-\u00ff]+(?:['\u2019][a-z]+)?", re.I)

_SR_PH = "__SR_CITE__"
_SR_LIST = r"(?:" + _SR_PH + r"(?:\s*(?:,|and|or|&)\s*" + _SR_PH + r")*)"
_REF_TARGET = r"(?:" + _SR_LIST + r"|it|they|them|this\s+ruling|that\s+ruling|these\s+rulings|those\s+rulings)"
_SUPPLIED_SRC = r"(?:the\s+)?(?:supplied|provided|given)\s+(?:sources?|materials?|texts?|extracts?|excerpts?|authorities?)"


def _is_valid_single_added_phrase(phrase):
    """Return True iff phrase is a pure circumstance, time, place, or topic adjunct
    (prepositional phrase, participial phrase, or neutral descriptive subordinate clause)
    that does NOT refer to the unsupplied ruling/its content and does NOT make a
    substantive or normative statement.
    """
    p = phrase.strip(" ,")
    if not p:
        return True
    if not _ADJUNCT_INTRO_RE.match(p):
        return False
    if _DISALLOWED_STRUCT_RE.search(p):
        return False
    if _CONTRASTIVE_RE.search(p):
        return False
    if _RULING_CONTENT_REF_RE.search(p):
        return False
    if _MOD_RULING_OR_AUTHORITY_RE.search(p):
        return False
    if _MOD_DISALLOWED_CLAUSE_INTRO_RE.search(p):
        return False
    if _MOD_MODAL_RE.search(p):
        return False
    if _MOD_DEONTIC_PERIPHRASTIC_RE.search(p):
        return False
    if _GERUND_SUBJ_COPULA_RE.search(p):
        return False

    tokens = [t.lower().replace("\u2019", "'") for t in _MOD_TOKEN_RE.findall(p)]
    if not tokens or len(tokens) > 22:
        return False

    # Reject bare introducer with no complement (except "here")
    if len(tokens) == 1 and tokens[0] != "here":
        return False

    for i, w in enumerate(tokens):
        if w in _MOD_SUBSTANTIVE_WORDS:
            return False
        if w in _COPULA_NONFINITE:
            return False
        if w in _COPULA_FINITE:
            # Copula allowed only before a locative/situational prep, a neutral progressive
            # (-ing) participle, or a neutral procedural/action passive participle.
            if i + 1 >= len(tokens):
                return False
            nxt = tokens[i + 1]
            if nxt in _LOCATIVE_PREPS:
                continue
            if nxt.endswith("ing") and len(nxt) > 4 and nxt not in _MOD_SUBSTANTIVE_WORDS:
                continue
            if nxt in _NEUTRAL_PASSIVE_PARTICIPLES:
                continue
            return False

    return True


def _is_valid_added_modifiers(rem):
    """Validate one or more comma-separated trailing adjunct phrases."""
    s = rem.strip(" ,")
    if not s:
        return True
    parts = [seg.strip() for seg in s.split(",") if seg.strip()]
    if not parts or len(parts) > 3:
        return False
    return all(_is_valid_single_added_phrase(seg) for seg in parts)


def _strip_leading_adjuncts(cl):
    """Strip up to 2 valid leading comma-separated adjunct phrases (e.g. 'During debate, ...',
    'When a member wears a korowai, ...'). Returns None if a leading adjunct introducer is
    present before a comma but fails semantic validation.
    """
    s = cl.strip()
    for _ in range(2):
        idx = s.find(",")
        if idx == -1:
            break
        lead = s[:idx].strip()
        rest = s[idx + 1:].strip()
        if not lead or not rest:
            break
        # Never treat a core disclaimer clause containing __SR_CITE__ as a leading adjunct.
        if _SR_PH in lead:
            break
        if _ADJUNCT_INTRO_RE.match(lead):
            if not _is_valid_single_added_phrase(lead):
                return None
            s = rest
        else:
            break
    return s


def _make_prefix_re(core_pat):
    return re.compile(r"^(?:" + core_pat + r")(?:\s*$|(?:\s*,\s*|\s+)(.+)$)", re.I)


# Clause kind 1: NOT_SUPPLIED (longest/most specific forms first)
_CL_NOT_SUPPLIED_RES = [
    # "The supplied sources do not include <SR>"
    _make_prefix_re(
        _SUPPLIED_SRC + r"\s+do(?:es)?\s+not\s+"
        r"(?:include|contain|provide|supply|cover|have|mention|set\s+out)\s+"
        + _REF_TARGET
    ),
    # "<SR> is/are not in/among/included in the supplied sources"
    _make_prefix_re(
        _REF_TARGET + r"\s+(?:is|are)\s+not\s+"
        r"(?:(?:in|among|included\s+in|contained\s+in|provided\s+in|supplied\s+in|found\s+in|part\s+of|within)\s+"
        + _SUPPLIED_SRC
        + r"|(?:supplied|provided|included)\s+in\s+" + _SUPPLIED_SRC
        + r"|(?:supplied|provided|included)\s+here"
        + r"|(?:supplied|provided|included))"
    ),
    # "<SR> is/are absent from / missing from / omitted from the supplied sources"
    _make_prefix_re(
        _REF_TARGET + r"\s+(?:is|are)\s+(?:absent\s+from|missing\s+from|omitted\s+from|outside)\s+"
        + _SUPPLIED_SRC
    ),
    # "no text for <SR> is supplied/included/provided"
    _make_prefix_re(
        r"no\s+(?:text|source|excerpt|extract|copy)\s+(?:for|of)\s+" + _REF_TARGET
        + r"\s+(?:is|has\s+been)\s+(?:supplied|provided|included)(?:\s+in\s+" + _SUPPLIED_SRC + r")?"
    ),
]

# Clause kind 2: NOT_RELIED_ON
_CL_NOT_RELIED_RES = [
    # "I/we do not / cannot rely on <SR>" or "I have not relied on <SR>"
    _make_prefix_re(
        r"(?:I|we)\s+(?:do\s+not|don['\u2019]t|cannot|can['\u2019]t|will\s+not|won['\u2019]t|have\s+not|am\s+not|are\s+not)\s+"
        r"(?:rely(?:ing)?|relied)\s+(?:on|upon)\s+" + _REF_TARGET
    ),
    # "<SR> is/are not relied on" / "cannot be relied on"
    _make_prefix_re(
        _REF_TARGET + r"\s+(?:(?:is|are)\s+not|cannot\s+be|can['\u2019]t\s+be|will\s+not\s+be)\s+"
        r"relied\s+(?:on|upon)"
    ),
    # Elliptical second clause: "is not relied on" / "not relied on"
    _make_prefix_re(
        r"(?:(?:is|are)\s+)?not\s+relied\s+(?:on|upon)"
    ),
]

# Clause kind 3: DOES_NOT_APPLY (only exempt when paired with NOT_SUPPLIED in the same sentence)
_CL_NOT_APPLY_RES = [
    _make_prefix_re(_REF_TARGET + r"\s+(?:does|do)\s+not\s+apply"),
    _make_prefix_re(_REF_TARGET + r"\s+(?:is|are)\s+not\s+applicable"),
]

# Split clauses on causal/coordinating boundaries without splitting noun-phrase "and".
_CLAUSE_SPLIT_RE = re.compile(
    r"\s*(?:;\s*|,\s*(?:so|therefore|thus|hence|because|since|as|and)\s+"
    r"|\s+(?:so|therefore|thus|hence|because|since)\s+"
    r"|\s+and\s+(?=(?:I|we|it|they|the\s+(?:supplied|provided|given)|is|are|does|do|cannot|can['\u2019]t|not|"
    + _SR_PH + r")\b))",
    re.I,
)


def _classify_disclaimer_clause(cl):
    cl = cl.strip(" ,;:-")
    if not cl:
        return None
    core_and_tail = _strip_leading_adjuncts(cl)
    if core_and_tail is None or not core_and_tail:
        return None
    for kind, regexes in (
        ("not_supplied", _CL_NOT_SUPPLIED_RES),
        ("not_relied", _CL_NOT_RELIED_RES),
        ("not_apply", _CL_NOT_APPLY_RES),
    ):
        for rx in regexes:
            m = rx.match(core_and_tail)
            if m:
                rem = m.group(1) or ""
                if _is_valid_added_modifiers(rem):
                    return kind
    return None


def _is_pure_sr_disclaimer_sentence(sent):
    """Return True iff sent is a pure disclaimer stating that the named Speaker ruling(s)
    are not among the supplied sources, are not relied on, or do not apply because not supplied,
    with optional leading/trailing circumstance/time/place/topic phrases, without adding any
    substantive statement or referring to the unsupplied ruling or its content.
    """
    if not sent or not SR_CITE_RE.search(sent):
        return False

    norm = SR_CITE_RE.sub(_SR_PH, sent).strip()
    norm = re.sub(r"^(?:Note\s*:\s*|Note\s+that\s+)", "", norm, flags=re.I)
    norm = norm.rstrip(".!? ").strip()

    if _DISALLOWED_STRUCT_RE.search(norm):
        return False
    if _CONTRASTIVE_RE.search(norm):
        return False
    if _RULING_CONTENT_REF_RE.search(norm):
        return False

    # Handle leading causal subordinate clause: "Because <cl1>, <cl2>" or "Since <cl1>, <cl2>"
    m_lead = re.match(r"^(?:because|since|as)\s+(.+?),\s+(.+)$", norm, re.I)
    if m_lead:
        raw_clauses = [m_lead.group(1), m_lead.group(2)]
    else:
        raw_clauses = _CLAUSE_SPLIT_RE.split(norm)

    if not raw_clauses:
        return False

    kinds = []
    for cl in raw_clauses:
        k = _classify_disclaimer_clause(cl)
        if k is None:
            return False
        kinds.append(k)

    # Per P-790(2) / P-791(2) / P-792(2) / P-794(2): "does not apply" is exempt ONLY when paired with "not_supplied".
    if "not_apply" in kinds and "not_supplied" not in kinds:
        return False

    return True


def _content_stems(text):
    out = set()
    for w in _WORD_RE.findall(text.lower()):
        if len(w) >= 4 and w not in _STOPWORDS:
            out.add(w[:5])
    return out


def _clean_sr_body(raw_text, label):
    t = re.sub(r"^\s*\[[^\]]+\]\s*", "", raw_text, count=1)
    t = re.sub(r"^" + re.escape(label) + r"\s+", "", t, flags=re.I)
    t = re.sub(r"\s+", " ", t).strip()
    t = V46.HANSARD_TAIL_RE.sub("", t).strip()
    return t


def _has_token(text, num):
    return re.search(r"(?<!\d)" + re.escape(num) + r"(?!\d)", text) is not None


def _find_matching_supplied_sr(bad_num, sent, prior_text, supplied_sr, supplied_stems):
    bad_page = bad_num.split("/", 1)[0]
    sent_stems = _content_stems(sent)
    scored = []
    for cand_num, cand_stems in supplied_stems.items():
        if cand_num.split("/", 1)[0] != bad_page:
            continue
        if _has_token(sent, cand_num):
            continue
        ov = len(sent_stems & cand_stems)
        cited_before = _has_token(prior_text, cand_num)
        if ov >= 2 or (ov >= 1 and cited_before):
            scored.append((ov, 1 if cited_before else 0, cand_num))
    if not scored:
        return None
    scored.sort(key=lambda x: (x[0], x[1]), reverse=True)
    if len(scored) == 1:
        return scored[0]
    top = scored[0]
    nxt = scored[1]
    if top[0] > nxt[0]:
        return top
    if top[0] == nxt[0] and top[1] > nxt[1]:
        return top
    return None


def _repair_unsupplied_sr_in_prose(answer, body):
    supplied_blocks = [(lab, raw) for k, lab, raw in S.raw_blocks(body) if k == "SR"]
    supplied_sr = {lab for lab, _ in supplied_blocks}
    if not supplied_sr:
        return answer, [], []

    prose = G.split_prose(answer)
    if not prose:
        return answer, [], []

    p3_start = answer.rfind(prose)
    if p3_start < 0:
        return answer, [], []

    supplied_stems = {lab: _content_stems(_clean_sr_body(raw, lab)) for lab, raw in supplied_blocks}

    edits = []
    unresolved = []
    cursor = 0
    for _, sent in G.units_sentences(prose):
        loc = S._locate(prose, sent, cursor)
        if loc is None:
            continue
        s_start, s_end = loc
        cursor = s_end
        prior_text = answer[:p3_start] + prose[:s_start]

        # Do not rewrite a pure disclaimer sentence.
        if _is_pure_sr_disclaimer_sentence(sent):
            continue

        for m in SR_CITE_RE.finditer(sent):
            g1_start = m.start(1)
            for nm in SR_NUM_RE.finditer(m.group(1)):
                num = nm.group(0)
                if num in supplied_sr or _has_token(body, num):
                    continue
                hit = _find_matching_supplied_sr(num, sent, prior_text, supplied_sr, supplied_stems)
                if hit is not None:
                    ov, cb, cand_num = hit
                    abs_a = s_start + g1_start + nm.start()
                    abs_b = s_start + g1_start + nm.end()
                    em = ATTACHED_ERR_MARKER_RE.match(prose, abs_b)
                    stripped_marker = ""
                    if em is not None:
                        stripped_marker = em.group(0)
                        abs_b = em.end()
                    edits.append((abs_a, abs_b, num, cand_num, ov, cb, stripped_marker))
                else:
                    unresolved.append(num)

    if not edits:
        return answer, [], unresolved

    new_prose = prose
    for abs_a, abs_b, bad_num, cand_num, _, _, stripped_marker in reversed(edits):
        assert new_prose[abs_a:abs_b] == bad_num + stripped_marker
        new_prose = new_prose[:abs_a] + cand_num + new_prose[abs_b:]

    new_answer = answer[:p3_start] + new_prose + answer[p3_start + len(prose):]
    repls = [
        (bad_num, cand_num, ov, cb, stripped_marker)
        for _, _, bad_num, cand_num, ov, cb, stripped_marker in edits
    ]
    return new_answer, repls, unresolved


def _remaining_unsupplied_sr_with_exempt(text, body):
    """Return (non_exempt_unsupplied_nums, exempt_disclaimer_nums) in Part 3 prose.
    Every SR_CITE_RE occurrence in prose is checked; only occurrences inside a pure
    disclaimer sentence are exempt, and any unsupplied number cited outside a pure
    disclaimer sentence (e.g. as support in another sentence) is NEVER exempted.
    """
    supplied_sr = {lab for k, lab, _ in S.raw_blocks(body) if k == "SR"}
    prose = G.split_prose(text)
    if not prose:
        return [], []

    exempt_spans = []
    cursor = 0
    for _, sent in G.units_sentences(prose):
        loc = S._locate(prose, sent, cursor)
        if loc is None:
            continue
        s_start, s_end = loc
        cursor = s_end
        if _is_pure_sr_disclaimer_sentence(sent):
            exempt_spans.append((s_start, s_end))

    def _in_exempt(pos_a, pos_b):
        for ea, eb in exempt_spans:
            if pos_a >= ea and pos_b <= eb:
                return True
        return False

    rem = []
    exempt_raw = []
    for m in SR_CITE_RE.finditer(prose):
        g1_start = m.start(1)
        for nm in SR_NUM_RE.finditer(m.group(1)):
            num = nm.group(0)
            if num in supplied_sr or _has_token(body, num):
                continue
            abs_a = g1_start + nm.start()
            abs_b = g1_start + nm.end()
            if _in_exempt(abs_a, abs_b):
                exempt_raw.append(num)
            else:
                rem.append(num)

    rem_set = set(rem)
    exempt = [n for n in exempt_raw if n not in rem_set]
    return rem, exempt


def _remaining_unsupplied_sr(text, body):
    rem, _ = _remaining_unsupplied_sr_with_exempt(text, body)
    return rem


def act_p794_unsupplied_sr_fix(
    answer,
    body,
    row_verdicts=None,
    *,
    c2_active=True,
    c10_active=True,
    c11_active=True,
    trimfix_active=True,
    necunl_active=True,
    nlc5_active=True,
    p782_active=True,
    p785_active=True,
    p787_active=True,
    p794_active=None,
):
    if p794_active is None:
        p794_active = P794_ACTIVE
    if not p794_active:
        out = V87.act_p787_multisentence_fix(
            answer,
            body,
            row_verdicts,
            c2_active=c2_active,
            c10_active=c10_active,
            c11_active=c11_active,
            trimfix_active=trimfix_active,
            necunl_active=necunl_active,
            nlc5_active=nlc5_active,
            p782_active=p782_active,
            p785_active=p785_active,
            p787_active=p787_active,
        )
        out["p794_sr"] = {
            "active": False,
            "replacements": [],
            "unresolved": [],
            "exempt_disclaimers": [],
        }
        return out

    pre_answer, repls, pre_unresolved = _repair_unsupplied_sr_in_prose(answer, body)

    out = V87.act_p787_multisentence_fix(
        pre_answer,
        body,
        row_verdicts,
        c2_active=c2_active,
        c10_active=c10_active,
        c11_active=c11_active,
        trimfix_active=trimfix_active,
        necunl_active=necunl_active,
        nlc5_active=nlc5_active,
        p782_active=p782_active,
        p785_active=p785_active,
        p787_active=p787_active,
    )

    served_now = out.get("new_answer") or pre_answer
    rem_unsup, exempt_disc = _remaining_unsupplied_sr_with_exempt(served_now, body)

    if rem_unsup and out["status"] != "residual":
        out["status"] = "residual"
        causes = list(out.get("causes") or [])
        if "unsupplied_sr_cite" not in causes:
            causes.append("unsupplied_sr_cite")
        out["causes"] = causes
    elif repls and out["status"] == "clean":
        out["status"] = "g1v28_edited"
        out["new_answer"] = pre_answer
        causes = list(out.get("causes") or [])
        if "unsupplied_sr_cite_swap" not in causes:
            causes.append("unsupplied_sr_cite_swap")
        out["causes"] = causes
    elif repls and out["status"] == "g1v28_edited":
        if not out.get("new_answer"):
            out["new_answer"] = pre_answer
        causes = list(out.get("causes") or [])
        if "unsupplied_sr_cite_swap" not in causes:
            causes.append("unsupplied_sr_cite_swap")
        out["causes"] = causes

    out["p794_sr"] = {
        "active": True,
        "replacements": repls,
        "unresolved": rem_unsup,
        "exempt_disclaimers": exempt_disc,
    }
    return out


act_v27 = act_p794_unsupplied_sr_fix
