"""Regression tests for disk_pressure.py (stdlib unittest, no sampling)."""

import io
import json
import os
import stat
import sys
import tempfile
import time
import unittest
from contextlib import redirect_stdout
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import disk_pressure as dp  # noqa: E402


def args(*extra):
    return dp.parse_args(list(extra))


class PressureLevelTest(unittest.TestCase):
    def test_levels(self):
        a = args()
        self.assertEqual(dp.pressure_level(20, 5, a), "go")
        self.assertEqual(dp.pressure_level(75, 5, a), "throttle")
        self.assertEqual(dp.pressure_level(20, 60, a), "throttle")
        self.assertEqual(dp.pressure_level(95, 5, a), "hold")
        self.assertEqual(dp.pressure_level(20, 664, a), "hold")
        self.assertEqual(dp.pressure_level(None, None, a), "unknown")

    def test_median_ignores_single_spike_and_picks_busiest_disk(self):
        samples = [{"a": (10, 1, 0, 0), "b": (50, 2, 0, 0)},
                   {"a": (100, 900, 0, 0), "b": (60, 2, 0, 0)},
                   {"a": (12, 1, 0, 0), "b": (55, 3, 0, 0)}]
        best = dp.summarize(samples)
        self.assertEqual(best["device"], "b")
        self.assertEqual(best["active_pct"], 55.0)
        self.assertIsNone(dp.summarize([]))


class MainTest(unittest.TestCase):
    def run_main(self, *argv):
        buf = io.StringIO()
        with redirect_stdout(buf):
            self.assertEqual(dp.main(list(argv)), 0)
        return json.loads(buf.getvalue())

    def test_unknown_pressure_when_sampling_fails(self):
        with mock.patch.object(dp, "sample_pressure", return_value={"busiest": None, "error": "boom"}):
            out = self.run_main("--path", tempfile.gettempdir(), "--min-free-gb", "0")
        self.assertEqual(out["verdict"], "unknown")
        self.assertIn("boom", out["reasons"][0])

    def test_low_space_sets_clean_but_hold_wins(self):
        busy = {"busiest": {"device": "d", "active_pct": 99.0, "latency_ms": 700.0}}
        with mock.patch.object(dp, "sample_pressure", return_value=busy):
            out = self.run_main("--path", tempfile.gettempdir(), "--min-free-gb", "1e9")
        self.assertEqual(out["verdict"], "hold")
        self.assertTrue(out["needs_clean"])
        out = self.run_main("--no-sample", "--path", tempfile.gettempdir(), "--min-free-gb", "1e9")
        self.assertEqual(out["verdict"], "clean")

    def test_apply_requires_glob(self):
        with self.assertRaises(SystemExit):
            dp.parse_args(["--apply"])


class CleanTest(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="dp-test-")
        self.old = os.path.join(self.root, "agentkit-preflight.old")
        self.new = os.path.join(self.root, "agentkit-preflight.new")
        self.other = os.path.join(self.root, "user-data")
        for d in (os.path.join(self.old, "sub"), self.new, self.other):
            os.makedirs(d)
        ro = os.path.join(self.old, "sub", "cache.a")
        with open(ro, "w") as fh:
            fh.write("x")
        os.chmod(ro, stat.S_IREAD)
        past = time.time() - 3 * 3600
        for p in (ro, os.path.join(self.old, "sub"), self.old, self.other):
            os.utime(p, (past, past))

    def tearDown(self):
        if os.path.exists(self.root):
            dp.force_remove(self.root)

    def candidates(self, cmdlines="/usr/bin/unrelated --flag"):
        a = args("--clean-root", self.root, "--clean-glob", "agentkit-preflight*")
        with mock.patch.object(dp, "running_command_lines", return_value=cmdlines):
            return dp.clean_candidates(a)

    def test_only_old_matching_dirs_are_candidates(self):
        found, skipped = self.candidates()
        self.assertEqual([c["path"] for c in found], [self.old])
        self.assertEqual([s["path"] for s in skipped], [self.new])

    def test_dir_used_by_running_process_is_skipped(self):
        found, skipped = self.candidates(cmdlines=("go test -o " + self.old + "/x").lower())
        self.assertEqual(found, [])
        reasons = {s["path"]: s["reason"] for s in skipped}
        self.assertIn("running process", reasons[self.old])

    def test_msys_path_form_still_protects_live_run(self):
        found, _ = self.candidates(cmdlines="bash /d/x/" + os.path.basename(self.old) + "/run.sh")
        self.assertEqual(found, [])

    def test_unknown_process_list_deletes_nothing(self):
        found, skipped = self.candidates(cmdlines=None)
        self.assertEqual(found, [])
        self.assertTrue(all("unavailable" in s["reason"] for s in skipped))

    def test_force_remove_handles_read_only_files(self):
        found, _ = self.candidates()
        dp.force_remove(found[0]["path"])
        self.assertFalse(os.path.exists(self.old))
        self.assertTrue(os.path.exists(self.other))


class SharedConfigTest(unittest.TestCase):
    def test_per_path_floor_overrides_default(self):
        tmp = tempfile.gettempdir()
        out = MainTest.run_main(self, "--no-sample", "--path", tmp, "--min-free-gb", f"1e9,{tmp}=0")
        self.assertEqual(out["verdict"], "go")

    def test_small_volume_floor_is_size_relative(self):
        a = args("--min-free-gb", "25")
        GB = dp.GIB
        cases = [(15, 16, False), (0.5, 16, True), (20, 500, True)]
        for free, total, low in cases:
            usage = mock.Mock(free=free * GB, total=total * GB)
            with mock.patch.object(dp.shutil, "disk_usage", return_value=usage):
                out = dp.space_report([tempfile.gettempdir()], a)
            self.assertEqual(out[0]["low"], low, (free, total))

    def test_env_paths_replace_defaults(self):
        tmp = tempfile.gettempdir()
        with mock.patch.dict(os.environ, {"AK_HOST_PATHS": os.pathsep.join([tmp, "relative"])}):
            self.assertEqual(dp.watched_paths([]), [os.path.normpath(tmp)])
            self.assertEqual(dp.watched_paths(["/x"]), ["/x"])

    def test_env_sets_floor_and_disk_thresholds(self):
        tmp = tempfile.gettempdir()
        env = {"AK_HOST_MIN_FREE_GB": f"{tmp}=0,1e9", "AK_HOST_THRESHOLDS": "disk_hold_active=99,cpu_hold=99"}
        with mock.patch.dict(os.environ, env):
            a = args()
            self.assertEqual(a.min_free_gb, 1e9)
            self.assertEqual(a.floor_by_dev[os.stat(tmp).st_dev], 0)
            self.assertEqual(dp.pressure_level(95, 5, a), "throttle")

    def test_bad_floor_is_a_usage_error(self):
        with self.assertRaises(SystemExit) as cm, redirect_stdout(io.StringIO()):
            with mock.patch("sys.stderr", io.StringIO()):
                args("--min-free-gb", "x")
        self.assertEqual(cm.exception.code, 2)


if __name__ == "__main__":
    unittest.main()
