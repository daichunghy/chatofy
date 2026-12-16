#!/usr/bin/env python3
"""Run ak-diagram's browser paths only inside the AgentKit-managed Playwright env.

Only the browser-backed legacy paths need this: PNG and DOM-SVG capture in
render.py and MP4/GIF capture in record.py. The typed-IR compiler
(scripts/compiler/compile.mjs) is pure Node and never imports this module.

`ak skill install engineer/ak-diagram` builds the environment that skill.yaml
declares. This module never reads that environment's record: it asks ak with
`ak skill env engineer/ak-diagram --skill-dir <this skill> --json`, which runs
the same checks as `ak skill verify`, and uses the interpreter ak returns only
when the status is ok. Anything else stops with exit 4 and the next step ak
names (install, repair or upgrading ak). A Playwright that merely imports from
the current interpreter is never used.
"""

from __future__ import annotations

import importlib.util
import json
import os
import shlex
import shutil
import subprocess
import sys
from pathlib import Path
from typing import NamedTuple

KIT = "engineer"
SKILL = "ak-diagram"
REF = f"{KIT}/{SKILL}"
# This skill's own directory: the installed copy, or kits/engineer/skills/ak-diagram.
SKILL_DIR = Path(__file__).resolve().parent.parent
# The `ak skill env --json` envelope this module understands.
ENV_KIND = "skill.runtime_env"
ENV_SCHEMA_VERSION = 1
AK_TIMEOUT_S = 60
# Exit status for an unmet dependency, matching ak's convention.
EXIT_UNMET_DEP = 4
# Set on the re-run so a broken managed env cannot loop.
REEXEC_ENV = "AK_DIAGRAM_MANAGED_REEXEC"
UPGRADE_AK = (
    "Next: install or upgrade the AgentKit CLI (`ak update`, or reinstall it), "
    "then re-run this command. Set AGENTKIT_BIN to an absolute ak path if it lives elsewhere."
)
BROWSER_FREE = (
    "The browser-free paths need none of this: node scripts/compiler/compile.mjs "
    "(HTML or SVG), render.py --no-png on .mmd input, and render.py --dry-run."
)


class EnvResult(NamedTuple):
    """What ak said about this skill's managed env.

    status is ak's status (ok, missing, corrupt, unknown) or "ak-error" when
    ak could not be run or its answer could not be used. interpreter and venv
    are set only for ok; message is the user-facing explanation otherwise.
    """

    status: str
    interpreter: str = ""
    venv: str = ""
    message: str = ""


def find_ak() -> str | None:
    """Locate ak like the kit hooks do: AGENTKIT_BIN, then ~/.local/bin, then PATH.

    An absolute AGENTKIT_BIN is authoritative: when it does not exist there is
    no ak, never a fall-through to another install.
    """
    override = os.environ.get("AGENTKIT_BIN", "")
    if override and os.path.isabs(override):
        return override if os.path.isfile(override) else None
    exe = "ak.exe" if sys.platform == "win32" else "ak"
    home = Path.home()
    local = home / "bin" / exe if sys.platform == "win32" else home / ".local" / "bin" / exe
    if local.is_file():
        return str(local)
    return shutil.which(exe)


def _first_line(text: str) -> str:
    lines = [line for line in (text or "").strip().splitlines() if line.strip()]
    return lines[0].strip() if lines else ""


def _ak_error(detail: str) -> EnvResult:
    return EnvResult("ak-error", message=f"ak could not report the managed environment: {detail}")


def _old_ak(ak: str, detail: str) -> EnvResult:
    note = f" ({detail})" if detail else ""
    return EnvResult(
        "ak-error",
        message=f"{ak} does not support `ak skill env`{note}; this skill needs a newer AgentKit CLI.\n{UPGRADE_AK}",
    )


def _error_envelope_text(payload: object) -> str:
    """The error text and remediation steps of an ak error envelope, if it is one."""
    if not isinstance(payload, dict) or not isinstance(payload.get("error"), str):
        return ""
    text = payload["error"]
    remediation = payload.get("remediation")
    steps = remediation.get("steps") if isinstance(remediation, dict) else None
    if isinstance(steps, list):
        for step in steps:
            if isinstance(step, str):
                text += f"\n  {step}"
            elif isinstance(step, dict):
                parts = [str(step[k]) for k in ("description", "command") if isinstance(step.get(k), str)]
                if parts:
                    text += "\n  " + ": ".join(parts)
    return text


def _from_payload(payload: object, code: int) -> EnvResult:
    """Read a skill.runtime_env envelope written on exit 0 or 1."""
    if not isinstance(payload, dict):
        return _ak_error("its --json output is not a JSON object")
    if payload.get("schema_version") != ENV_SCHEMA_VERSION:
        return _ak_error(
            f"unsupported schema_version {payload.get('schema_version')!r} "
            f"(this skill reads {ENV_SCHEMA_VERSION}); update the skill and ak together"
        )
    if payload.get("kind") != ENV_KIND:
        error = _error_envelope_text(payload)
        if error:
            return _ak_error(error)
        return _ak_error(f"unexpected envelope kind {payload.get('kind')!r} (want {ENV_KIND})")
    data = payload.get("data")
    if not isinstance(data, dict):
        return _ak_error("the envelope has no data object")
    status = data.get("status")
    if status == "ok":
        python = data.get("python")
        interpreter = python.get("interpreter") if isinstance(python, dict) else None
        venv = python.get("venv") if isinstance(python, dict) else None
        if code != 0 or not isinstance(interpreter, str) or not os.path.isabs(interpreter):
            return _ak_error(f"status ok without a usable Python interpreter (exit {code})")
        return EnvResult("ok", interpreter=interpreter, venv=venv if isinstance(venv, str) else "")
    if status in ("missing", "corrupt", "unknown"):
        reason = data.get("reason") if isinstance(data.get("reason"), str) else ""
        nxt = data.get("next") if isinstance(data.get("next"), str) else ""
        if not nxt:
            nxt = f"Run `ak skill {'install' if status == 'missing' else 'repair'} {REF}`."
        why = f" ({reason})" if reason else ""
        return EnvResult(status, message=f"the managed environment is {status}{why}.\nNext: {nxt}")
    return _ak_error(f"unknown status {status!r}")


def query_env() -> EnvResult:
    """Ask ak for this skill's verified runtime env. Never raises, never exits."""
    ak = find_ak()
    if ak is None:
        where = os.environ.get("AGENTKIT_BIN") or "AGENTKIT_BIN, ~/.local/bin or PATH"
        return EnvResult(
            "ak-error",
            message=f"the AgentKit CLI (ak) was not found ({where}); it provisions Playwright for this skill.\n"
            f"{UPGRADE_AK}",
        )
    cmd = [ak, "skill", "env", REF, "--skill-dir", str(SKILL_DIR), "--json"]
    try:
        # Bytes, not text: ak's output is decoded below so unreadable bytes become
        # an ak error instead of a UnicodeDecodeError traceback.
        proc = subprocess.run(cmd, capture_output=True, timeout=AK_TIMEOUT_S, check=False)
    except subprocess.TimeoutExpired:
        return _ak_error(f"`{' '.join(cmd)}` did not answer within {AK_TIMEOUT_S}s")
    except OSError as exc:
        return _ak_error(f"cannot run {ak}: {exc}")
    code = proc.returncode
    # stderr only feeds messages, so it never fails; stdout must be valid UTF-8 JSON.
    stderr = (proc.stderr or b"").decode("utf-8", errors="replace")
    try:
        stdout = (proc.stdout or b"").decode("utf-8")
    except UnicodeDecodeError as exc:
        return _ak_error(
            f"ak returned unreadable output (stdout is not UTF-8 at byte {exc.start}, exit {code}); "
            f"run `{ak} skill env {REF} --json` to see it, then reinstall or upgrade ak.\n{UPGRADE_AK}"
        )
    try:
        payload = json.loads(stdout) if stdout.strip() else None
    except ValueError:
        payload = None
    error = _error_envelope_text(payload)
    is_env = isinstance(payload, dict) and payload.get("kind") == ENV_KIND
    said = "" if is_env else (error + "\n" + stderr + "\n" + stdout).lower()
    if "unknown command" in said or "unknown flag" in said or "unknown shorthand flag" in said:
        return _old_ak(ak, _first_line(error or stderr))
    if code == 2:
        # The arguments are fixed, so a usage failure means this ak does not know them.
        return _old_ak(ak, _first_line(error or stderr))
    if code in (4, 5):
        what = "declares no runtime" if code == 4 else "was not found"
        detail = error or _first_line(stderr) or f"exit {code}"
        return EnvResult(
            "ak-error",
            message=f"ak says this skill copy ({SKILL_DIR}) {what}: {detail}\n"
            f"Next: reinstall or update ak-diagram so its skill.yaml ships beside SKILL.md, "
            f"then run `ak skill install {REF}`.",
        )
    if code not in (0, 1):
        return _ak_error(error or _first_line(stderr) or f"exit {code}")
    if payload is None:
        return _ak_error(f"its --json output is not JSON (exit {code}): {_first_line(stdout) or 'empty'}")
    return _from_payload(payload, code)


def guidance(result: EnvResult, feature: str) -> str:
    return (
        f"ak-diagram: {feature} needs Playwright from the AgentKit-managed environment, "
        f"but {result.message}\n{BROWSER_FREE}"
    )


def _running_in(result: EnvResult) -> bool:
    """True when this process already runs from the managed venv ak returned."""
    try:
        return Path(sys.prefix).resolve() == venv_of(result).resolve()
    except OSError:
        return False


def venv_of(result: EnvResult) -> Path:
    return Path(result.venv or str(Path(result.interpreter).parent.parent))


# Variables that make an interpreter import code from outside its own env.
# The managed interpreter also runs with -I, which ignores them and the user
# site; dropping them keeps them away from any process it starts too.
_IMPORT_ENV = ("PYTHONPATH", "PYTHONHOME", "PYTHONSTARTUP", "PYTHONUSERBASE")


def isolated_env(extra: dict[str, str] | None = None) -> dict[str, str]:
    """os.environ without the variables that redirect Python imports."""
    env = {k: v for k, v in os.environ.items() if k not in _IMPORT_ENV}
    env.update(extra or {})
    return env


def managed_command(interpreter: str, *args: str) -> list[str]:
    """Run the managed interpreter isolated: -I ignores PYTHON* variables and the user site."""
    return [interpreter, "-I", *args]


def is_under(path: str | None, root: Path) -> bool:
    if not path:
        return False
    try:
        Path(path).resolve().relative_to(root.resolve())
    except (OSError, ValueError):
        return False
    return True


def _playwright_origin(venv: Path) -> tuple[bool, str]:
    """Check that Playwright resolves inside the verified venv, then import it.

    The package location is found without running it, so a Playwright that
    PYTHONPATH or the user site would shadow in is reported, never executed.
    Returns (usable, problem).
    """
    try:
        spec = importlib.util.find_spec("playwright")
    except (ImportError, ValueError) as exc:
        return False, f"it cannot locate Playwright ({exc})"
    if spec is None:
        return False, "it cannot import Playwright (no module named 'playwright')"
    locations = list(spec.submodule_search_locations or []) or [spec.origin]
    outside = [loc for loc in locations if not is_under(loc, venv)]
    if outside:
        return False, (
            f"Playwright resolves to {outside[0] or 'an unknown location'}, outside the managed "
            f"env {venv} (check PYTHONPATH and user site-packages)"
        )
    try:
        import playwright.sync_api  # type: ignore  # noqa: F401
    except ImportError as exc:
        return False, f"it cannot import Playwright ({exc})"
    origin = getattr(sys.modules.get("playwright.sync_api"), "__file__", None)
    if not is_under(origin, venv):
        return False, f"playwright.sync_api was imported from {origin or 'an unknown location'}, outside {venv}"
    return True, ""


def _fail(message: str) -> None:
    print(message, file=sys.stderr)
    sys.exit(EXIT_UNMET_DEP)


def ensure_playwright(feature: str) -> None:
    """Return only inside the verified managed env that imports Playwright.

    Otherwise re-run once under ak's interpreter, or exit 4 with ak's guidance.
    """
    result = query_env()
    if result.status != "ok":
        _fail(guidance(result, feature))
    if _running_in(result):
        usable, problem = _playwright_origin(venv_of(result))
        if usable:
            return
        _fail(
            f"ak-diagram: {feature} needs Playwright from {result.interpreter}, but {problem}.\n"
            f"Next: unset PYTHONPATH and re-run this command; if it persists, run `ak skill repair {REF}`."
        )
    if os.environ.get(REEXEC_ENV) == "1":
        _fail(
            f"ak-diagram: the re-run did not start from {result.interpreter}.\n"
            f"Next: run `ak skill repair {REF}`, then re-run this command."
        )
    env = isolated_env({REEXEC_ENV: "1"})
    script = str(Path(sys.argv[0]).resolve())
    try:
        proc = subprocess.run(managed_command(result.interpreter, script, *sys.argv[1:]), env=env, check=False)
    except OSError as exc:
        _fail(
            f"ak-diagram: cannot start the managed interpreter {result.interpreter}: {exc}.\n"
            f"Next: run `ak skill repair {REF}`, then re-run this command."
        )
        return
    sys.exit(proc.returncode)


def install_chromium_command(interpreter: str) -> str:
    """The isolated command that downloads the Chromium build this env's Playwright expects.

    Quoted for the user's shell, so an interpreter path with spaces stays one argument.
    """
    argv = managed_command(interpreter, "-m", "playwright", "install", "chromium")
    return subprocess.list2cmdline(argv) if sys.platform == "win32" else shlex.join(argv)


def chromium_guidance(detail: str) -> str:
    return (
        f"ak-diagram: Playwright cannot find its Chromium build ({_first_line(detail)}).\n"
        f"Next: run `{install_chromium_command(str(Path(sys.executable)))}`, then re-run this command."
    )


def launch_chromium(playwright, args: list[str]):
    """Launch headless Chromium; a missing browser build exits with install guidance."""
    from playwright.sync_api import Error as PlaywrightError  # type: ignore

    try:
        return playwright.chromium.launch(headless=True, args=args)
    except PlaywrightError as exc:
        if "Executable doesn't exist" not in str(exc):
            raise
        print(chromium_guidance(str(exc)), file=sys.stderr)
        sys.exit(EXIT_UNMET_DEP)
