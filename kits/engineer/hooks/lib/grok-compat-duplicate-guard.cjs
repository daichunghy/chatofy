'use strict';

// Grok Build loads Claude Code hooks from `.claude/settings.json` through its
// default-on Claude compatibility scanner. When the same kit is also installed
// natively for Grok, every hook would run twice: once as the Grok-native copy
// (wrapped by the AgentKit envelope shim, which aliases Grok's tool names back
// to Claude's) and once as the Claude copy, which receives Grok's raw tool
// vocabulary (`run_terminal_command`, `read_file`) and so cannot match its own
// tool-name gates. The Grok-native copy is the correct one; this guard makes
// the Claude copy a no-op in exactly that situation.
//
// It fails open: any doubt or error runs the hook, because a duplicate run is
// safer than a missing gate.

const fs = require('fs');
const os = require('os');
const path = require('path');

// GROK_HOOK_EVENT is set only in Grok hook processes, never in the shell
// commands Grok runs, so a Claude Code session started from inside Grok keeps
// its hooks.
const GROK_HOOK_ENV = 'GROK_HOOK_EVENT';
// Set by the AgentKit Grok envelope shim for the Grok-native copy.
const SHIM_MARKER_ENV = 'AGENTKIT_GROK_SHIM';

// toManifestEvent maps Grok's hook event name (`pre_tool_use`) to the key the
// manifest uses (`PreToolUse`); a PascalCase name passes through unchanged.
function toManifestEvent(name) {
  if (!name.includes('_')) {
    return name;
  }
  return name
    .split('_')
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1).toLowerCase())
    .join('');
}

function homeDir(env) {
  return env.HOME || env.USERPROFILE || os.homedir();
}

function normalize(p) {
  return path.resolve(p).replace(/\\/g, '/').toLowerCase();
}

function isInside(child, parent) {
  const c = normalize(child);
  const p = normalize(parent).replace(/\/+$/, '');
  return c === p || c.startsWith(`${p}/`);
}

// nativeRootForScope returns the one `.grok/hooks` folder whose hooks Grok runs
// in the same scope as this Claude copy: the user's Grok home for a copy under
// the user's `.claude`, the workspace's `.grok` for a project copy. Matching the
// scope matters because Grok gates project hooks behind folder trust; a copy in
// the other scope may not run. Returns '' when the scope is unknown.
function nativeRootForScope(scriptPath, env) {
  const home = homeDir(env);
  if (home && isInside(scriptPath, path.join(home, '.claude'))) {
    const grokHome = env.GROK_HOME || path.join(home, '.grok');
    return path.join(grokHome, 'hooks');
  }
  const workspace = env.GROK_WORKSPACE_ROOT || env.CLAUDE_PROJECT_DIR || '';
  if (workspace && isInside(scriptPath, path.join(workspace, '.claude'))) {
    return path.join(workspace, '.grok', 'hooks');
  }
  return '';
}

// manifestRunsScript reports whether a Grok kit manifest registers, for this
// event, a command that runs `<kit>/<scriptName>`.
function manifestRunsScript(manifestPath, kitName, scriptName, event) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const groups = manifest && manifest.hooks && manifest.hooks[event];
  if (!Array.isArray(groups)) {
    return false;
  }
  const needle = `/${kitName}/${scriptName}`.toLowerCase();
  return groups.some((group) =>
    Array.isArray(group && group.hooks) &&
    group.hooks.some((hook) =>
      typeof (hook && hook.command) === 'string' &&
      hook.command.replace(/\\/g, '/').toLowerCase().includes(needle)));
}

// hasGrokNativeCopy reports whether an installed Grok kit in the same scope
// (a `<kit>.json` manifest beside a `<kit>/` folder) carries this script and
// registers it for the current event.
function hasGrokNativeCopy(scriptPath, env) {
  const root = nativeRootForScope(scriptPath, env);
  if (!root) {
    return false;
  }
  const scriptName = path.basename(scriptPath);
  const event = toManifestEvent(env[GROK_HOOK_ENV]);
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch (_) {
    return false;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const manifest = path.join(root, `${entry.name}.json`);
    const script = path.join(root, entry.name, scriptName);
    try {
      if (fs.existsSync(script) && manifestRunsScript(manifest, entry.name, scriptName, event)) {
        return true;
      }
    } catch (_) {
      // Unreadable or malformed manifest: not proof of a native copy.
    }
  }
  return false;
}

// isGrokClaudeCompatDuplicate reports whether this run is the Claude-compat
// copy of a hook whose Grok-native copy Grok also runs.
function isGrokClaudeCompatDuplicate(scriptPath, env = process.env) {
  try {
    if (!env[GROK_HOOK_ENV] || env[SHIM_MARKER_ENV] === '1') {
      return false;
    }
    return hasGrokNativeCopy(scriptPath, env);
  } catch (_) {
    return false;
  }
}

// exitIfGrokClaudeCompatDuplicate ends the process as an allow (exit 0, no
// output) when this run is the redundant Claude-compat copy.
function exitIfGrokClaudeCompatDuplicate(scriptPath) {
  if (isGrokClaudeCompatDuplicate(scriptPath)) {
    process.exit(0);
  }
}

module.exports = {
  GROK_HOOK_ENV,
  SHIM_MARKER_ENV,
  isGrokClaudeCompatDuplicate,
  exitIfGrokClaudeCompatDuplicate,
};
