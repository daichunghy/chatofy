#!/usr/bin/env python3
"""ak-diagram doctor — probe required tools, report only, never install.

Dependencies are grouped by mode. The typed-IR compiler needs only node and the
vendored Pele bundle. The browser-backed paths (render.py PNG/DOM-SVG capture,
record.py MP4/GIF) also need Playwright, provisioned by
`ak skill install engineer/ak-diagram` and reported by `ak skill env`, and its
Chromium build.

Exit codes:
    0 — compiler deps present (browser deps are reported, not required).
    1 — a compiler dep is missing; message tells the user what to install.

Usage:
    python3 scripts/doctor.py            # human-readable report
    python3 scripts/doctor.py --json     # machine-readable JSON report
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

# Keep sibling imports working under `python -I`, which drops this folder from sys.path.
sys.path.insert(0, str(Path(__file__).resolve().parent))
import browser_runtime  # noqa: E402

SKILL_ROOT = Path(__file__).resolve().parent.parent
PELE_JS = SKILL_ROOT / "assets" / "pele.mjs"
MIN_NODE_MAJOR = 20
PW_BROWSERS_HINT = "PLAYWRIGHT_BROWSERS_PATH"


def _which(binary: str) -> str | None:
    return shutil.which(binary)


_IMPORT_PROBE = (
    "import playwright, playwright.sync_api\n"
    "print(playwright.__file__)\n"
    "print(playwright.sync_api.__file__)\n"
)


def _run_managed(py: str, code: str, timeout: int) -> subprocess.CompletedProcess:
    """Run code under the managed interpreter isolated from PYTHONPATH and the user site.

    Output is decoded with replacement so unreadable bytes never raise.
    """
    return subprocess.run(
        browser_runtime.managed_command(py, "-c", code),
        capture_output=True,
        timeout=timeout,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=browser_runtime.isolated_env(),
        check=False,
    )


def _imports_playwright(py: str, venv: Path) -> tuple[bool, str]:
    try:
        proc = _run_managed(py, _IMPORT_PROBE, 10)
    except (subprocess.TimeoutExpired, OSError) as exc:
        return False, f"probe failed: {exc}"
    if proc.returncode != 0:
        lines = proc.stderr.strip().splitlines()
        return False, lines[-1] if lines else "import failed"
    origins = [line.strip() for line in proc.stdout.splitlines() if line.strip()]
    outside = [o for o in origins if not browser_runtime.is_under(o, venv)]
    if len(origins) != 2 or outside:
        where = ", ".join(outside) or "an unknown location"
        return False, f"playwright resolved outside the managed env {venv} ({where})"
    return True, ""


def _playwright_python() -> tuple[str | None, str]:
    """Resolve Playwright exactly as render.py/record.py do: ask `ak skill env`.

    Returns (interpreter, "managed env") on success, else (None, problem) where
    problem is ak's explanation and next step.
    """
    result = browser_runtime.query_env()
    if result.status != "ok":
        return None, result.message
    ok, detail = _imports_playwright(result.interpreter, browser_runtime.venv_of(result))
    if not ok:
        return None, (
            f"{result.interpreter} cannot import playwright: {detail}.\n"
            f"Next: run `ak skill repair {browser_runtime.REF}`."
        )
    return result.interpreter, "managed env"


def _probe_playwright(found: tuple[str | None, str]) -> tuple[bool, str]:
    py, label_or_problem = found
    if py:
        return True, f"playwright present via {label_or_problem}: {py}"
    problem = " ".join(line.strip() for line in label_or_problem.splitlines() if line.strip())
    return False, f"playwright unavailable (needed only for PNG/SVG capture and video): {problem}"


def _browser_roots() -> list[Path]:
    """Playwright browser cache roots, most specific first.

    Honours PLAYWRIGHT_BROWSERS_PATH, then Playwright's per-OS default cache,
    then the legacy /opt/pw-browsers container path.
    """
    env = os.environ.get(PW_BROWSERS_HINT)
    if env and env != "0":
        return [Path(env)]
    home = Path.home()
    if sys.platform == "win32":
        local = os.environ.get("LOCALAPPDATA") or str(home / "AppData" / "Local")
        default = Path(local) / "ms-playwright"
    elif sys.platform == "darwin":
        default = home / "Library" / "Caches" / "ms-playwright"
    else:
        default = Path(os.environ.get("XDG_CACHE_HOME") or home / ".cache") / "ms-playwright"
    return [default, Path("/opt/pw-browsers")]


_LAUNCH_PROBE = (
    "from playwright.sync_api import sync_playwright\n"
    "with sync_playwright() as p:\n"
    "    b = p.chromium.launch(headless=True)\n"
    "    print(b.version)\n"
    "    b.close()\n"
)


def _probe_chromium_launch(py: str) -> tuple[bool, str]:
    """Launch the Chromium build this Playwright expects; only that proves it is usable."""
    try:
        proc = _run_managed(py, _LAUNCH_PROBE, 60)
    except (subprocess.TimeoutExpired, OSError) as exc:
        return False, f"chromium launch probe failed: {exc}"
    if proc.returncode == 0:
        return True, f"chromium {proc.stdout.strip()} launches via {py}"
    if "Executable doesn't exist" in proc.stderr:
        return False, f"chromium missing for this playwright: run `{browser_runtime.install_chromium_command(py)}`"
    lines = proc.stderr.strip().splitlines()
    return False, f"chromium launch failed: {lines[-1] if lines else 'unknown error'}"


def _probe_chromium() -> tuple[bool, str]:
    if os.environ.get(PW_BROWSERS_HINT) == "0":
        # Playwright keeps browsers inside its own package; the playwright probe covers it.
        return True, f"{PW_BROWSERS_HINT}=0: browsers live inside the playwright package"
    roots = _browser_roots()
    for root in roots:
        hits = sorted(c for c in root.glob("chromium*") if c.is_dir()) if root.is_dir() else []
        if hits:
            return True, f"chromium found: {hits[0]}"
    searched = ", ".join(str(r) for r in roots)
    return False, f"chromium not found under {searched} (set {PW_BROWSERS_HINT})"


def _probe_ffmpeg() -> tuple[bool, str]:
    ffmpeg = _which("ffmpeg")
    if ffmpeg:
        return True, f"ffmpeg on PATH: {ffmpeg}"
    candidates = [c for root in _browser_roots() if root.is_dir() for c in root.glob("ffmpeg*")]
    if candidates:
        return True, f"ffmpeg bundled: {candidates[0]}"
    return False, "ffmpeg missing (needed only for --video output)"


def _probe_pele() -> tuple[bool, str]:
    if PELE_JS.exists():
        size_kb = PELE_JS.stat().st_size // 1024
        return True, f"pele.mjs vendored ({size_kb} KB)"
    return False, (
        f"pele.mjs missing at {PELE_JS} — reinstall the skill "
        "(see references/vendoring-metadata.yaml for the pinned source)"
    )


def _probe_node() -> tuple[bool, str]:
    """Node runs the Pele bridge (.mmd input) and the typed-IR compiler."""
    node = _which("node")
    if not node:
        return False, f"node missing — install Node.js >= {MIN_NODE_MAJOR}"
    try:
        res = subprocess.run([node, "--version"], capture_output=True, text=True, errors="replace",
                             timeout=10, check=False)
    except (OSError, subprocess.TimeoutExpired) as exc:
        return False, f"node --version failed: {exc}"
    version = res.stdout.strip()
    try:
        major = int(version.lstrip("v").split(".")[0])
    except ValueError:
        return False, f"node version unreadable: {version!r}"
    if major < MIN_NODE_MAJOR:
        return False, f"node {version} too old — need >= {MIN_NODE_MAJOR}"
    return True, f"node {version}"


def _probe_mmdc() -> tuple[bool, str]:
    mmdc = _which("mmdc")
    if mmdc:
        return True, f"mmdc on PATH: {mmdc} (fast-path enabled)"
    return True, "mmdc absent — fine, HTML pipeline used instead"


# Typed-IR compilation and .mmd rendering are browser-free.
COMPILER_REQUIRED = ("pele_js", "node")
# PNG/DOM-SVG capture (render.py) and MP4/GIF recording (record.py) add these.
BROWSER_REQUIRED = ("playwright", "chromium")


def run_probes() -> dict:
    found = _playwright_python()
    probes = {
        "playwright": _probe_playwright(found),
        # With Playwright available, launch its expected build; otherwise the
        # cache scan is the best signal and the playwright entry already fails.
        "chromium": _probe_chromium_launch(found[0]) if found[0] else _probe_chromium(),
        "ffmpeg": _probe_ffmpeg(),
        "pele_js": _probe_pele(),
        "node": _probe_node(),
        "mmdc": _probe_mmdc(),
    }
    report = {
        name: {"ok": ok, "detail": detail}
        for name, (ok, detail) in probes.items()
    }
    report["_required_missing"] = [n for n in COMPILER_REQUIRED if not probes[n][0]]
    report["_browser_missing"] = [n for n in BROWSER_REQUIRED if not probes[n][0]]
    report["_ready"] = not report["_required_missing"]
    report["_browser_ready"] = report["_ready"] and not report["_browser_missing"]
    # Recording also encodes the captured frames with ffmpeg.
    report["_video_ready"] = report["_browser_ready"] and probes["ffmpeg"][0]
    return report


def _print_human(report: dict) -> None:
    print("ak-diagram — dependency report")
    print("-" * 40)
    for name, entry in report.items():
        if name.startswith("_"):
            continue
        mark = "OK " if entry["ok"] else "!! "
        print(f"{mark} {name:12s} {entry['detail']}")
    print("-" * 40)
    if report["_ready"]:
        print("READY — the typed-IR compiler has everything it needs.")
    else:
        print("MISSING — install the compiler deps above then re-run.")
    if report["_browser_ready"]:
        if report["_video_ready"]:
            print("BROWSER READY — PNG/SVG capture and video recording are available.")
        else:
            print("BROWSER READY — PNG/SVG capture is available; video recording also needs ffmpeg.")
    else:
        missing = ", ".join(report["_browser_missing"]) or "compiler deps"
        print(f"BROWSER UNAVAILABLE ({missing}) — only PNG/SVG capture and video need it.")
    print("Doctor never installs anything on your behalf.")


def main() -> int:
    parser = argparse.ArgumentParser(description="ak-diagram dep probe")
    parser.add_argument("--json", action="store_true", help="emit JSON")
    args = parser.parse_args()
    report = run_probes()
    if args.json:
        print(json.dumps(report, indent=2))
    else:
        _print_human(report)
    return 0 if report["_ready"] else 1


if __name__ == "__main__":
    sys.exit(main())
