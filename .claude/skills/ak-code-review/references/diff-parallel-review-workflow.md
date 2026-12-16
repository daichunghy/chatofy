# Diff Parallel Review Workflow

Sharded map-reduce code review for large diffs (`#PR`, `COMMIT`, or `--pending`
with `parallel`), using the runtime's own `code-reviewer` subagents and a
mandatory reduce seam pass.

## Conflict and Activation Gate

Check conflicts and prerequisites before dispatching subagents:

1. **Hard conflict with `--ultra`:** if `--ultra` is also present, stop with an
   error naming both modes (`diff parallel` and `--ultra`) because both own the
   multi-reviewer strategy.
2. **Explicit opt-in and runtime capability:** run this workflow only when the
   user explicitly passed `parallel` with a diff target and the active runtime
   can dispatch subagents. If subagent dispatch is unavailable, fall back to the
   standard single-reviewer pass and state why.
3. **Size gate:** resolve `scripts/plan-diff-shards.mjs` relative to the installed
   skill's `SKILL.md`. Pass that absolute `planner` path and the already-resolved
   unified diff file to the planner:

```bash
node "$planner" --json --diff-file "$resolved_diff"
```

Pass `--max-shards <2..6>` only when the user overrides the default (`4`, hard
cap `6`). The planner enforces the activation gate (`>= 300` changed lines or
`>= 8` changed files, across at least `2` files). When `shouldShard` is `false`,
run the standard single-reviewer pass and report `plan.reason`. If Node or
the planner is unavailable, the planner fails, or its JSON is unusable, review
the full resolved diff using the standard single-reviewer pass and say why
sharding was unavailable. Before dispatch, compare the union of shard paths with
the complete changed-file list from diff resolution. If a path is missing,
duplicated, or unexpected, use the same fallback so no file is dropped.

## Plan Shards and Seam Hints

`scripts/plan-diff-shards.mjs` produces a deterministic plan:

- Computes `k = clamp(2, max_shards, ceil(lines / 400))` (bounded by file count;
  `max_shards` defaults to `4`, capped at `6`).
- Groups files by directory boundary and splits any directory whose total weight
  exceeds `1.25x` the average shard weight into balanced sub-units.
- Extracts static cross-shard `seamHints`: relative imports and exports across
  shards, CSS custom properties defined in one shard and consumed in another,
  shared environment/config keys, API routes, and test files asserting behavior
  owned by another shard.

Review `plan.seamHints` alongside the full changed-file list and add any dynamic
or implicit seams (such as event names, queue payloads, or i18n keys) that
static scanning cannot see.

## Shared Invariants

Before fanning out, the controller writes 5-12 falsifiable, diff-specific
invariants derived from the intent (PR title/body, commit message, or `--pending`
one-liner), repository docs, and seam hints. Every shard receives the full list.

```text
INV-1: <subject> must <observable property>, because <concrete consequence or contract>.
```

Keep invariants tied to this diff's contracts rather than generic style advice.

## Map: Parallel Shard Reviewers

Dispatch one fresh-context `code-reviewer` subagent per shard in parallel. Give
each reviewer:

- The resolved intent and acceptance criteria.
- Only its shard's unified diff slices (plus read access to surrounding files in
  its shard).
- The complete changed-file list across all shards (for context on neighbors).
- The full shared-invariants list.

Each shard reviewer returns structured findings with `file:line`, severity,
impact, evidence, and `origin: shard-N`, or an explicit clean verdict for its
shard.

## Reduce: Seam Pass

Run the seam pass after the shard wave completes, even when every shard
approves, because per-shard slices hide cross-boundary regressions. Dispatch one
`code-reviewer` with the intent, shared invariants, `seamHints`, every shard's
findings, and read access to both sides of every seam.

Walk all eight seam categories:

1. **Design tokens and global CSS:** tokens or styles changed in one shard while
   other shards consume them, including through utility classes that do not name
   the token directly.
2. **Exported functions and types:** signature, nullability, error contract, or
   return shape changed while callers or implementers sit in another shard.
3. **Shared state and storage:** schema, cache, or dedupe keys written on one
   side and read on the other, especially raw-versus-normalized key mismatches.
4. **API request and response shapes:** payload, status code, or framing
   contracts between a client shard and a server shard.
5. **Async lifecycles crossing shards:** events, queues, gates, locks, or
   promises where one side can leave the other waiting indefinitely.
6. **Config, env vars, and feature flags:** keys set or parsed in one place and
   consumed elsewhere.
7. **Cross-shard tests:** tests in one shard asserting behavior owned by another
   shard.
8. **i18n and copy keys:** keys added, renamed, or removed on one side and
   referenced on the other.

For every shard finding, the seam pass records a disposition:

- `CONFIRMED` — evidence holds after checking both sides of affected seams.
- `SUSPECTED` — plausible issue, but requires runtime verification or an author
  decision.
- `REJECTED` — disproven by code or invariants in another shard, with `file:line`
  evidence.

Add any newly discovered cross-boundary defects tagged `origin: seam`.

## Merged Report and Failure Handling

Combine shard and seam results into one deduplicated, severity-ranked report:

- Preserve each finding's origin (`shard-N` or `seam`) and status (`CONFIRMED`
  or `SUSPECTED`).
- List `REJECTED` shard findings in a short **Disproven by seam pass** note with
  the disproving `file:line` so reviewers can audit why they were dropped.
- Name any shard that failed, timed out, or returned unparsable output in a
  dedicated coverage warning instead of omitting it silently.

## Composition

- **`--advice`:** run `kongming` checkpoints after the seam pass and before
  publishing a high-stakes verdict (`references/advanced-modes.md`).
- **`--yagni`:** pass through to evaluate scope cutting without bypassing the
  seam pass or evidence rules.
- **`--ultra`:** incompatible; enforced as a hard-stop at the activation gate.
