# Step 5b: Describe + Merge risk

Gives the person who merges two things before any commit or push: a picture of
the change's shape, and a low, medium or high merge-risk rating judged on five
criteria by a reviewer that never saw this conversation. The agent first
lowers the risks it can lower inside the PR's scope, so the rating describes
the branch that ships, not a draft.

Step 5b runs after Step 5 and its test re-runs, and before Step 6, so a
mitigation can still change code. It never blocks the ship: a high rating is
reported in the output and the PR body, not refused. The merge decision stays
with a person: the reviewer of the PR, or the user who passed `--merge` in
advance, in which case `ak-review-pr` reads the Merge risk section from the PR
body and still applies its own merge-readiness gates.

## When it runs

| Condition | Behavior |
|---|---|
| Default | Run the whole step. |
| `--skip-risk` | Skip the scorer and mitigation. Still draw the Change outline; render `## Merge risk` as `Not assessed: --skip-risk`. |
| `--skip-review` | Still run; it skips only Step 5. |
| `--skip-tests` | Still run. Any mitigation that edits code voids the `--skip-tests` evidence for the tests it affects; run those tests. |
| `--dry-run` | Report that Step 5b would run; do not spawn the scorer or edit anything. |
| `--both`, stable stage | Score only, against the stable target, with no mitigation: the beta PR already shipped this code. When the diff equals the beta diff, reuse the beta card. |
| Scorer cannot be spawned | Warn once, render `Not assessed: <reason>`, continue. Never score in the main session instead: the point is a reader without this conversation's assumptions. |

## Sequence

The order matters: the scorer must see the diff that ships, and a rescore must
see the mitigated one.

1. **Build the ship snapshot** (see "Ship snapshot"): one tree holding exactly
   what the PR will contain. The outline and the scorer both read this
   snapshot and nothing else.
2. **Draw the Change outline** from the snapshot diff (see "Change outline").
3. **Score.** Spawn a fresh `code-reviewer` subagent with the scorer brief
   below. It returns a risk card. When the card says the outline does not match
   the diff, correct the outline.
4. **Mitigate** the card's gaps inside the limits below. Re-run the affected
   tests after any code edit.
5. **Rescore at most once.** If step 4 changed the diff, rebuild the snapshot,
   redraw the outline and spawn one new fresh scorer on the new snapshot. Also
   give it the mitigation delta alone (`git diff <old-tree> <new-tree>`) and
   ask for Step 5's critical pass on it, because that code was written after
   Step 5 reviewed the branch. Repair a critical finding in the delta as Step 5
   does and re-run the affected tests, but do not score again. The rescore's
   card is final; gaps it still reports go into the PR body.
6. Keep the outline, the final card and the final snapshot (base, tree and
   patch) for Steps 10 and 12.

## Ship snapshot

The working tree is shared: it can hold the user's or another session's
uncommitted edits, even inside a file this task changed. A plain
`git diff origin/<target>` includes every dirty tracked hunk, so it can score
code that never ships. Build the snapshot by hunk instead, in a temporary index that
never touches the real index or the working tree:

```bash
BASE=$(git merge-base origin/<target> HEAD)  # the PR's base, as GitHub diffs it
SNAP=<session scratch dir>                    # never inside the worktree
# Uncommitted task hunks, staged and unstaged together, from the paths Step 1 owns:
git diff --binary HEAD -- <task-owned tracked paths> > "$SNAP/ship.patch"
# Untracked files this task created. --no-index exits 1 whenever the files
# differ, which is always here: expected, not an error. The guard keeps
# `set -e` going. Git also exits 1 on a wrong path ("Could not access"), so
# name only files that exist and read the patch, not the exit code:
git diff --binary --no-index /dev/null <task-created file> >> "$SNAP/ship.patch" || [ $? -eq 1 ]
# Trim ship.patch to this task's hunks (below), then branch on what is left:
if [ -s "$SNAP/ship.patch" ]; then
  GIT_INDEX_FILE="$SNAP/index" git read-tree HEAD
  GIT_INDEX_FILE="$SNAP/index" git apply --cached "$SNAP/ship.patch"
  TREE=$(GIT_INDEX_FILE="$SNAP/index" git write-tree)
else
  TREE=$(git rev-parse 'HEAD^{tree}')         # nothing uncommitted ships
fi
git diff "$BASE" "$TREE"                      # the snapshot diff
```

- **Select by hunk, not by path.** Before applying, delete from `ship.patch`
  every hunk this task did not write; a file the task touched can still hold
  someone else's hunk. Drop a file header the trim leaves with no hunks: a
  `diff --git` header with no `@@` hunk is not a valid patch. When one hunk
  mixes task lines and someone else's, regenerate that file with `-U1`; if the
  lines still share a hunk, ask the user which lines ship.
- **Branch commits ship whole.** Committed work is already the PR; the
  snapshot is the branch commits plus the task's uncommitted hunks.
- **Empty patch: the snapshot is HEAD's tree.** When the trimmed `ship.patch`
  is empty, because everything is committed (the usual `/ak-ship` case) or
  every dirty hunk was someone else's and was trimmed out, set
  `TREE=$(git rev-parse 'HEAD^{tree}')` and skip the temporary index and
  `git apply` entirely: Git rejects an empty patch with "No valid patches in
  input". Test with `[ -s "$SNAP/ship.patch" ]`, not with
  `git apply --allow-empty`, which needs Git 2.35 or later and hides this
  branch from the reader. The card then scores the branch commits. Name every
  trimmed foreign hunk (`path` and its `@@` range) as not shipping in the
  Step 5b output.
- **Only then is an apply failure a trim error.** A `git apply --cached`
  failure on a non-empty patch means the trimmed patch is wrong: fix the trim,
  do not fall back to `git diff origin/<target>`.
- Rebuild the snapshot after any mitigation edit. Step 10 stages the same
  hunks and checks the staged tree against the final snapshot, so the commit
  carries exactly what was scored.

## Scorer brief

Give the subagent only what a cold reviewer needs, never the conversation:

- the snapshot: base SHA, tree id and the diff command
  `git diff <base> <tree>`, with the warning that the working tree may hold
  changes that do not ship, so files are read as `git show <tree>:<path>`,
  not from disk;
- the purpose: Step 2 issue numbers and titles, and the plan path when one
  exists (`ak plan resolve`);
- test evidence from Steps 4-5 (commands and results, skips with reasons);
- the Change outline draft, to check against the diff;
- this file's card format, "Criteria" and "Rating" sections, verbatim;
- for a rescore, the mitigation delta and the request for the critical pass.

State the boundary in the brief: the scorer reads files and runs read-only Git
commands. It does not edit, format, stage, commit, install, or run commands
that write. It returns the card below and nothing else.

```text
Rating: low | medium | high
Alignment: clear | watch | risk — <one line>; gaps: <path:line> ...
Impact: clear | watch | risk — <one line>; gaps: ...
Verification: clear | watch | risk — <one line>; gaps: ...
Rollback cost: clear | watch | risk — <one line>; gaps: ...; incident: <steps>
Error detection: clear | watch | risk — <one line>; gaps: ...
Outline matches diff: yes | no — <what differs>
Mitigations: <one per line: criterion, path:line, proposed fix>
Critical findings in mitigation delta: <rescore only; none, or path:line and why>
```

## Criteria

Judge each criterion from the diff and its evidence, not from the description.
Three verdicts: `clear` (nothing for a reviewer to chase), `watch` (worth a
look, not a known defect), `risk` (a concrete way this PR can hurt after
merge). Every `watch` or `risk` names at least one `path:line`.

### Alignment: does the code do what the PR says, and only that?

- `clear`: every hunk serves the purpose from the issue, plan or commits.
- `watch`: the change rests on an assumption the issue or plan never states,
  or the outline and the diff disagree.
- `risk`: a drive-by edit unrelated to the purpose, or behavior that
  contradicts the issue or plan.

### Impact: what breaks, and for whom, if this is wrong?

Size the blast radius by what the code touches, not by line count. A sensitive
path keeps Impact at `watch` or above however small the diff is, and at `risk`
when its behavior changes rather than only its comments or names:

- authentication, authorization, sessions, permissions or policy;
- payments, billing, quotas or entitlements;
- personal data, secrets, credentials or cryptography;
- schema or data migrations, and anything that rewrites stored data;
- dependency or lockfile bumps;
- infrastructure, CI, deploy, release or runtime configuration;
- install, update or uninstall paths that write user-owned files;
- public API, CLI or file-format contracts other code depends on.

Outside those paths: `clear` when the change is local to one feature with no
shared callers, `watch` when shared code or many callers are involved, `risk`
when a failure would reach most users or other systems.

### Verification: what proves it works?

- `clear`: tests exercise the changed behavior and passed on this revision;
  a UI change also has before and after screenshots.
- `watch`: coverage is indirect, an edge case is documented but untested, a
  UI change lacks a before or after screenshot, or a performance-sensitive
  change has no measurement.
- `risk`: changed behavior has neither a test nor recorded manual evidence,
  or the relevant tests were skipped.

### Rollback cost: can it be undone, and how?

- `clear`: a revert restores the old behavior completely (a two-way door).
- `watch`: a revert works but needs an extra step, such as a cache flush, a
  config change, or a coordinated deploy.
- `risk`: a revert does not restore the old state (a one-way door): data
  dropped or rewritten, an artifact published, a message sent, a contract
  other systems already consume, files deleted on user machines; unless the
  diff itself carries the recovery path (backup, feature flag, reversible
  migration).

Always write the incident steps, even for `clear`: how to turn it off (revert
of which change, flag or config to flip), what data to restore, and what to
check afterwards.

### Error detection: if it fails in use, who notices, and when?

- `clear`: failure is loud: a non-zero exit, a typed error shown to the
  caller, a failing check, or an existing alert.
- `watch`: failure shows only in logs nobody reads by default.
- `risk`: the new path can fail silently: a swallowed error, a fallback that
  hides the failure, a background job with no status, or a message that
  claims success when the action was skipped.

## Rating

Impact and Verification decide most of the rating: a wide blast radius with
weak proof is the case a human reviewer most needs to see.

- **high**: Impact is `risk` and either Verification or Rollback cost is not
  `clear`; or any two criteria are `risk`.
- **low**: Impact and Verification are both `clear`, and no criterion is
  `risk`.
- **medium**: everything else.

Never print numbers, weights or scores in the card or the PR body; the
verdicts and their evidence are the explanation.

## Mitigation limits

Mitigation lowers risk without changing what the PR is for. Only hunks this
task authored (the ship scope recorded in Step 1) are in reach; never move,
revert or rewrite another session's or the user's unrelated changes. Allowed:

- **Drive-by edits: move, never delete.** Never use `git stash`, `checkout`
  or `switch` in the shipping worktree, because both can carry or drop other
  sessions' work. Instead:
  1. Write the drive-by hunks to a patch from the snapshot:
     `git diff <base> <tree> -- <paths>`, trimmed to the drive-by hunks when a
     file also holds in-scope changes.
  2. `git worktree add <tmp> -b <branch>-driveby-<topic> origin/<target>`, then
     `git -C <tmp> apply --index <patch>` and commit there. If `apply --check`
     fails, stop: leave the hunks in place and report an Alignment gap.
  3. Confirm `git -C <tmp> diff origin/<target>` shows the hunks, then
     `git worktree remove <tmp>`; the branch stays.
  4. Only then remove the hunks from the shipping worktree with
     `git apply -R <patch>`, as an ordinary change, never a history rewrite.
  5. Name the side branch under "Human actions required". Push it or file an
     issue for it only when the user asked.
- **Missing tests:** add tests for the uncovered changed path, then re-run the
  affected tests.
- **Silent failure:** surface it with the smallest fitting signal the code
  already uses: an error return, a warning on stderr, a log line or a metric.
- **Too large to review:** propose a split (for example a stack via `ak-git`)
  under "Human actions required". Perform the split only when the user already
  allowed it in the request or plan.

Never, to improve a rating: change the PR's main function or remove a feature,
weaken or skip a test, touch files outside the task's ownership, or rewrite
published history. A gap that needs any of these stays in the PR body as a gap.

## Change outline

Show the change's shape so a reviewer can follow it without opening "Files
changed". Pick the smallest picture that carries the main point; one is
usually enough, two at most. Use real names from the diff and mark what is
new (`+`), changed (`~`) or removed (`-`). Keep it under about 25 lines.

- **UI change:** the component tree, each component with the state or hooks
  it owns, and where the changed data flows.
- **Backend change:** the call tree from the entry point (request handler, CLI
  command, job, hook) down to each side effect: database write, event
  published, external call, file written.
- **Refactor or move:** a shallow file tree showing what moved, split or
  merged.
- **Editing an existing shape:** draw that shape as a `diff` code block, old
  lines `-` and new lines `+`.
- **Mermaid** only when a tree cannot carry it: a sequence across several
  actors, or a state machine.
- **Trivial change** (one file, no behavior change): `None: <reason>`.

## Credit

The five-criteria risk assessment, the pre-PR mitigation loop and the
"smallest picture" outline are ideas from Warp's `merge-risk` skill, Ben
Holmes's `create-pr` skill and HumanLayer's `show-me` skill, all MIT. This text
is written from scratch; no upstream text is copied.
