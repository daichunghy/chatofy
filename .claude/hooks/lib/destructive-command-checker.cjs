'use strict';

/**
 * destructive-command-checker.cjs - Decide whether a shell command would
 * destroy a home directory, a filesystem or drive root, a system directory or
 * a whole disk, before it runs.
 *
 * Commands are read as shell words, never as raw text, so a destructive
 * command that is only printed, searched for or quoted in a commit message
 * (`echo "rm -rf ~"`, `git commit -m "rm -rf /"`) is not a match. Nested
 * shells (`bash -c`, `pwsh -Command`, `cmd /c`, `eval`) are read in their own
 * syntax. Pure logic: no I/O, so other runtimes' bridges can reuse it.
 *
 * @module destructive-command-checker
 */

const { tokenizeShell } = require('../scout-block/path-extractor.cjs');
const {
  collectCommandLines,
  decodePowerShellEncodedCommand,
  findPowerShellEncodedCommand,
} = require('./scout-checker.cjs');
const {
  unescapeShellWord,
  wrapperName,
  wrapperOptionTakesNext,
  wrapperPositionalCount,
} = require('./command-wrappers.cjs');

const POSIX = 'posix';
const POWERSHELL = 'powershell';
// Nested executors (bash -c "pwsh -c '...'") deeper than this are not read.
const MAX_DEPTH = 6;

const POSIX_SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'ash', 'fish']);
const POWERSHELL_HOSTS = new Set(['pwsh', 'powershell', 'pwsh-preview']);
const POWERSHELL_REMOVE = new Set(['remove-item', 'ri', 'del', 'erase', 'rd', 'rmdir', 'rm']);
const POWERSHELL_LIST = new Set(['get-childitem', 'gci', 'ls', 'dir']);
const CD_COMMANDS = new Set(['cd', 'pushd', 'chdir', 'set-location', 'sl']);
// Remove-Item parameters that take a value which is not a path to delete.
const REMOVE_ITEM_VALUE_PARAMETERS = [
  'filter', 'include', 'exclude', 'credential', 'stream', 'erroraction', 'ea', 'warningaction', 'wa',
  'informationaction', 'infa', 'errorvariable', 'ev', 'warningvariable', 'wv', 'outvariable', 'ov',
  'outbuffer', 'ob', 'pipelinevariable', 'pv', 'informationvariable', 'iv', 'progressaction', 'proga',
];
const DISK_DEVICE = /^\/dev\/(?:sd[a-z]|hd[a-z]|vd[a-z]|xvd[a-z]|nvme\d|mmcblk\d|disk\d|rdisk\d)/;
// Top-level directories whose removal breaks the operating system.
const POSIX_SYSTEM_DIRS = new Set([
  'bin', 'boot', 'dev', 'etc', 'lib', 'lib32', 'lib64', 'libx32', 'opt', 'proc', 'sbin', 'srv', 'sys',
  'usr', 'var', 'system', 'library', 'applications', 'private',
]);
const WINDOWS_SYSTEM_DIRS = new Set(['windows', 'program files', 'program files (x86)', 'programdata']);

const BYPASS = 'Only the user can allow it: they start the agent session with AK_ALLOW_DESTRUCTIVE=1 in its '
  + 'environment. The same text inside a command does not count, and an agent never sets it.';

/**
 * The lower-case command name of a word: its basename without `.exe`.
 * @param {string} word
 * @returns {string}
 */
function commandName(word) {
  const base = String(word).split(/[\\/]/).pop().toLowerCase();
  return base.endsWith('.exe') ? base.slice(0, -4) : base;
}

// ─── Paths ──────────────────────────────────────────────────────────────────

/**
 * Normalize an absolute path to `{ root, segments }`, or null when `text`
 * is not absolute. `root` is '' for POSIX paths and a lower-case drive (`c:`)
 * for Windows paths. On a Windows host Git Bash `/c/...` is the C: drive.
 * @param {string} text
 * @param {boolean} [windows=true] - Read `/c/...` as a drive
 * @returns {{root: string, segments: string[]}|null}
 */
function parseAbsolute(text, windows = true) {
  let value = String(text).replace(/\\/g, '/');
  let root = '';
  const drive = /^([A-Za-z]):(?:\/|$)/.exec(value);
  const gitBashDrive = windows && /^\/([A-Za-z])(?:\/|$)/.exec(value);
  if (drive) {
    root = `${drive[1].toLowerCase()}:`;
    value = value.slice(2);
  } else if (gitBashDrive) {
    root = `${gitBashDrive[1].toLowerCase()}:`;
    value = value.slice(2);
  } else if (!value.startsWith('/')) {
    return null;
  }
  const segments = [];
  for (const part of value.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') segments.pop();
    else segments.push(part);
  }
  return { root, segments };
}

/**
 * Resolve a target word to an absolute path, or null when it cannot be known.
 * A trailing `/*` or `/.` names the directory's contents, which is treated as
 * the directory itself.
 * @param {string} text - The target with home references already replaced
 * @param {string|null} cwd
 * @param {string} [dialect]
 * @param {boolean} [windows]
 * @returns {{root: string, segments: string[]}|null}
 */
function resolveTarget(text, cwd, dialect, windows) {
  let value = String(text).trim();
  if (!value) return null;
  // `X/`, `X/*`, `X/*/` and `X/*/*` all reach every entry of X.
  for (let previous = null; previous !== value;) {
    previous = value;
    value = value.replace(/[\\/]+$/, '').replace(/[\\/](?:\.?\*|\.)$/, '');
  }
  value = value || '/';
  if (value === '*' || value === '.*' || value === './*' || value === '.\\*') value = '.';
  // In PowerShell and cmd a leading separator is the current drive's root.
  const driveOfCwd = dialect === POWERSHELL && /^[\\/](?![\\/])/.test(value) && cwd ? /^([A-Za-z]:)/.exec(cwd) : null;
  const absolute = parseAbsolute(driveOfCwd ? driveOfCwd[1] + value : value, windows);
  if (absolute) return absolute;
  if (!cwd) return null;
  const base = parseAbsolute(cwd, windows);
  if (!base) return null;
  return parseAbsolute(`${base.root}/${base.segments.join('/')}/${value}`, windows);
}

function sameSegments(a, b) {
  return a.root === b.root && a.segments.length === b.segments.length
    && a.segments.every((segment, index) => segment.toLowerCase() === b.segments[index].toLowerCase());
}

/**
 * Name what a resolved path is when deleting it would be destructive.
 * @param {{root: string, segments: string[]}} target
 * @param {Array<{root: string, segments: string[]}>} homes
 * @returns {string|null}
 */
function protectedLabel(target, homes) {
  const parts = target.segments.map(segment => segment.toLowerCase());
  if (homes.some(home => sameSegments(home, target))) return 'your home directory';
  if (target.root) {
    if (parts.length === 0) return `the ${target.root.toUpperCase()} drive root`;
    if (parts[0] === 'users' && parts.length <= 2) return parts.length === 1 ? 'the folder of every user home' : 'a user home directory';
    if (parts.length === 1 && WINDOWS_SYSTEM_DIRS.has(parts[0])) return 'a Windows system directory';
    return null;
  }
  if (parts.length === 0) return 'the filesystem root';
  if ((parts[0] === 'home' || parts[0] === 'users') && parts.length <= 2) {
    return parts.length === 1 ? 'the folder of every user home' : 'a user home directory';
  }
  if (parts[0] === 'root' && parts.length === 1) return 'the root user home directory';
  if (parts[0] === 'mnt' && parts.length <= 2) return parts.length === 1 ? 'the folder of every mounted drive' : 'a mounted drive root';
  if (parts[0] === 'mnt' && parts[2] === 'users' && parts.length <= 4) return 'a Windows user home directory';
  if (parts.length === 1 && POSIX_SYSTEM_DIRS.has(parts[0])) return 'a system directory';
  return null;
}

// ─── Variables ──────────────────────────────────────────────────────────────

// Stands in for a variable that is set to a value the checker cannot know.
// It is never empty and never matches a protected name.
const SET = '\u0001set';
const POSIX_VARIABLE = /\$(?:\{([A-Za-z_]\w*|[0-9@*#?$!-])([^}]*)\}|([A-Za-z_]\w*)|([0-9@*#?$!-]))/g;
const POWERSHELL_VARIABLE = /\$(?:\{(env:)?([A-Za-z_]\w*)\}|(env:)?([A-Za-z_]\w*))/gi;
const CMD_VARIABLE = /%([A-Za-z_]\w*)%/g;
const HOME_VARIABLES = new Set(['home', 'userprofile']);
const DRIVE_VARIABLES = new Set(['systemdrive', 'homedrive']);

/**
 * The value of a variable: a string, SET when it is set to an unknown value,
 * or null when it may be unset.
 * @param {string} name
 * @param {object} context
 * @param {boolean} environment - PowerShell `$env:` or cmd `%NAME%`
 * @returns {string|null}
 */
function variableValue(name, context, environment) {
  const insensitive = context.dialect === POWERSHELL;
  const key = insensitive ? name.toLowerCase() : name;
  if (context.vars.has(key)) return context.vars.get(key);
  const lower = name.toLowerCase();
  if ((!insensitive && (name === 'HOME' || name === 'USERPROFILE')) || (insensitive && HOME_VARIABLES.has(lower))) {
    return context.homeText;
  }
  if (insensitive && !environment && lower === 'pwd') return context.cwd || SET;
  if (insensitive && !environment) return null;
  const env = context.env || {};
  const value = insensitive
    ? Object.entries(env).find(([entry]) => entry.toLowerCase() === lower)?.[1]
    : env[name];
  if (typeof value === 'string' && value) return value;
  if (insensitive && DRIVE_VARIABLES.has(lower)) return 'C:';
  return null;
}

/**
 * Expand the variables in a word the way the shell would, reading each one
 * that may be unset as empty, and name those.
 * @param {{text: string, readings?: string[]}} word
 * @param {object} context
 * @returns {{text: string, unguarded: string[]}}
 */
function expandWord(word, context) {
  const unguarded = [];
  let text = word.text;
  if (context.dialect === POWERSHELL) {
    if (word.readings) {
      text = text.replace(POWERSHELL_VARIABLE, (match, braceEnv, braceName, env, name) => {
        const value = variableValue(braceName || name, context, Boolean(braceEnv || env));
        if (value === null) unguarded.push(match);
        return value === null ? '' : value;
      });
    }
    // cmd variables reach this dialect through `cmd /c`.
    text = text.replace(CMD_VARIABLE, (match, name) => {
      const value = variableValue(name, context, true);
      if (value === null) unguarded.push(match);
      return value === null ? '' : value;
    });
    return { text, unguarded };
  }
  if (!word.readings) return { text, unguarded };
  text = text.replace(POSIX_VARIABLE, (match, braceName, operation, name, special) => {
    const variable = braceName || name || special;
    if (/^[$?#!-]$/.test(variable)) return SET;
    const value = /^[0-9@*]$/.test(variable) ? null : variableValue(variable, context, true);
    const op = operation || '';
    // `${VAR:?}` / `${VAR?msg}` stop the shell when VAR is unset or empty.
    if (/^:?\?/.test(op)) return value === null ? SET : value;
    if (/^:?[-=]/.test(op)) return value === null ? op.replace(/^:?[-=]/, '') : value;
    if (/^:?\+/.test(op)) return value === null ? '' : op.replace(/^:?\+/, '');
    if (value === null) unguarded.push(match);
    return value === null ? '' : value;
  });
  return { text, unguarded };
}

/**
 * Remember an assignment (`T=/tmp/x`, `$t = 'C:\x'`, `for d in a b`) so a
 * later `rm -rf $T` in the same command line is read with its value.
 * @param {string} name
 * @param {Array<object>} valueWords
 * @param {object} context
 */
function assign(name, valueWords, context) {
  const key = context.dialect === POWERSHELL ? name.toLowerCase() : name;
  if (valueWords.length !== 1 || !valueWords[0].text) {
    // An empty text is usually a substitution (`T=$(mktemp -d)`), which the
    // tokenizer reads apart; its value is unknown but set.
    context.vars.set(key, SET);
    return;
  }
  const { text, unguarded } = expandWord(valueWords[0], context);
  if (unguarded.length) context.vars.delete(key);
  else context.vars.set(key, text || SET);
}

/**
 * Record the assignments a command makes. Returns true when the command is
 * only assignments, so there is nothing else to check.
 */
function recordAssignments(words, context) {
  if (context.dialect === POWERSHELL) {
    const glued = /^\$([A-Za-z_][\w:]*)=(.*)$/.exec(words[0]?.text || '');
    if (glued) {
      assign(glued[1], glued[2] ? [{ ...words[0], text: glued[2] }] : words.slice(1), context);
      return true;
    }
    if (/^\$[A-Za-z_][\w:]*$/.test(words[0]?.text || '') && words[1]?.text === '=') {
      assign(words[0].text.slice(1), words.slice(2), context);
      return true;
    }
    return false;
  }
  let index = 0;
  if (/^(?:export|declare|local|readonly|typeset)$/.test(words[0]?.text || '')) index = 1;
  const assignments = words.slice(index);
  if (assignments.length && assignments.every(word => /^[A-Za-z_]\w*=/.test(word.text))) {
    for (const word of assignments) {
      const at = word.text.indexOf('=');
      const value = word.text.slice(at + 1);
      assign(word.text.slice(0, at), value ? [{ ...word, text: value }] : [], context);
    }
    return true;
  }
  if (words[0]?.text === 'for' && words[1] && words[2]?.text === 'in') {
    const values = words.slice(3);
    const risky = values.find(value => classifyTarget(value, context));
    context.vars.set(words[1].text, risky ? expandWord(risky, context).text : SET);
    return true;
  }
  if (words[0]?.text === 'read') {
    for (const word of words.slice(1)) if (/^[A-Za-z_]\w*$/.test(word.text)) context.vars.set(word.text, SET);
    return true;
  }
  return false;
}

/**
 * Classify one target of a destructive command.
 * @param {{text: string, readings?: string[]}} word
 * @param {object} context
 * @returns {{label: string, unguarded?: string[], resolved?: string}|null}
 */
function classifyTarget(word, context) {
  if (!word.text) return null;
  const expanded = expandWord(word, context);
  let text = expanded.text;
  if (!text.trim()) return null; // `rm -rf ""` or no operand at all
  if (text === '~' || text.startsWith('~/') || text.startsWith('~\\')) {
    text = context.homeText + text.slice(1);
  } else if (/^~[\w.-]+$/.test(text)) {
    return { label: 'a user home directory' };
  }
  if (word.readings && /\$[({]/.test(text)) return null;
  const target = resolveTarget(text, context.cwd, context.dialect, context.windows);
  if (!target) return null;
  const label = protectedLabel(target, context.homes);
  if (!label) return null;
  return expanded.unguarded.length ? { label, unguarded: expanded.unguarded, resolved: text } : { label };
}

/**
 * Resolve the directory a `cd` word changes to, or null when it is unknown.
 * @param {{text: string}|undefined} word
 * @param {object} context
 * @returns {string|null}
 */
function resolveDirectory(word, context) {
  if (!word) return context.homeText;
  if (word.text === '-' || !word.text) return null;
  const expanded = expandWord(word, context);
  let text = expanded.text;
  if (expanded.unguarded.length || text.includes(SET)) return null;
  if (text === '~' || text.startsWith('~/') || text.startsWith('~\\')) text = context.homeText + text.slice(1);
  if (text.includes('*')) return null;
  const target = resolveTarget(text, context.cwd, context.dialect, context.windows);
  return target ? `${target.root}/${target.segments.join('/')}` : null;
}

// ─── Command reading ────────────────────────────────────────────────────────

/**
 * Split a token list into pipelines of simple commands. Each command keeps
 * its words and the redirect targets the shell opens for writing.
 * @param {Array<object>} tokens
 * @param {string} dialect
 * @returns {Array<Array<{words: Array<object>, writes: string[]}>>}
 */
function splitPipelines(tokens, dialect) {
  const pipelines = [];
  let pipeline = [];
  let command = { words: [], writes: [] };
  let redirect = null;
  let inComment = false;
  const endCommand = () => {
    if (command.words.length || command.writes.length) pipeline.push(command);
    command = { words: [], writes: [] };
  };
  const endPipeline = () => {
    endCommand();
    if (pipeline.length) pipelines.push(pipeline);
    pipeline = [];
  };
  for (const token of tokens) {
    if (token.type === 'op') {
      if (token.text === '\n') inComment = false;
      if (inComment) continue;
      if (/^&?>>?$|^>\|$|^>&$/.test(token.text)) {
        redirect = 'write';
      } else if (/^</.test(token.text)) {
        redirect = 'read';
      } else if (token.text === '|' || token.text === '|&') {
        endCommand();
      } else if (dialect !== POWERSHELL && (token.text === '(' || token.text === ')')) {
        // A POSIX subshell keeps its own variables and working directory.
        endPipeline();
        pipelines.push({ scope: token.text });
      } else {
        endPipeline();
      }
      continue;
    }
    if (inComment) continue;
    // The tokenizer returns a POSIX comment's words; the shell runs none.
    if (dialect !== POWERSHELL && !token.quoted && token.text.startsWith('#')) {
      inComment = true;
      continue;
    }
    if (redirect) {
      if (redirect === 'write') command.writes.push(token.text);
      redirect = null;
      continue;
    }
    command.words.push(token);
  }
  endPipeline();
  return pipelines;
}

/**
 * Skip leading assignments and wrappers (`sudo`, `env`, `timeout`, `nice`,
 * ...) to the command word. `wsl` is not skipped: it changes the shell that
 * reads the rest.
 * @param {Array<object>} words
 * @returns {number}
 */
function commandIndex(words) {
  let index = 0;
  while (index < words.length) {
    const text = words[index].quoted ? words[index].text : unescapeShellWord(words[index].text);
    if (/^[A-Za-z_][\w]*=/.test(text) || text === '!' || text === '{' || text === 'then' || text === 'do'
      || text === 'else' || text === 'if' || text === 'while' || text === 'until' || text === 'elif') {
      index++;
      continue;
    }
    const wrapper = wrapperName(text);
    if (!wrapper || wrapper === 'wsl' || wrapper === 'xargs' || wrapper === 'start-process' || wrapper === '&' || wrapper === '.') break;
    index++;
    const positionals = wrapperPositionalCount(wrapper);
    const optionWord = positionals ? /^-/ : /^(?:-|\d)/;
    while (index < words.length && optionWord.test(words[index].text)) {
      index += wrapperOptionTakesNext(wrapper, words[index].text) ? 2 : 1;
    }
    index += positionals;
  }
  return index;
}

function shortFlags(word) {
  return /^-[A-Za-z]+$/.test(word) ? word.slice(1) : '';
}

/**
 * Words of a POSIX command split into options and operands, honouring `--`.
 * @param {Array<object>} args
 * @returns {{options: string[], operands: Array<object>}}
 */
function splitOptions(args) {
  const options = [];
  const operands = [];
  let ended = false;
  for (const word of args) {
    if (!ended && word.text === '--') {
      ended = true;
    } else if (!ended && word.text.startsWith('-') && word.text.length > 1 && !word.quoted) {
      options.push(word.text);
    } else {
      operands.push(word);
    }
  }
  return { options, operands };
}

function isPowerShellParameter(text, ...names) {
  const match = /^-([A-Za-z]+)(?::.*)?$/.exec(text);
  if (!match) return false;
  const given = match[1].toLowerCase();
  return names.some(name => name.startsWith(given) && given.length >= Math.min(2, name.length));
}

/**
 * Targets of a PowerShell Remove-Item call (or an alias), with whether it
 * recurses.
 * @param {Array<object>} args
 * @returns {{recurse: boolean, whatIf: boolean, targets: Array<object>}}
 */
function readRemoveItem(args) {
  let recurse = false;
  let whatIf = false;
  const targets = [];
  const addTargets = (word, text) => {
    for (const part of text.split(',')) if (part) targets.push({ ...word, text: part });
  };
  for (let index = 0; index < args.length; index++) {
    const text = args[index].text;
    if (!args[index].quoted && /^-[A-Za-z]/.test(text)) {
      const colon = /^-([A-Za-z]+):(.+)$/.exec(text);
      if (/^-r(?:e(?:c(?:u(?:r(?:s(?:e)?)?)?)?)?)?(?::\$?true)?$/i.test(text)) {
        recurse = true;
      } else if (/^-(?:wi|wh|wha|what|whati|whatif)(?::\$?true)?$/i.test(text)) {
        whatIf = true;
      } else if (isPowerShellParameter(text, 'path', 'literalpath', 'lp', 'pspath')) {
        if (colon) addTargets(args[index], colon[2]);
        else if (args[index + 1]) addTargets(args[index + 1], args[++index].text);
      } else if (REMOVE_ITEM_VALUE_PARAMETERS.some(name => isPowerShellParameter(text, name)) && !colon) {
        index++;
      }
      continue;
    }
    if (/^\/[sS]$/.test(text)) {
      // cmd's `rd /s` and `del /s` reach this reader through `cmd /c`.
      recurse = true;
      continue;
    }
    if (/^\/[A-Za-z]$/.test(text)) continue;
    addTargets(args[index], text);
  }
  return { recurse, whatIf, targets };
}

// ─── Rules ──────────────────────────────────────────────────────────────────

function block(rule, what, next, command) {
  return { blocked: true, rule, reason: what, nextStep: next, command };
}

function describe(hit) {
  if (!hit.unguarded) return hit.label;
  return `which becomes '${hit.resolved}' (${hit.label}) when ${hit.unguarded.join(' and ')} is unset or empty`;
}

function targetBlock(rule, verb, word, hit, source) {
  return block(rule, `It ${verb} '${word.text}', ${describe(hit)}`, `${SAFE_DELETE}.`, source);
}

const SAFE_DELETE = 'delete only the folder you mean with a full literal path inside the project or a temp '
  + 'directory (for example ./build or "$(mktemp -d)"), and guard variables as "${DIR:?}"';

/**
 * Check one simple command (and the pipeline that feeds it).
 * @returns {object|null} A block result, or null
 */
function checkCommand(command, previous, context, depth, source) {
  const { words } = command;
  for (const target of command.writes) {
    if (DISK_DEVICE.test(target)) {
      return block('disk-write', `It writes straight to the disk device ${target}, which erases the disk`,
        'write to a regular file instead; disk imaging needs a person at the keyboard.', source);
    }
  }
  if (recordAssignments(words, context)) return null;
  const start = commandIndex(words);
  if (start >= words.length) return null;
  const nameWord = words[start];
  const name = commandName(nameWord.quoted ? nameWord.text : unescapeShellWord(nameWord.text));
  const args = words.slice(start + 1);
  const label = (word) => classifyTarget(word, context);
  const powershell = context.dialect === POWERSHELL;

  if (CD_COMMANDS.has(name)) {
    const target = args.find(word => word.text === '-' || !/^-/.test(word.text));
    context.cwd = resolveDirectory(target, context);
    return null;
  }

  if (name === 'wsl') return checkWsl(args, context, depth, source);

  // Nested shells: read the body in its own syntax.
  if (POSIX_SHELLS.has(name) || name === 'eval') {
    const body = name === 'eval' ? args.map(word => word.text).join(' ') : executorBody(args);
    if (body !== null) return checkLine(body, POSIX, context, depth + 1);
    return null;
  }
  if (POWERSHELL_HOSTS.has(name) || name === 'invoke-expression' || name === 'iex') {
    const body = name === 'invoke-expression' || name === 'iex'
      ? args.map(word => word.text).join(' ')
      : powerShellBody(args);
    if (body !== null) return checkLine(body, POWERSHELL, context, depth + 1);
    return null;
  }
  if (name === 'cmd') {
    const index = args.findIndex(word => /^\/[cCkK]$/.test(word.text));
    if (index !== -1) return checkLine(args.slice(index + 1).map(word => word.text).join(' '), POWERSHELL, context, depth + 1);
    return null;
  }

  if (name === 'rm' && !powershell) {
    const { options, operands } = splitOptions(args);
    const recursive = options.some(option => option === '--recursive' || /^-[^-]*[rR]/.test(option));
    if (!recursive) return null;
    for (const operand of operands) {
      const hit = label(operand);
      if (hit) return targetBlock(hit.unguarded ? 'rm-unguarded-variable' : 'rm-protected-path', 'recursively deletes', operand, hit, source);
    }
    return null;
  }

  if ((powershell && POWERSHELL_REMOVE.has(name)) || ((name === 'rd' || name === 'rmdir') && !powershell)) {
    const { recurse, whatIf, targets } = readRemoveItem(args);
    if (whatIf) return null;
    const fed = previous && powershell && POWERSHELL_LIST.has(commandName(previous.words[commandIndex(previous.words)]?.text || ''));
    if (fed && targets.length === 0) {
      // `Get-ChildItem C:\ -Recurse | Remove-Item` reaches every file as well.
      const list = readRemoveItem(previous.words.slice(commandIndex(previous.words) + 1));
      for (const word of recurse || list.recurse ? list.targets : []) {
        const hit = label(word);
        if (hit) return targetBlock('remove-item-protected-path', 'recursively deletes everything inside', word, hit, source);
      }
    }
    if (!recurse) return null;
    for (const word of targets) {
      const hit = label(word);
      if (hit) return targetBlock('remove-item-protected-path', 'recursively deletes', word, hit, source);
    }
    return null;
  }

  if (name === 'git') return checkGitClean(args, context, source);

  if (name === 'find') {
    const paths = [];
    let index = 0;
    // Options that come before the paths: -H, -L, -P, -D <debug>, -O<level>.
    for (;;) {
      const text = args[index]?.text;
      if (text === '-D') index += 2;
      else if (text && /^-(?:[HLP]+|O\d*)$/.test(text)) index++;
      else break;
    }
    for (; index < args.length; index++) {
      const text = args[index].text;
      if (text.startsWith('-') || text === '(' || text === '!') break;
      paths.push(args[index]);
    }
    const expression = args.slice(index).map(word => word.text);
    const deletes = expression.includes('-delete') || expression.some((text, at) =>
      /^-(?:exec|execdir|ok|okdir)$/.test(text) && /^(?:rm|unlink|shred)$/.test(commandName(expression[at + 1] || '')));
    if (!deletes) return null;
    for (const word of paths.length ? paths : [{ text: '.' }]) {
      const hit = label(word);
      if (hit) {
        return block('find-delete-protected-path', `It deletes files found under '${word.text}', ${describe(hit)}`,
          'run find inside the project folder you mean, and list the matches without -delete first.', source);
      }
    }
    return null;
  }

  if (name === 'xargs' && previous) {
    const runs = args.find(word => !word.text.startsWith('-'));
    if (runs && commandName(runs.text) === 'rm') {
      const feeder = previous.words.slice(commandIndex(previous.words));
      const feederName = commandName(feeder[0]?.text || '');
      if (feederName === 'find' || feederName === 'ls') {
        const roots = feeder.slice(1).filter(word => !word.text.startsWith('-'));
        for (const word of roots.length ? roots.slice(0, feederName === 'find' ? undefined : 1) : [{ text: '.' }]) {
          const hit = label(word);
          if (hit) {
            return block('find-delete-protected-path', `It deletes files listed from '${word.text}', ${describe(hit)}`,
              'list the files inside the project folder you mean and delete them by name.', source);
          }
        }
      }
    }
    return null;
  }

  if ((name === 'chmod' || name === 'chown' || name === 'chgrp') && !powershell) {
    const { options, operands } = splitOptions(args);
    if (!options.some(option => option === '--recursive' || /^-[^-]*R/.test(option))) return null;
    for (const word of operands.slice(1)) {
      const hit = label(word);
      if (hit) {
        return block('recursive-permission-protected-path', `It recursively changes ownership or permissions of '${word.text}', ${describe(hit)}`,
          'change only the project or temp folder you mean.', source);
      }
    }
    return null;
  }

  if (/^mkfs(?:\.|$)|^mke2fs$|^wipefs$/.test(name) || name === 'format-volume' || name === 'clear-disk') {
    return block('format-disk', 'It formats or wipes a disk or partition',
      'formatting a disk needs a person at the keyboard; ask the user to run it.', source);
  }

  if (name === 'dd') {
    const target = args.find(word => /^of=/.test(word.text));
    if (target && DISK_DEVICE.test(target.text.slice(3))) {
      return block('disk-write', `It writes straight to the disk device ${target.text.slice(3)}, which erases the disk`,
        'write to a regular file instead; disk imaging needs a person at the keyboard.', source);
    }
  }
  return null;
}

function executorBody(args) {
  for (let index = 0; index < args.length; index++) {
    const flags = shortFlags(args[index].text);
    if (flags.includes('c')) return args[index + 1] ? args[index + 1].text : null;
    if (!args[index].text.startsWith('-') && !args[index].text.startsWith('+')) return null;
    if (args[index].text === '-o' || args[index].text === '+o') index++;
  }
  return null;
}

function powerShellBody(args) {
  const texts = args.map(word => word.text);
  const encoded = findPowerShellEncodedCommand(texts);
  if (encoded) return decodePowerShellEncodedCommand(encoded.value);
  for (let index = 0; index < args.length; index++) {
    const text = texts[index];
    if (/^[-/](?:c|co|com|comm|comma|comman|command)$/i.test(text)) return texts.slice(index + 1).join(' ');
    if (/^[-/](?:f|file)$/i.test(text)) return null;
    if (!/^[-/]/.test(text)) return texts.slice(index).join(' ');
    if (/^[-/](?:ex|executionpolicy|wd|workingdirectory|o|outputformat|i|inputformat|wi|windowstyle|config|configurationname|settingsfile)$/i.test(text)) index++;
  }
  return null;
}

// A command body that can delete or overwrite files. Read as plain text on
// purpose: over-matching only asks for a script file.
const MAY_DELETE = /(?:^|[\s;&|('"`])(?:rm|rmdir|unlink|shred|dd|wipefs|truncate|mkfs(?:\.\w+)?|mke2fs|srm)(?=$|[\s;&|)'"`])|\s-delete\b|\bgit\s+(?:-C\s+\S+\s+)?clean\b|\b(?:chmod|chown|chgrp)\s[^;&|]*-[A-Za-z]*R/;

/**
 * `wsl` hands a command to Linux. An inline `bash -c "..."` there crosses
 * two shells' quoting, and a lost quote lets the Windows side expand `$HOME`
 * or `~` before Linux sees it. An inline body that can delete files is
 * refused in favour of a script file; other inline bodies are read as Linux
 * commands like any other.
 */
function checkWsl(args, context, depth, source) {
  let index = 0;
  let exec = false;
  for (; index < args.length; index++) {
    const text = args[index].text;
    if (text === '--') {
      index++;
      break;
    }
    if (text === '-e' || text === '--exec') {
      exec = true;
      index++;
      break;
    }
    if (/^--unregister$/i.test(text)) {
      return block('wsl-unregister', `It unregisters a WSL distribution, which deletes its whole Linux filesystem`,
        'export a backup first with wsl --export, and ask the user to unregister it themselves.', source);
    }
    if (!text.startsWith('-')) break;
    if (wrapperOptionTakesNext('wsl', text)) index++;
  }
  const rest = args.slice(index);
  if (rest.length === 0) return null;
  const shell = commandName(rest[0].text);
  const body = POSIX_SHELLS.has(shell) ? executorBody(rest.slice(1)) : null;
  const wslContext = { ...context, cwd: null, env: {}, vars: new Map(), homeText: '/home/user' };
  if (body !== null && !MAY_DELETE.test(body)) return checkLine(body, POSIX, wslContext, depth + 1);
  if (body !== null) {
    return block('wsl-inline-shell',
      `It passes an inline '${shell} -c' command into WSL, where quoting can be lost and $HOME or ~ expand to the wrong folder`,
      `write the commands to a script file (with set -euo pipefail and "\${VAR:?}" guards) and run it with: wsl -- ${shell} /path/to/script.sh`,
      source);
  }
  // Without --exec, wsl hands the rest to the Linux default shell as a line.
  const line = exec ? rest.map(word => (/\s/.test(word.text) ? `'${word.text}'` : word.text)).join(' ') : rest.map(word => word.text).join(' ');
  return checkLine(line, POSIX, wslContext, depth + 1);
}

function checkGitClean(args, context, source) {
  let cwd = context.cwd;
  let index = 0;
  for (; index < args.length; index++) {
    const text = args[index].text;
    if (text === '-C' && args[index + 1]) {
      cwd = resolveDirectory(args[++index], { ...context, cwd });
      continue;
    }
    if (text === '-c' || text === '--git-dir' || text === '--work-tree' || text === '--namespace') {
      index++;
      continue;
    }
    if (!text.startsWith('-')) break;
  }
  if (args[index]?.text !== 'clean') return null;
  const flags = new Set();
  for (const word of args.slice(index + 1)) {
    const text = word.text;
    if (text === '--force') flags.add('f');
    else if (/^-[A-Za-z]+$/.test(text)) for (const letter of text.slice(1)) flags.add(letter);
  }
  if (flags.has('n') || !flags.has('f') || !flags.has('d') || !(flags.has('x') || flags.has('X'))) return null;
  const hit = classifyTarget({ text: cwd || '' }, { ...context, cwd: null });
  if (!hit) return null;
  return block('git-clean-protected-path', `It runs git clean -xdf in ${hit.label}, deleting every untracked and ignored file there`,
    'run git clean inside the repository you mean, and preview it with git clean -nxd first.', source);
}

/**
 * Check one command line in a dialect.
 * @returns {object|null}
 */
function checkLine(line, dialect, context, depth) {
  if (typeof line !== 'string' || !line.trim() || depth > MAX_DEPTH) return null;
  const lines = [];
  collectCommandLines(line, dialect, lines, 0);
  for (const entry of lines) {
    if (entry.uninspectable) continue;
    const lineContext = { ...context, dialect: entry.dialect };
    // A PowerShell subexpression of one variable, "$($env:USERPROFILE)", is that variable.
    const text = entry.dialect === POWERSHELL
      ? entry.command.replace(/\$\(\s*(\$(?:env:)?[A-Za-z_]\w*)\s*\)/gi, '$1')
      : entry.command;
    const { tokens, substitutions } = tokenizeShell(text, entry.dialect === POWERSHELL);
    for (const substitution of substitutions) {
      const nested = checkLine(substitution, entry.dialect, { ...lineContext }, depth + 1);
      if (nested) return nested;
    }
    const scopes = [];
    for (const pipeline of splitPipelines(tokens, entry.dialect)) {
      if (pipeline.scope === '(') {
        scopes.push({ vars: new Map(lineContext.vars), cwd: lineContext.cwd });
        continue;
      }
      if (pipeline.scope === ')') {
        const saved = scopes.pop();
        if (saved) {
          // The map is shared with the caller's context, so refill it in place.
          lineContext.vars.clear();
          for (const [key, value] of saved.vars) lineContext.vars.set(key, value);
          lineContext.cwd = saved.cwd;
        }
        continue;
      }
      let previous = null;
      for (const command of pipeline) {
        const result = checkCommand(command, previous, lineContext, depth, entry.command);
        if (result) return result;
        previous = command;
      }
    }
    context.cwd = lineContext.cwd;
  }
  return null;
}

/**
 * Check a Bash or PowerShell tool command.
 * @param {object} input
 * @param {string} input.toolName - 'Bash', 'PowerShell', ...
 * @param {string} input.command
 * @param {string} [input.cwd] - Working directory the command starts in
 * @param {string[]} [input.homes] - Home directories of the user
 * @param {Object<string, string>} [input.env] - Environment the command runs with
 * @returns {{blocked: boolean, rule?: string, reason?: string, nextStep?: string, command?: string, bypass?: string}}
 */
function checkDestructiveCommand({ toolName, command, cwd, homes = [], env = {} }) {
  if (typeof command !== 'string' || !command.trim()) return { blocked: false };
  const windows = [...homes, cwd || ''].some(path => /^[A-Za-z]:/.test(path));
  const parsedHomes = homes.map(home => parseAbsolute(home, windows)).filter(Boolean);
  const homeText = homes.find(home => parseAbsolute(home, windows)) || '/home/user';
  const dialect = toolName === 'PowerShell' ? POWERSHELL : POSIX;
  const context = { dialect, cwd: cwd || null, homes: parsedHomes, homeText, env, vars: new Map(), windows };
  const result = checkLine(command, dialect, context, 0);
  if (!result) return { blocked: false };
  return { ...result, bypass: BYPASS };
}

/**
 * The message the agent sees when a command is blocked.
 * @param {object} result - A blocked checkDestructiveCommand result
 * @returns {string}
 */
function formatBlockMessage(result) {
  const shown = result.command && result.command.length > 200 ? `${result.command.slice(0, 197)}...` : result.command;
  return [
    `BLOCKED: ${result.reason}.`,
    `  Command: ${shown}`,
    `  Rule:    destructive-command-guard/${result.rule}`,
    `  Next:    ${result.nextStep}`,
    `  ${result.bypass}`,
  ].join('\n');
}

module.exports = {
  checkDestructiveCommand,
  formatBlockMessage,
  // Exported for tests.
  classifyTarget,
  parseAbsolute,
  protectedLabel,
};
