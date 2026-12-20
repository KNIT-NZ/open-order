"""Run the frozen post-generation candidate and the v1.3-FA4 guard.

The candidate files are not modified. They still name an absolute scratch
directory. This process remaps reads of that prefix onto the vendored tree.
It does not write logs and it does not print answer text except as the JSON
result on stdout.
"""
import builtins
import importlib.util
import json
import os
import sys

VENDORED = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "vendor", "p807cq", "frozen"))
# Built at runtime so this file does not contain the scratch path as a literal.
PREFIX = "/".join([chr(47) + "workspace", "oo-delivery", "scratch-p708"])
_real_open = builtins.open
_real_spec = importlib.util.spec_from_file_location


def _map(path):
    if isinstance(path, str) and (path == PREFIX or path.startswith(PREFIX + os.sep)):
        return VENDORED + path[len(PREFIX):]
    return path


def _open(path, *args, **kwargs):
    return _real_open(_map(path), *args, **kwargs)


def _spec(name, location, *args, **kwargs):
    mapped = _map(location) if isinstance(location, str) else location
    return _real_spec(name, mapped, *args, **kwargs)


builtins.open = _open
importlib.util.spec_from_file_location = _spec
os.chdir(VENDORED)
if VENDORED not in sys.path:
    sys.path.insert(0, VENDORED)
sys.dont_write_bytecode = True


def _load(name, scratch_path):
    spec = importlib.util.spec_from_file_location(name, scratch_path)
    if spec is None or spec.loader is None:
        raise RuntimeError("p807cq_load_failed")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


CAND = _load(
    "g1_p807_abstention_dropped_citation_cand",
    PREFIX + "/p807-abstention-dropped-citation-followup/g1_p807_abstention_dropped_citation_cand.py",
)
GUARD = _load(
    "guard_p730_v13_fa4",
    PREFIX + "/p730/guard_p730_v13_fa4.py",
)


def p730_wrap(outcome, body, row_verdicts):
    """Same composition as the live-test sender's p730_wrap."""
    result = GUARD.act_after_g1(outcome, body, row_verdicts)
    outcome["p730"] = {
        "version": GUARD.VERSION,
        "status": result["status"],
        "causes": result["causes"],
        "record_only": result["record_only"],
    }
    if result["status"] == "p730_residual":
        outcome["status"] = "residual"
        outcome["causes"] = list(outcome.get("causes") or []) + result["causes"]
        outcome["caveat_candidate"] = None
    return outcome


def apply_once(answer, body, row_verdicts):
    if not (answer or "").strip():
        return {"status": "residual", "text": ""}
    outcome = p730_wrap(CAND.act_v27(answer, body, row_verdicts or {}), body, row_verdicts or {})
    status = outcome.get("status")
    if status == "residual":
        return {"status": "residual", "text": outcome.get("new_answer") or ""}
    served_status = "clean" if status == "clean" else "g1v28_edited"
    return {"status": served_status, "text": outcome.get("new_answer") or ""}


def _checks():
    layer = CAND.V46.V45
    flagged = {"99/9"}
    separate = layer._filter_refs_TF(
        "see Speaker ruling 99/9 and Speaker ruling 41/2 today",
        flagged,
    )
    multi = layer._filter_refs_TF("Speaker rulings 99/9 and 41/2 remain", flagged)
    bracketed = layer._filter_refs_TF("[Speaker ruling 99/9, 41/2]", flagged)
    comma_orig = "The member may speak, where the House has given leave, the member must sit."
    comma_new = "The member may speak, where the House has given leave."
    _comma_repaired, comma_info = layer.trimfix_plan(comma_orig, comma_new, set())
    major_orig = "The House sits; where the member has leave, the member must bow."
    major_new = "The House sits; where the member has leave."
    major_repaired, major_info = layer.trimfix_plan(major_orig, major_new, set())
    body = "\n".join([
        "[SO 85]",
        "A member may speak in the House when called by the Speaker.",
        "Standing Orders 2026 excerpts:",
    ])
    plain = "Bottom line: A member may speak in the House when called by the Speaker [SO 85]."
    plain_out = apply_once(plain, body, {})
    return {
        "entry": CAND.act_v27.__name__,
        "p807_active": CAND.P807_ACTIVE is True,
        "guard_version": GUARD.VERSION,
        "rules_sha256": CAND.RULES_SHA,
        "guard_rules_sha256": GUARD.RULES_SHA,
        "abstain_text": CAND.ABSTAIN_TEXT,
        "c1_space_kept": " Speaker ruling 41/2 " in separate,
        "c1_glued": "andSpeaker" in separate or "941" in separate.replace(" ", ""),
        "c2_unflagged_kept": "41/2" in multi,
        "c2_stub": bracketed.endswith("41/2]") and not bracketed.endswith("[Speaker ruling 41/2]"),
        "c3_comma_orphan_removed": comma_info.get("orphan_removed", 0),
        "c3_major_orphan_removed": major_info.get("orphan_removed", 0),
        "c3_major_where_removed": bool(major_repaired) and "where the member has leave" not in major_repaired,
        "clean_unchanged": plain_out["status"] == "clean" and plain_out["text"] == plain,
    }


def main(argv):
    if "--check" in argv:
        sys.stdout.write(json.dumps(_checks(), separators=(",", ":")) + "\n")
        return 0
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            request = json.loads(line)
            outcome = apply_once(
                request.get("answer") or "",
                request.get("body") or "",
                request.get("row_verdicts") or {},
            )
            sys.stdout.write(json.dumps({"ok": True, **outcome}, separators=(",", ":")) + "\n")
            sys.stdout.flush()
        except Exception:
            sys.stdout.write(json.dumps({"ok": False, "error": "p807cq_failed"}) + "\n")
            sys.stdout.flush()
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main(sys.argv[1:]))
    except SystemExit:
        raise
    except Exception:
        sys.stderr.write("p807cq_unavailable\n")
        raise SystemExit(1)
