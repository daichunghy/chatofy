# Disk Pressure and Cache Hygiene

Load before starting or resuming parallel heavy work (builds, test suites,
preflights, installs), at every check-in of a long run, and when the machine
feels slow. Parallel sessions on one machine usually saturate the disk long
before CPU or memory: one NVMe at 100% active time with ~650 ms response time
and ~40 MB/s of writes, while CPU sits at 20%, can freeze or crash the app
that hosts the sessions. Treat disk as the first resource to check.

## Sample

When the installed `ak` has `ak host status`, prefer it: same verdicts plus
CPU, memory and the top I/O processes per worktree, read instantly from the
`ak host watch` snapshot. Run heavy commands through `ak host gate -- <cmd>`
so they wait out a hold even when no agent is watching. The bundled script
below is the fallback for hosts without that command.

Run the bundled gate from this skill directory (standard library only;
tests: `python tests/test_disk_pressure.py`):

```sh
python -I scripts/disk_pressure.py            # verdict, ~5 s of samples
python -I scripts/disk_pressure.py --caches   # plus cache sizes (walks trees)
```

On macOS/Linux use `python3` when `python` is missing. It prints one JSON
line: `verdict`, `reasons`, `pressure.busiest` (device, `active_pct`,
`latency_ms`, write/read MB/s, median of `--samples`), `space` per watched
filesystem, `needs_clean`, and optional `sizes` and `clean`.

| Verdict | Meaning | Action |
|---|---|---|
| `go` | Active time and latency below the throttle line, space above the floor | Admit heavy jobs up to the CPU/RAM and quota budget |
| `throttle` | Active ≥70% or latency ≥50 ms | Admit at most one more heavy job; prefer cheap work |
| `hold` | Active ≥90% or latency ≥100 ms, sustained (median) | Start no new heavy job; queue it, back off 60-120 s, re-check |
| `clean` | A watched filesystem is below its free-space floor (default 25 GB) | Run the cleanup below before admitting heavy work |
| `unknown` | Pressure could not be sampled (macOS, missing counters) | Admit heavy jobs serially; still watch space |

Thresholds are flags (`--hold-active`, `--hold-latency-ms`, `--throttle-*`,
`--min-free-gb`, optional `--min-free-pct`, `--path` for the filesystems that
hold worktrees, temp and caches). `--min-free-gb` takes per-filesystem
floors such as `25,/tmp=5` for a small temp disk; without one, a volume is
held to at most a quarter of its size, as `ak host` does. `AK_HOST_PATHS`
(absolute paths separated like `PATH`) replaces the default watched volumes
unless `--path` is given. The defaults come from the
same environment variables `ak host` reads: `AK_HOST_MIN_FREE_GB` for the
floor and `AK_HOST_THRESHOLDS` (for example `disk_hold_active=95`) for the
disk levels; flags override them. The script reads only those environment
variables, not `host.*` in the AgentKit `config.yaml`, so set the env vars
when you rely on it. The verdict is the most severe signal;
`needs_clean` stays true under `hold` so cleanup is queued, not forgotten.

How it measures, so a manual check agrees with it:

- **Windows**: raw `Win32_PerfRawData_PerfDisk_PhysicalDisk` counters through
  CIM, per physical disk, busiest disk wins. Active time is `100 − % Idle
  Time` (Task Manager's "Active time"; `% Disk Time` can exceed 100), latency is
  `Avg. Disk sec/Transfer`. CIM class names are not localized, unlike
  counter paths. Manual equivalent on an English system:
  `Get-Counter '\PhysicalDisk(*)\% Idle Time','\PhysicalDisk(*)\Avg. Disk sec/Transfer' -SampleInterval 1 -MaxSamples 5`
  and `Get-PSDrive -PSProvider FileSystem` for free space.
- **Linux**: two reads of `/proc/diskstats` per sample (busy ticks and wait
  time per I/O), whole disks only, plus `df -h`. `iostat -x 1 5` (sysstat)
  shows the same `%util` and `await` when installed.
- **WSL**: `pressure.scope` is `wsl-guest`; the numbers describe the VM disk,
  not the host NVMe. Run the gate on the Windows side for host truth.
- **macOS**: there is no utilisation counter; the gate reports `iostat`
  throughput and `unknown` pressure. Use `df -h` for space.

Combine with the CPU, memory and quota checks in
[concurrency-admission.md](concurrency-admission.md): the lowest admission
wins. A repository's own runner budget (for example a preflight slot file) still
applies on top.

## Cache and space hygiene

Measure before deleting: `--caches` sizes the Go build and module caches,
golangci-lint, pnpm store and npm cache; `--size <dir>` adds any path such as a
worktrees root. Walking trees is disk I/O, so do it at `go`/`clean`, not under
`hold`.

Delete only what this run owns, and preview first:

1. **Exited temp dirs.** Pass the patterns your runs create:
   `--clean-glob 'agentkit-preflight*' --clean-glob 'agentkit-kitcmd-preflight.*'`
   (`--clean-root` when they live outside the temp dir). The default output is
   a preview. A dir is a candidate only when it is older than `--min-age-min`
   (60) at depth 2 and no running process names it (full path in any slash
   form, or its unique basename) on its command line or, on Linux, as its
   working directory. A failed or empty process listing deletes nothing, and
   links or junctions are never followed. Add `--apply` to remove the candidates; read-only files (Go module
   and build caches) are made writable first, the `chmod -R u+w` step.
   Before applying, confirm the repository's own runner registry has no live
   holder (for example `bash tools/preflight-budget.sh status` in AgentKit),
   because another session's run may still be starting.
2. **Worktrees of finished sessions.** Only worktrees the run created, whose
   session is archived or whose branch merged, and with no process the run
   started still inside them: stop those processes first, then
   `git worktree remove <path>` without `--force`, then `git worktree prune`.
   A dirty worktree is reported, never forced.
3. **Test caches.** `go clean -testcache` only drops cached test results
   (small); `go clean -cache` wipes the build cache that every session shares
   and forces full rebuilds (more disk I/O). Wipe the build cache only when no
   session is building and space is below the floor, and say so in the
   report. `node_modules` belongs to its worktree; it goes with the worktree.

Never delete another session's active dirs, the user's own caches outside
low-space cleanup, dependency stores by hand (`pnpm store prune` is the safe
pnpm route) or anything the run did not create.

## Prevent sprawl

- Give each session its own temp subdir (`TMP`/`TEMP`/`TMPDIR` under one base)
  so cleanup of one session never races another's live run.
- Share one Go build cache (`GOCACHE`) and module cache across worktrees
  instead of per-worktree copies; Go's cache is safe for concurrent use.
  Keep per-run homes only where a test needs isolation.
- Serialize installs into a shared pnpm store; parallel installs into one
  store are safe but amplify writes.

## Report

Put one disk segment in every progress line, for example
`disk 63% · 12 ms · D: 138 GB free · go`, and record each queued job or
cleanup with the verdict that caused it.
