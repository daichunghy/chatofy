#!/usr/bin/env python3
"""Disk pressure gate for orchestrators that run parallel builds and tests.

Prints one compact JSON verdict on stdout:

  go        disk is calm and space is above the floor
  throttle  disk is elevated: admit at most one more heavy job
  hold      disk is saturated: start no new heavy job, back off, re-check
  clean     a watched filesystem is below the free-space floor
  unknown   pressure could not be sampled: admit heavy jobs serially

Pressure is sampled several times (median), so one spike does not gate.
Windows reads raw PhysicalDisk counters through CIM (locale independent,
matches Task Manager "Active time"), Linux reads /proc/diskstats, macOS has
no utilisation counter and reports `unknown` pressure with throughput only.
Under WSL the numbers describe the VM disk, not the host; the output says so.

Optional, opt-in because walking a tree is itself disk I/O:
  --caches                 measure known build/test cache locations
  --size PATH              measure extra paths (for example a worktrees root)
  --clean-glob PATTERN     list temp dirs matching PATTERN that look exited
  --apply                  delete the listed candidates (preview otherwise)

Standard library only; runs under `python -I`. Exit code 0 whenever JSON was
printed; 2 on bad arguments.
"""

from __future__ import annotations

import argparse
import fnmatch
import json
import os
import platform
import shutil
import stat
import statistics
import subprocess
import sys
import tempfile
import time

GIB = 1024 ** 3
RANK = {"go": 0, "throttle": 1, "unknown": 2, "clean": 3, "hold": 4}

WIN_SAMPLE = r"""
$ErrorActionPreference='Stop'
for ($i = 0; $i -lt {n}; $i++) {{
  if ($i -gt 0) {{ Start-Sleep -Milliseconds {ms} }}
  $rows = Get-CimInstance -ClassName Win32_PerfRawData_PerfDisk_PhysicalDisk |
    Where-Object {{ $_.Name -ne '_Total' }} |
    ForEach-Object {{ @{{ n = $_.Name; idle = [double]$_.PercentIdleTime;
      ts = [double]$_.Timestamp_Sys100NS; idleb = [double]$_.PercentIdleTime_Base; lat = [double]$_.AvgDisksecPerTransfer;
      latb = [double]$_.AvgDisksecPerTransfer_Base; f = [double]$_.Frequency_PerfTime;
      wb = [double]$_.DiskWriteBytesPersec; rb = [double]$_.DiskReadBytesPersec }} }}
  ConvertTo-Json -Compress -InputObject @($rows)
}}
"""


def pressure_level(active, latency_ms, args):
    if active is None and latency_ms is None:
        return "unknown"
    if (active or 0) >= args.hold_active or (latency_ms or 0) >= args.hold_latency_ms:
        return "hold"
    if (active or 0) >= args.throttle_active or (latency_ms or 0) >= args.throttle_latency_ms:
        return "throttle"
    return "go"


def summarize(per_sample):
    """per_sample: list of dicts disk -> (active_pct, latency_ms, write_mbs, read_mbs)."""
    if not per_sample:
        return None
    disks = sorted({d for s in per_sample for d in s})
    best = None
    for disk in disks:
        rows = [s[disk] for s in per_sample if disk in s]
        med = [statistics.median([r[i] for r in rows if r[i] is not None] or [0.0]) for i in range(4)]
        entry = {"device": disk, "active_pct": round(med[0], 1), "latency_ms": round(med[1], 1),
                 "write_mb_s": round(med[2], 2), "read_mb_s": round(med[3], 2)}
        if best is None or (entry["active_pct"], entry["latency_ms"]) > (best["active_pct"], best["latency_ms"]):
            best = entry
    return best


def windows_samples(n, interval):
    script = WIN_SAMPLE.format(n=n + 1, ms=int(interval * 1000))
    exe = shutil.which("powershell") or shutil.which("pwsh")
    if not exe:
        raise RuntimeError("powershell not found")
    out = subprocess.run([exe, "-NoProfile", "-NonInteractive", "-Command", script],
                         capture_output=True, text=True, timeout=30 + n * (interval + 5))
    if out.returncode != 0:
        raise RuntimeError(out.stderr.strip()[:300] or "CIM sampling failed")
    snaps = []
    for line in out.stdout.splitlines():
        line = line.strip()
        if line.startswith("["):
            snaps.append({r["n"]: r for r in json.loads(line)})
    samples = []
    for prev, cur in zip(snaps, snaps[1:]):
        sample = {}
        for name, c in cur.items():
            p = prev.get(name)
            if not p:
                continue
            dts = c["ts"] - p["ts"]
            if dts <= 0:
                continue
            didle_base = (c.get("idleb") or 0) - (p.get("idleb") or 0)
            idle = max(0.0, min(100.0, (c["idle"] - p["idle"]) / (didle_base if didle_base > 0 else dts) * 100))
            dbase = c["latb"] - p["latb"]
            lat = ((c["lat"] - p["lat"]) / c["f"] / dbase * 1000) if dbase > 0 and c["f"] else 0.0
            secs = dts / 1e7
            sample[name] = (100.0 - idle, lat, (c["wb"] - p["wb"]) / secs / 1e6, (c["rb"] - p["rb"]) / secs / 1e6)
        samples.append(sample)
    return samples


def read_diskstats():
    rows = {}
    with open("/proc/diskstats", encoding="ascii") as fh:
        for line in fh:
            f = line.split()
            if len(f) < 14:
                continue
            name = f[2]
            if name.startswith(("loop", "ram", "zram", "sr", "fd")):
                continue
            if not os.path.exists("/sys/block/" + name):
                continue  # partition; whole-disk counters already include it
            rows[name] = [int(x) for x in f[3:14]]
    return rows, time.monotonic()


def linux_samples(n, interval):
    prev, t0 = read_diskstats()
    samples = []
    for _ in range(n):
        time.sleep(interval)
        cur, t1 = read_diskstats()
        ms = (t1 - t0) * 1000
        sample = {}
        for name, c in cur.items():
            p = prev.get(name)
            if not p or ms <= 0:
                continue
            ios = (c[0] - p[0]) + (c[4] - p[4])
            wait = (c[3] - p[3]) + (c[7] - p[7])
            busy = min(100.0, (c[9] - p[9]) / ms * 100)
            sample[name] = (busy, wait / ios if ios else 0.0,
                            (c[6] - p[6]) * 512 / (ms / 1000) / 1e6, (c[2] - p[2]) * 512 / (ms / 1000) / 1e6)
        samples.append(sample)
        prev, t0 = cur, t1
    return samples


def mac_throughput(n, interval):
    out = subprocess.run(["iostat", "-d", "-c", str(n + 1), "-w", str(max(1, int(interval)))],
                         capture_output=True, text=True, timeout=30 + n * (interval + 5))
    lines = [l.split() for l in out.stdout.splitlines() if l.strip() and l.split()[0][0].isdigit()]
    mbs = [sum(float(x) for x in row[2::3]) for row in lines[1:]]
    return round(statistics.median(mbs), 2) if mbs else None


def is_wsl():
    try:
        with open("/proc/version", encoding="ascii", errors="ignore") as fh:
            return "microsoft" in fh.read().lower()
    except OSError:
        return False


def sample_pressure(args):
    system = platform.system()
    result = {"source": None, "scope": "host", "samples": args.samples, "busiest": None}
    try:
        if system == "Windows":
            result["source"] = "cim:Win32_PerfRawData_PerfDisk_PhysicalDisk"
            result["busiest"] = summarize(windows_samples(args.samples, args.interval))
        elif system == "Linux":
            result["source"] = "/proc/diskstats"
            if is_wsl():
                result["scope"] = "wsl-guest"
            result["busiest"] = summarize(linux_samples(args.samples, args.interval))
        elif system == "Darwin":
            result["source"] = "iostat"
            result["throughput_mb_s"] = mac_throughput(args.samples, args.interval)
        else:
            result["error"] = "unsupported platform " + system
    except Exception as exc:  # sampling must degrade to `unknown`, never crash the gate
        result["error"] = str(exc)[:300]
    return result


def windows_fixed_drives():
    import ctypes
    drives = []
    mask = ctypes.windll.kernel32.GetLogicalDrives()
    for i in range(26):
        if mask & (1 << i):
            root = chr(65 + i) + ":\\"
            if ctypes.windll.kernel32.GetDriveTypeW(root) == 3:  # DRIVE_FIXED
                drives.append(root)
    return drives


def env_paths():
    """Absolute AK_HOST_PATHS entries, as `ak host` reads them."""
    entries = (p.strip() for p in os.environ.get(PATHS_ENV, "").split(os.pathsep))
    return [os.path.normpath(p) for p in entries if p and os.path.isabs(p)]


def watched_paths(extra):
    extra = list(extra) or env_paths()
    paths = extra or [os.getcwd(), os.path.expanduser("~"), tempfile.gettempdir()]
    if platform.system() == "Windows" and not extra:
        paths += windows_fixed_drives()
    return paths


def space_report(paths, args):
    seen, out = set(), []
    for path in paths:
        try:
            key = os.stat(path).st_dev
            if key in seen:
                continue
            seen.add(key)
            u = shutil.disk_usage(path)
        except OSError:
            continue
        free_gb = u.free / GIB
        pct = u.free / u.total * 100 if u.total else 0
        total_gb = u.total / GIB
        # Same rule as `ak host`: without a per-filesystem entry a volume is
        # held to at most a quarter of its size, so a small tmpfs is not low
        # while it is mostly empty.
        floor = args.floor_by_dev.get(key)
        if floor is None:
            floor = min(args.min_free_gb, round(total_gb * SMALL_VOLUME_FLOOR_PCT / 100, 1)) if total_gb > 0 else args.min_free_gb
        out.append({"path": path, "free_gb": round(free_gb, 1), "total_gb": round(u.total / GIB, 1),
                    "free_pct": round(pct, 1),
                    "low": free_gb < floor or pct < args.min_free_pct})
    return out


def tree_size(path):
    total, stack = 0, [path]
    while stack:
        try:
            with os.scandir(stack.pop()) as it:
                for e in it:
                    try:
                        if e.is_dir(follow_symlinks=False):
                            stack.append(e.path)
                        elif e.is_file(follow_symlinks=False):
                            total += e.stat(follow_symlinks=False).st_size
                    except OSError:
                        pass
        except OSError:
            pass
    return total


def go_env(key):
    if os.environ.get(key):
        return os.environ[key]
    if shutil.which("go"):
        try:
            return subprocess.run(["go", "env", key], capture_output=True, text=True, timeout=20).stdout.strip() or None
        except (OSError, subprocess.SubprocessError):
            return None
    return None


def cache_locations():
    home = os.path.expanduser("~")
    if platform.system() == "Windows":
        local = os.environ.get("LOCALAPPDATA", os.path.join(home, "AppData", "Local"))
        user_cache, pnpm, npm = local, os.path.join(local, "pnpm", "store"), os.path.join(local, "npm-cache")
    elif platform.system() == "Darwin":
        user_cache = os.path.join(home, "Library", "Caches")
        pnpm, npm = os.path.join(home, "Library", "pnpm", "store"), os.path.join(home, ".npm")
    else:
        user_cache = os.environ.get("XDG_CACHE_HOME", os.path.join(home, ".cache"))
        pnpm = os.path.join(os.environ.get("XDG_DATA_HOME", os.path.join(home, ".local", "share")), "pnpm", "store")
        npm = os.path.join(home, ".npm")
    return {
        "go-build": go_env("GOCACHE") or os.path.join(user_cache, "go-build"),
        "go-mod": go_env("GOMODCACHE"),
        "golangci-lint": os.environ.get("GOLANGCI_LINT_CACHE") or os.path.join(user_cache, "golangci-lint"),
        "pnpm-store": os.environ.get("PNPM_STORE_DIR") or pnpm,
        "npm-cache": os.environ.get("npm_config_cache") or npm,
    }


def running_command_lines():
    system = platform.system()
    try:
        if system == "Windows":
            exe = shutil.which("powershell") or shutil.which("pwsh")
            cmd = [exe, "-NoProfile", "-NonInteractive", "-Command",
                   "Get-CimInstance Win32_Process | ForEach-Object { $_.CommandLine }"]
            out = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
            return out.stdout.lower() if out.returncode == 0 and out.stdout.strip() else None
        if system == "Linux":
            parts, readable = [], 0
            for pid in os.listdir("/proc"):
                if pid.isdigit():
                    try:
                        with open("/proc/%s/cmdline" % pid, "rb") as fh:
                            parts.append(fh.read().replace(b"\0", b" ").decode(errors="ignore"))
                        parts.append(os.readlink("/proc/%s/cwd" % pid))
                        readable += 1
                    except OSError:
                        pass
            # hidepid or a sandbox can hide other processes: treat as unknown
            return "\n".join(parts).lower() if readable > 2 else None
        out = subprocess.run(["ps", "-axo", "command"], capture_output=True, text=True, timeout=30)
        return out.stdout.lower() if out.returncode == 0 and out.stdout.strip() else None
    except (OSError, subprocess.SubprocessError, TypeError):
        return None


def newest_mtime(path, depth=2):
    newest, frontier = os.lstat(path).st_mtime, [path]
    for _ in range(depth):
        nxt = []
        for d in frontier:
            try:
                with os.scandir(d) as it:
                    for e in it:
                        try:
                            newest = max(newest, e.stat(follow_symlinks=False).st_mtime)
                            if e.is_dir(follow_symlinks=False):
                                nxt.append(e.path)
                        except OSError:
                            pass
            except OSError:
                pass
        frontier = nxt
    return newest


def _norm(text):
    return text.lower().replace("\\", "/")


def referenced(path, cmdlines):
    """True when a running command line or cwd names the dir in any path form.

    The unique basename is matched too, so MSYS (/d/...), forward-slash and
    8.3 spellings of a live run's dir stay protected."""
    text = _norm(cmdlines)
    return _norm(path) in text or os.path.basename(path).lower() in text


def clean_candidates(args):
    roots = args.clean_root or [tempfile.gettempdir()]
    cmdlines = running_command_lines()
    now, found, skipped = time.time(), [], []
    for root in roots:
        try:
            entries = list(os.scandir(root))
        except OSError:
            continue
        for e in entries:
            if e.is_symlink() or getattr(e, "is_junction", lambda: False)() or not e.is_dir(follow_symlinks=False):
                continue
            if not any(fnmatch.fnmatch(e.name, g) for g in args.clean_glob):
                continue
            try:
                age_min = (now - newest_mtime(e.path)) / 60
            except OSError:
                continue  # removed meanwhile, for example by another session's cleanup
            if cmdlines is None:
                skipped.append({"path": e.path, "reason": "process list unavailable"})
            elif referenced(e.path, cmdlines):
                skipped.append({"path": e.path, "reason": "referenced by a running process"})
            elif age_min < args.min_age_min:
                skipped.append({"path": e.path, "reason": "modified %.0f min ago" % age_min})
            else:
                found.append({"path": e.path, "age_min": round(age_min), "gb": round(tree_size(e.path) / GIB, 3)})
    return found, skipped


def force_remove(path):
    def make_writable_and_retry(func, target, exc):
        if func is os.path.islink:  # rmtree refused a link or junction: never follow it
            raise exc[1] if isinstance(exc, tuple) else exc
        for p in (os.path.dirname(target), target):
            try:
                if not os.path.islink(p):  # never chmod a link's target outside the tree
                    os.chmod(p, os.lstat(p).st_mode | stat.S_IWRITE | stat.S_IREAD | stat.S_IEXEC)
            except OSError:
                pass
        func(target)

    if sys.version_info >= (3, 12):
        shutil.rmtree(path, onexc=make_writable_and_retry)
    else:
        shutil.rmtree(path, onerror=make_writable_and_retry)


MIN_FREE_ENV = "AK_HOST_MIN_FREE_GB"
SMALL_VOLUME_FLOOR_PCT = 25.0
PATHS_ENV = "AK_HOST_PATHS"
THRESHOLDS_ENV = "AK_HOST_THRESHOLDS"
DISK_THRESHOLD_KEYS = {"disk_hold_active": "hold_active", "disk_hold_latency_ms": "hold_latency_ms",
                       "disk_throttle_active": "throttle_active", "disk_throttle_latency_ms": "throttle_latency_ms"}
HOST_THRESHOLD_KEYS = set(DISK_THRESHOLD_KEYS) | {"cpu_hold", "cpu_throttle", "memory_hold", "memory_throttle"}


def parse_floor(spec):
    """Parse a free-space floor spec shared with `ak host`: `25` or `25,/tmp=5`.

    Returns (default_gb, {st_dev: gb}); a per-path entry covers that path's filesystem.
    """
    default, by_dev = 25.0, {}
    for part in (x.strip() for x in spec.split(",")):
        if not part:
            continue
        path, sep, gb_text = part.rpartition("=")
        try:
            gb = float(gb_text if sep else part)
            if gb < 0:
                raise ValueError
        except ValueError:
            raise ValueError(f"invalid free-space floor {part!r}: want e.g. 25 or 25,/tmp=5") from None
        if not sep:
            default = gb
            continue
        try:
            by_dev[os.stat(path.strip()).st_dev] = gb
        except OSError as e:
            raise ValueError(f"invalid free-space floor {part!r}: {e}") from None
    return default, by_dev


def env_disk_thresholds():
    """Disk thresholds from AK_HOST_THRESHOLDS; other `ak host` keys are accepted and ignored."""
    out = {}
    for part in (x.strip() for x in os.environ.get(THRESHOLDS_ENV, "").split(",")):
        if not part:
            continue
        key, _, val = part.partition("=")
        key = key.strip()
        try:
            v = float(val)
        except ValueError:
            v = -1
        if key not in HOST_THRESHOLD_KEYS or v < 0:
            print(f"warning: {THRESHOLDS_ENV} ignored: invalid threshold {part!r}", file=sys.stderr)
            return {}
        if key in DISK_THRESHOLD_KEYS:
            out[DISK_THRESHOLD_KEYS[key]] = v
    return out


def parse_args(argv):
    p = argparse.ArgumentParser(description="Disk pressure verdict for orchestrators (JSON on stdout).")
    p.add_argument("--samples", type=int, default=5)
    p.add_argument("--interval", type=float, default=1.0)
    p.add_argument("--hold-active", type=float, default=90.0)
    p.add_argument("--hold-latency-ms", type=float, default=100.0)
    p.add_argument("--throttle-active", type=float, default=70.0)
    p.add_argument("--throttle-latency-ms", type=float, default=50.0)
    p.add_argument("--min-free-gb", default=os.environ.get(MIN_FREE_ENV, "").strip() or "25",
                   help=f"free-space floor in GB, optionally per filesystem: 25,/tmp=5 (default from {MIN_FREE_ENV})")
    p.add_argument("--min-free-pct", type=float, default=0.0, help="optional percent floor (off by default)")
    p.add_argument("--path", action="append", default=[], help="filesystem to watch (repeatable)")
    p.add_argument("--caches", action="store_true", help="measure known cache sizes (walks trees)")
    p.add_argument("--size", action="append", default=[], help="extra path to measure (repeatable)")
    p.add_argument("--clean-glob", action="append", default=[], help="temp dir name pattern (repeatable)")
    p.add_argument("--clean-root", action="append", default=[], help="where to look (default: temp dir)")
    p.add_argument("--min-age-min", type=float, default=60.0)
    p.add_argument("--apply", action="store_true", help="delete clean candidates instead of previewing")
    p.add_argument("--no-sample", action="store_true", help="skip pressure sampling")
    p.set_defaults(**env_disk_thresholds())
    args = p.parse_args(argv)
    try:
        args.min_free_gb, args.floor_by_dev = parse_floor(args.min_free_gb)
    except ValueError as e:
        p.error(f"--min-free-gb (or {MIN_FREE_ENV}): {e}")
    if args.samples < 1 or args.interval <= 0:
        p.error("--samples must be >= 1 and --interval > 0")
    if args.apply and not args.clean_glob:
        p.error("--apply needs at least one --clean-glob")
    return args


def main(argv=None):
    args = parse_args(argv)
    report = {"verdict": "go", "reasons": [], "host": platform.system()}
    if not args.no_sample:
        pressure = sample_pressure(args)
        report["pressure"] = pressure
        b = pressure.get("busiest")
        level = pressure_level(b and b["active_pct"], b and b["latency_ms"], args)
        if level != "go":
            report["reasons"].append(
                "disk %s: active %s%%, latency %s ms" % (level, b["active_pct"], b["latency_ms"]) if b
                else "disk pressure unknown: " + pressure.get("error", "no utilisation counter"))
        report["verdict"] = level
    report["space"] = space_report(watched_paths(args.path), args)
    low = [s for s in report["space"] if s["low"]]
    report["needs_clean"] = bool(low)
    for s in low:
        report["reasons"].append("low space on %s: %s GB (%s%%) free" % (s["path"], s["free_gb"], s["free_pct"]))
    if low and RANK["clean"] > RANK[report["verdict"]]:
        report["verdict"] = "clean"
    if args.caches or args.size:
        sizes = []
        named = cache_locations() if args.caches else {}
        for p in args.size:
            named[p] = p
        for name, path in named.items():
            if path and os.path.isdir(path):
                sizes.append({"name": name, "path": path, "gb": round(tree_size(path) / GIB, 2)})
        report["sizes"] = sizes
    if args.clean_glob:
        found, skipped = clean_candidates(args)
        report["clean"] = {"mode": "apply" if args.apply else "preview", "candidates": found, "skipped": skipped}
        if args.apply:
            removed, failed = [], []
            for c in found:
                try:
                    force_remove(c["path"])
                    removed.append(c["path"])
                except OSError as exc:
                    failed.append({"path": c["path"], "error": str(exc)[:200]})
            report["clean"].update(removed=removed, failed=failed,
                                   freed_gb=round(sum(c["gb"] for c in found if c["path"] in removed), 3))
    json.dump(report, sys.stdout, separators=(",", ":"))
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
