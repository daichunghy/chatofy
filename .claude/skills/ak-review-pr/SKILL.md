---
name: ak-review-pr
description: "Review GitHub PRs for correctness, regressions and security; fix, reply and merge modes authorize those steps."
when_to_use: "Invoke for PR numbers or URLs, to fix findings, post the review back to GitHub or merge when ready and watch CI."
category: workflow
keywords: [pr, pull request, review, github, gh, fix, reply, merge, ci, anti-slop, ai-slop, multi-pr, graphql, rest, cloud-environment]
argument-hint: "<PR number or URL> [<PR number or URL> ...] [--fix] [--reply] [--merge] [--advice] [--ultra]"
allowed-tools:
  - Bash(gh pr view *)
  - Bash(gh pr diff *)
  - Bash(gh pr checks *)
  - Bash(gh pr review *)
  - Bash(gh pr comment *)
  - Bash(gh pr merge *)
  - Bash(gh pr list *)
  - Bash(gh run view *)
  - Bash(gh run list *)
  - Bash(gh run watch *)
  - Bash(sleep *)
  - Bash(gh api *)
  - Bash(gh auth status *)
  - Bash(source *)
  - Bash(. *)
  - Bash(command *)
  - Bash(git log *)
  - Bash(git fetch *)
  - Bash(git diff *)
  - Bash(git status *)
  - Bash(git branch *)
  - Bash(git rev-parse *)
  - Bash(git add *)
  - Bash(git commit *)
  - Bash(git push *)
  - Bash(date *)
  - Read
  - Edit
  - MultiEdit
  - Write
  - Glob
  - Grep
  - Task
metadata:
  author: agentkit
  version: "2.6.4"
---

# Review Pull Request

Review PR(s) `$ARGUMENTS` in this repository.

## Modes

- **Review-only** (default): review the PR(s) and print findings to chat. Do not edit, commit, or push.
- **Fix loop** (`--fix`): review, fix all actionable findings, commit+push, then re-review. Repeat until no actionable findings remain.
- **Reply** (`--reply`): after the review (or after the fix loop converges), post the review back to the PR via `gh pr review`.
- **Merge** (`--merge`): after all other modes complete, if the PR is ready to merge, activate `ak-git merge-pr` to merge it, watch post-merge CI until green, and verify follow-up before stopping.
- **Advice** (`--advice`): run under `kongming` advisory supervision (see Advisory supervision).
- **Ultra** (`--ultra`): run each PR's initial review as a best-of-5 verifier pass (see Ultra Verifier Mode).

Flags compose: `review-pr 123 --fix --reply` runs the fix loop and posts the final re-review at the end. `review-pr 123 --fix --reply --merge` additionally merges once the loop converges on Approve. `--advice` layers on top of any combination. Flag order does not matter.

## Multi-PR mode

`$ARGUMENTS` may name multiple PRs at once (e.g. `123 456 https://github.com/o/r/pull/789`). Every non-flag token is one PR reference. Accepted forms per token: bare number (`123`), `#123`, or a full PR URL. Tokens may be whitespace- or comma-separated.

Execution is **sequential per PR**: run the full flow (review, fix loop, reply, merge, advice checkpoints) for one PR ref before starting the next, so verdicts, commits, replies and merge results stay attributable in the final report.

A fatal error on one PR (not found, GraphQL and REST both denied, merge-readiness rejected) is recorded in that PR's summary and the run continues with the next PR. Stop the whole run only for an unrecoverable environment failure (`gh` not installed, no auth at all).

## GitHub API compatibility

Some hosted environments (notably Claude Cloud Environment) block the GitHub GraphQL
API, so native `gh pr` reads fail with HTTP 403. Load
`references/gh-api-compatibility.md` before the first per-PR bash block: it owns the
`references/gh-api-helpers.sh` loader, the adaptive `_ak_pr_*` helpers and the
write-op caveats.

## Argument parsing

Parse `$ARGUMENTS` yourself; this skill runs no shell command to load, so it works under
the default permission mode. Remove every `--fix`, `--reply`, `--merge`, `--advice` and
`--ultra` token, treat commas as spaces and split the rest on whitespace. The resulting
tokens, in order, are `PR_REFS`; their count is `PR_COUNT`.

Each flag activates its mode from Modes when present anywhere in `$ARGUMENTS`. Within the per-PR loop, `PR_REF` is the current iteration's ref.

## Advanced modes

Load `references/advanced-review-modes.md` only for `--advice` or `--ultra`. It owns all
per-PR checkpoints and candidate/verifier behavior.

## Review execution

Read `references/review-workflow.md` for per-PR context, diff inspection and finding format.
Use `references/gh-api-compatibility.md` when resolving API access. Reuse findings/checks
only for unchanged head SHA, inputs and environment; verify current head before reply/merge.
Review-only never posts, edits or merges.

## Fix, reply and merge modes

Load each mode's reference only when its flag is present:

- `--fix`: `references/mode-fix.md` (fix decision, commit and push contract, re-review loop).
- `--reply`: `references/mode-reply.md` (pre-flight, review body, verdict mapping, self-PR fallback).
- `--merge`: `references/mode-merge.md` (merge-readiness gate, `ak-git merge-pr` handoff, post-merge CI).

## Final output

After every PR has completed its flow, report to the chat:

### Per-PR table

| PR | Verdict | Iterations | Commits | Reply | Merge | CI |
|----|---------|------------|---------|-------|-------|----|
| `<PR_REF>` | Approve / Request changes / Comment | N (if `--fix`) | list of SHAs (if `--fix`) | posted / fell-back / printed-locally (if `--reply`) | merged / not-ready(reason) / blocked (if `--merge`) | green / red / pending / n/a |

### Aggregate

- Total PRs processed and totals per verdict
- Environment: `AK_GH_REST=<0|1>` (native GraphQL vs REST fallback) and how many PRs actually hit the REST path
- Advisory summary if `--advice` ran: number of `kongming` checkpoints that fired, whether each PR's post-CI-green comment was posted or skipped (with reason), and any advice-flagged risks that shaped verdicts or fix scope
- Remaining findings or blockers per PR
- Unresolved questions, if any

## Optional finding-triage experiment

After candidate discovery, explicitly opted-in experiments may follow
[semantic triage](references/semantic-triage.md). Ordinary review remains unchanged.
