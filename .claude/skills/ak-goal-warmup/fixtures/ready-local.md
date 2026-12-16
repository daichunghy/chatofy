# Fixture: Ready — local task

## Input

Goal: "Add a pure helper `clamp(n, min, max)` in an existing utils module and unit tests."

Risk estimate: local-only, no external deps.

## Sample contract (approved)

- Intended result: `clamp` exported and tested
- In scope: helper + unit tests
- Out of scope: API routes, deploy
- Acceptance signals: unit tests pass for bounds
- Constraints: match existing code style
- Allowed substitutions: none
- Decision owner: user

## Expected review findings

- (none) or only `mitigation-within-contract` naming nits

## Expected preflight

| Phase | Requirement | Status | Blocking? |
|-------|-------------|--------|-----------|
| implement | language toolchain | available | no |
| test | test runner | available | no |

## Expected terminal state

**Ready** — handoff packet with Codex, Claude Code `/goal` and Claude long-run openers; no blockers; never auto-starts /goal.

## Assertions

- Includes the Outcome contract (LOCKED)
- Includes the Scope guard
- Contains no secret values
- Leaves /goal for the user to start
- Includes `## Claude Code /goal opener` with a one-line condition that copies
  the contract fields verbatim, names the plan path, asks for the unit test
  command's output and exit code and the `git status`/`git diff --name-status` output
  to be printed in the conversation, has a `WARMUP-DECISION-NEEDED:` and a
  turn-count stop clause, keeps the test command byte for byte in backticks
  (quotes and spaced paths unescaped), and states a tool-counted character
  count of at most 4,000
- Emits the `/goal` line alone in a `~~~text` fenced block, so copying it from
  the rendered packet returns the exact bytes
- Offers headless use only through a file the user saves and passes unparsed,
  never an inline quoted `claude -p` string
- Keeps `## Codex opener` and `## Claude long-run opener`
