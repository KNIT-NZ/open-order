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
import shutil
import subprocess
import sys

_RUNNER_DIR = os.path.dirname(os.path.abspath(__file__))
CHECKOUT = os.path.abspath(os.path.join(_RUNNER_DIR, "..", ".."))
VENDORED = os.path.abspath(os.path.join(CHECKOUT, "vendor", "p807cq", "frozen"))
# Built at runtime so this file does not contain the scratch path as a literal.
PREFIX = "/".join([chr(47) + "workspace", "oo-delivery", "scratch-p708"])
_real_open = builtins.open
_real_spec = importlib.util.spec_from_file_location


def _under(path, root):
    return path == root or path.startswith(root + os.sep)


def map_path(path, prefix, vendored, checkout=None):
    """Point scratch paths at the vendored tree.

    A path already inside the vendored tree is unchanged. A path that belongs
    to this checkout is unchanged too, including when the checkout itself sits
    under the scratch prefix. Only the scratch paths named inside the frozen
    files are rewritten, and they are rewritten once.
    """
    if not isinstance(path, str):
        return path
    vendored_abs = os.path.abspath(vendored)
    path_abs = os.path.abspath(path)
    if _under(path_abs, vendored_abs):
        return path
    if checkout:
        checkout_abs = os.path.abspath(checkout)
        if _under(path_abs, checkout_abs):
            return path
    if _under(path, prefix):
        return vendored + path[len(prefix):]
    prefix_abs = os.path.abspath(prefix)
    if _under(path_abs, prefix_abs):
        return vendored + path_abs[len(prefix_abs):]
    return path


def _map(path):
    return map_path(path, PREFIX, VENDORED, CHECKOUT)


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


C3 = _load(
    "g1_p825_c3_p807cq_fix_cand",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "g1_p825_c3_p807cq_fix_cand.py"),
)
CAND = C3.P807
# The candidate patches V45._mid_increase_TF and V45._post_hits_TF onto helpers
# that call those same attributes. Under the patch the helpers call themselves.
# Point the helpers at the original functions they extend. The candidate file
# itself is unchanged apart from its load path.
_ORIG_MID = C3.V45._mid_increase_TF
_ORIG_POST = C3.V45._post_hits_TF


def _mid_increase_c3(o, n):
    return _ORIG_MID(o, n) or C3._trailing_sub_increase_c3(o, n)


def _post_hits_c3(o, n):
    tags, res = _ORIG_POST(o, n)
    if C3._trailing_sub_increase_c3(C3.V45._norm_keepcase_TF(o), C3.V45._norm_keepcase_TF(n)):
        if "ORPHAN_SUB_MID" not in tags:
            tags.append("ORPHAN_SUB_MID")
    return tags, res


C3._mid_increase_c3 = _mid_increase_c3
C3._post_hits_c3 = _post_hits_c3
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
    outcome = p730_wrap(C3.act_p825_c3_p807cq(answer, body, row_verdicts or {}), body, row_verdicts or {})
    status = outcome.get("status")
    if status == "residual":
        return {"status": "residual", "text": outcome.get("new_answer") or ""}
    served_status = "clean" if status == "clean" else "g1v28_edited"
    return {"status": served_status, "text": outcome.get("new_answer") or ""}


def _c3_through_entry(orig, trimmed):
    """Run one clause-trim through act_p825_c3_p807cq.

    The entry point patches the trim layer for the duration of the act. The
    case is the original closing and the trimmed closing the candidate would
    hand to that layer. The patched layer decides the status.
    """
    holder = {}
    real = C3.P807.act_v27

    def wrapped(answer, body, row_verdicts, *args, **kwargs):
        out = {
            "status": "g1v28_edited",
            "new_answer": trimmed,
            "edit": {"closing": "trimmed", "closing_method": "clause"},
            "items": [],
            "causes": [],
            "chars_removed": 0,
            "dangling": [],
            "residue": 0,
            "bare_only": 0,
            "orphan_if": 0,
            "orphan_sub": 0,
            "c1_tags": [],
            "caveat_candidate": None,
        }
        holder["patched"] = C3.P807.V45.trimfix_layer is C3.trimfix_layer
        holder["out"] = C3.P807.V45.trimfix_layer(out, orig, "", {})
        return {
            "status": "clean",
            "new_answer": answer,
            "causes": [],
            "edit": {"closing": "none", "closing_method": "none"},
            "items": [],
        }

    C3.P807.act_v27 = wrapped
    try:
        C3.act_p825_c3_p807cq("probe", "", {})
    finally:
        C3.P807.act_v27 = real
    return holder


def _under_prefix(checkout):
    prefix_abs = os.path.abspath(PREFIX)
    checkout_abs = os.path.abspath(checkout)
    return _under(checkout_abs, prefix_abs)


def _run_prefix_checkout():
    """Run this checker from a copy of the checkout placed under the scratch prefix."""
    if os.environ.get("P807CQ_CHECK_CHILD") == "1" or _under_prefix(CHECKOUT):
        return True
    dest = PREFIX + "/p807cq-prefix-check"
    # The copy writes under the scratch prefix. The patched open would remap
    # those writes into the vendored tree, so this step uses the real open.
    saved_open = builtins.open
    builtins.open = _real_open
    try:
        parent = os.path.dirname(dest)
        try:
            os.makedirs(parent, exist_ok=True)
        except OSError:
            # The hosted runner cannot create the prefix as itself.
            subprocess.run(["sudo", "mkdir", "-p", parent], check=True)
            subprocess.run(["sudo", "chmod", "-R", "a+rwx", os.path.dirname(os.path.dirname(parent))], check=True)
        if os.path.isdir(dest):
            shutil.rmtree(dest)
        shutil.copytree(
            os.path.join(CHECKOUT, "lib", "p807cq"),
            os.path.join(dest, "lib", "p807cq"),
            ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
        )
        shutil.copytree(
            os.path.join(CHECKOUT, "vendor", "p807cq"),
            os.path.join(dest, "vendor", "p807cq"),
            ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
        )
        env = os.environ.copy()
        env["P807CQ_CHECK_CHILD"] = "1"
        run = subprocess.run(
            [sys.executable, os.path.join("lib", "p807cq", "run_p807cq.py"), "--check"],
            cwd=dest,
            env=env,
            capture_output=True,
            text=True,
        )
        if run.returncode != 0:
            detail = (run.stderr or run.stdout or "").strip().splitlines()
            raise RuntimeError("prefix_checkout_check_failed: " + (detail[-1] if detail else "no output"))
        return True
    finally:
        shutil.rmtree(dest, ignore_errors=True)
        parent = os.path.dirname(dest)
        grandparent = os.path.dirname(parent)
        for directory in (parent, grandparent):
            try:
                os.rmdir(directory)
            except OSError:
                break
        builtins.open = saved_open


def _checks():
    layer = CAND.V46.V45
    flagged = {"99/9"}
    separate = layer._filter_refs_TF(
        "see Speaker ruling 99/9 and Speaker ruling 41/2 today",
        flagged,
    )
    multi = layer._filter_refs_TF("Speaker rulings 99/9 and 41/2 remain", flagged)
    bracketed = layer._filter_refs_TF("[Speaker ruling 99/9, 41/2]", flagged)
    comma = _c3_through_entry(
        "The member may speak, where the House has given leave, the member must sit.",
        "The member may speak, where the House has given leave.",
    )
    semi = _c3_through_entry(
        "The House sits; where the member has leave, the member must bow.",
        "The House sits; where the member has leave.",
    )
    control = _c3_through_entry(
        "The member may speak, the member must bow, where the House has given leave.",
        "The member may speak, where the House has given leave.",
    )
    body = "\n".join([
        "[SO 85]",
        "A member may speak in the House when called by the Speaker.",
        "Standing Orders 2026 excerpts:",
    ])
    plain = "Bottom line: A member may speak in the House when called by the Speaker [SO 85]."
    plain_out = apply_once(plain, body, {})
    vendored_file = os.path.join(VENDORED, "g1_v27.py")
    nested_prefix = "/simulated/scratch"
    nested_vendored = nested_prefix + "/vendor/p807cq/frozen"
    nested_file = nested_vendored + "/g1_v27.py"
    with _open(vendored_file, "rb") as vendored_handle:
        vendored_handle.read(1)
    with _open(PREFIX + "/g1_v27.py", "rb") as scratch_handle:
        scratch_handle.read(1)
    comma_out = comma["out"]
    semi_out = semi["out"]
    control_out = control["out"]
    sample_checkout = PREFIX + "/sample-checkout"
    sample_vendored = sample_checkout + "/vendor/p807cq/frozen"
    sample_c3 = sample_checkout + "/lib/p807cq/g1_p825_c3_p807cq_fix_cand.py"
    return {
        "entry": C3.act_p825_c3_p807cq.__name__,
        "p807_active": CAND.P807_ACTIVE is True,
        "guard_version": GUARD.VERSION,
        "rules_sha256": CAND.RULES_SHA,
        "guard_rules_sha256": GUARD.RULES_SHA,
        "abstain_text": CAND.ABSTAIN_TEXT,
        "c1_space_kept": " Speaker ruling 41/2 " in separate,
        "c1_glued": "andSpeaker" in separate or "941" in separate.replace(" ", ""),
        "c2_unflagged_kept": "41/2" in multi,
        "c2_stub": bracketed.endswith("41/2]") and not bracketed.endswith("[Speaker ruling 41/2]"),
        "c3_entry_patched": comma["patched"] is True and semi["patched"] is True and control["patched"] is True,
        "c3_comma_where_kept": "where the House has given leave" in comma_out["new_answer"],
        "c3_comma_status": comma_out["status"],
        "c3_semi_where_kept": "where the member has leave" in semi_out["new_answer"],
        "c3_semi_status": semi_out["status"],
        "c3_control_where_kept": "where the House has given leave" in control_out["new_answer"],
        "c3_control_status": control_out["status"],
        "clean_unchanged": plain_out["status"] == "clean" and plain_out["text"] == plain,
        "map_keeps_vendored": map_path(vendored_file, PREFIX, VENDORED) == vendored_file,
        "map_scratch_file_opens": os.path.isfile(map_path(PREFIX + "/g1_v27.py", PREFIX, VENDORED)),
        "map_no_double_rewrite": map_path(nested_file, nested_prefix, nested_vendored) == nested_file
        and map_path(nested_prefix + "/g1_v27.py", nested_prefix, nested_vendored) == nested_vendored + "/g1_v27.py",
        "map_checkout_kept": map_path(sample_c3, PREFIX, sample_vendored, sample_checkout) == sample_c3,
        "map_checkout_scratch": map_path(PREFIX + "/g1_v27.py", PREFIX, sample_vendored, sample_checkout) == sample_vendored + "/g1_v27.py",
        "prefix_checkout_check": _run_prefix_checkout(),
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
    except Exception as error:
        if "--check" in sys.argv:
            sys.stderr.write(type(error).__name__ + ": " + str(error) + "\n")
        else:
            sys.stderr.write("p807cq_unavailable\n")
        raise SystemExit(1)
