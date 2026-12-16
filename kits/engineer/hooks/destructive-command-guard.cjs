#!/usr/bin/env node
/**
 * destructive-command-guard.cjs - PreToolUse hook that stops a shell command
 * which would destroy a home directory, a filesystem or drive root, a system
 * directory or a disk, before it runs.
 *
 * Rules and parsing live in lib/destructive-command-checker.cjs. This file
 * reads the hook payload, applies the user's bypass and writes the block in
 * the form the installed runtime honours (lib/hook-block.cjs).
 *
 * Bypass: only the environment the user starts the agent session with
 * (AK_ALLOW_DESTRUCTIVE=1). There is no config switch, because an agent can
 * run `ak config prefs set` itself, and a token inside the command never
 * counts, because the agent writes the command.
 *
 * Exit codes: 0 allowed (or Codex deny on stdout), 2 blocked. An internal
 * error before a rule matches, or an unreadable payload, fails open on every
 * runtime (Pi projects it with failureMode "open"). Once a rule matches, the
 * call is always denied: logging failures cannot turn a block into an allow.
 */

// Under Grok Build, skip this Claude-compat copy when the Grok-native copy runs.
try { require('./lib/grok-compat-duplicate-guard.cjs').exitIfGrokClaudeCompatDuplicate(__filename); } catch (_) { /* guard unavailable: run the hook */ }
// Crash wrapper — catches require() failures and logs them
try {
  const fs = require('fs');
  const os = require('os');
  const { checkDestructiveCommand, formatBlockMessage } = require('./lib/destructive-command-checker.cjs');
  const { createHookTimer, logHookCrash } = require('./lib/hook-logger.cjs');
  const { EXIT_BLOCK, blockToolUse } = require('./lib/hook-block.cjs');

  try {
    const hookInput = fs.readFileSync(0, 'utf-8');
    let data;
    try {
      data = JSON.parse(hookInput);
    } catch (_) {
      process.exit(0);
    }
    const toolName = data && data.tool_name;
    const command = data && data.tool_input && data.tool_input.command;
    if ((toolName !== 'Bash' && toolName !== 'PowerShell') || typeof command !== 'string' || !command.trim()) {
      process.exit(0);
    }

    const timer = createHookTimer('destructive-command-guard', { event: 'PreToolUse', tool: toolName });
    const homes = [os.homedir(), process.env.HOME, process.env.USERPROFILE].filter(home => typeof home === 'string' && home);
    const cwd = typeof data.cwd === 'string' && data.cwd.trim() ? data.cwd : process.cwd();
    const result = checkDestructiveCommand({ toolName, command, cwd, homes, env: process.env });
    if (!result.blocked) process.exit(0);

    if (process.env.AK_ALLOW_DESTRUCTIVE === '1') {
      try { timer.end({ status: 'ok', exit: 0, note: `bypassed:${result.rule}` }); } catch (_) { /* log only */ }
      process.exit(0);
    }

    // A matched rule always denies, even if the runtime-aware writer or the
    // hook log fails.
    const message = formatBlockMessage(result);
    let exitCode;
    try {
      exitCode = blockToolUse(message);
    } catch (_) {
      process.stderr.write(`${message}
`);
      exitCode = EXIT_BLOCK;
    }
    try { timer.end({ status: 'block', exit: exitCode, note: result.rule }); } catch (_) { /* log only */ }
    process.exit(exitCode);
  } catch (error) {
    // Fail-open for unexpected errors
    console.error('WARN: Hook error, allowing operation -', error.message);
    logHookCrash('destructive-command-guard', error, { event: 'PreToolUse' });
    process.exit(0);
  }
} catch (e) {
  try {
    const { logHookCrash } = require('./lib/hook-logger.cjs');
    logHookCrash('destructive-command-guard', e, { event: 'PreToolUse' });
  } catch (_) {}
  process.exit(0); // fail-open
}
