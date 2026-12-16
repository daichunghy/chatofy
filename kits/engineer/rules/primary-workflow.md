# Primary Workflow

Use this file for multi-step product, code, documentation, and maintainer
work. Direct answers and read-only lookups stay direct.

## Start from the outcome

Before changing the workspace, state the outcome, constraints, and done
criteria, in proportion to the task. Reuse an accepted brief or plan that
already records them. Read the relevant docs, code, and tests first, and ask
only about a material decision the repository or live state cannot settle.

## Two orderings are required

- Prove the cause before changing behavior. A fix starts from a confirmed
  cause, not a guess. A read-only investigation may stop at the diagnosis.
- Verify before calling work done. Run the narrowest check that exercises the
  change, broaden it when a shared contract changed, and compare the result
  with the done criteria. Fix regressions instead of weakening tests.

No other step has a fixed order.

## Use capabilities when the work calls for them

Brainstorm when the approach is still open, plan when the work is broad or
risky, review when a change is high-risk, cross-module, or touches a public
contract, and record a journal or decision when the repository asks for one.
Use a worktree or isolation capability when the repository requires one. These
are tools, not phases: skip the ones the task does not need.

Resolve each capability against the runtime's live installed-skill catalog
before invoking it. When an optional capability is unavailable, use native
read, edit, and test tools instead; never invent a skill command.
