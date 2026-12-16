# Handoff packet templates

Warmup **never** invokes `/goal` or starts a long-run session.

## Ready

```markdown
# Goal packet (from ak-goal-warmup)

## Outcome contract (LOCKED)
- Intended result: ...
- In scope: ...
- Out of scope: ...
- Acceptance signals: ...
- Constraints: ...
- Allowed substitutions: ...
- Decision owner: user

## Plan
- Path: <repo-relative or session>
- Contract traceability: present

## Preflight
- Blocking: none
- Deferred: <list or none>

## Scope guard (MUST follow during long-run)
At each phase boundary:
1. Diff proposed deliverables vs locked contract
2. If material mismatch → pause for user; do not finish under reduced scope
3. Do not weaken, skip, or delete tests to satisfy the stop condition
4. Pause for human decision instead of inventing product choices

## Codex opener
/goal Complete <intended result>.
Read first: <plan path>.
Constraints: <contract constraints + out of scope>.
Validate after each checkpoint: <acceptance commands>.
Keep a brief progress log.
Stop when <acceptance signals>, or when further work needs human input.
Follow the scope guard above.

## Claude Code /goal opener
Start from a clean worktree at <base>, then copy the `/goal` line from inside the `~~~` block below and paste it as is into Claude Code in auto mode (or with an allowlist) so turns run unattended; condition: <n>/4,000 characters.
Headless: save the `/goal` line to a file of your own and pass it unparsed, `claude -p "$(cat goal.txt)"` in bash/zsh or `claude -p (cat goal.txt | string collect)` in fish.
An achieved goal can also mean stopped for a decision or out of turns, and a goal can end as impossible or be cleared by an error: read Claude's last reply. Without `/goal` (untrusted folder, `disableAllHooks`, `allowManagedHooksOnly`), use the Claude long-run opener below.

~~~text
/goal Complete <intended result> by following `<plan path>`. In scope: <in scope>. Out of scope: <out of scope>. Constraints: <constraints>. Allowed substitutions: <list or none>. Do not weaken, skip or delete tests. State the turn number in each reply. At each phase boundary compare the work to this goal; if the next step would change the result or scope or needs a product choice, start a reply line with WARMUP-DECISION-NEEDED: followed by the specific decision, and stop; write that marker for no other purpose. Done when the replies show all of: (1) after the last code change, each command run exactly as written with its output and its exit code printed: `<acceptance command>` exits 0; <...>; (2) each acceptance signal stated as met, citing that output: <acceptance signals>; (3) `git status --short` and `git diff --name-status <base>` printed after the last change, listing no out-of-scope path and no test file marked D or R. Or stop when a reply line begins with WARMUP-DECISION-NEEDED: and names a specific decision, or after <N> turns with the blocker and remaining work stated.
~~~

## Claude long-run opener
Complete <intended result>.
Read first: <plan path>.
Honor the LOCKED outcome contract above.
Validate: <acceptance signals>.
At each phase boundary apply the scope guard.
Stop when done or when a human decision is required.
Do not auto-expand scope.
```

### Claude Code /goal opener rules

Claude Code starts the first turn with the condition as its directive. After
each turn (skipped while a subagent or background shell still runs) a small
model judges the condition from the conversation alone: it calls no tools and
reads no files. Only the `/goal` line is pasted, so the evaluator never sees
the contract or scope guard; inline what the condition needs.

- Make every done clause something Claude prints: a command with its output
  and exit code, `git status`/`git diff --name-status` output. Never "file X
  contains", "CI is green" or a bare claim unless Claude prints the evidence.
  Pick acceptance commands whose output shows what the signal names (for
  example a verbose test reporter when the signal names cases).
- Copy intended result, in scope, out of scope, constraints and acceptance
  signals verbatim from the locked contract, joining bulleted items with "; ";
  never paraphrase them. Detail stays in the plan, which Claude reads and the
  evaluator does not need.
- Always emit the `/goal` line alone in its own `~~~text` fenced block, never
  as inline Markdown: inside a fence a rendered view shows and copies the line
  byte for byte. Use `~~~`, not backticks, because the Ready template is itself
  a ```` ``` ```` block that an inner backtick fence would close.
- Copy each acceptance command and the plan path byte for byte, quotes,
  pipes and spaces included, inside single backticks (double backticks when it
  contains a backtick). Those backticks are characters the judge reads, not
  Markdown syntax. The condition is pasted into Claude Code, not run by a
  shell, so nothing in it is escaped. Warmup's own wording adds no shell syntax.
- Keep the condition on one line so it pastes as one `/goal` argument.
  `<base>` is the commit the run starts from (the current `HEAD` at handoff,
  with a clean worktree).
- Never offer an inline `claude -p '/goal ...'` or `"..."` form: a quote in a
  command would end the shell string or let the shell expand it. The headless
  line reads the user's own file through `$(cat ...)` or `string collect`,
  which pass it as one argument without re-parsing; warmup writes no file.
- Count the characters after `/goal ` with a tool, not by eye, and write the
  count in the packet. The limit is 4,000. Never drop, paraphrase or re-quote
  a contract field, acceptance command or stop clause to fit. Omit this
  opener, say why in its place, and keep the other two when the condition is
  over 4,000 characters, an acceptance command spans several lines, or an
  acceptance signal cannot be shown in the conversation (a manual UX check, a
  deploy).
- Always bound it: the `WARMUP-DECISION-NEEDED:` line carries the scope guard,
  and the `<N>` turns clause bounds the run. The evaluator judges it from the
  turn numbers Claude states, so it is a soft bound (Claude Code's own turn
  counter resets on resume; compaction may lose earlier numbers). Pick N from
  the plan size (the docs' example is 20 turns; evaluation is billed on top)
  and show it in the final summary the user confirms.
- `/goal` keeps the user's permission mode. With `claude -p`,
  `--output-format stream-json --verbose` shows progress. The user runs it;
  warmup never does.

## Blocked

```markdown
# Goal warmup — Blocked

Unresolved blockers (only):
1. <requirement> — status: missing — action: <exact user action>
2. ...

Resume: re-run `/ak-goal-warmup` after supplying the above.
Do not start /goal until Ready.
```

## Decision required

```markdown
# Goal warmup — Decision required

## Trade-off
<what makes the locked outcome hard or infeasible>

## Options
1. <option> — consequences: ...
2. <option> — consequences: ...
3. Abort warmup

Reply with the option number. Warmup will re-lock the contract if outcome changes.
```
