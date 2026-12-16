# Autonomous orchestration

Load at gate 3, before the first dispatch. The orchestrator owns the brief,
the plan, integration, GitHub state and final verification. Sub-sessions own
only the piece they were given.

## Dispatch

- A piece is parallel-safe when it needs no other piece's result, touches no
  file another piece touches, and does not have to land in the same change as
  another piece. Everything else runs in dependency order.
- Every brief is self-contained: the piece's goal, the files it owns, the files
  it must not touch, its Done means, the verification command, the confirmed
  constraints, and the stop conditions from the main brief. Do not pass the
  whole conversation.
- Code-writing pieces get their own worktree and branch. Read-only pieces
  (scouting, research, audits) may share the checkout.
- Prefer the runtime's native session or subagent facility; fall back to
  `ak-orchestrate` for cross-runtime work, and to sequential work in the
  orchestrator only when neither exists.

## Quota and model routing

- Check remaining account usage before each wave when the runtime exposes it.
  Start with a small wave (two or three sessions), widen only while usage and
  machine load stay comfortable, and narrow before a limit, not after one.
- Route mechanical or read-only pieces to cheaper models; keep architecture,
  tricky debugging and the final review on the strongest available model.
- A rate-limit or quota error pauses new dispatches; let running sessions
  finish, back off, then resume. It is not a reason to stop the run.

## Machine resources

- Record each process the run starts (command, PID, port, worktree). Before
  starting a server or watcher, check for an existing one for the same project
  or port and reuse it; on "address in use", stop the stale owner the run
  started instead of picking a new port.
- Stop processes when their piece finishes, and before removing a worktree.
  Never kill processes the run did not start.
- Clear test caches, coverage output, temporary build artefacts and scratch
  files the run produced once they are no longer needed. Leave the user's own
  caches and dependency stores alone.
- Watch CPU, memory and disk between waves; reduce concurrency when the
  machine is saturated. Disk is usually saturated first when sessions share a
  drive: before each wave and at every check-in, read `ak host status --json`
  when the installed `ak` has it (instant when `ak host watch` runs), else run
  the `ak-orchestrate` skill's `scripts/disk_pressure.py`, and follow its
  `disk-pressure.md` reference. `hold` (sustained active time ≥90% or latency
  ≥100 ms) queues new builds, tests and preflights and backs off; `throttle`
  admits one; `clean` (low free space) runs the owned-cache cleanup there
  first; `unknown` admits heavy work serially. Run heavy commands through
  `ak host gate -- <cmd>` so they also wait out a hold on their own.
- At each check-in also read `<AgentKit home>/host/inbox/*.json` (or the
  `inbox` field of `ak host status --json` per worktree) and relay a
  worktree's entry to the sub-session working there.
- Measure cache sprawl (`--caches`, `--size <worktrees root>`) at quiet points
  and remove only what the run owns: exited temp dirs it created (preview,
  then `--apply`), worktrees of archived or merged sessions with no running
  process, and its own test caches. Use one temp subdir per session and a
  shared Go build cache instead of per-worktree copies.
- Add the disk segment to every progress line, for example
  `disk 63% · 12 ms · D: 138 GB free · go`.

## Monitoring sub-sessions

- Check each running sub-session at every orchestrator turn: running, waiting,
  errored, stopped, or finished. Background subagents and the commands they
  start count as workers too: check them at every turn as well.
- A brief that asks for a long check (mutation, load, full end-to-end) states
  a time budget. Past the budget, stop the worker and the processes it
  started, and report the check as unverified, never as passed. Never wait in
  an open-ended poll loop (`until pgrep …`, `while ! test -f …`).
- Waiting on a question the orchestrator can answer inside the brief: answer
  it. Errored or stalled: read its last output, diagnose, then resume with a
  correction or re-dispatch a narrowed brief. Two failed re-dispatches of the
  same piece go to the advisor before any stop.
- A finished report is a claim. Inspect the diff and rerun the piece's
  verification before integrating.
- Merge piece branches into the integration branch one at a time and run the
  affected tests after each merge.

## GitHub issue lifecycle

Use the repository that owns the work. Create a missing label (additive) before
its first use.

| Moment | Label on the work's issue |
|---|---|
| Execution starts | `in progress` (create the issue from the brief if none exists) |
| Isolated agent review starts | `in review` |
| PR opened and review clean | `done`, with the PR linked |
| PR merged | `shipped` |

Keep exactly one of these labels on the issue at a time, and post a short
comment at each transition with the evidence (PR link, review result, merge
commit).

Unrelated findings — bugs, vulnerabilities, gaps, hardening opportunities
outside the confirmed scope — become separate issues labelled `ai-handle`.
Search open issues first and comment on a match instead of duplicating. Each
issue states what was observed, where (file and line or command), why it
matters, and a suggested fix. Never include secrets or personal data. Do not
fix them in this run; that would leave the confirmed scope.

## Final isolated review

- Spawn a fresh sub-session whose only context is the brief, the diff or PR,
  and the project's review playbook (`REVIEW.md` or equivalent) and product
  principles when present.
- Findings are fixed by the orchestrator or a fix sub-session, then a new
  isolated review runs. Every round after the first reviews only the fix diff
  and the contracts it touches, not the whole change again: a full re-read
  keeps surfacing new low-severity items and the loop never converges.
- Stop when no blocking finding remains; record any accepted non-blocking
  finding with its reason. If the third round still finds new blockers, send
  the pattern to the advisor before running another round.

## Verification before finishing

Run, in the orchestrator, against the integrated branch: the project's
type-check, lint, tests and build (whatever the project defines), each
Done-means check, and a sweep confirming no process, worktree or cache the run
started remains. Report any check that could not run as unverified.
