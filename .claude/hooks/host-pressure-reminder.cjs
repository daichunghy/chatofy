#!/usr/bin/env node
/**
 * Host Pressure Reminder Hook
 *
 * Reminds the agent to pace heavy commands (builds, tests, preflights,
 * installs) while the machine is under disk, CPU, memory, or free-space
 * pressure. Reads the machine-wide watcher snapshot
 * `<AGENTKIT_HOME or ~/.agentkit>/host/status.json`; when it is missing or
 * stale, starts `ak host watch --detach` at most once per minute per machine.
 * Never blocks the turn, never touches the network, always exits 0.
 */

'use strict';
// Under Grok Build, skip this Claude-compat copy when the Grok-native copy runs.
try { require('./lib/grok-compat-duplicate-guard.cjs').exitIfGrokClaudeCompatDuplicate(__filename); } catch (_) { /* guard unavailable: run the hook */ }

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn: nodeSpawn } = require('child_process');

const HOOK_NAME = 'host-pressure-reminder';
const STATUS_FILE_NAME = 'status.json';
const SPAWN_MARKER_NAME = 'watch-spawn.marker';
const REFRESH_AFTER_MS = 60 * 1000;
const STALE_AFTER_MS = 3 * 60 * 1000;
const DEDUPE_WINDOW_MS = 5 * 60 * 1000;
const MAX_CACHE_BYTES = 256 * 1024;
const INBOX_MAX_AGE_MS = 10 * 60 * 1000;

// Only these verdicts produce a reminder; go and unknown stay silent.
const SEVERITY = Object.freeze({ throttle: 1, clean: 2, hold: 3 });

/** Same resolution as the other AgentKit hooks: AGENTKIT_HOME, else ~/.agentkit. */
function resolveHostDir(env = process.env) {
  const home = env.AGENTKIT_HOME || path.join(os.homedir(), '.agentkit');
  return path.join(home, 'host');
}

/** Nearest ancestor of dir holding a `.git` entry (repo or worktree root). */
function findWorktreeRoot(dir) {
  if (typeof dir !== 'string' || !dir) return null;
  let current = path.resolve(dir);
  for (let depth = 0; depth < 64; depth += 1) {
    try {
      fs.statSync(path.join(current, '.git'));
      return current;
    } catch {}
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
  return null;
}

function samePath(a, b, platform = process.platform) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const norm = (p) => {
    const r = path.resolve(p).replace(/[\\/]+$/, '');
    return platform === 'win32' ? r.toLowerCase() : r;
  };
  return norm(a) === norm(b);
}

/** Names of top_io processes running in this session's worktree. */
function ownProcesses(payload, cwd, platform = process.platform) {
  const topIo = Array.isArray(payload.top_io) ? payload.top_io : [];
  const root = findWorktreeRoot(cwd);
  if (!root || !topIo.length) return [];
  return topIo
    .filter((p) => p && typeof p.name === 'string' && samePath(p.worktree, root, platform))
    .slice(0, 3)
    .map((p) => `${p.name}${Number.isFinite(p.pid) ? ` (pid ${p.pid}` : ' ('}${ioRate(p, ', ')})`);
}

/** I/O rate preferring write bytes, which fill and saturate a disk. */
function ioRate(p, sep = ' ') {
  const write = Number(p.write_mb_s || 0);
  const read = Number(p.read_mb_s || 0);
  if (write > 0) return `${sep}I/O write ${Math.round(write)} MB/s`;
  if (read > 0) return `${sep}I/O read ${Math.round(read)} MB/s`;
  return '';
}

/** Qualifies rates that are not disk-only (Windows counts network and pipes). */
function ioScopeNote(scope) {
  return typeof scope === 'string' && scope.trim() ? ` (${scope.trim()})` : '';
}

function readJsonFile(file, maxBytes = MAX_CACHE_BYTES) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > maxBytes) return null;
    return { value: JSON.parse(fs.readFileSync(file, 'utf8')), mtimeMs: stat.mtimeMs };
  } catch {
    return null;
  }
}

/** Accepts the render.WrapJSON envelope ({data: ...}) or a bare payload. */
function extractPayload(doc) {
  if (!doc || typeof doc !== 'object') return null;
  const payload = doc.data && typeof doc.data === 'object' ? doc.data : doc;
  return typeof payload.verdict === 'string' ? payload : null;
}

/** Age from sampled_at when parseable, otherwise from the file mtime. */
function cacheAgeMs(payload, mtimeMs, now) {
  const sampled = Date.parse(payload && payload.sampled_at);
  const base = Number.isFinite(sampled) ? sampled : mtimeMs;
  return Math.max(0, now - base);
}

function readHostStatus(cacheFile, now) {
  const file = readJsonFile(cacheFile);
  if (!file) return { payload: null, ageMs: Infinity };
  const payload = extractPayload(file.value);
  if (!payload) return { payload: null, ageMs: Infinity };
  return { payload, ageMs: cacheAgeMs(payload, file.mtimeMs, now) };
}

/** Finds an `ak` executable on PATH without spawning a shell. */
function findAkOnPath(env = process.env, platform = process.platform) {
  const pathValue = env.PATH || env.Path || '';
  // Only a real executable: npm-style `ak.cmd`/`ak.ps1` shims need a shell
  // to run, and this hook never spawns one, so they are skipped silently.
  const names = platform === 'win32' ? ['ak.exe'] : ['ak'];
  for (const dir of pathValue.split(path.delimiter)) {
    if (!dir) continue;
    for (const name of names) {
      const candidate = path.join(dir, name);
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {}
    }
  }
  return null;
}

/**
 * Claims the cross-session refresh slot. Returns true when this process may
 * spawn the refresher; at most one claim succeeds per REFRESH_AFTER_MS.
 */
function claimRefreshLock(lockFile, now) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      fs.closeSync(fs.openSync(lockFile, 'wx'));
      return true;
    } catch (error) {
      if (!error || error.code !== 'EEXIST') return false;
      try {
        const stat = fs.statSync(lockFile);
        if (now - stat.mtimeMs < REFRESH_AFTER_MS) return false;
        fs.unlinkSync(lockFile);
      } catch {
        return false;
      }
    }
  }
  return false;
}

function spawnWatcher({ akPath, spawn }) {
  try {
    const child = spawn(akPath, ['host', 'watch', '--detach'], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    });
    if (child && typeof child.on === 'function') child.on('error', () => {});
    if (child && typeof child.unref === 'function') child.unref();
    return true;
  } catch {
    return false;
  }
}

const STATE_FILE_RE = /^agentkit-host-pressure-.+\.json$/;
const STATE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const STATE_PRUNE_LIMIT = 50;

/** Removes other sessions' state files older than a day; inspects at most 50. */
function pruneSessionStates(tmpDir, keep, now) {
  let names;
  try {
    names = fs.readdirSync(tmpDir);
  } catch {
    return;
  }
  let seen = 0;
  for (const name of names) {
    if (!STATE_FILE_RE.test(name)) continue;
    if (++seen > STATE_PRUNE_LIMIT) break;
    const file = path.join(tmpDir, name);
    if (file === keep) continue;
    try {
      if (now - fs.statSync(file).mtimeMs > STATE_MAX_AGE_MS) fs.unlinkSync(file);
    } catch {}
  }
}

function sessionStateFile(tmpDir, sessionId) {
  const key = String(sessionId || 'default').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80) || 'default';
  return path.join(tmpDir, `agentkit-host-pressure-${key}.json`);
}

/**
 * Inbox key shared with the watcher: first 16 hex of sha256 of the cleaned
 * absolute worktree root (no trailing separator), lower-cased on Windows.
 */
function worktreeHash(root, platform = process.platform) {
  // Mirrors hoststatus.WorktreeHash: backslashes to '/', POSIX clean, no trailing
  // slash (a bare drive becomes "x:/"), ASCII-only lower-casing on Windows.
  let clean = path.posix.normalize(String(root).replace(/\\/g, '/'));
  if (clean.length > 1 && clean.endsWith('/')) clean = clean.slice(0, -1);
  if (/^[A-Za-z]:$/.test(clean)) clean += '/';
  if (platform === 'win32') clean = clean.replace(/[A-Z]/g, (c) => c.toLowerCase());
  return crypto.createHash('sha256').update(clean, 'utf8').digest('hex').slice(0, 16);
}

/** Reads and deletes this worktree's inbox entry; stale entries are removed unread. */
function consumeInbox(hostDir, cwd, now, platform = process.platform) {
  const root = findWorktreeRoot(cwd);
  if (!root) return null;
  const file = path.join(hostDir, 'inbox', `${worktreeHash(root, platform)}.json`);
  const doc = readJsonFile(file, 64 * 1024);
  if (!doc) {
    try { fs.unlinkSync(file); } catch {}
    return null;
  }
  try { fs.unlinkSync(file); } catch {}
  const entry = doc.value && typeof doc.value === 'object' ? doc.value : null;
  if (!entry) return null;
  const sampled = Date.parse(entry.sampled_at);
  const age = now - (Number.isFinite(sampled) ? sampled : doc.mtimeMs);
  if (!(age < INBOX_MAX_AGE_MS)) return null;
  return formatInbox(entry);
}

function formatInbox(entry) {
  const procs = Array.isArray(entry.processes) ? entry.processes : [];
  const named = procs
    .filter((p) => p && typeof p.name === 'string')
    .slice(0, 3)
    .map((p) => `${p.name}${Number.isFinite(p.pid) ? ` pid ${p.pid}` : ''}${ioRate(p)}`);
  const verdict = typeof entry.verdict === 'string' ? entry.verdict : 'pressure';
  const action = typeof entry.action === 'string' && entry.action.trim() ? ` ${entry.action.trim()}` : '';
  return `Host watcher notice for this worktree (${verdict})${named.length ? `: your processes ${named.join(', ')}${ioScopeNote(entry.io_scope)}` : ''}.${action}`;
}

function shouldRemind(state, verdict, now) {
  if (!state || typeof state.verdict !== 'string' || !Number.isFinite(state.at)) return true;
  if ((SEVERITY[verdict] || 0) > (SEVERITY[state.verdict] || 0)) return true;
  return now - state.at >= DEDUPE_WINDOW_MS;
}

function formatNumber(value) {
  return Number.isFinite(value) ? String(Math.round(value)) : null;
}

function buildReminder(payload, own = [], env = process.env, cwd = '', configMayApply = false) {
  const verdict = payload.verdict;
  const space = Array.isArray(payload.space) ? payload.space : [];
  const lowSpace = space.filter((entry) => entry && entry.low && typeof entry.path === 'string');
  const reasons = Array.isArray(payload.reasons)
    ? payload.reasons.filter((r) => typeof r === 'string' && r.trim()).slice(0, 2).map((r) => r.trim())
    : [];
  const details = reasons.length ? reasons : metricDetails(payload);
  for (const entry of lowSpace) {
    const free = formatNumber(entry.free_gb);
    details.push(`${entry.path} ${free === null ? 'low' : `${free} GB`} free`);
  }
  const head = `Machine pressure: ${verdict}${details.length ? ` (${details.join('; ')})` : ''}.`;
  const advice = verdict === 'throttle'
    ? 'Avoid running several builds/tests/preflights or installs at once; run heavy commands one at a time.'
    : 'Do not start new builds/tests/preflights or installs now; queue them and prefer read-only work meanwhile.';
  const cleanup = lowSpace.length || verdict === 'clean'
    ? ' Free space by removing only caches this session created (`ak host status --caches` to measure).'
    : '';
  const mine = own.length ? ` Heavy I/O from this worktree: ${own.join(', ')}${ioScopeNote(payload.io_scope)}.` : '';
  return `${head}${settingsNote(payload, env, cwd, path, fs.existsSync, configMayApply)}${mine} ${advice} Run builds/tests/preflights/installs through \`ak host gate -- <cmd>\`.${cleanup} Keep the full task scope; this only paces heavy commands.`;
}

// The GB grammar ak accepts (floorNumberRE): a plain non-negative decimal.
// Number() alone also takes '', hex and Infinity.
const DECIMAL_RE = /^\+?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
const DEFAULT_FLOOR_SPEC = '25';

/** Absolute path with an upper-case drive letter, so `d:\` and `D:\` compare equal. */
function normPath(p, base, pathApi) {
  return pathApi.resolve(base || '', p).replace(/^[a-z]:/, (d) => d.toUpperCase());
}

/** Go's filepath.IsAbs: on Windows a rooted path without a drive (`\\x`, `/x`) is not absolute. */
function goIsAbs(p, pathApi = path) {
  if (pathApi.sep !== '\\') return pathApi.isAbsolute(p);
  return /^[A-Za-z]:[\\/]/.test(p) || /^[\\/]{2}[^\\/]+[\\/]+[^\\/]/.test(p);
}

/**
 * Canonical form of an AK_HOST_MIN_FREE_GB spec, or null when ak would reject
 * it. Mirrors ParseFreeFloor: last entry per path wins, relative paths
 * resolve against cwd, and a per-volume path must exist (exists is checked
 * only when given, so the snapshot's own floor_spec is never stat'ed).
 * Volumes are compared by path, not device.
 */
function floorKey(spec, cwd, pathApi = path, exists = null) {
  const text = typeof spec === 'string' && spec.trim() ? spec : DEFAULT_FLOOR_SPEC;
  let def = 25;
  const per = new Map();
  for (const part of text.split(',').map((x) => x.trim()).filter(Boolean)) {
    const eq = part.lastIndexOf('=');
    const raw = (eq < 0 ? part : part.slice(eq + 1)).trim();
    if (!DECIMAL_RE.test(raw) || !Number.isFinite(Number(raw))) return null;
    if (eq < 0) {
      def = Number(raw);
      continue;
    }
    const volume = normPath(part.slice(0, eq).trim(), cwd, pathApi);
    if (exists && !exists(volume)) return null;
    per.set(volume, Number(raw));
  }
  return [String(def), ...[...per].map(([k, v]) => `${k}=${v}`).sort()].join(',');
}

function pathsKey(list, pathApi = path) {
  return (Array.isArray(list) ? list : [])
    .filter((p) => typeof p === 'string')
    .map((p) => p.trim())
    .filter((p) => p && goIsAbs(p, pathApi))
    .map((p) => normPath(p, '', pathApi))
    .join('\n');
}

// The pressure levels ak uses when no threshold is set (hoststatus.DefaultThresholds).
const DEFAULT_THRESHOLDS = Object.freeze({
  cpu_hold: 95, cpu_throttle: 85, disk_hold_active: 90, disk_hold_latency_ms: 100,
  disk_throttle_active: 70, disk_throttle_latency_ms: 50, memory_hold: 95, memory_throttle: 88
});
const THRESHOLD_PAIRS = [
  ['disk_throttle_active', 'disk_hold_active'], ['disk_throttle_latency_ms', 'disk_hold_latency_ms'],
  ['cpu_throttle', 'cpu_hold'], ['memory_throttle', 'memory_hold']
];

/**
 * Canonical form of an AK_HOST_THRESHOLDS spec (every key, sorted), or null
 * when ak would reject it or this hook cannot read a number the way ak does.
 * Mirrors ParseThresholds: keys left out keep their default and each throttle
 * level must stay at or below its hold level.
 */
function thresholdsKey(spec) {
  const levels = { ...DEFAULT_THRESHOLDS };
  const text = typeof spec === 'string' ? spec : '';
  for (const part of text.split(',').map((x) => x.trim()).filter(Boolean)) {
    const eq = part.indexOf('=');
    const key = eq < 0 ? '' : part.slice(0, eq).trim();
    const raw = eq < 0 ? '' : part.slice(eq + 1).trim();
    if (!Object.prototype.hasOwnProperty.call(levels, key) || !DECIMAL_RE.test(raw) || !Number.isFinite(Number(raw))) return null;
    levels[key] = Number(raw);
  }
  if (THRESHOLD_PAIRS.some(([throttle, hold]) => levels[throttle] > levels[hold])) return null;
  return Object.keys(levels).sort().map((k) => `${k}=${levels[k]}`).join(',');
}

/**
 * The session's value of one host setting when its AK_HOST_* variable is
 * set: ak host gate then uses it, or the built-in default when it rejects it
 * (a refused env var never falls through to config). When the variable is
 * unset or blank the value may come from host.* in the project or user
 * config.yaml, which this hook does not parse: undefined (not compared) when
 * configMayApply, else the built-in default.
 */
function envKey(envValue, accept, fallback, configMayApply) {
  if (typeof envValue !== 'string' || !envValue.trim()) return configMayApply ? undefined : fallback;
  return accept(envValue) ?? fallback;
}

// A top-level `host:` key, quoted or not, as YAML allows.
const HOST_SECTION_RE = /^(?:host|"host"|'host')[ \t]*:/m;

/**
 * True when a config.yaml ak host could read may set host.*: the user config
 * in agentkitHome or any `.agentkit/config.yaml` above cwd holds a top-level host key, or
 * exists but cannot be read. This hook does not parse those files, so it
 * then leaves settings without an AK_HOST_* variable uncompared; with no such
 * file the session uses the built-in defaults, compared as before.
 */
function hostConfigMayApply(agentkitHome, cwd = '') {
  const files = [path.join(agentkitHome, 'config.yaml')];
  if (typeof cwd === 'string' && cwd) {
    let dir = path.resolve(cwd);
    for (let depth = 0; depth < 64; depth += 1) {
      files.push(path.join(dir, '.agentkit', 'config.yaml'));
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return files.some((file) => {
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (err) {
      return !(err && (err.code === 'ENOENT' || err.code === 'ENOTDIR'));
    }
    return HOST_SECTION_RE.test(text.replace(/^\uFEFF/, ''));
  });
}

/**
 * Note when the watcher's snapshot was built with another free-space floor,
 * other volumes or other thresholds than this session's AK_HOST_MIN_FREE_GB,
 * AK_HOST_PATHS or AK_HOST_THRESHOLDS, so the reminder does not read as this
 * session's verdict. A setting whose env var is unset means the built-in
 * default, unless configMayApply says a config.yaml may set host.*: such
 * settings are left to `ak host gate` and `ak host status`, which resolve
 * them themselves. A snapshot without floor_spec predates the field and is not
 * compared; one without thresholds was built with the default levels.
 */
function settingsNote(payload, env = process.env, cwd = '', pathApi = path, exists = fs.existsSync, configMayApply = false) {
  if (!payload || typeof payload.floor_spec !== 'string' || !payload.floor_spec.trim()) return '';
  const differs = [];
  const mineFloor = envKey(env.AK_HOST_MIN_FREE_GB, (v) => floorKey(v, cwd, pathApi, exists),
    floorKey(DEFAULT_FLOOR_SPEC, cwd, pathApi), configMayApply);
  if (mineFloor !== undefined && mineFloor !== floorKey(payload.floor_spec, cwd, pathApi)) {
    differs.push(`floor ${payload.floor_spec.trim().slice(0, 200)}`);
  }
  const minePaths = envKey(env.AK_HOST_PATHS, (v) => pathsKey(v.split(pathApi.delimiter), pathApi), '', configMayApply);
  if (minePaths !== undefined && minePaths !== pathsKey(payload.watched_paths, pathApi)) {
    differs.push('other volumes');
  }
  const snapThresholds = thresholdsKey(typeof payload.thresholds === 'string' ? payload.thresholds : '');
  const mineThresholds = envKey(env.AK_HOST_THRESHOLDS, (v) => thresholdsKey(v), thresholdsKey(''), configMayApply);
  if (snapThresholds !== null && mineThresholds !== undefined && mineThresholds !== snapThresholds) {
    differs.push('other thresholds');
  }
  if (!differs.length) return '';
  return ` The machine watcher judged this with ${differs.join(' and ')}, not this session's AK_HOST_* settings; \`ak host status\` measures with yours.`;
}

/** Fallback when the cache carries no reasons: list the sampled metrics. */
function metricDetails(payload) {
  const details = [];
  const disk = payload.disk || {};
  const active = formatNumber(disk.active_pct);
  const latency = formatNumber(disk.latency_ms);
  if (active || latency) {
    details.push(`disk ${[active && `active ${active}%`, latency && `${latency} ms`].filter(Boolean).join(', ')}`);
  }
  const cpu = formatNumber(payload.cpu && payload.cpu.busy_pct);
  if (cpu) details.push(`CPU ${cpu}%`);
  const mem = formatNumber(payload.memory && payload.memory.used_pct);
  if (mem) details.push(`memory ${mem}%`);
  return details;
}

function getEventName(input) {
  if (typeof input.hook_event_name === 'string' && input.hook_event_name) return input.hook_event_name;
  return typeof input.prompt === 'string' ? 'UserPromptSubmit' : 'PostToolUse';
}

/**
 * Pure-ish core with injectable dependencies for tests. Returns the JSON
 * object the hook prints.
 */
function runHostPressureReminder(input = {}, deps = {}) {
  const now = deps.now ?? Date.now();
  const tmpDir = deps.tmpDir || os.tmpdir();
  const spawn = deps.spawn || nodeSpawn;
  const findAk = deps.findAk || findAkOnPath;
  const isEnabled = deps.isEnabled || defaultIsEnabled;
  const silent = { continue: true };

  if (!isEnabled(HOOK_NAME)) return silent;

  const hostDir = deps.hostDir || resolveHostDir();
  const { payload, ageMs } = readHostStatus(path.join(hostDir, STATUS_FILE_NAME), now);

  if (ageMs > REFRESH_AFTER_MS) {
    const akPath = findAk();
    if (akPath) {
      try {
        fs.mkdirSync(hostDir, { recursive: true });
      } catch {}
      if (claimRefreshLock(path.join(hostDir, SPAWN_MARKER_NAME), now)) spawnWatcher({ akPath, spawn });
    }
  }

  const cwd = input.cwd || deps.cwd || process.cwd();
  const inboxText = consumeInbox(hostDir, cwd, now, deps.platform);
  let generic = null;
  if (payload && ageMs < STALE_AFTER_MS && SEVERITY[payload.verdict]) {
    const stateFile = sessionStateFile(tmpDir, input.session_id);
    const state = readJsonFile(stateFile, 4096);
    if (shouldRemind(state && state.value, payload.verdict, now)) {
      try {
        fs.writeFileSync(stateFile, JSON.stringify({ verdict: payload.verdict, at: now }));
      } catch {}
      pruneSessionStates(tmpDir, stateFile, now);
      generic = buildReminder(payload, ownProcesses(payload, cwd), deps.env || process.env, cwd,
        hostConfigMayApply(path.dirname(hostDir), cwd));
    }
  }
  const text = [inboxText, generic].filter(Boolean).join('\n');
  if (!text) return silent;
  return {
    continue: true,
    hookSpecificOutput: { hookEventName: getEventName(input), additionalContext: text }
  };
}

function defaultIsEnabled(name) {
  try {
    const { isHookEnabled } = require('./lib/ck-config-utils.cjs');
    return isHookEnabled(name);
  } catch {
    return true;
  }
}

function loadLogger() {
  try {
    return require('./lib/hook-logger.cjs');
  } catch {
    return null;
  }
}

if (require.main === module) {
  let output = { continue: true };
  const logger = loadLogger();
  let timer = null;
  try {
    timer = logger && logger.createHookTimer ? logger.createHookTimer(HOOK_NAME) : null;
  } catch {}
  try {
    let raw = '';
    try {
      raw = fs.readFileSync(0, 'utf-8');
    } catch {}
    let input = {};
    try {
      input = JSON.parse(raw || '{}') || {};
    } catch {}
    output = runHostPressureReminder(input);
    try {
      if (timer) {
        timer.end({ event: getEventName(input), status: output.hookSpecificOutput ? 'ok' : 'skip', exit: 0 });
      }
    } catch {}
  } catch (error) {
    output = { continue: true };
    try {
      if (logger && logger.logHookCrash) logger.logHookCrash(HOOK_NAME, error);
    } catch {}
  }
  console.log(JSON.stringify(output));
  process.exit(0);
}

module.exports = {
  runHostPressureReminder,
  buildReminder,
  settingsNote,
  hostConfigMayApply,
  thresholdsKey,
  extractPayload,
  findAkOnPath,
  findWorktreeRoot,
  ownProcesses,
  worktreeHash,
  consumeInbox,
  resolveHostDir,
  claimRefreshLock,
  shouldRemind
};
