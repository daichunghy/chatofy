---
name: ak-code-review
description: "Review code for bugs, regressions, maintainability, reliability and verification gaps with evidence."
when_to_use: "Invoke for pending changes, a PR number, a commit hash or a codebase scan."
category: workflow
keywords: [review, quality, verification, reliability]
argument-hint: "[#PR | COMMIT | --pending | codebase] [parallel] [--ultra] [--advice] [--yagni]"
compatibility: "Node.js 20+ on macOS, Linux, and Windows (diff shard planner)"
metadata:
  author: agentkit
  version: "2.1.0"
  workflow:
    follows: [ak-test]
    precedes: [ak-ship]
---

# Code review

Review the requested scope against its specification, regression paths, security and
repository conventions. Review-only does not authorize edits, posting or merging. Resolve
current source/revision and use evidence; scores never substitute for checks or findings.

## Input Modes

Auto-detect from arguments. If ambiguous or no arguments, prompt via `ask_user capability`.

| Input | Mode | What Gets Reviewed |
|-------|------|--------------------|
| `#123` or PR URL | **PR** | Full PR diff fetched via `gh pr diff` |
| `abc1234` (7+ hex chars) | **Commit** | Single commit diff via `git show` |
| `--pending` | **Pending** | Staged + unstaged changes via `git diff` |
| `#123 parallel`, `abc1234 parallel`, `--pending parallel` | **Diff+** | Sharded parallel diff review with seam pass |
| *(no args, recent changes)* | **Default** | Recent changes in context |
| `codebase` | **Codebase** | Full codebase scan |
| `codebase parallel` | **Codebase+** | Parallel multi-reviewer audit |

**Resolution details:** `references/input-mode-resolution.md`

With no arguments and no recent changes in context, ask (header "Review Target") which
target to review: pending changes, a PR number, a commit hash, a full codebase scan or a
parallel codebase audit.

## Select the operation

- Review-only: compare spec/acceptance and quality, returning actionable findings with
  file/line, impact and evidence; use `references/spec-compliance-review.md` as needed.
  For a multi-file diff, a fresh-context `code-reviewer` given the spec, diff range and
  changed files (not the conversation) catches what self-review misses. Skip style nits.
- Receive feedback: `references/code-review-reception.md`; verify a finding before accepting it.
- Authorized fixes: repair confirmed findings in scope, then review the changed revision.
- Codebase scan: `references/codebase-scan-workflow.md`; `codebase parallel` uses
  `references/parallel-review-workflow.md` when explicitly selected and supported.
- Large-diff parallel review (`#PR | COMMIT | --pending` + `parallel`):
  `references/diff-parallel-review-workflow.md` when explicitly selected and supported.
- `--ultra` / `--advice`: `references/advanced-modes.md`; preserve their explicit checkpoints
  and the `--ultra` conflict with both `codebase parallel` and diff `parallel`.

Use `references/checklist-workflow.md` for risky pre-landing work and
`references/task-management-reviews.md` only when coordination warrants tracking. A typo
review needs no orchestrated pipeline. Reuse checks when revision, inputs and environment
are unchanged; rerun affected checks after edits or changed assumptions.

Preserve the full requested scope; `--yagni` alone opts into scope cutting. Reject abstract
concerns contradicted by current source/tests and explain the evidence. Never reverse an
accepted product decision without a concrete user decision. Report verified findings and
limitations; do not claim correctness beyond the inspected scope.

## Optional finding-triage experiment

After candidate discovery, explicitly opted-in experiments may follow
[semantic triage](references/semantic-triage.md). Ordinary review remains unchanged.
