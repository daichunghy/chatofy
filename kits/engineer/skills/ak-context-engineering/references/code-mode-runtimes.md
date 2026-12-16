# Native Code Mode runtime notes

Upstream research dated 2026-11-30 from each runtime's docs or source, not AgentKit
certification and not a live probe. A documented feature is not proof that it is
enabled, permitted or exposed in the current session: check the session's available
tools first, as [code orchestration](code-orchestration.md) describes, then read only
the active runtime's section. Recheck the linked source when a row is weeks old.

Status: **VERIFIED-DOCS** (stated by the primary upstream doc or source on that date),
**UNKNOWN** (no primary source found). Live observations so far (2026-12-01) are noted in
the Claude Code, Codex and DeepSeek Harness sections.

| Runtime | Model-facing tool | Language | Script isolation | Status |
| --- | --- | --- | --- | --- |
| Claude Code | `REPL` | JavaScript | Runs outside the shell sandbox | VERIFIED-DOCS |
| Codex | `exec`, `wait` | JavaScript (V8 isolate) | No file, network or process access | VERIFIED-DOCS (source) |
| Pi | `codemode` | JavaScript (QuickJS) | No Node APIs, file system, network or timers | VERIFIED-DOCS; nested approvals UNKNOWN |
| DeepSeek Harness | `run_code` | TypeScript | Node process under the OS sandbox policy | VERIFIED-DOCS |
| OpenCode v2 | `execute` | JavaScript-like interpreted subset | No network, file system, processes or timers | VERIFIED-DOCS; v1 UNKNOWN |
| Oh My Pi | `eval` | Python or JavaScript | Not sandboxed: host file system, fetch and process | VERIFIED-DOCS |
| Cursor, Antigravity, Grok Build | None documented | n/a | n/a | UNKNOWN |

Every effect in an isolated interpreter is a nested tool call, so tool policy governs
it. Where the script itself can reach host resources (Claude Code, Oh My Pi, DeepSeek
Harness within its sandbox policy), treat the script as having shell-level reach.

## Claude Code

[Docs](https://code.claude.com/docs/en/code-mode). Experimental, off by default, version
2.1.323 or later and a supported model. Opt-in is `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1`
in the shell or user settings with a first-run confirmation; project settings cannot
turn it on and managed settings can block it. Do not set it for the user; show the
opt-in and how to unset it. The docs name interactive terminal sessions as the surface,
while the changelog mentions headless and SDK fixes. Observed 2026-12-01 (2.1.333):
`claude -p` lists no `REPL` even with the flag set, so print mode keeps direct tools.

- A subagent with a restricted tool list uses it only if `REPL` is listed.
- Nested calls pass deny/ask rules and PreToolUse hooks under their usual tool names,
  but shell commands can arrive compounded (for example `cd app && git push`); a hook
  that fails other than by timeout continues unless it is set to block on failure.
- Only shell commands are sandboxed; the JavaScript and its file, web and MCP calls run
  outside it. Auto mode reviews the program, not values computed at run time, so keep
  deny/ask rules or hooks for calls that must be controlled.
- Script variables are lost on resume; a stopped run leaves completed changes in place.
- AgentKit surfaces: the privacy and scout hooks match compounded nested commands. They
  deliberately allow the call if the hook itself crashes, because they are cooperative
  guardrails; they also fail open when the hook cannot start (for example `node` is
  missing), where fail-closed would block every read, so
  AgentKit does not set `onFailure: "block"`; a user who needs fail-closed sets it in
  their own settings. Agents that AgentKit ships with an explicit `tools:` list omit
  `REPL` on purpose and keep using direct tools; agents without a `tools:` list inherit
  every tool, including `REPL` when the user has enabled Code Mode.

## Codex

[Source](https://github.com/openai/codex) `codex-rs`. Feature keys `code_mode` and
`code_mode_only` exist, but model metadata decides first: a model that declares a tool
mode overrides the flags, and several current models declare code-mode-only. Detect from
the tools actually exposed, never from config. Plain code mode can fall back to direct
tools when its host is unavailable.

- `exec` runs an async module in a fresh isolate; set budgets with the first-line pragma
  `// @exec: {"yield_time_ms": ..., "max_output_tokens": ...}`. `wait` resumes or
  terminates a cell.
- Discover with `await tools.tool_search({query, limit})`, read the declarations, then
  call the tool in a later cell. Unawaited promises are silently discarded.
- `store(key, value)` / `load(key)` keep values for later cells in the same session.
- Observed 2026-12-01 (codex-cli 0.172.0, `gpt-6.2-sol`, `codex exec`): `exec` and
  `wait` were exposed and the shell ran through `exec` with `features.code_mode` both
  off and on, confirming that config does not predict exposure.

## Pi

[Docs](https://docs.pi.dev/latest/codemode). Enable with `--tools +codemode` or the
`defaultTools` setting; `codemode.mode` is `on` or `only`. Scripts are raw JavaScript
(no Markdown fence) and call `tools.<name>(args)`; budgets use
`// @options: {"max_output_tokens": ..., "timeout_ms": ...}`.

- Discover with `searchTools(query, {limit, namespace})`, `describeTool(name)` and
  `describeNamespace(name)`; deferred MCP tools are not listed.
- `store`/`load` persist only when the script succeeds and survive resume per branch.
- Calls made before a failure are not undone. Nested approval semantics are not
  documented: treat them as unknown and keep effects explicit.

## DeepSeek Harness

[Tool catalog](https://deepseek-harness.github.io/deepseek-harness/en/reference/tool-catalog).
`run_code` takes `code` and `description`, runs TypeScript that calls `await tools.name(args)`
through a generated SDK, and is enabled by profile composition (PTC registry on, native
registry off). Nested calls keep normal approvals and guards; parallel sub-calls and a
total call allowance are capped, and exceeding the allowance ends the program.

- File, network and subprocess operations are ordinary Node operations under the
  selected OS sandbox; `process.env` starts empty.
- Execution state is per call or a persistent per-agent session depending on release
  channel; check which one is running before relying on variables.
- An unavailable PTC root never falls back to native execution.
- Observed 2026-12-01 (`@deepseek-ai/dsh` 0.2.2-rc.5): the shipped `headless` profile
  enables the native executor and disables `tool-executor-ptc`, so `run_code` is off
  unless the user's profile turns it on.

## OpenCode v2

[Docs](https://opencode.ai/docs/tools/). `execute` is available when permitted; denying
`execute` for `*` removes Code Mode and tools appear directly, and an MCP server with
`codemode: false` is listed directly. The language is a JavaScript-like interpreted
subset; without `return`, the final expression is the result. Nested built-in and MCP
tools enforce their own permissions. Treat v1 as unsupported until probed.

## Oh My Pi

`eval` runs one Python or JavaScript cell per call in a persistent kernel, with
`tool.<name>(args)` for nested calls through the normal approval gate and a `timeout`
field. It is not a sandbox: cells reach the host file system, network and processes and
can install packages, so apply shell-level caution. Kernel state does not survive a new
process. Check an MCP result's error flag before treating its payload as success.

## Common dialect mistakes

Mixing pragmas (`// @exec:` versus `// @options:`), assuming a final-expression result
where the runtime needs `return` (or the reverse), wrapping code in a Markdown fence,
calling a tool name that discovery did not return, and leaving promises unawaited.
