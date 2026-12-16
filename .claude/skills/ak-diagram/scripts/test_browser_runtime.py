"""ak-diagram's browser paths ask `ak skill env` for the managed Playwright env."""

from __future__ import annotations

import contextlib
import importlib.util
import io
import json
import os
import shlex
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SCRIPTS = Path(__file__).resolve().parent
SKILL_DIR = SCRIPTS.parent
REF = "engineer/ak-diagram"


def _load(name: str, filename: str):
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


browser_runtime = _load("ak_diagram_browser_runtime", "browser_runtime.py")
doctor = _load("ak_diagram_doctor_for_runtime", "doctor.py")

FAKE_SYNC_API = (
    "class Error(Exception):\n    pass\n\n"
    "def sync_playwright():\n    raise RuntimeError('ambient playwright was used')\n"
)
ENV_VARS = ("AGENTKIT_BIN", "PYTHONPATH", "PYTHONHOME", "PYTHONSTARTUP", "PYTHONUSERBASE",
            browser_runtime.REEXEC_ENV)


def _envelope(status: str, **data) -> str:
    payload = {"kit": "engineer", "skill": "ak-diagram", "status": status}
    payload.update(data)
    return json.dumps({"schema_version": 1, "kind": browser_runtime.ENV_KIND, "data": payload})


def _ok(interpreter: str, venv: str) -> str:
    return _envelope("ok", reason="", env_kind="python", cache_dir=str(Path(venv).parent),
                     python={"venv": venv, "interpreter": interpreter})


def _raw(text: str | bytes) -> bytes:
    return text if isinstance(text, bytes) else text.encode("utf-8")


def _write_fake_ak(root: Path, stdout: str | bytes, code: int, stderr: str | bytes = "") -> Path:
    """A stub ak that prints fixed output (text or raw bytes), records its arguments and exits with code."""
    root.mkdir(parents=True, exist_ok=True)
    out = root / "stdout.txt"
    err = root / "stderr.txt"
    out.write_bytes(_raw(stdout))
    err.write_bytes(_raw(stderr))
    if sys.platform == "win32":
        stub = root / "ak.cmd"
        stub.write_text(f'@type "{out}"\r\n@type "{err}" 1>&2\r\n@exit /b {code}\r\n', encoding="utf-8")
    else:
        stub = root / "ak"
        stub.write_text(
            "#!/bin/sh\n"
            f"printf '%s\\n' \"$@\" > '{root / 'args.txt'}'\n"
            f"cat '{out}'\ncat '{err}' >&2\nexit {code}\n",
            encoding="utf-8",
        )
        stub.chmod(0o755)
    return stub


def _marker_playwright_dir(root: Path, name: str = "marked") -> tuple[Path, Path]:
    """A Playwright package that records being imported by writing a marker file.

    Returns (sys.path entry, marker path). The guard must never import it.
    """
    marker = root / f"{name}-imported.txt"
    pkg = root / name / "playwright"
    pkg.mkdir(parents=True)
    (pkg / "__init__.py").write_text(
        f"open({str(marker)!r}, 'w').write(__file__)\n", encoding="utf-8")
    (pkg / "sync_api.py").write_text(FAKE_SYNC_API, encoding="utf-8")
    return pkg.parent, marker


def _write_recording_python(root: Path, code: int = 7) -> Path:
    """A stub interpreter that records its argv and environment, then exits with code."""
    stub = root / "venv" / "bin" / "python"
    stub.parent.mkdir(parents=True)
    stub.write_text(
        "#!/bin/sh\n"
        f"printf '%s\\n' \"$@\" > '{root / 'py-args.txt'}'\n"
        f"env > '{root / 'py-env.txt'}'\n"
        f"exit {code}\n",
        encoding="utf-8",
    )
    stub.chmod(0o755)
    return stub


ISOLATION_VARS = ("PYTHONPATH", "PYTHONHOME", "PYTHONSTARTUP", "PYTHONUSERBASE")


def _fake_playwright_dir(root: Path) -> Path:
    """A Playwright the current interpreter can import, outside managed state."""
    pkg = root / "ambient" / "playwright"
    pkg.mkdir(parents=True)
    (pkg / "__init__.py").write_text("", encoding="utf-8")
    (pkg / "sync_api.py").write_text(FAKE_SYNC_API, encoding="utf-8")
    return pkg.parent


class _FakeAkCase(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self._saved = {k: os.environ.get(k) for k in ENV_VARS}
        for key in ENV_VARS:
            os.environ.pop(key, None)

    def tearDown(self):
        for key, value in self._saved.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
        self._tmp.cleanup()

    def use_ak(self, stdout: str, code: int, stderr: str = "") -> Path:
        stub = _write_fake_ak(self.root / "fake-ak", stdout, code, stderr)
        os.environ["AGENTKIT_BIN"] = str(stub)
        return stub


# (name, stdout, exit code, stderr, expected status, text the message must contain)
QUERY_CASES = [
    ("missing", _envelope("missing", reason="record_missing",
                          next=f"Run `ak skill install {REF}`."), 1, "",
     "missing", f"ak skill install {REF}"),
    ("corrupt", _envelope("corrupt", reason="runtime_hash_mismatch",
                          next=f"Run `ak skill repair {REF}`."), 1, "",
     "corrupt", f"ak skill repair {REF}"),
    ("corrupt without next", _envelope("corrupt", reason="x"), 1, "", "corrupt", f"ak skill repair {REF}"),
    ("unknown", _envelope("unknown", reason="feature_disabled",
                          next="The skill runtime is disabled; run "
                               "`ak config prefs set features.skill_runtime true`."), 1, "",
     "unknown", "features.skill_runtime"),
    ("old ak unknown command",
     json.dumps({"schema_version": 1, "error": 'unknown command "env" for "ak skill"',
                 "error_code": "unknown", "exit_code": 1}), 1, "",
     "ak-error", "newer AgentKit CLI"),
    ("old ak plain stderr", "", 1, 'Error: unknown command "env" for "ak skill"\n', "ak-error", "ak update"),
    ("old ak usage exit", json.dumps({"schema_version": 1, "error": "unknown flag: --skill-dir",
                                      "error_code": "validation_failed", "exit_code": 2}), 2, "",
     "ak-error", "newer AgentKit CLI"),
    ("garbage stdout", "this is not json\n", 0, "", "ak-error", "not JSON"),
    ("empty stdout", "", 1, "", "ak-error", "not JSON"),
    ("json array", "[1, 2]", 0, "", "ak-error", "not a JSON object"),
    ("wrong kind", json.dumps({"schema_version": 1, "kind": "skill.verify", "data": {"status": "ok"}}), 0, "",
     "ak-error", "unexpected envelope kind"),
    ("unknown schema version", json.dumps({"schema_version": 2, "kind": browser_runtime.ENV_KIND,
                                           "data": {"status": "ok"}}), 0, "",
     "ak-error", "unsupported schema_version"),
    ("missing data", json.dumps({"schema_version": 1, "kind": browser_runtime.ENV_KIND}), 0, "",
     "ak-error", "no data object"),
    ("unknown status", _envelope("sideways"), 1, "", "ak-error", "unknown status"),
    ("ok without interpreter", _envelope("ok"), 0, "", "ak-error", "without a usable Python interpreter"),
    ("ok with relative interpreter", _envelope("ok", python={"venv": "v", "interpreter": "v/bin/python"}), 0, "",
     "ak-error", "without a usable Python interpreter"),
    ("ok on a failing exit", _ok("/abs/venv/bin/python", "/abs/venv"), 1, "",
     "ak-error", "without a usable Python interpreter"),
    ("error envelope on exit 1", json.dumps({"schema_version": 1, "error": "env: read cache: denied",
                                             "error_code": "unknown", "exit_code": 1}), 1, "",
     "ak-error", "env: read cache: denied"),
    ("no runtime block", json.dumps({"schema_version": 1, "error": "ak skill: skill declares no runtime block",
                                     "error_code": "unknown", "exit_code": 4}), 4, "",
     "ak-error", "declares no runtime"),
    ("skill not found", "", 5, "ak skill: not found: no skill.yaml in --skill-dir\n", "ak-error", "was not found"),
    ("crash exit", "", 3, "panic: boom\n", "ak-error", "panic: boom"),
]


class QueryEnvTest(_FakeAkCase):
    def test_statuses_and_ak_failures(self):
        for name, stdout, code, stderr, status, needle in QUERY_CASES:
            with self.subTest(name):
                self.use_ak(stdout, code, stderr)
                result = browser_runtime.query_env()
                self.assertEqual(result.status, status, result.message)
                self.assertIn(needle, result.message)
                self.assertEqual(result.interpreter, "")

    def test_ok_returns_aks_interpreter_without_reading_disk(self):
        # The interpreter does not exist: the guard trusts ak's verified answer.
        self.use_ak(_ok("/nowhere/venv/bin/python", "/nowhere/venv"), 0)
        result = browser_runtime.query_env()
        self.assertEqual(result.status, "ok", result.message)
        self.assertEqual(result.interpreter, "/nowhere/venv/bin/python")
        self.assertEqual(result.venv, "/nowhere/venv")

    @unittest.skipIf(sys.platform == "win32", "the posix stub records its arguments")
    def test_asks_for_this_skill_dir_in_json(self):
        stub = self.use_ak(_envelope("missing"), 1)
        browser_runtime.query_env()
        args = (stub.parent / "args.txt").read_text(encoding="utf-8").splitlines()
        self.assertEqual(args, ["skill", "env", REF, "--skill-dir", str(SKILL_DIR), "--json"])

    def test_missing_ak_says_to_install_or_upgrade(self):
        os.environ["AGENTKIT_BIN"] = str(self.root / "no-such-ak")
        result = browser_runtime.query_env()
        self.assertEqual(result.status, "ak-error")
        self.assertIn("was not found", result.message)
        self.assertIn("ak update", result.message)

    def test_absolute_agentkit_bin_is_authoritative(self):
        os.environ["AGENTKIT_BIN"] = str(self.root / "no-such-ak")
        self.assertIsNone(browser_runtime.find_ak())
        stub = self.use_ak("", 0)
        self.assertEqual(browser_runtime.find_ak(), str(stub))


class UnreadableAkOutputTest(_FakeAkCase):
    """Bytes ak prints that are not UTF-8 never raise out of the guard."""

    def test_non_utf8_stdout_is_an_ak_error(self):
        for code in (0, 1):
            with self.subTest(exit=code):
                self.use_ak(b"\xff\xfe{not utf-8", code)
                result = browser_runtime.query_env()
                self.assertEqual(result.status, "ak-error", result.message)
                self.assertIn("ak returned unreadable output", result.message)
                self.assertEqual(result.interpreter, "")

    def test_non_utf8_stderr_beside_valid_json_is_read(self):
        self.use_ak(_ok("/abs/venv/bin/python", "/abs/venv"), 0, b"warning: \xff\xfe\n")
        result = browser_runtime.query_env()
        self.assertEqual(result.status, "ok", result.message)
        self.assertEqual(result.interpreter, "/abs/venv/bin/python")
        self.use_ak(_envelope("missing", next=f"Run `ak skill install {REF}`."), 1, b"\xff\n")
        self.assertEqual(browser_runtime.query_env().status, "missing")

    def test_non_utf8_stderr_on_a_failing_ak_is_replaced(self):
        self.use_ak("", 3, b"panic: \xff boom\n")
        result = browser_runtime.query_env()
        self.assertEqual(result.status, "ak-error")
        self.assertIn("panic: \ufffd boom", result.message)

    def test_ensure_playwright_exits_4_without_a_traceback(self):
        self.use_ak(b"\xff", 0)
        with self.assertRaises(SystemExit) as caught:
            browser_runtime.ensure_playwright("test")
        self.assertEqual(caught.exception.code, browser_runtime.EXIT_UNMET_DEP)


class EnsurePlaywrightTest(_FakeAkCase):
    """ensure_playwright trusts only the env ak verified, and only Playwright from inside it.

    Every test has an importable ambient Playwright first on sys.path that writes
    a marker file when imported; the guard must never import it.
    """

    def setUp(self):
        super().setUp()
        self._saved_modules = {k: sys.modules.pop(k, None) for k in ("playwright", "playwright.sync_api")}
        self._saved_path = list(sys.path)
        self.ambient, self.marker = _marker_playwright_dir(self.root, "ambient")
        sys.path.insert(0, str(self.ambient))
        self.venv = self.root / "venv"

    def tearDown(self):
        sys.path[:] = self._saved_path
        for key, module in self._saved_modules.items():
            if module is None:
                sys.modules.pop(key, None)
            else:
                sys.modules[key] = module
        self.assertFalse(self.marker.exists(), "the guard imported the ambient Playwright")
        super().tearDown()

    def _exit(self) -> tuple[int, str]:
        err = io.StringIO()
        with self.assertRaises(SystemExit) as caught, contextlib.redirect_stderr(err):
            browser_runtime.ensure_playwright("test")
        return caught.exception.code, err.getvalue()

    def _venv_playwright(self) -> None:
        """A Playwright installed inside the managed venv, on sys.path after the ambient one."""
        site = self.venv / "lib" / "site-packages"
        pkg = site / "playwright"
        pkg.mkdir(parents=True)
        (pkg / "__init__.py").write_text("", encoding="utf-8")
        (pkg / "sync_api.py").write_text(FAKE_SYNC_API, encoding="utf-8")
        sys.path.remove(str(self.ambient))
        sys.path.insert(0, str(site))

    def test_every_non_ok_answer_exits_4_despite_ambient_playwright(self):
        for name, stdout, code, stderr, _status, _needle in QUERY_CASES:
            with self.subTest(name):
                self.use_ak(stdout, code, stderr)
                self.assertEqual(self._exit()[0], browser_runtime.EXIT_UNMET_DEP)

    def test_missing_ak_exits_4(self):
        os.environ["AGENTKIT_BIN"] = str(self.root / "no-such-ak")
        self.assertEqual(self._exit()[0], browser_runtime.EXIT_UNMET_DEP)

    def test_ok_in_managed_venv_proceeds(self):
        self._venv_playwright()
        self.use_ak(_ok(str(self.venv / "bin" / "python"), str(self.venv)), 0)
        with mock.patch.object(sys, "prefix", str(self.venv)):
            self.assertIsNone(browser_runtime.ensure_playwright("test"))
        self.assertTrue(browser_runtime.is_under(sys.modules["playwright.sync_api"].__file__, self.venv))

    def test_in_venv_playwright_shadowed_from_outside_exits_4(self):
        # Running inside the verified venv, but PYTHONPATH (here sys.path) puts another
        # Playwright first: it is reported, not imported.
        self.use_ak(_ok(str(self.venv / "bin" / "python"), str(self.venv)), 0)
        with mock.patch.object(sys, "prefix", str(self.venv)):
            code, err = self._exit()
        self.assertEqual(code, browser_runtime.EXIT_UNMET_DEP)
        self.assertIn("outside the managed env", err)
        self.assertIn("unset PYTHONPATH", err)
        self.assertNotIn("playwright", sys.modules)

    def test_in_venv_without_playwright_exits_4(self):
        sys.path.remove(str(self.ambient))
        self.use_ak(_ok(str(self.venv / "bin" / "python"), str(self.venv)), 0)
        with mock.patch.object(sys, "prefix", str(self.venv)), \
                mock.patch.object(browser_runtime.importlib.util, "find_spec", return_value=None):
            code, err = self._exit()
        self.assertEqual(code, browser_runtime.EXIT_UNMET_DEP)
        self.assertIn("cannot import Playwright", err)

    @unittest.skipIf(sys.platform == "win32", "the posix stub records its environment")
    def test_rerun_is_isolated_from_import_variables(self):
        python = _write_recording_python(self.root, code=7)
        self.use_ak(_ok(str(python), str(python.parent.parent)), 0)
        for var in ISOLATION_VARS:
            os.environ[var] = str(self.ambient)
        with mock.patch.object(sys, "argv", [str(SCRIPTS / "render.py"), "--input", "x.html"]):
            code, _ = self._exit()
        self.assertEqual(code, 7)
        args = (self.root / "py-args.txt").read_text(encoding="utf-8").splitlines()
        self.assertEqual(args, ["-I", str(SCRIPTS / "render.py"), "--input", "x.html"])
        env = dict(line.split("=", 1) for line in (self.root / "py-env.txt").read_text().splitlines() if "=" in line)
        for var in ISOLATION_VARS:
            self.assertNotIn(var, env)
        self.assertEqual(env.get(browser_runtime.REEXEC_ENV), "1")

    def test_rerun_outside_the_managed_venv_does_not_loop(self):
        self.use_ak(_ok("/nowhere/venv/bin/python", "/nowhere/venv"), 0)
        os.environ[browser_runtime.REEXEC_ENV] = "1"
        self.assertEqual(self._exit()[0], browser_runtime.EXIT_UNMET_DEP)


class PinParityTest(unittest.TestCase):
    def test_skill_yaml_pin_matches_snapshot_requirements(self):
        skill_yaml = (SKILL_DIR / "skill.yaml").read_text(encoding="utf-8")
        pins = [line.strip().strip("-").strip().strip('"') for line in skill_yaml.splitlines()
                if line.strip().startswith('- "playwright==')]
        self.assertEqual(len(pins), 1, skill_yaml)
        snapshot = (SKILL_DIR / "references" / "snapshot-requirements.txt").read_text(encoding="utf-8")
        self.assertIn(pins[0], snapshot.splitlines())


class DoctorUsesAkTest(_FakeAkCase):
    def test_ambient_playwright_is_not_reported_present(self):
        os.environ["PYTHONPATH"] = str(_fake_playwright_dir(self.root))
        self.use_ak(_envelope("missing", next=f"Run `ak skill install {REF}`."), 1)
        py, problem = doctor._playwright_python()
        self.assertIsNone(py)
        self.assertIn(f"ak skill install {REF}", problem)

    def test_corrupt_env_is_reported_for_repair(self):
        self.use_ak(_envelope("corrupt", next=f"Run `ak skill repair {REF}`."), 1)
        ok, detail = doctor._probe_playwright(doctor._playwright_python())
        self.assertFalse(ok)
        self.assertIn(f"ak skill repair {REF}", detail)

    def test_missing_or_broken_ak_reports_browser_unavailable(self):
        for setup in ("missing", "garbage"):
            with self.subTest(setup):
                if setup == "missing":
                    os.environ["AGENTKIT_BIN"] = str(self.root / "no-such-ak")
                else:
                    self.use_ak("not json", 0)
                report = doctor.run_probes()
                self.assertFalse(report["playwright"]["ok"])
                self.assertIn("playwright", report["_browser_missing"])
                self.assertFalse(report["_browser_ready"])


class DoctorProbeIsolationTest(_FakeAkCase):
    """doctor.py probes the managed interpreter isolated, and never crashes on its output."""

    def _stub(self, body: str) -> Path:
        stub = self.root / "venv" / "bin" / "python"
        stub.parent.mkdir(parents=True, exist_ok=True)
        stub.write_text("#!/bin/sh\n" + body, encoding="utf-8")
        stub.chmod(0o755)
        return stub

    @unittest.skipIf(sys.platform == "win32", "the posix stub records its environment")
    def test_probes_run_with_dash_i_and_without_import_variables(self):
        python = _write_recording_python(self.root, code=1)
        for var in ISOLATION_VARS:
            os.environ[var] = str(self.root)
        ok, _ = doctor._imports_playwright(str(python), python.parent.parent)
        self.assertFalse(ok)
        args = (self.root / "py-args.txt").read_text(encoding="utf-8").splitlines()
        self.assertEqual(args[:2], ["-I", "-c"])
        env = dict(line.split("=", 1) for line in (self.root / "py-env.txt").read_text().splitlines() if "=" in line)
        for var in ISOLATION_VARS:
            self.assertNotIn(var, env)
        ok, _ = doctor._probe_chromium_launch(str(python))
        self.assertFalse(ok)
        self.assertEqual((self.root / "py-args.txt").read_text(encoding="utf-8").splitlines()[:2], ["-I", "-c"])

    def test_pythonpath_playwright_is_not_imported_by_the_probe(self):
        ambient, marker = _marker_playwright_dir(self.root, "ambient")
        os.environ["PYTHONPATH"] = str(ambient)
        doctor._imports_playwright(sys.executable, Path(sys.prefix))
        self.assertFalse(marker.exists(), "the doctor probe imported the PYTHONPATH Playwright")

    @unittest.skipIf(sys.platform == "win32", "posix stub")
    def test_playwright_outside_the_venv_is_unavailable(self):
        python = self._stub("echo /elsewhere/playwright/__init__.py\necho /elsewhere/playwright/sync_api.py\n")
        ok, detail = doctor._imports_playwright(str(python), python.parent.parent)
        self.assertFalse(ok)
        self.assertIn("outside the managed env", detail)

    @unittest.skipIf(sys.platform == "win32", "posix stub")
    def test_unreadable_probe_output_does_not_crash(self):
        python = self._stub("printf 'ModuleNotFoundError: \\377\\n' >&2\nexit 1\n")
        ok, detail = doctor._imports_playwright(str(python), python.parent.parent)
        self.assertFalse(ok)
        self.assertIn("\ufffd", detail)
        ok, detail = doctor._probe_chromium_launch(str(python))
        self.assertFalse(ok)


class ChromiumAndVideoGuidanceTest(_FakeAkCase):
    def test_chromium_install_command_runs_isolated(self):
        self.assertIn(f"{sys.executable} -I -m playwright install chromium",
                      browser_runtime.chromium_guidance("Executable doesn't exist at /x"))

    @unittest.skipIf(sys.platform == "win32", "posix shell quoting")
    def test_chromium_install_command_quotes_a_path_with_spaces(self):
        command = browser_runtime.install_chromium_command("/Users/Jane Doe/venv/bin/python")
        self.assertEqual(shlex.split(command),
                         ["/Users/Jane Doe/venv/bin/python", "-I", "-m", "playwright", "install", "chromium"])

    @unittest.skipIf(sys.platform == "win32", "posix stub")
    def test_doctor_chromium_hint_runs_isolated(self):
        stub = self.root / "venv" / "bin" / "python"
        stub.parent.mkdir(parents=True)
        stub.write_text("#!/bin/sh\necho \"Executable doesn't exist at /x\" >&2\nexit 1\n", encoding="utf-8")
        stub.chmod(0o755)
        ok, detail = doctor._probe_chromium_launch(str(stub))
        self.assertFalse(ok)
        self.assertIn(f"{stub} -I -m playwright install chromium", detail)

    def test_video_is_not_reported_ready_without_ffmpeg(self):
        ready = (True, "ok")
        with mock.patch.object(doctor, "_playwright_python", return_value=("/v/bin/python", "managed env")), \
                mock.patch.object(doctor, "_probe_chromium_launch", return_value=ready), \
                mock.patch.object(doctor, "_probe_pele", return_value=ready), \
                mock.patch.object(doctor, "_probe_node", return_value=ready), \
                mock.patch.object(doctor, "_probe_mmdc", return_value=ready):
            for ffmpeg_ok in (False, True):
                with self.subTest(ffmpeg=ffmpeg_ok), \
                        mock.patch.object(doctor, "_probe_ffmpeg", return_value=(ffmpeg_ok, "x")):
                    report = doctor.run_probes()
                    self.assertTrue(report["_browser_ready"])
                    self.assertEqual(report["_video_ready"], ffmpeg_ok)
                    out = io.StringIO()
                    with contextlib.redirect_stdout(out):
                        doctor._print_human(report)
                    said_video = "PNG/SVG capture and video recording are available" in out.getvalue()
                    self.assertEqual(said_video, ffmpeg_ok, out.getvalue())


class ScriptsBlockWithoutManagedStateTest(unittest.TestCase):
    """End to end, with an importable ambient Playwright that must never be used."""

    def _run(self, tmp: Path, stdout: str | None, code: int, *args: str) -> subprocess.CompletedProcess:
        if stdout is None:
            ak = tmp / "no-such-ak"
        else:
            ak = _write_fake_ak(tmp / "fake-ak", stdout, code)
        env = dict(os.environ, AGENTKIT_BIN=str(ak), PYTHONPATH=str(_fake_playwright_dir(tmp)))
        env.pop(browser_runtime.REEXEC_ENV, None)
        return subprocess.run([sys.executable, *args], capture_output=True, text=True, env=env, check=False)

    def _assert_blocked(self, proc: subprocess.CompletedProcess, needle: str):
        self.assertEqual(proc.returncode, browser_runtime.EXIT_UNMET_DEP, proc.stderr)
        self.assertIn(needle, proc.stderr)
        self.assertNotIn("Traceback", proc.stderr)
        self.assertNotIn("ambient playwright was used", proc.stderr)

    def _page(self, tmp: Path) -> Path:
        page = tmp / "page.html"
        page.write_text("<html><body><svg></svg></body></html>", encoding="utf-8")
        return page

    def test_render_png_blocks_with_aks_next_step(self):
        cases = [
            ("missing", _envelope("missing", next=f"Run `ak skill install {REF}`."), 1,
             f"ak skill install {REF}"),
            ("garbage", "<html>oops", 0, "not JSON"),
            ("wrong kind", json.dumps({"schema_version": 1, "kind": "other", "data": {}}), 0,
             "unexpected envelope kind"),
            ("no ak", None, 0, "ak update"),
        ]
        for name, stdout, code, needle in cases:
            with self.subTest(name), tempfile.TemporaryDirectory() as raw:
                tmp = Path(raw)
                self._assert_blocked(self._run(tmp, stdout, code, str(SCRIPTS / "render.py"),
                                               "--input", str(self._page(tmp)), "--out", str(tmp / "out")),
                                     needle)

    def test_record_blocks(self):
        with tempfile.TemporaryDirectory() as raw:
            tmp = Path(raw)
            proc = self._run(tmp, _envelope("corrupt", next=f"Run `ak skill repair {REF}`."), 1,
                             str(SCRIPTS / "record.py"), "--input", str(self._page(tmp)),
                             "--out", str(tmp / "a.mp4"))
            self._assert_blocked(proc, f"ak skill repair {REF}")

    def test_dry_run_needs_no_ak(self):
        with tempfile.TemporaryDirectory() as raw:
            tmp = Path(raw)
            proc = self._run(tmp, None, 0, str(SCRIPTS / "render.py"), "--input", str(self._page(tmp)),
                             "--out", str(tmp / "out"), "--dry-run")
        self.assertEqual(proc.returncode, 0, proc.stderr)


@unittest.skipUnless(os.environ.get("AK_DIAGRAM_REAL_AK"), "set AK_DIAGRAM_REAL_AK to a built ak to run")
class RealAkTest(unittest.TestCase):
    """Opt-in: a real ak on a throwaway home, before and after `ak skill install`.

    Installs the pinned Playwright from the package index into the temp home.
    """

    def test_missing_then_ok_and_the_guard_proceeds(self):
        ak = os.environ["AK_DIAGRAM_REAL_AK"]
        with tempfile.TemporaryDirectory() as raw:
            tmp = Path(raw)
            env = dict(os.environ, AGENTKIT_BIN=ak, AK_UPDATER_DISABLED="1")
            for var, sub in (("HOME", "home"), ("AGENTKIT_HOME", "agentkit"), ("AGENTKIT_CLAUDE_HOME", "claude"),
                             ("CLAUDE_CONFIG_DIR", "claude"), ("CODEX_HOME", "codex"),
                             ("XDG_CACHE_HOME", "xdg-cache"), ("PLAYWRIGHT_BROWSERS_PATH", "browsers")):
                env[var] = str(tmp / sub)
                (tmp / sub).mkdir(exist_ok=True)
            env.pop(browser_runtime.REEXEC_ENV, None)
            probe = ("import sys; sys.path.insert(0, sys.argv[1]); import browser_runtime as b; "
                     "r = b.query_env(); print(r.status); print(r.interpreter); print(r.message)")
            before = subprocess.run([sys.executable, "-c", probe, str(SCRIPTS)], env=env,
                                    capture_output=True, text=True, check=False)
            self.assertEqual(before.stdout.splitlines()[0], "missing", before.stdout + before.stderr)
            self.assertIn(f"ak skill install {REF}", before.stdout)

            kits = SKILL_DIR.parent.parent.parent
            install = subprocess.run([ak, "skill", "install", REF, "--kits-dir", str(kits)], env=env,
                                     capture_output=True, text=True, check=False, timeout=900)
            self.assertEqual(install.returncode, 0, install.stdout + install.stderr)

            after = subprocess.run([sys.executable, "-c", probe, str(SCRIPTS)], env=env,
                                   capture_output=True, text=True, check=False)
            self.assertEqual(after.stdout.splitlines()[0], "ok", after.stdout + after.stderr)

            page = tmp / "page.html"
            page.write_text("<html><body><svg></svg></body></html>", encoding="utf-8")
            render = subprocess.run([sys.executable, str(SCRIPTS / "render.py"), "--input", str(page),
                                     "--out", str(tmp / "out")], env=env, capture_output=True, text=True,
                                    check=False, timeout=600)
            # The guard re-ran under the managed Playwright: it now either captures or
            # names the one Chromium download that Playwright itself still needs.
            self.assertNotIn("ak skill install", render.stderr)
            self.assertNotIn("Traceback", render.stderr)
            if render.returncode != 0:
                self.assertEqual(render.returncode, browser_runtime.EXIT_UNMET_DEP, render.stderr)
                self.assertIn("playwright install chromium", render.stderr)
                self.assertIn(str(tmp / "agentkit" / "cache"), render.stderr)

            # PYTHONPATH points at a Playwright that writes a marker when imported.
            # Neither the re-run, nor a run started inside the venv, nor doctor may import it.
            managed = after.stdout.splitlines()[1]
            ambient, marker = _marker_playwright_dir(tmp, "ambient")
            shadowed = dict(env, PYTHONPATH=str(ambient))
            rerun = subprocess.run([sys.executable, str(SCRIPTS / "render.py"), "--input", str(page),
                                    "--out", str(tmp / "out2")], env=shadowed, capture_output=True, text=True,
                                   check=False, timeout=600)
            self.assertFalse(marker.exists(), rerun.stderr)
            self.assertNotIn("ambient playwright was used", rerun.stderr)
            self.assertNotIn("Traceback", rerun.stderr)

            inside = subprocess.run([managed, str(SCRIPTS / "render.py"), "--input", str(page),
                                     "--out", str(tmp / "out3")], env=shadowed, capture_output=True, text=True,
                                    check=False, timeout=600)
            self.assertFalse(marker.exists(), inside.stderr)
            self.assertEqual(inside.returncode, browser_runtime.EXIT_UNMET_DEP, inside.stderr)
            self.assertIn("outside the managed env", inside.stderr)

            doctor_run = subprocess.run([sys.executable, str(SCRIPTS / "doctor.py"), "--json"], env=shadowed,
                                        capture_output=True, text=True, check=False, timeout=600)
            self.assertFalse(marker.exists(), doctor_run.stdout + doctor_run.stderr)
            self.assertNotIn("Traceback", doctor_run.stderr)
            self.assertTrue(json.loads(doctor_run.stdout)["playwright"]["ok"], doctor_run.stdout)


class BrowserFreeDocsTest(unittest.TestCase):
    def test_skill_md_scopes_browser_free_render_to_no_png_and_dry_run(self):
        text = (SKILL_DIR / "SKILL.md").read_text(encoding="utf-8")
        section = text.split("## Browser-Backed Exports", 1)[1].split("\n## ", 1)[0]
        self.assertIn("`--no-png`", section)
        self.assertIn("`--dry-run`", section)
        self.assertIn("ak skill env", section)
        self.assertNotIn("`.mmd` rendering", section)


if __name__ == "__main__":
    unittest.main()
