'use strict';

/**
 * signals.cjs - Deterministic blast-radius signals for the context firewall.
 *
 * A signal is a fact about how much output a tool call can return, derived only
 * from the call itself plus `fs.statSync`. Nothing here guesses intent, and the
 * same inputs always produce the same signals, so a verdict is reproducible and
 * unit-testable.
 *
 * Three operation kinds carry blast radius:
 * - read   : whole-file reads with no offset/limit window
 * - search : pattern searches whose breadth and result bound are both loose
 * - shell  : commands that dump files, logs, or recursive trees
 */

const fs = require('fs');
const path = require('path');

const {
  SHELL_DIALECT_POSIX,
  SHELL_DIALECT_POWERSHELL,
  shellDialect,
  shellEscapeChar,
  normalizeShellCommand,
  stripCommandPrefix,
  unwrapShellExecutorWithDialect,
  isAllowedCommand,
  detectBroadPatternIssue
} = require('../scout-checker.cjs');
const { readHeredocDelimiter, collectHeredocSubstitutions } = require('../../scout-block/path-extractor.cjs');
const { lexPosixWords, readPosixExecutorBody, stripPosixWrappers, isTerminalTarget } = require('./posix-executor.cjs');

// Commands that print a whole file with no built-in bound.
const WHOLE_FILE_DUMP_COMMANDS = new Set(['cat', 'bat', 'less', 'more', 'nl']);

// Log readers that stream everything unless explicitly bounded, keyed by
// program. `paths` are the subcommand words that select the log reader (empty
// for a program that is one), found past global options; `bounds` the flags
// that cap the count, the first one suggested; `follow` the short flag letters
// that keep the stream open. journalctl's `-n` takes an optional count (10
// when none is given) and `all` lifts the cap. dmesg has no count option of
// its own (its `-n` sets the console level), so its suggestion bounds it with
// a final stage instead. podman's `-n` is `--names`, not a count, so only
// `--tail` bounds it. kubectl and oc print only the last 10 lines of each
// container when a label selector picks the pods and no `--tail` is given;
// `selectorBound` names those selector options.
const CONTAINER_LOG_READER = {
  paths: [['logs'], ['compose', 'logs'], ['container', 'logs'], ['service', 'logs'], ['pod', 'logs']],
  bounds: ['--tail', '-n'],
  follow: 'f'
};
const LOG_STREAM_COMMANDS = {
  journalctl: { paths: [[]], bounds: ['-n', '--lines'], follow: 'f', optionalCount: true },
  dmesg: { paths: [[]], bounds: ['-n', '--lines'], follow: 'wW', boundByStage: true },
  docker: CONTAINER_LOG_READER,
  podman: { ...CONTAINER_LOG_READER, bounds: ['--tail'] },
  nerdctl: CONTAINER_LOG_READER,
  'docker-compose': { ...CONTAINER_LOG_READER, paths: [['logs']] },
  'podman-compose': { ...CONTAINER_LOG_READER, paths: [['logs']], bounds: ['--tail'] },
  kubectl: { paths: [['logs']], bounds: ['--tail', '--limit-bytes'], follow: 'f', selectorBound: ['-l', '--selector'] },
  oc: { paths: [['logs']], bounds: ['--tail', '--limit-bytes'], follow: 'f', selectorBound: ['-l', '--selector'] }
};
// Global options of those programs that take a separate value, so the value
// is not read as a subcommand word: `docker compose -f c.yml logs`,
// `kubectl -n prod logs`, `docker -H host logs`.
const LOG_READER_VALUE_OPTIONS = new Set([
  '-H', '--host', '-c', '--context', '--config', '-l', '--log-level', '-f', '--file', '-p', '--project-name',
  '--profile', '--env-file', '--project-directory', '--ansi', '--progress', '--parallel', '-n', '--namespace',
  '--kubeconfig', '--cluster', '--user', '-s', '--server', '--token', '--as', '--as-group', '--request-timeout',
  '--connection', '--url', '--identity', '--root', '--runroot', '--address', '-a', '--data-root', '--cache-dir'
]);
// The count suggested when a bound is missing.
const LOG_SUGGESTED_COUNT = '200';

// Recursive walkers that traverse everything below their starting point.
const RECURSIVE_WALK_COMMANDS = new Set(['find', 'tree']);

// PowerShell spellings of the same operations. PowerShell resolves command and
// parameter names case-insensitively and accepts any unambiguous parameter
// prefix, so commands are keyed lower-cased and parameters are matched by
// isPowerShellParameter.
const POWERSHELL_FILE_DUMP_COMMANDS = new Set(['get-content', 'gc', 'type', 'cat']);
// Get-Content parameters (with their aliases) that bound how much is read.
const POWERSHELL_READ_BOUND_PARAMETERS = ['-TotalCount', '-Head', '-First', '-Tail', '-Last'];
const POWERSHELL_LOG_STREAM_COMMANDS = {
  'get-winevent': ['-MaxEvents'],
  'get-eventlog': ['-Newest']
};
// Get-ChildItem and its aliases walk the tree only with -Recurse; -Depth bounds it.
const POWERSHELL_WALK_COMMANDS = new Set(['get-childitem', 'gci', 'dir', 'ls']);
// Final pipeline stages that bound (or discard) whatever came before them.
const POWERSHELL_BOUNDING_STAGES = {
  'select-object': ['-First', '-Last', '-Index'],
  select: ['-First', '-Last', '-Index'],
  'measure-object': [],
  measure: [],
  'out-null': []
};
// Final pipeline stages that write the output to a file, like `tee` and `>`.
const POWERSHELL_FILE_SINK_STAGES = new Set([
  'out-file', 'set-content', 'sc', 'add-content', 'ac', 'tee-object', 'tee'
]);

/**
 * Whether a PowerShell token names one of `parameters`, in any case, by any
 * unambiguous prefix of at least two letters, and in the `-Name:value` form.
 *
 * @param {string} token
 * @param {string[]} parameters - parameter names with the leading dash
 * @returns {boolean}
 */
function isPowerShellParameter(token, parameters) {
  if (!/^-[A-Za-z]/.test(token)) return false;
  const name = token.toLowerCase().replace(/:.*$/, '');
  return name.length >= 3 && parameters.some(parameter => parameter.toLowerCase().startsWith(name));
}

/**
 * An operand as PowerShell would bind it: the value of `-Path:x`, without the
 * quotes the caller wrapped it in.
 *
 * @param {string} token
 * @returns {string}
 */
function powerShellOperand(token) {
  const bound = token.match(/^-[A-Za-z][\w-]*:(.+)$/);
  const value = bound ? bound[1] : token;
  const quoted = value.match(/^(["'])(.*)\1$/);
  return quoted ? quoted[2] : value;
}

/**
 * Size a path on disk, returning null when it is missing or not a regular file.
 *
 * @param {string} target
 * @returns {number|null}
 */
function fileBytes(target) {
  try {
    const info = fs.statSync(target);
    return info.isFile() ? info.size : null;
  } catch {
    return null;
  }
}

// Short flags that take no value, per search tool. Anything outside these sets
// may consume the next token (`-C 2`, `-t json`, `-g '*.ts'`), which would shift
// the pattern into the path list, so an unknown flag keeps the warning.
const SEARCH_BOOLEAN_SHORT_FLAGS = {
  grep: 'abcHhiIlLnoqrRsUvwxzEFGPZ',
  rg: 'abcHhiIlLnoqsSuUvwxzFNP0.',
  ag: 'abcHhiilLnoqsSuUvwxzFQ0',
  ack: 'chHiIlLnoqsvwx'
};
const SEARCH_BOOLEAN_LONG_FLAGS = new Set([
  '--line-number', '--ignore-case', '--smart-case', '--case-sensitive', '--fixed-strings',
  '--word-regexp', '--line-regexp', '--invert-match', '--with-filename', '--no-filename',
  '--no-heading', '--heading', '--hidden', '--no-ignore', '--recursive', '--text',
  '--only-matching', '--quiet', '--no-messages', '--vimgrep', '--json', '--pcre2',
  '--extended-regexp', '--perl-regexp', '--basic-regexp', '--null', '--column', '--no-line-number'
]);

/**
 * True when a content search names explicit path operands and every one is an
 * existing regular file. Searching named files is bounded by those files, so
 * it is not the repository-wide walk the recursive-search signal targets.
 * The first operand is the pattern unless -e/-f/--regexp/--file supply it. Any
 * flag not known to take no value returns false: it might consume the next
 * token, and misreading the pattern as a path would hide a real broad search.
 *
 * @param {string[]} tokens - verb first
 * @param {string} cwd
 * @returns {boolean}
 */
function searchesOnlyFiles(tokens, cwd) {
  const tool = tokens[0] === 'egrep' ? 'grep' : tokens[0];
  const booleanShort = SEARCH_BOOLEAN_SHORT_FLAGS[tool] || '';
  let patternFromFlag = false;
  let endOfFlags = false;
  const operands = [];
  const args = tokens.slice(1);
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (endOfFlags || !token.startsWith('-') || token === '-') {
      operands.push(token);
    } else if (token === '--') {
      endOfFlags = true;
    } else if (token === '-e' || token === '-f' || token === '--regexp' || token === '--file') {
      patternFromFlag = true;
      i++; // the next token is the pattern or pattern file, not a search path
    } else if (/^--(regexp|file)=/.test(token)) {
      patternFromFlag = true;
    } else if (token.startsWith('--')) {
      if (!SEARCH_BOOLEAN_LONG_FLAGS.has(token)) return false;
    } else {
      // A short cluster: boolean letters, optionally ending in an attached -e/-f value.
      const cluster = token.slice(1);
      let j = 0;
      while (j < cluster.length && booleanShort.includes(cluster[j])) j++;
      if (j === cluster.length) continue;
      if ((cluster[j] === 'e' || cluster[j] === 'f') && tool !== 'ack') {
        patternFromFlag = true;
        if (j === cluster.length - 1) i++;
        continue;
      }
      return false;
    }
  }
  const paths = (patternFromFlag ? operands : operands.slice(1)).map(unquote);
  return paths.length > 0 && paths.every(target => fileBytes(resolveAgainst(target, cwd)) !== null);
}

/**
 * Strip one pair of matching surrounding quotes.
 *
 * @param {string} token
 * @returns {string}
 */
function unquote(token) {
  const quoted = token.match(/^(["'])(.*)\1$/);
  return quoted ? quoted[2] : token;
}

/**
 * Resolve a possibly-relative path against the call's working directory.
 *
 * @param {string} target
 * @param {string} cwd
 * @returns {string}
 */
function resolveAgainst(target, cwd) {
  if (!target || typeof target !== 'string') return '';
  return path.isAbsolute(target) ? target : path.resolve(cwd || process.cwd(), target);
}

/**
 * Classify a tool call into the operation kind whose policy applies.
 *
 * Runtimes name their tools differently, so the name is only a hint; the shape
 * of `tool_input` decides when the name is unfamiliar.
 *
 * @param {string} toolName
 * @param {object} toolInput
 * @returns {'read'|'search'|'shell'|'other'}
 */
function classifyOperation(toolName, toolInput) {
  const name = String(toolName || '').toLowerCase();
  if (name.includes('bash') || name.includes('shell') || name.includes('terminal')) return 'shell';
  if (name.includes('grep') || name.includes('glob') || name.includes('search')) return 'search';
  if (name.includes('read')) return 'read';

  if (typeof toolInput?.command === 'string') return 'shell';
  if (typeof toolInput?.pattern === 'string') return 'search';
  if (typeof toolInput?.file_path === 'string') return 'read';
  return 'other';
}

/**
 * Signals for a whole-file read.
 *
 * A read that already carries an offset or limit is windowed by construction
 * and never flagged, however large the file is.
 */
function readSignals({ toolInput, cwd, thresholds }) {
  const filePath = toolInput?.file_path || toolInput?.path;
  if (typeof filePath !== 'string' || !filePath) return { signals: [], facts: {} };

  const hasWindow =
    Number.isFinite(Number(toolInput?.limit)) ||
    Number.isFinite(Number(toolInput?.offset)) ||
    typeof toolInput?.pages === 'string';

  const resolved = resolveAgainst(filePath, cwd);
  const bytes = fileBytes(resolved);
  const facts = { filePath, bytes, windowed: hasWindow };

  if (hasWindow || bytes === null) return { signals: [], facts };

  if (bytes >= thresholds.readBlockBytes) {
    return {
      signals: [{ id: 'read.unbounded', severity: 'block', bytes }],
      facts
    };
  }
  if (bytes >= thresholds.readWarnBytes) {
    return {
      signals: [{ id: 'read.unbounded', severity: 'warn', bytes }],
      facts
    };
  }
  return { signals: [], facts };
}

/**
 * Signals for a pattern search.
 *
 * Breadth reuses `scout-block`'s existing detector so the firewall and the
 * blocker agree on what "broad" means. Breadth alone is not a flood: it only
 * matters when the search also returns file *content* with no result bound.
 */
function searchSignals({ toolInput, thresholds }) {
  const pattern = toolInput?.pattern;
  if (typeof pattern !== 'string' || !pattern) return { signals: [], facts: {} };

  const outputMode = toolInput?.output_mode || 'files_with_matches';
  const headLimit = Number(toolInput?.head_limit);
  const bounded = Number.isFinite(headLimit) && headLimit > 0 && headLimit <= thresholds.searchHeadLimit;
  const searchPath = toolInput?.path || '.';

  let broad = false;
  try {
    broad = Boolean(detectBroadPatternIssue({ pattern, path: searchPath })?.blocked);
  } catch {
    broad = false;
  }

  const facts = { pattern, outputMode, headLimit: bounded ? headLimit : null, broad, searchPath };
  const returnsContent = outputMode === 'content';

  if (returnsContent && !bounded) {
    return {
      signals: [{ id: 'search.unbounded-content', severity: broad ? 'block' : 'warn', broad }],
      facts
    };
  }
  return { signals: [], facts };
}

/**
 * Whether a log reader's options cap how much it prints: one of `bounds` with
 * a count (`--tail 50`, `--tail=50`, `-n50`). `all` and a negative count lift
 * the cap. With `optionalCount` (journalctl), a bound flag followed by no
 * count means the default 10 lines.
 *
 * @param {string[]} args - the options after the reader's subcommand
 * @param {string[]} bounds
 * @param {boolean} [optionalCount]
 * @returns {boolean}
 */
function hasLogBound(args, bounds, optionalCount) {
  const isCount = value => /^\+?\d+$/.test(value);
  return args.some((token, index) => bounds.some(flag => {
    if (token === flag) {
      const value = args[index + 1];
      if (isCount(value)) return true;
      return Boolean(optionalCount) && value !== 'all';
    }
    if (token.startsWith(`${flag}=`)) return isCount(token.slice(flag.length + 1));
    return flag.length === 2 && token.startsWith(flag) && isCount(token.slice(2));
  }));
}

/**
 * Whether a log reader prints its short default because a label selector
 * picks the pods and no `--tail` overrides it (`kubectl logs -l app=web`
 * prints 10 lines per container; `--tail=-1` lifts that).
 *
 * @param {string[]} args - the options after the reader's subcommand
 * @param {string[]} [selectors]
 * @returns {boolean}
 */
function hasSelectorDefaultBound(args, selectors) {
  if (!selectors) return false;
  const selected = args.some(token => selectors.some(flag => token === flag || token.startsWith(`${flag}=`) ||
    (flag.length === 2 && token.length > 2 && token.startsWith(flag))));
  return selected && !args.some(token => token === '--tail' || token.startsWith('--tail='));
}

/**
 * Whether a log reader's options keep the stream open: `--follow`,
 * `--follow=true`, or a short flag cluster holding a follow letter (`-f`,
 * `-fp`, `-fu api`).
 *
 * @param {string[]} args
 * @param {string} letters
 * @returns {boolean}
 */
function followsLog(args, letters) {
  return args.some(token => token === '--follow' || /^--follow=(?:true|1|yes)$/i.test(token) ||
    (/^-[A-Za-z]+$/.test(token) && [...token.slice(1)].some(letter => letters.includes(letter))));
}

/**
 * The `shell.log-stream` signal for a command that reads a log with no count
 * bound or that follows it, or null. The signal carries a `suggestion`: the
 * same command with the follow flags and any unbounded count dropped and a
 * count bound added, which the firewall itself allows.
 *
 * @param {string[]} tokens - the command's words, program first
 * @param {string} [dialect] - the calling shell, for the advice
 * @returns {object|null}
 */
function logStreamSignal(tokens, dialect) {
  const program = String(tokens[0] || '').split(/[\\/]/).pop().replace(/\.exe$/i, '').toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(LOG_STREAM_COMMANDS, program)) return null;
  const reader = LOG_STREAM_COMMANDS[program];
  const words = [];
  let start = -1;
  let path = null;
  for (let index = 1; index <= tokens.length; index += 1) {
    path = reader.paths.find(candidate => candidate.length === words.length &&
      candidate.every((word, at) => word === words[at]));
    if (path) {
      start = index;
      break;
    }
    if (index === tokens.length || words.length >= 2) break;
    const token = tokens[index];
    if (!token.startsWith('-')) words.push(token);
    else if (!token.includes('=') && LOG_READER_VALUE_OPTIONS.has(token)) index += 1;
  }
  if (start === -1) return null;
  const args = tokens.slice(start);
  const follow = followsLog(args, reader.follow);
  if (!follow && (hasLogBound(args, reader.bounds, reader.optionalCount) ||
    hasSelectorDefaultBound(args, reader.selectorBound))) return null;

  // Keep everything but the follow flags and the bound flags; add one bound.
  const kept = [];
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    if (token === '--follow' || /^--follow=/i.test(token)) continue;
    if (/^-[A-Za-z]+$/.test(token) && [...token.slice(1)].some(letter => reader.follow.includes(letter))) {
      const rest = [...token.slice(1)].filter(letter => !reader.follow.includes(letter)).join('');
      if (rest) kept.push(`-${rest}`);
      continue;
    }
    if (reader.boundByStage) {
      kept.push(token);
      continue;
    }
    if (reader.bounds.includes(token)) {
      if (/^(?:\+?\d+|all|-\d+)$/.test(args[index + 1] || '')) index += 1;
      continue;
    }
    if (reader.bounds.some(flag => token.startsWith(`${flag}=`) || (flag.length === 2 && token.startsWith(flag) && /^-?\d+$/.test(token.slice(2))))) continue;
    kept.push(token);
  }
  const powershell = dialect === SHELL_DIALECT_POWERSHELL;
  const suggestion = reader.boundByStage
    ? `${[...tokens.slice(0, start), ...kept].join(' ')} | ${powershell ? 'Select-Object -Last' : 'tail -n'} ${LOG_SUGGESTED_COUNT}`
    : [...tokens.slice(0, start), reader.bounds[0], LOG_SUGGESTED_COUNT, ...kept].join(' ');
  return {
    id: 'shell.log-stream',
    severity: 'warn',
    verb: [program, ...path].join(' '),
    boundFlag: reader.bounds[0],
    follow,
    suggestion,
    ...(powershell ? { dialect } : {})
  };
}

/**
 * Read the token following a flag, supporting both `--tail 50` and `--tail=50`.
 *
 * @param {string[]} tokens
 * @param {string[]} flags
 * @returns {boolean} whether any of the flags is present with a value
 */
function hasBoundingFlag(tokens, flags) {
  return tokens.some((token, index) => {
    for (const flag of flags) {
      if (token === flag && tokens[index + 1] !== undefined) return true;
      if (token.startsWith(`${flag}=`) && token.length > flag.length + 1) return true;
    }
    return false;
  });
}

// cmd.exe syntax, used only to split a `cmd /c` body into its commands; each
// command is then judged in PowerShell rules like the rest of the body.
const SHELL_DIALECT_CMD = 'cmd';

/**
 * Whether the `&` at `index` ends a POSIX command (`a & b` runs `a` in the
 * background, then `b`) rather than being part of `&&`, a redirect such as
 * `2>&1`, `&>`, `<&3`, or the `|&` pipe.
 *
 * @param {string} command
 * @param {number} index
 * @returns {boolean}
 */
function isPosixBackgroundSeparator(command, index) {
  const next = command[index + 1];
  const previous = command[index - 1];
  return next !== '&' && next !== '>' && previous !== '&' && previous !== '>' &&
    previous !== '<' && previous !== '|';
}

// Characters after which a PowerShell `&` starts a command (the call operator,
// as in `$x = & tool`, `(& tool)` or `| & tool`) instead of ending one. A `;`
// already ends the pipeline, so an `&` after it opens a new one.
const POWERSHELL_CALL_OPERATOR_AFTER = new Set(['=', '(', '{', '|', ',']);

/**
 * Whether the `&` at `index` ends a PowerShell 7 command (`a & b` runs `a` as
 * a background job, then `b`) rather than being the call operator, part of
 * `&&`, or a handle redirect such as `2>&1` or `*>&1`. The call operator
 * starts a command: it opens the pipeline or follows `=`, `(`, `{`, `|` or `,`.
 *
 * @param {string} command
 * @param {number} index
 * @param {string} current - the pipeline text collected before `index`
 * @returns {boolean}
 */
function isPowerShellBackgroundSeparator(command, index, current) {
  const next = command[index + 1];
  const previous = command[index - 1];
  if (next === '&' || previous === '&' || previous === '>') return false;
  const before = current.trimEnd();
  return before !== '' && !POWERSHELL_CALL_OPERATOR_AFTER.has(before[before.length - 1]);
}

/**
 * Drop a leading PowerShell call operator (`& cmd`) or dot-source operator
 * (`. cmd`) and the quotes around a command name written without spaces
 * (`& 'Get-Content' x`), leaving the command the operator runs. `&&`, `./x`
 * and a quoted name that holds a space, such as a program path, are kept.
 *
 * @param {string} stage
 * @returns {string}
 */
function stripPowerShellInvocationOperator(stage) {
  const match = /^\s*(?:&(?!&)|\.(?=\s))\s*/.exec(stage);
  if (!match) return stage;
  return stage.slice(match[0].length).replace(/^(['"])([^\s'"]+)\1(?=\s|$)/, '$2');
}

/**
 * Mark each character the shell reads literally: everything inside quotes,
 * the quotes themselves, and an escape with the character it escapes. Shell
 * syntax (separators, pipes, redirects) only applies where the mark is false.
 *
 * - POSIX: `\` escapes outside quotes and inside `"..."` and ANSI-C `$'...'`;
 *   a plain `'...'` has no escape, so `'a\'` ends at its second quote.
 * - PowerShell: a backtick escapes outside quotes and inside `"..."`; `'...'`
 *   has none (a doubled `''` closes and reopens the string, same result).
 * - cmd.exe: `^` escapes outside quotes; only `"` quotes and has no escape.
 *
 * @param {string} text
 * @param {string} [dialect] - 'posix' (default), 'powershell' or 'cmd'
 * @returns {boolean[]}
 */
function literalMask(text, dialect) {
  return scanShellText(text, dialect).literal;
}

/**
 * Read `text` once in `dialect` and record what the shell reads literally.
 *
 * - `literal[i]`: see literalMask.
 * - `heredoc[i]`: POSIX heredoc text, from the newline that ends the line
 *   with `<<WORD` through the closing `WORD` line. That text is the input of
 *   the command that opened it, so it never splits a pipeline; splitPipelines
 *   hands it to that command, which judges it as a script only when it runs
 *   one (`bash <<X`). A body that never reaches its closing line
 *   (`$((1<<2))` read as a heredoc, a missing delimiter) is left as shell
 *   syntax, so it cannot hide the lines after it. A `<<` inside a comment,
 *   `((...))` or `${...}` opens no heredoc.
 * - `quotes`: the [start, end] offsets of each quoted string, both quotes
 *   included. PowerShell's doubled quote (`'it''s'`) is one string.
 *
 * @param {string} text
 * @param {string} [dialect] - 'posix' (default), 'powershell' or 'cmd'
 * @returns {{literal: boolean[], heredoc: boolean[], quotes: number[][],
 *   heredocs: Array<{opener: number, body: string, quoted: boolean}>}} `heredocs`
 *   holds each body with the offset of the `<<` that opened it and whether its
 *   delimiter word was quoted (`<<'X'`), which keeps the body from expanding
 */
function scanShellText(text, dialect) {
  return remember(scanShellTextCache, text, dialect, readShellText);
}

// The scanners are pure and the same text is read many times while one
// pipeline is judged (masking, staging, printed groupings), at every level of
// a nested command. Remembering the last few results keeps that to one read.
const MEMO_ENTRIES = 16;
const scanShellTextCache = new Map();
const groupingsCache = new Map();

/**
 * `read(text, dialect)`, remembered for the last few texts per cache.
 * Callers treat the result as read-only.
 *
 * @param {Map<string, Map<string, *>>} cache
 * @param {string} text
 * @param {string} [dialect]
 * @param {(text: string, dialect?: string) => *} read
 * @returns {*}
 */
function remember(cache, text, dialect, read) {
  const key = dialect || SHELL_DIALECT_POSIX;
  let entries = cache.get(key);
  if (!entries) cache.set(key, (entries = new Map()));
  if (entries.has(text)) return entries.get(text);
  const value = read(text, dialect);
  if (entries.size >= MEMO_ENTRIES) entries.delete(entries.keys().next().value);
  entries.set(text, value);
  return value;
}

function readShellText(text, dialect) {
  const cmd = dialect === SHELL_DIALECT_CMD;
  const powerShell = dialect === SHELL_DIALECT_POWERSHELL;
  const posix = !cmd && !powerShell;
  const escape = cmd ? '^' : shellEscapeChar(dialect);
  const literal = new Uint8Array(text.length);
  const heredoc = new Uint8Array(text.length);
  const quotes = [];
  const heredocs = [];
  let quote = null;
  let quoteStart = -1;
  let quoteEscapes = false;
  let pendingHeredocs = [];
  // Parenthesis depth inside `((...))` / `$((...))`, where `<<` is a shift.
  let arithmeticDepth = 0;
  // Brace depth inside `${...}`, where `<<` is pattern text.
  let braceDepth = 0;
  // Bracket depth inside the old `$[...]` arithmetic, where `<<` is a shift.
  let bracketDepth = 0;
  // Every line's start offsets by its text, built on the first heredoc, so
  // finding a closing line is a lookup rather than a scan of the rest.
  let lines = null;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      literal[index] = true;
      if (quoteEscapes && char === escape && index + 1 < text.length) {
        literal[index + 1] = true;
        index += 1;
      } else if (char === quote) {
        quote = null;
        const previous = quotes[quotes.length - 1];
        if (powerShell && previous && previous[1] === quoteStart - 1 && text[quoteStart - 1] === char) {
          previous[1] = index;
        } else {
          quotes.push([quoteStart, index]);
        }
      }
      continue;
    }
    if (char === escape && index + 1 < text.length) {
      literal[index] = true;
      literal[index + 1] = true;
      index += 1;
      continue;
    }
    if (char === '"' || (char === "'" && !cmd)) {
      quote = char;
      quoteStart = index;
      quoteEscapes = char === '"' ? !cmd : posix && text[index - 1] === '$' && !literal[index - 1];
      literal[index] = true;
      continue;
    }
    // A `#` at the start of a word starts a comment that runs to the end of
    // the line in PowerShell too; a quote inside it opens nothing.
    if (powerShell && char === '#' && (index === 0 || /[\s;&|(){}]/.test(text[index - 1])) && !literal[index - 1]) {
      while (index < text.length && text[index] !== '\n') literal[index++] = true;
      index -= 1;
      continue;
    }
    if (!posix) continue;
    if (char === '#' && (index === 0 || /[\s;&|()]/.test(text[index - 1])) && !literal[index - 1]) {
      // A comment runs to the end of the line; nothing in it is shell syntax.
      while (index < text.length && text[index] !== '\n') literal[index++] = true;
      index -= 1;
    } else if (char === '$' && text[index + 1] === '{') {
      braceDepth += 1;
      index += 1;
    } else if (braceDepth > 0 && char === '}') {
      braceDepth -= 1;
    } else if (char === '$' && text[index + 1] === '[') {
      bracketDepth += 1;
      index += 1;
    } else if (bracketDepth > 0 && (char === '[' || char === ']')) {
      bracketDepth += char === '[' ? 1 : -1;
    } else if (arithmeticDepth === 0 && char === '(' && text[index + 1] === '(') {
      arithmeticDepth = 2;
      index += 1;
    } else if (arithmeticDepth > 0 && (char === '(' || char === ')')) {
      arithmeticDepth += char === '(' ? 1 : -1;
    } else if (char === '<' && text.startsWith('<<<', index)) {
      index += 2; // a here-string: its word is on the same line and opens no body
    } else if (arithmeticDepth === 0 && braceDepth === 0 && bracketDepth === 0 &&
      char === '<' && text[index + 1] === '<') {
      const dash = text[index + 2] === '-';
      const delimiter = readHeredocDelimiter(text, index + (dash ? 3 : 2), dash);
      if (delimiter.word) pendingHeredocs.push({ ...delimiter, opener: index });
      // The delimiter word's own quotes are read by the loop like any others.
      index += dash ? 2 : 1;
    } else if (char === '\n' && pendingHeredocs.length) {
      lines = lines || lineOffsets(text);
      const bodies = heredocBodies(text, index + 1, pendingHeredocs, lines);
      pendingHeredocs = [];
      if (bodies) {
        heredocs.push(...bodies.map(({ opener, quoted, start, end }) => ({ opener, quoted, body: text.slice(start, end) })));
        // The newline after the last closing line still ends the command.
        const last = bodies[bodies.length - 1].closeEnd;
        for (let body = index; body < last; body += 1) {
          literal[body] = true;
          heredoc[body] = true;
        }
        index = last - 1;
      }
    }
  }
  return { literal, heredoc, quotes, heredocs };
}

/**
 * Each line's start offsets by its exact text, and by its text without
 * leading tabs (for `<<-`), in ascending order.
 *
 * @param {string} text
 * @returns {{exact: Map<string, number[]>, tabbed: Map<string, number[]>}}
 */
function lineOffsets(text) {
  const exact = new Map();
  const tabbed = new Map();
  const add = (map, key, offset) => {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(offset);
  };
  for (let start = 0; start <= text.length;) {
    const newline = text.indexOf('\n', start);
    const end = newline === -1 ? text.length : newline;
    const line = text.slice(start, end);
    add(exact, line, start);
    add(tabbed, line.replace(/^\t+/, ''), start);
    if (newline === -1) break;
    start = newline + 1;
  }
  return { exact, tabbed };
}

/**
 * The bodies of the heredocs whose text starts at `index`, one after the
 * other, or null when one never reaches its closing line. Like the shell,
 * only an exact line closes a body: `<<-` strips leading tabs, nothing
 * strips spaces or a carriage return.
 *
 * @param {string} text
 * @param {number} index - just after the newline that ends the heredocs' command line
 * @param {Array<{word: string, dash: boolean, quoted: boolean, opener: number}>} delimiters - in the order opened
 * @param {{exact: Map<string, number[]>, tabbed: Map<string, number[]>}} lines - from lineOffsets
 * @returns {Array<{opener: number, quoted: boolean, start: number, end: number, closeEnd: number}>|null}
 *   `end` is where the closing line starts, `closeEnd` where it ends
 */
function heredocBodies(text, index, delimiters, lines) {
  const bodies = [];
  let start = index;
  for (const { word, dash, quoted, opener } of delimiters) {
    const offsets = (dash ? lines.tabbed : lines.exact).get(word) || [];
    let low = 0;
    let high = offsets.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (offsets[middle] < start) low = middle + 1;
      else high = middle;
    }
    if (low === offsets.length) return null;
    const end = offsets[low];
    const newline = text.indexOf('\n', end);
    const closeEnd = newline === -1 ? text.length : newline;
    bodies.push({ opener, quoted, start, end, closeEnd });
    start = closeEnd + 1;
  }
  return bodies;
}

// POSIX compound commands: the reserved word that opens each and the word
// that closes it. Both count only where a command can start, so `echo if` and
// `{a,b}` open nothing. A `${ cmd; }` substitution closes like a brace group.
const POSIX_COMPOUND_CLOSERS = {
  '{': '}', if: 'fi', case: 'esac', for: 'done', while: 'done', until: 'done', select: 'done'
};
// Reserved words after which a command still starts: `then cat big.log`,
// `! cat big.log`, `time { ...; }`.
const POSIX_COMMAND_PREFIX_WORDS = new Set(['then', 'do', 'else', 'elif', '!', 'time']);
// A reserved word at a command position: `{`, `}` and `!` stand alone, the
// others end at a blank, an operator or the end of the text.
const POSIX_RESERVED_WORD =
  /(?:[{}!](?=[\s;&|<>)]|$)|(?:if|fi|case|esac|for|while|until|select|done|then|do|else|elif|time)(?=[\s;&|<>()]|$))/y;
// Openers whose body may span lines: a `$(...)` or backtick substitution and a
// compound command. A plain `(` still stays on its line, so a stray `(` cannot
// hide the commands on the lines after it.
const POSIX_MULTILINE_OPENERS = new Set(['$(', '`', '${']);

/**
 * Find the outermost groupings of a command: PowerShell `(...)`, `$(...)` and
 * `@(...)`, POSIX `(...)` subshells, `$(...)` and backtick substitutions,
 * including the `$(...)` (and POSIX backtick) substitutions a double-quoted
 * string expands. Quotes inside a grouping start fresh, so the `"` of
 * `"$(Get-Content "a")"` does not close the outer string. A grouping left open
 * is not reported, so a malformed command keeps its plain split. cmd.exe
 * bodies have no groupings here.
 *
 * POSIX compound commands (`{ ...; }`, `if ... fi`, `case ... esac`,
 * `for`/`while`/`until`/`select ... done`) and `${ cmd; }` substitutions are
 * groupings too, opened by their reserved word, so a redirect or bound after
 * the closing word applies to the whole compound. Heredoc text is skipped. A
 * compound left open is ignored and the text is read again without
 * compounds, so a stray `if` cannot hide the groupings after it.
 *
 * @param {string} text
 * @param {string} [dialect] - 'posix' (default), 'powershell' or 'cmd'
 * @returns {{start: number, end: number, opener: string, body: string, quoted: boolean}[]}
 *   `start` is the first character of the opener (`$`, `@`, `(`, a backtick or
 *   a compound's reserved word), `end` the closing `)`, backtick or the last
 *   character of a compound's closing word, and `quoted` whether it sits
 *   inside a top-level double-quoted string.
 */
function findGroupings(text, dialect) {
  return remember(groupingsCache, text, dialect, (body, bodyDialect) => readGroupings(body, bodyDialect, true));
}

/**
 * findGroupings, with POSIX compound commands read or not.
 *
 * @param {string} text
 * @param {string} [dialect]
 * @param {boolean} compounds
 * @returns {object[]}
 */
function readGroupings(text, dialect, compounds) {
  if (dialect === SHELL_DIALECT_CMD) return [];
  const powershell = dialect === SHELL_DIALECT_POWERSHELL;
  const posix = !powershell;
  const readCompounds = compounds && posix;
  const escape = shellEscapeChar(dialect);
  // Heredoc text is the input of a command, not shell syntax.
  const heredoc = posix && text.includes('<<') ? scanShellText(text, dialect).heredoc : null;
  const groupings = [];
  const stack = []; // {type: 'paren'|'tick'|'dq'|'brace'|'compound', closer?}
  // Counters kept beside the stack so each character costs O(1).
  let groupDepth = 0;
  let dqDepth = 0;
  let open = null; // the outermost grouping being read
  let escapedAt = -2; // the last escaped character, never `index - 1` at the start
  // Whether the next word starts a command, where a reserved word counts.
  let atCommand = true;

  const push = (type, index, opener, closer) => {
    if (type === 'dq') {
      dqDepth += 1;
    } else {
      if (groupDepth === 0) open = { start: index - opener.length + 1, opener, quoted: dqDepth > 0 };
      groupDepth += 1;
    }
    stack.push({ type, closer });
  };
  // `bodyEnd` is where a compound's closing word starts.
  const pop = (index, bodyEnd = index) => {
    const { type } = stack.pop();
    if (type === 'dq') {
      dqDepth -= 1;
      return;
    }
    groupDepth -= 1;
    if (groupDepth === 0 && open) {
      const bodyStart = open.start + open.opener.length;
      const body = text.slice(bodyStart, bodyEnd);
      // A grouping that spans a line outside its strings is left to the plain
      // split unless its opener can only be closed by its own closer: a `(` in
      // a comment or heredoc text must not hide the commands on later lines.
      if (!open.multiline || type === 'compound' || (posix && POSIX_MULTILINE_OPENERS.has(open.opener))) {
        groupings.push({ ...open, end: index, body });
      }
      open = null;
    }
  };

  for (let index = 0; index < text.length; index += 1) {
    if (heredoc && heredoc[index]) continue;
    const char = text[index];
    const top = stack[stack.length - 1];
    if (char === '\n' && open && (!top || top.type !== 'dq')) open.multiline = true;
    const topType = top && top.type;
    if (topType === 'dq') {
      if (char === escape && index + 1 < text.length) { index += 1; escapedAt = index; }
      else if (char === '"') pop(index);
      else if (char === '$' && escapedAt !== index && text[index + 1] === '(') { index += 1; push('paren', index, '$('); atCommand = true; }
      else if (char === '`' && !powershell) { push('tick', index, '`'); atCommand = true; }
      continue;
    }
    if (readCompounds) {
      if (atCommand && escapedAt !== index - 1) {
        POSIX_RESERVED_WORD.lastIndex = index;
        const reserved = POSIX_RESERVED_WORD.exec(text);
        const word = reserved && reserved[0];
        const last = word ? index + word.length - 1 : index;
        if (word && Object.prototype.hasOwnProperty.call(POSIX_COMPOUND_CLOSERS, word)) {
          push('compound', last, word, POSIX_COMPOUND_CLOSERS[word]);
          // `for`, `select` and `case` name a word next, not a command.
          atCommand = word === '{' || word === 'if' || word === 'while' || word === 'until';
          index = last;
          continue;
        }
        if (word && topType === 'compound' && top.closer === word) {
          pop(last, index);
          atCommand = false;
          index = last;
          continue;
        }
        if (word && POSIX_COMMAND_PREFIX_WORDS.has(word)) {
          index = last;
          continue;
        }
      }
      // A separator, an opening `(` or a `case` pattern's `)` starts a command.
      if (char === '\n' || char === ';' || char === '&' || char === '|' || char === '(' ||
        (char === ')' && topType !== 'paren')) atCommand = true;
      else if (char === '`') atCommand = topType !== 'tick';
      else if (char !== ' ' && char !== '\t') atCommand = false;
    }
    if (char === escape && index + 1 < text.length) { index += 1; escapedAt = index; continue; }
    // A comment runs to the end of its line (`<# ... #>` in PowerShell); a
    // `(` inside it opens nothing.
    if (powershell && char === '<' && text[index + 1] === '#') {
      const close = text.indexOf('#>', index + 2);
      if (close === -1) break;
      if (open && text.slice(index, close).includes('\n')) open.multiline = true;
      index = close + 1;
      continue;
    }
    if (char === '#' && (index === 0 || /[\s;&|(]/.test(text[index - 1]))) {
      const close = text.indexOf('\n', index);
      if (close === -1) break;
      index = close;
      atCommand = true;
      if (open) open.multiline = true;
      continue;
    }
    // `${ cmd; }` (and `${| cmd; }`) runs `cmd` and expands to its output.
    if (readCompounds && char === '$' && text[index + 1] === '{' && /[\s|]/.test(text[index + 2] || '')) {
      index += 1;
      push('compound', index, '${', '}');
      atCommand = true;
      continue;
    }
    // Inside a parameter expansion (`${x:-(}`) a bare `(` opens nothing, but
    // a `$(...)` it holds still runs.
    if (char === '$' && text[index + 1] === '{') {
      index += 1;
      stack.push({ type: 'brace' });
      continue;
    }
    if (char === '}' && topType === 'brace') {
      stack.pop();
      continue;
    }
    if (char === "'") {
      const close = text.indexOf("'", index + 1);
      if (close === -1) break;
      index = close;
    } else if (char === '"') {
      push('dq', index, '"');
    } else if (char === '`' && !powershell) {
      if (topType === 'tick') pop(index);
      else push('tick', index, '`');
    } else if (char === '(') {
      const sigil = escapedAt === index - 1 ? '' : text[index - 1];
      const opener = (sigil === '$' || (sigil === '@' && powershell)) ? `${sigil}(` : '(';
      if (opener !== '(' || topType !== 'brace') push('paren', index, opener);
    } else if (char === ')' && topType === 'paren') {
      pop(index);
    } else if (powershell && char === '{') {
      // A PowerShell script block or hashtable (`{ ... }`, `@{ ... }`).
      push('block', index, '{');
    } else if (powershell && char === '}' && topType === 'block') {
      pop(index);
    }
  }
  // A compound left open (or cut short by an unclosed quote) would swallow
  // every grouping after its reserved word; read the text without compounds.
  if (readCompounds && stack.some(entry => entry.type === 'compound')) {
    return readGroupings(text, dialect, false);
  }
  return groupings;
}

/**
 * Mark which characters sit inside one of the outermost groupings, so the
 * splitters treat a grouping's `;`, `|` and quotes as part of one word.
 *
 * @param {string} text
 * @param {string} [dialect]
 * @returns {boolean[]}
 */
function groupedCharacters(text, dialect) {
  const grouped = new Uint8Array(text.length);
  for (const { start, end } of findGroupings(text, dialect)) grouped.fill(1, start, end + 1);
  return grouped;
}

/**
 * Split a command into pipelines on `&&`, `||`, `;` and newlines, leaving each
 * pipeline's `|` stages intact. POSIX and PowerShell 7 also end a command at a
 * background `&`; a PowerShell `&` that starts a command is the call operator.
 * POSIX also drops heredoc text (see scanShellText) from the command that
 * opened it. The cmd dialect follows cmd.exe: a single `&` separates commands,
 * `;` does not, only `"` quotes and `^` escapes.
 *
 * `scout-checker`'s `splitCompoundCommand` also splits on `|`, which loses the
 * distinction between `cat big.log | head` (bounded) and `cat big.log; head`
 * (not). That distinction is the whole point here, so this splitter keeps it.
 * Quotes and escaped characters are respected so a separator inside a string,
 * or written as `\;`, is not a separator.
 *
 * @param {string} command
 * @param {string} [dialect] - 'posix' (default), 'powershell' or 'cmd'
 * @returns {string[]}
 */
function splitPipelines(command, dialect) {
  return splitPipelineEntries(command, dialect).map(entry => entry.pipeline);
}

/**
 * Replace each PowerShell block comment (`<# ... #>`) outside a string with
 * spaces of the same length, so a command after a leading or inline comment is
 * split and judged as if the comment were not there (`<# x #> Get-Content
 * big.log` is the same command as `Get-Content big.log`). A `<#` inside a
 * string or a `#` line comment is text. Where the reading is unsure (an
 * unclosed `<#`, a `$(...)` inside a double-quoted string) the scan stops and
 * leaves the rest as written, so it never hides more than a comment and stays
 * linear. scanShellText and findGroupings read PowerShell quotes for their own
 * purposes; keep the three in step when one changes.
 *
 * @param {string} text
 * @returns {string}
 */
function blankPowerShellBlockComments(text) {
  if (!text.includes('<#')) return text;
  let blanked = '';
  let from = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '`') {
      index += 1;
    } else if ((char === '@') && (text[index + 1] === "'" || text[index + 1] === '"') &&
      /^[ \t]*\r?\n/.test(text.slice(index + 2, index + 2 + 64))) {
      // A here-string runs to a line that starts with its closing quote and `@`.
      const close = text.indexOf(`\n${text[index + 1]}@`, index + 2);
      if (close === -1) break;
      index = close + 2;
    } else if (char === "'") {
      // `'it''s'` closes and reopens, which reads the same.
      const close = text.indexOf("'", index + 1);
      if (close === -1) break;
      index = close;
    } else if (char === '"') {
      // A `$(...)` inside the string may hold strings of its own; rather than
      // follow them, stop here and leave the rest as written.
      let close = index + 1;
      while (close < text.length && text[close] !== '"' && !(text[close] === '$' && text[close + 1] === '(')) {
        close += text[close] === '`' ? 2 : 1;
      }
      if (close >= text.length || text[close] !== '"') break;
      index = close;
    } else if (char === '<' && text[index + 1] === '#') {
      const close = text.indexOf('#>', index + 2);
      if (close === -1) break;
      blanked += text.slice(from, index) + ' '.repeat(close + 2 - index);
      from = close + 2;
      index = close + 1;
    } else if (char === '#') {
      // Any other `#` is read as a line comment, even where PowerShell would
      // not (`a#b`): a `<#` later on that line is then left as written.
      const close = text.indexOf('\n', index);
      if (close === -1) break;
      index = close;
    }
  }
  return blanked + text.slice(from);
}

/**
 * splitPipelines, keeping the heredoc text each pipeline opened as its `input`
 * and the `$(...)` and backtick substitutions its unquoted heredoc bodies run
 * as its `substitutions`.
 *
 * @param {string} text
 * @param {string} [dialect] - 'posix' (default), 'powershell' or 'cmd'
 * @returns {Array<{pipeline: string, input: string, substitutions: string[]}>}
 */
function splitPipelineEntries(text, dialect) {
  const cmd = dialect === SHELL_DIALECT_CMD;
  const powershell = dialect === SHELL_DIALECT_POWERSHELL;
  const posix = !cmd && !powershell;
  const command = powershell ? blankPowerShellBlockComments(text) : text;
  const { literal, heredoc, heredocs } = scanShellText(command, dialect);
  const grouped = groupedCharacters(command, dialect);
  const entries = [];
  let current = '';
  let from = 0;
  let next = 0;
  const end = index => {
    // Heredoc text is the input of the command whose `<<` opened it, not part
    // of any command line. Bodies are in opener order, like the commands.
    const bodies = [];
    const substitutions = [];
    while (next < heredocs.length && heredocs[next].opener < index) {
      const { opener, body, quoted } = heredocs[next];
      // A heredoc opened inside a grouping (`if ...; then bash <<X ... fi`)
      // stays in that grouping's text, which is judged as a script of its own.
      if (opener >= from && !grouped[opener]) {
        bodies.push(body);
        // The shell expands an unquoted body (`<<X`), running its substitutions.
        if (!quoted) collectHeredocSubstitutions(body, substitutions);
      }
      next += 1;
    }
    const input = bodies.join('\n');
    entries.push({ pipeline: current.trim(), input, substitutions });
    current = '';
    from = index;
  };

  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    // A separator inside `(...)`, `$(...)`, a backtick substitution or a
    // compound command belongs to that grouping's own script, which
    // pipelineSignals judges on its own, heredoc text included.
    if (grouped[index]) {
      current += char;
      continue;
    }
    if (heredoc[index]) continue;
    if (literal[index]) {
      current += char;
      continue;
    }
    if (char === '\n' || (char === ';' && !cmd)) {
      end(index);
      continue;
    }
    if ((char === '&' && command[index + 1] === '&') || (char === '|' && command[index + 1] === '|')) {
      end(index);
      index += 1;
      continue;
    }
    // `2>&1`, `>&2` and `<&3` duplicate a handle in cmd.exe too; that `&` separates nothing.
    const cmdSeparator = cmd && command[index - 1] !== '>' && command[index - 1] !== '<';
    if (char === '&' && (cmdSeparator || (posix && isPosixBackgroundSeparator(command, index)) ||
      (powershell && isPowerShellBackgroundSeparator(command, index, current)))) {
      end(index);
      continue;
    }
    current += char;
  }
  end(command.length);

  return entries.filter(entry => entry.pipeline);
}

// Commands that read heredoc text as data: they store, send, filter or
// interpret it in a language other than shell, so its lines are not shell
// commands. Any other command (`bash`, `ssh`, `eval`, `source /dev/stdin`, a
// `{ ...; }` or `while ...; done` compound, `"$SHELL"`) may run it as a script.
const HEREDOC_DATA_COMMANDS = new Set([
  'cat', 'tee', 'echo', 'printf', 'read', 'true', ':', 'git', 'gh', 'glab', 'hg', 'jj', 'curl', 'mail',
  'wc', 'grep', 'egrep', 'fgrep', 'rg', 'sed', 'awk', 'sort', 'uniq', 'head', 'tail', 'cut', 'tr', 'column',
  'base64', 'diff', 'patch', 'jq', 'yq', 'envsubst', 'sponge', 'dd', 'cp', 'install', 'crontab',
  'pbcopy', 'xclip', 'xsel', 'gpg', 'openssl',
  'python', 'node', 'deno', 'bun', 'tsx', 'ts-node', 'ruby', 'perl', 'php',
  'psql', 'mysql', 'sqlite3', 'duckdb', 'mongosh', 'redis-cli'
]);

// Words that run the command after them: their own name says nothing about
// what reads the heredoc. `NAME=value` arguments after them are skipped; a
// flag is not, since it may take a value (`sudo -u git`) or start a shell
// itself (`sudo -i`), so a runner with flags reads the text as a script.
const HEREDOC_COMMAND_RUNNERS = new Set([
  'sudo', 'env', 'nice', 'nohup', 'time', 'timeout', 'command', 'exec', 'npx', 'bunx', 'uvx'
]);
const HEREDOC_TWO_WORD_RUNNERS = /^(?:uv|poetry|pipenv|pdm|hatch)\s+run\s+|^(?:pnpm|npm|yarn)\s+(?:exec|dlx)\s+/;

/**
 * Where the substitution that starts at `index` ends in `text`, or -1 when
 * it does not end there.
 *
 * @param {string} text
 * @param {number} index - at the opening backtick, or at the `(` of `$(`
 * @returns {number} the index just past the closing `)` or backtick
 */
function substitutionEnd(text, index) {
  if (text[index] === '`') {
    const close = text.indexOf('`', index + 1);
    return close === -1 ? -1 : close + 1;
  }
  let depth = 0;
  let quote = null;
  for (let at = index; at < text.length; at += 1) {
    if (text[at] === '\\' && quote !== "'") at += 1;
    else if (quote) quote = text[at] === quote ? null : quote;
    else if (text[at] === '"' || text[at] === "'") quote = text[at];
    else if (text[at] === '(') depth += 1;
    else if (text[at] === ')' && --depth === 0) return at + 1;
  }
  return -1;
}

/**
 * The name of the command a pipeline stage runs: `cat` for `/bin/cat`,
 * `sudo tee`, `FOO=$(id -u) cat`, `{ cat`, `2>/dev/null cat`,
 * `/usr/bin/env python3.12` or `uv run python`. In `x=$(cat <<X ...)`, whose
 * substitution closes on a later line, the substituted command reads the
 * heredoc and the assignment stores its output.
 *
 * @param {string} stage
 * @returns {string}
 */
function heredocCommandName(stage) {
  let command = stage.trim();
  // Each pass strips at least one prefix; a stage with more than any real
  // command carries is read as a script rather than scanned on and on.
  for (let previous = null, passes = 0; previous !== command; passes += 1) {
    if (passes > 32) return '';
    previous = command;
    // Grouping, negation and compound keywords before the command.
    command = command.replace(/^(?:[{!(]|then|do|else|elif|if|while|until)(?:\s+|$)/, '');
    if (command !== previous) continue;
    // A redirection before the command (`2>/dev/null cat`); `<<X` is not one.
    command = command.replace(/^\d*(?:&>>?|>>?|<(?!<))\s*[^\s<>|;&]+\s+/, '');
    const assignment = /^[A-Za-z_][A-Za-z0-9_]*=/.exec(command);
    if (assignment) {
      const value = assignment[0].length;
      if (command.startsWith('$(', value) || command[value] === '`') {
        const close = substitutionEnd(command, command[value] === '`' ? value : value + 1);
        const inner = close === -1 ? '' : command.slice(value + (command[value] === '`' ? 1 : 2), close - 1);
        // A substitution that closes after its heredoc (`x=$(cat <<X ... X\n)`)
        // still holds the command that reads it.
        command = close === -1
          ? command.slice(value + (command[value] === '`' ? 1 : 2))
          : inner.includes('<<') ? inner.trim() : command.slice(close).trim();
        if (close === -1) break;
      } else {
        command = command.replace(/^\S*?=(?:"(?:[^"\\]|\\.)*"|'[^']*'|\\.|[^\s"'\\])*\s*/, '');
      }
      continue;
    }
    const runner = HEREDOC_TWO_WORD_RUNNERS.exec(command);
    if (runner) {
      command = command.slice(runner[0].length);
      continue;
    }
    const word = /^\S*/.exec(command)[0];
    if (HEREDOC_COMMAND_RUNNERS.has(word.split('/').pop())) {
      command = command.slice(word.length).trim();
      if (command.startsWith('-')) return '';
      command = command.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/, '');
    }
  }
  const word = command.split(/[\s<>|;&()]/)[0];
  return word.split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, '').replace(/^python[\d.]*$/, 'python');
}

/**
 * The dialect a pipeline runs its heredoc text in, or null when every stage
 * only reads the text as data (`cat > s.sh <<X`, `git commit -F - <<X`).
 * A PowerShell host reads it as PowerShell; anything else as POSIX shell.
 *
 * @param {string} pipeline
 * @returns {string|null}
 */
function heredocScriptDialect(pipeline) {
  for (const stage of splitStages(pipeline, SHELL_DIALECT_POSIX)) {
    // A compound command (`while ...; done <<X`) runs whatever it holds.
    if (/^(?:[{]|if|case|for|while|until|select)(?=[\s;&|<>()]|$)/.test(stage)) return SHELL_DIALECT_POSIX;
    const name = heredocCommandName(stage);
    if (HEREDOC_DATA_COMMANDS.has(name)) continue;
    // `kubectl apply -f -` reads a manifest; `exec`, `oc rsh` or a plugin may run a shell.
    const verb = /^(?:kubectl|oc)$/.test(name) && /(?:^|[\s/])(?:kubectl|oc)\s+(\S+)/.exec(stage);
    if (verb && /^(?:apply|create|replace|patch|diff|delete)$/.test(verb[1])) continue;
    return /^(pwsh|powershell)$/.test(name) ? SHELL_DIALECT_POWERSHELL : SHELL_DIALECT_POSIX;
  }
  return null;
}

/**
 * Remove the backslashes a POSIX shell drops inside a double-quoted string
 * (before `"`, `\\`, `$`, a backtick or a newline), so the body of
 * `bash -c "echo \"a;b\"; cat big.log"` is read as `echo "a;b"; cat big.log`.
 *
 * @param {string} body
 * @returns {string}
 */
function unescapeDoubleQuotedBody(body) {
  return body.replace(/\\([\\"$`\n])/g, (_, char) => (char === '\n' ? '' : char));
}

// Escape sequences PowerShell decodes inside a double-quoted string.
const POWERSHELL_STRING_ESCAPES = { 0: '\0', a: '\x07', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' };

/**
 * The text a quoted string hands to the program it is passed to, decoded by
 * the rules of the shell that reads the quotes (the outer shell), not the
 * shell that later runs the text.
 *
 * - POSIX: `"..."` drops the backslash before `"`, `\`, `$`, a backtick or a
 *   newline; `'...'` is kept as written.
 * - PowerShell: `"..."` decodes backtick escapes and a doubled `""`; `'...'`
 *   turns a doubled `''` into one quote.
 * - cmd.exe: a quoted string has no escapes, so it is kept as written.
 *
 * @param {string} body - the text between the quotes
 * @param {string} quote
 * @param {string} outerDialect - 'posix', 'powershell' or 'cmd'
 * @returns {string}
 */
function decodeQuotedBody(body, quote, outerDialect) {
  if (outerDialect === SHELL_DIALECT_CMD) return body;
  if (outerDialect === SHELL_DIALECT_POWERSHELL) {
    if (quote === "'") return body.replace(/''/g, "'");
    return body.replace(/`([\s\S])|""/g, (match, char) => {
      if (char === undefined) return '"';
      return Object.prototype.hasOwnProperty.call(POWERSHELL_STRING_ESCAPES, char) ? POWERSHELL_STRING_ESCAPES[char] : char;
    });
  }
  return quote === '"' ? unescapeDoubleQuotedBody(body) : body;
}

// A trailing redirect that leaves stdout on the terminal: stderr to a file or
// null (`2>/dev/null`, `2>$null`, `2>"err log"`), or a handle duplicated or
// closed (`2>&1`, `>&2`, `>&-`). A stdout redirect never gets here, because
// redirectsToFile has already let that pipeline through. The pattern is
// written for the reversed stage and matched sticky at its end, so each
// redirect is read once: a pattern anchored with `$` is retried from every
// earlier character, which costs quadratic time on a long run of `>&2`.
// Reversed, `(?<!\d)\d*>&(?:\d+|-)` and `2>>?\s*<target>` read as below. The
// blank before the redirect is checked apart from the pattern.
const TRAILING_STDERR_REDIRECT_REVERSED = /(?:\d+|-)&>\d*(?!\d)|(?:"[^"]*"|'[^']*'|[^\s"'|&;<>]+)\s*>?>2/y;

/**
 * Set aside the trailing redirects that leave stdout on the terminal, so
 * `bash -c "cat big.log" 2>&1` is still read as an executor.
 *
 * @param {string} stage
 * @returns {string}
 */
function stripTrailingStderrRedirects(stage) {
  const reversed = stage.split('').reverse().join('');
  // How many characters at the end of the stage are set aside.
  let stripped = 0;
  for (;;) {
    TRAILING_STDERR_REDIRECT_REVERSED.lastIndex = stripped;
    const match = TRAILING_STDERR_REDIRECT_REVERSED.exec(reversed);
    if (!match) break;
    let next = stripped + match[0].length;
    if (next >= reversed.length || !/\s/.test(reversed[next])) break;
    while (next < reversed.length && /\s/.test(reversed[next])) next += 1;
    stripped = next;
  }
  return stripped === 0 ? stage : stage.slice(0, stage.length - stripped);
}

/**
 * Unwrap an executor (`bash -c "..."`, `pwsh -c '...'`, `cmd /c "..."`, ...)
 * whose body is one string quoted in the rules of the shell that reads the
 * stage, and decode that body the way that shell does before the inner shell
 * runs it. From the PowerShell tool, `bash -c "echo `"a;b`"; cat x"` runs
 * `echo "a;b"; cat x` in bash; from the Bash tool, `cmd /c "type \"x\" & y"`
 * runs `type "x" & y` in cmd.
 *
 * scout-checker recognises the executor itself: it is asked about the same
 * prefix with a one-word body, so the two never disagree about which
 * commands are executors. When the stage does not end in one such string
 * (an `-EncodedCommand`, an unquoted `cmd /c` body), its own reading stands.
 *
 * @param {string} stage
 * @param {string} outerDialect - 'posix', 'powershell' or 'cmd'
 * @returns {{command: string, dialect: (string|null), cmd?: boolean}}
 */
function unwrapExecutor(stage, outerDialect) {
  const text = stripTrailingStderrRedirects(String(stage || '').trim());
  const { quotes } = scanShellText(text, outerDialect);
  const last = quotes[quotes.length - 1];
  if (last && last[1] === text.length - 1 && last[0] > 0 && /\s/.test(text[last[0] - 1])) {
    const quote = text[last[0]];
    const probe = unwrapShellExecutorWithDialect(`${text.slice(0, last[0])}${quote}x${quote}`);
    if (probe.dialect && probe.command === 'x') {
      return { ...probe, command: decodeQuotedBody(text.slice(last[0] + 1, last[1]), quote, outerDialect) };
    }
  }
  const unwrapped = unwrapShellExecutorWithDialect(text);
  if (unwrapped.dialect && unwrapped.dialect !== SHELL_DIALECT_POWERSHELL && unwrapped.quote === '"') {
    return { ...unwrapped, command: unescapeDoubleQuotedBody(String(unwrapped.command || '')) };
  }
  return unwrapped;
}

/**
 * The substitutions the shell that starts `cmd /c` expands in the arguments
 * of a cmd `echo`, whose output that echo prints: `$(...)` and backticks in
 * POSIX, `$(...)` (also inside a double-quoted string), `(...)` and `@(...)`
 * in PowerShell. Single-quoted text expands nothing.
 *
 * @param {string} stage - the stage that starts cmd, as the outer shell reads it
 * @param {string} dialect - the outer shell
 * @returns {string[]}
 */
function cmdEchoExpansions(stage, dialect) {
  const powershell = dialect === SHELL_DIALECT_POWERSHELL;
  const groupings = findGroupings(stage, dialect);
  if (groupings.length === 0) return [];
  // The stage with every grouping blanked, and where the cmd command around
  // each position starts: after the `/c` or the last cmd separator.
  const masked = stage.split('');
  for (const { start, end } of groupings) masked.fill(' ', start, end + 1);
  const text = masked.join('');
  const commandStart = new Array(text.length + 1).fill(0);
  for (let index = 0, from = 0; index <= text.length; index += 1) {
    commandStart[index] = from;
    if ('&|('.includes(text[index])) from = index + 1;
    else if (/^\/[ckCK]\s/.test(text.slice(index, index + 3))) from = index + 3;
  }
  return groupings
    .filter(({ opener }) => (powershell ? ['(', '$(', '@('] : ['$(', '`']).includes(opener))
    // Only cmd's `echo` prints its arguments.
    .filter(grouping => /^\s*["']?\s*@?echo(?:[\s.:]|$)/i.test(
      text.slice(commandStart[grouping.start], grouping.start)))
    .map(grouping => readBody(grouping.body, dialect));
}

// PowerShell host options that take a value before `-Command`.
const POWERSHELL_HOST_VALUE_OPTIONS = /^-(?:executionpolicy|ep|ex|workingdirectory|wd|configurationname|config|settingsfile|inputformat|if|outputformat|of|windowstyle|w|psconsolefile|version|v|custompipename)$/i;

/**
 * The script of a PowerShell host started with an unquoted `-c` / `-Command`
 * body (`pwsh -NoProfile -c Get-Content big.log`): the rest of the stage,
 * which the host joins into one script. Null when the stage starts no
 * PowerShell host, has no `-Command`, or passes the body as one quoted string
 * (read by unwrapExecutor).
 *
 * @param {string} stage
 * @returns {string|null}
 */
function unquotedPowerShellBody(stage) {
  const text = String(stage || '');
  const host = /^\s*(?:\S*[\\/])?(?:pwsh|powershell)(?:\.exe)?(?=\s)/i.exec(text);
  if (!host) return null;
  const word = /\s+(\S+)/y;
  word.lastIndex = host[0].length;
  for (let match = word.exec(text); match; match = word.exec(text)) {
    const option = match[1];
    if (/^-(?:c|com|comm|comma|comman|command)$/i.test(option)) {
      const body = text.slice(word.lastIndex).trim();
      // A body that is one quoted string is read with its own quote rules.
      if (!body || /^(["'])[^]*\1$/.test(body)) return null;
      return body;
    }
    if (!option.startsWith('-')) return null;
    if (POWERSHELL_HOST_VALUE_OPTIONS.test(option)) {
      if (!word.exec(text)) return null;
    }
  }
  return null;
}

/**
 * Split one pipeline into its `|` stages, respecting quotes and escapes. The
 * POSIX `|&` pipe (stdout and stderr) separates stages like `|`.
 *
 * @param {string} pipeline
 * @param {string} [dialect] - 'posix' (default), 'powershell' or 'cmd'; selects the quote and escape rules
 * @returns {string[]}
 */
function splitStages(pipeline, dialect) {
  const literal = literalMask(pipeline, dialect);
  const grouped = groupedCharacters(pipeline, dialect);
  const posix = dialect !== SHELL_DIALECT_POWERSHELL && dialect !== SHELL_DIALECT_CMD;
  const stages = [];
  let current = '';

  for (let index = 0; index < pipeline.length; index += 1) {
    const char = pipeline[index];
    if (char === '|' && !literal[index] && !grouped[index]) {
      stages.push(current);
      current = '';
      if (posix && pipeline[index + 1] === '&') index += 1;
      continue;
    }
    current += char;
  }
  stages.push(current);

  return stages.map(entry => entry.trim()).filter(Boolean);
}

/**
 * Replace every character the shell reads literally (quoted strings, their
 * quotes, escaped characters) or that sits inside a grouping, delimiters
 * included, with `_`, so text patterns only see the shell syntax of the
 * pipeline itself: a `>` inside `(...)` or `$(...)` redirects only that
 * grouping's output.
 *
 * @param {string} text
 * @param {string} [dialect] - 'posix' (default) or 'powershell'; selects the escape character
 * @returns {string}
 */
function maskQuoted(text, dialect) {
  const literal = literalMask(text, dialect);
  const grouped = groupedCharacters(text, dialect);
  return text.split('').map((char, index) => (literal[index] || grouped[index] ? '_' : char)).join('');
}

/**
 * Whether a pipeline sends its stdout to a file rather than back to the model.
 *
 * Output that never reaches context has no blast radius, so this is the single
 * strongest false-positive guard. `2>` is a stderr form and does not count as
 * a stdout redirect on its own; `&>` and `>&` send both streams to the file.
 *
 * PowerShell also writes a pipeline to a file by ending it in Out-File,
 * Set-Content, Add-Content, or Tee-Object.
 *
 * @param {string} pipeline
 * @param {string} [dialect] - 'posix' (default) or 'powershell'
 * @returns {boolean}
 */
function redirectsToFile(pipeline, dialect, depth = 0) {
  // A `>` inside quotes is text, not a redirect: in an executor
  // body (`bash -c "npm test > out; cat big.log"`) it only covers the inner
  // command it belongs to, which the body's own pipelines judge. Quoted text
  // is masked with a non-space stand-in so `> "out file"` still counts.
  const masked = maskQuoted(pipeline, dialect);
  if (dialect === SHELL_DIALECT_POWERSHELL) {
    const stages = splitStages(masked, dialect);
    const last = stages.length > 1 ? stages[stages.length - 1].split(/\s+/)[0].toLowerCase() : '';
    if (POWERSHELL_FILE_SINK_STAGES.has(last)) return true;
  }
  // Stderr redirects are blanked to the same length, so a match's offsets
  // still point at its target in the original text.
  const scanned = masked.replace(/2>\S+/g, match => ' '.repeat(match.length));
  const posix = dialect !== SHELL_DIALECT_POWERSHELL && dialect !== SHELL_DIALECT_CMD;
  // In a POSIX shell the last stdout redirect wins: `cat f > out >/dev/stderr`
  // and `cat f > out >&2` print to the console.
  let last = null;
  for (const match of scanned.matchAll(STDOUT_FILE_REDIRECT)) {
    const start = match.index + match[0].length - match[1].length;
    const target = pipeline.slice(start, start + match[1].length);
    if (!posix) return true;
    last = { at: start, toFile: !redirectsToTerminal(target, depth) };
  }
  if (!last) return false;
  for (const match of scanned.matchAll(STDOUT_TO_STDERR)) {
    if (match.index > last.at) return false;
  }
  return last.toFile;
}

// A POSIX redirect that sends stdout to the console's stderr (`>&2`, `1>&2`).
const STDOUT_TO_STDERR = /(?:^|[^0-9&<>])1?>&2(?!\d)/g;

// A redirect that sends stdout to a file: `>`, `>>`, `>|` and `1>` forms, and
// the POSIX `&>`, `&>>` and `>&` forms that send stdout and stderr together.
// `2>` sends only stderr, and `>&2`, `2>&1`, `>&-` duplicate or close a handle;
// so may `>&$fd` or `>&"$x"` (quoted text is masked as `_`), which therefore
// never count. The target is captured; a POSIX process substitution
// (`> >(cmd)`, masked as `>____`) is captured with its `>`.
const STDOUT_FILE_REDIRECT =
  /(?:^|[^0-9&<>])(?:1?>\||1?>>?|&>>?|1?>&(?=\s*[^\s\d&|<>;$_-]))\s*((?:>(?=_))?[^\s&|<>;]+)/g;

// How many nested process substitutions (`> >(x > >(y))`) a redirect check
// reads; a deeper one is taken to print what it reads.
const MAX_PROCESS_SUBSTITUTION_DEPTH = 4;

/**
 * Whether a POSIX redirect target hands the output back to the model: a
 * terminal device (`/dev/stdout`, `"/dev/stderr"`, `/dev/tty`, fd 1 or 2), or
 * a process substitution `>(cmd)` whose command prints what it reads, judged
 * as if the output were piped into it (`> >(cat)` floods, `> >(head)` or
 * `> >(gzip > f)` does not).
 *
 * @param {string} target - the redirect target as written
 * @param {number} depth - process substitutions already entered
 * @returns {boolean}
 */
function redirectsToTerminal(target, depth) {
  if (target.startsWith('>(')) {
    if (depth >= MAX_PROCESS_SUBSTITUTION_DEPTH) return true;
    const body = target.slice(2, -1);
    if (redirectsToFile(body, SHELL_DIALECT_POSIX, depth + 1)) return false;
    return !isTerminallyBounded(['-', ...splitStages(body)]);
  }
  return isTerminalTarget(target.replace(/^(['"])(.*)\1$/s, '$2'));
}

/**
 * Whether any short-flag cluster (`-rn`, `-li`) carries one of `letters`,
 * independent of the order the letters appear in.
 *
 * @param {string[]} tokens
 * @param {string} letters
 * @returns {boolean}
 */
function hasShortFlag(tokens, letters) {
  return tokens.some(token =>
    /^-[a-zA-Z]+$/.test(token) && [...token.slice(1)].some(letter => letters.includes(letter)));
}

// Final pipeline stages that bound whatever came before them.
const BOUNDING_STAGE_VERBS = new Set(['head', 'tail', 'wc', 'sort', 'uniq', 'jq', 'column']);

/**
 * Whether a pipeline's last stage caps the volume that reaches the model.
 *
 * @param {string[]} stages
 * @param {string} [dialect] - 'posix' (default) or 'powershell'
 * @returns {boolean}
 */
function isTerminallyBounded(stages, dialect) {
  if (stages.length < 2) return false;
  const last = stripCommandPrefix(stages[stages.length - 1], dialect);
  const tokens = last.split(/\s+/).filter(Boolean);
  const verb = tokens[0];

  if (dialect === SHELL_DIALECT_POWERSHELL) {
    const key = String(verb || '').toLowerCase();
    if (Object.prototype.hasOwnProperty.call(POWERSHELL_BOUNDING_STAGES, key)) {
      const bounds = POWERSHELL_BOUNDING_STAGES[key];
      // Select-Object only bounds with -First/-Last/-Index; Measure-Object and
      // Out-Null never pass the content on.
      if (bounds.length === 0) return true;
      if (tokens.slice(1).some(token => isPowerShellParameter(token, bounds))) return true;
    }
  }

  if (BOUNDING_STAGE_VERBS.has(verb)) {
    // `sort` and `uniq` reorder without bounding; they only count when the
    // pipeline ends in something that truly caps the output.
    if (verb === 'sort' || verb === 'uniq') return false;
    return true;
  }
  // `grep -c` and `grep -l` return counts and names, not content.
  if (/^(grep|egrep|rg)$/.test(verb) && hasShortFlag(tokens, 'cl')) return true;
  return false;
}

/**
 * Size each operand of a whole-file dump and flag the ones that flood context.
 *
 * @param {object} args
 * @param {string[]} args.operands
 * @param {string} args.verb
 * @param {string} args.cwd
 * @param {object} args.thresholds
 * @param {object} [args.extra] - fields copied onto every signal
 * @returns {object[]}
 */
function fileDumpSignals({ operands, verb, cwd, thresholds, extra = {} }) {
  const signals = [];
  for (const target of operands) {
    const bytes = fileBytes(resolveAgainst(target, cwd));
    if (bytes === null) continue;
    if (bytes >= thresholds.shellDumpBlockBytes) {
      signals.push({ id: 'shell.file-dump', severity: 'block', bytes, target, verb, ...extra });
    } else if (bytes >= thresholds.shellDumpWarnBytes) {
      signals.push({ id: 'shell.file-dump', severity: 'warn', bytes, target, verb, ...extra });
    }
  }
  return signals;
}

/**
 * Signals for a PowerShell leading stage whose verb is a PowerShell file
 * reader, event-log reader, or directory walker, or null when the verb is
 * none of those and the shared checks (git, docker, grep, find, ...) apply.
 *
 * @param {object} args
 * @param {string[]} args.tokens
 * @param {string} args.cwd
 * @param {object} args.thresholds
 * @returns {object[]|null}
 */
function powerShellSignals({ tokens, cwd, thresholds }) {
  const verb = tokens[0];
  const key = String(verb || '').toLowerCase();
  const args = tokens.slice(1);
  const extra = { dialect: SHELL_DIALECT_POWERSHELL };

  if (POWERSHELL_FILE_DUMP_COMMANDS.has(key)) {
    if (args.some(token => isPowerShellParameter(token, POWERSHELL_READ_BOUND_PARAMETERS))) return [];
    const operands = args
      .filter(token => !/^-[A-Za-z]/.test(token) || /^-[A-Za-z][\w-]*:./.test(token))
      .map(powerShellOperand);
    return fileDumpSignals({ operands, verb, cwd, thresholds, extra });
  }

  if (Object.prototype.hasOwnProperty.call(POWERSHELL_LOG_STREAM_COMMANDS, key)) {
    const bounds = POWERSHELL_LOG_STREAM_COMMANDS[key];
    if (args.some(token => isPowerShellParameter(token, bounds))) return [];
    const suggestion = [...tokens, bounds[0], LOG_SUGGESTED_COUNT].join(' ');
    return [{ id: 'shell.log-stream', severity: 'warn', verb, boundFlag: bounds[0], suggestion, ...extra }];
  }

  if (POWERSHELL_WALK_COMMANDS.has(key)) {
    const recursive = args.some(token => /^-r(?:e(?:c(?:u(?:r(?:s(?:e)?)?)?)?)?)?(?::\$true)?$/i.test(token));
    if (!recursive || args.some(token => isPowerShellParameter(token, ['-Depth']))) return [];
    return [{ id: 'shell.recursive-walk', severity: 'warn', verb, ...extra }];
  }

  return null;
}

// How many nested executor bodies (`bash -c "sh -c '...'"`) are read before
// the innermost body is judged as one command.
const MAX_EXECUTOR_DEPTH = 4;
// How many nested printed groupings (`((((cat big.log))))`) are read. Each
// level rescans its body once, so the bound keeps a hostile nesting linear
// while sitting far above anything a real command nests.
const MAX_GROUPING_DEPTH = 32;
// How many characters of grouping bodies one top-level statement may judge,
// beyond the statement itself, before deeper groupings are left alone: a
// multiple of the statement's length, with a floor that lets any real
// command reach MAX_GROUPING_DEPTH. Each level of a nesting like
// `[Console]::WriteLine([Console]::WriteLine(...))` rereads almost all of the
// text, so the budget, not the depth, keeps a long hostile one linear. Each
// statement gets its own budget, and inside it each sibling statement or
// grouping a max-min fair share (see judgeFairly), so a long nesting never
// leaves a shorter sibling unread.
const GROUPING_BUDGET_FACTOR = 4;
const GROUPING_BUDGET_FLOOR = 256 * 1024;
let groupingBudget = GROUPING_BUDGET_FLOOR;
// Whether the budget, not the depth, left a body of the current statement
// unread: wrapping levels around a pair of siblings each charge the whole
// body to the one item that holds both, so a few wraps around a long body
// can spend it before judgeFairly splits anything. Such a statement gets a
// flat scan instead (unjudgedGroupingSignals).
let groupingBudgetRefused = false;
// Characters charged to grouping budgets since the module loaded; the cost
// tests compare it across inputs instead of timing them.
let groupingCharged = 0;

/**
 * Whether bodies at `groupingDepth` may still be judged, spending their
 * length from the statement's grouping budget.
 *
 * @param {number} groupingDepth
 * @param {string[]} bodies
 * @returns {boolean}
 */
function descendInto(groupingDepth, bodies) {
  if (groupingDepth >= MAX_GROUPING_DEPTH) return false;
  const length = bodies.reduce((total, body) => total + body.length, 0);
  groupingBudget -= length;
  groupingCharged += length;
  if (groupingBudget >= 0) return true;
  groupingBudgetRefused = true;
  return false;
}

// How many distinct operands the flat scan of an unjudged statement sizes.
const MAX_UNJUDGED_OPERANDS = 64;
const UNJUDGED_SEPARATOR = /[\s;|&(){}\[\],'"`]+/;

/**
 * Signals for a statement whose grouping budget ran out before every body
 * was read. Its text is scanned once, flat, for whole-file dump verbs
 * (`cat`, `Get-Content`, ...): each first operand that names a large file is
 * flagged as a dump wherever it sits, and a dump verb with no sized operand
 * still warns that part of the call went unjudged. The scan is linear, and
 * the budget only runs out on a statement far larger than a real command.
 *
 * @param {{pipeline: string, input?: string, substitutions?: string[]}} entry
 * @param {object} args
 * @returns {object[]}
 */
function unjudgedGroupingSignals(entry, { cwd, thresholds, dialect }) {
  const text = [entry.pipeline, entry.input || '', ...(entry.substitutions || [])].join(' ');
  const verbs = dialect === SHELL_DIALECT_POWERSHELL ? POWERSHELL_FILE_DUMP_COMMANDS : WHOLE_FILE_DUMP_COMMANDS;
  const words = text.split(UNJUDGED_SEPARATOR);
  const seen = new Set();
  let verb = null;
  const signals = [];
  for (let index = 0; index < words.length && seen.size < MAX_UNJUDGED_OPERANDS; index++) {
    const word = words[index];
    if (!verbs.has(dialect === SHELL_DIALECT_POWERSHELL ? word.toLowerCase() : word)) continue;
    verb ??= word;
    let operand = index + 1;
    while (operand < words.length && (words[operand] === '' || words[operand].startsWith('-'))) operand++;
    const target = words[operand];
    if (!target || seen.has(target)) continue;
    seen.add(target);
    signals.push(...fileDumpSignals({ operands: [target], verb: word, cwd, thresholds, extra: { dialect } }));
  }
  if (verb && signals.length === 0) signals.push({ id: 'shell.unjudged-grouping', severity: 'warn', verb, dialect });
  return signals;
}

/**
 * The characters one pipeline entry holds: its pipeline, its input and its
 * substitutions.
 *
 * @param {{pipeline: string, input?: string, substitutions?: string[]}} entry
 * @returns {number}
 */
function entryLength(entry) {
  return entry.pipeline.length + (entry.input || '').length +
    (entry.substitutions || []).reduce((total, substitution) => total + substitution.length, 0);
}

/**
 * Judge sibling items (the statements of a grouping body, or the groupings
 * of one command), splitting the grouping budget left between them max-min
 * fairly: an item needs at most MAX_GROUPING_DEPTH times its length (each
 * level rereads at most the item), the smallest needs are met first, and the
 * rest is shared evenly among the larger items. What an item leaves unspent
 * goes to the next one. A long nesting in one sibling then never leaves a
 * shorter one unread (`& { NESTED; & { Get-Content big.log } }`), however
 * long the nesting is, and together the items spend no more than the budget
 * they were given, so the total stays linear in the command.
 *
 * @template T
 * @param {T[]} items
 * @param {(item: T) => number} lengthOf
 * @param {(item: T) => object[]} judge
 * @returns {object[]}
 */
function judgeFairly(items, lengthOf, judge) {
  if (items.length < 2) return items.flatMap(judge);
  const needs = items.map(item => MAX_GROUPING_DEPTH * (lengthOf(item) + 1));
  const shares = new Array(items.length);
  let left = Math.max(groupingBudget, 0);
  const order = needs.map((need, index) => index).sort((a, b) => needs[a] - needs[b]);
  order.forEach((index, rank) => {
    shares[index] = Math.min(needs[index], Math.floor(left / (order.length - rank)));
    left -= shares[index];
  });
  const signals = [];
  for (let index = 0; index < items.length; index++) {
    groupingBudget = shares[index] + left;
    for (const signal of judge(items[index])) signals.push(signal);
    left = Math.max(groupingBudget, 0);
  }
  groupingBudget = left;
  return signals;
}

/**
 * Judge the statements of grouping bodies, each with its fair share of the
 * budget (see judgeFairly).
 *
 * @param {string[]} bodies
 * @param {string} dialect
 * @param {(entry: object) => object[]} judge
 * @returns {object[]}
 */
function judgeBodies(bodies, dialect, judge) {
  return judgeFairly(bodies.flatMap(body => splitPipelineEntries(body, dialect)), entryLength, judge);
}

// Commands that print their arguments, so a grouping passed to them reaches
// the console: `echo "$(cat big.log)"`, `Write-Output (Get-Content big.log)`.
// Any other command consumes its arguments (`git commit -m "$(cat msg)"`,
// `kill $(cat pid)`), so its groupings are left alone.
const POSIX_PRINT_COMMANDS = new Set(['echo', 'printf']);
const POWERSHELL_PRINT_COMMANDS = new Set([
  'write-output', 'write', 'echo', 'write-host', 'out-host', 'out-default', 'out-string'
]);

/**
 * Whether `rest` holds nothing but stderr redirects, handle duplications
 * (`2>&1`, `2>/dev/null`, `*>&1`), input redirects (`< list`, `<<< x`) and
 * stdout redirects to a console sink (`>/dev/stderr`, `1>> /dev/tty`), all of
 * which still let a grouping's output reach the console. A stdout redirect to
 * a file was ruled out before this point.
 *
 * @param {string} rest - the stage text after a grouping
 * @returns {boolean}
 */
function onlyHandleRedirects(rest) {
  const consoleSink = target => /^\/dev\/(?:stderr|stdout|tty|fd\/[12])$/.test(target);
  const words = rest.trim().split(/\s+/).filter(Boolean);
  for (let index = 0; index < words.length; index += 1) {
    if (/^[0-9]?<{1,3}$/.test(words[index]) && index + 1 < words.length) index += 1;
    else if (/^[0-9]?(?:<&[0-9-]|<{1,3}[^<\s]\S*)$/.test(words[index])) continue;
    else if (/^[0-9*]>>?$/.test(words[index]) && index + 1 < words.length && (words[index][0] !== '1' || consoleSink(words[index + 1]))) index += 1;
    else if (/^1?>>?$/.test(words[index]) && index + 1 < words.length && consoleSink(words[index + 1])) index += 1;
    else if (!/^(?:[0-9*]?>&[0-9]|[02-9*]>>?\S+|1?>>?\/dev\/(?:stderr|stdout|tty|fd\/[12]))$/.test(words[index])) return false;
  }
  return true;
}


// A PowerShell statement that starts with a value rather than a command name
// (a grouping, a type literal, a variable, a string, a number or a unary
// operator) is an expression, and PowerShell prints its value. A native
// command whose name starts with a digit (`7z a out.7z ...`) is not a number.
const POWERSHELL_EXPRESSION_START = /^(?:[($@["',!-]|\d[\d.]*(?:e\d+|[kmgtp]b)?(?!\w))/i;

// Operators whose result is a scalar, a boolean or a positive filter, not the
// whole operand: containment, type, logical and bitwise operators, and the
// comparisons that keep only matching elements (`(...) -match 'error'`), the
// way a single-file `grep` is allowed. Negated filters (`-ne`, `-notmatch`,
// `-notlike`) usually keep most of a file and are not listed, nor is `-f`,
// whose operand may be the whole file (`'{0}' -f (Get-Content big.log -Raw)`).
const POWERSHELL_REDUCING_OPERATOR =
  /(?:^|[\s\])'"+*/%,])(?:!|-(?:[ci]?(?:eq|gt|ge|lt|le|like|match|contains|notcontains|in|notin)|is|isnot|and|or|xor|not|band|bor|bxor|bnot|shl|shr)(?![\w-]))/i;

// A cast that turns its operand into a scalar or discards it.
const POWERSHELL_SCALAR_CAST =
  /\[\s*(?:system\.)?(?:void|bool|boolean|u?int(?:16|32|64)?|u?long|u?short|s?byte|double|float|single|decimal|bigint|char|xml|datetime|timespan|guid|version|ipaddress|regex)\s*\]\s*$/i;

// How far before a grouping a cast or method name is looked for, so each
// grouping costs constant time however long the statement is.
const EXPRESSION_LOOKBEHIND = 64;

// Methods whose result still holds the whole value they are called on
// (`(Get-Content big.log -Raw).Trim()`, `.Insert(0, 'x')`, `.ToCharArray()`,
// and the `.ForEach(...)` and `.Where(...)` every collection has); any other
// member access or method (`.Count`, `.Contains(...)`) reduces it.
const POWERSHELL_PRESERVING_METHODS = new Set([
  'tostring', 'trim', 'trimstart', 'trimend', 'toupper', 'tolower', 'toupperinvariant', 'tolowerinvariant',
  'replace', 'split', 'padleft', 'padright', 'normalize', 'insert', 'tochararray', 'foreach'
]);

// Methods that keep most of the value for one argument count only:
// `.Substring(1)` drops a start offset but `.Substring(0, 10)` keeps ten
// characters, `.Remove(0, 1)` drops a span but `.Remove(10)` keeps the first
// ten, and `.Where({ ... })` filters but `.Where({ ... }, 'First')` keeps one.
const POWERSHELL_PRESERVING_ARITY = { substring: 1, remove: 2, where: 1 };

// Methods that also take a script block without parentheses (`.ForEach{ $_ }`).
const POWERSHELL_SCRIPT_BLOCK_METHODS = new Set(['foreach', 'where']);

// Static methods whose arguments reach their result or the console whole
// (`[string]::Join(",", (Get-Content big.log))`, `[Console]::WriteLine(...)`,
// `[Console]::Out.Write(...)`).
const POWERSHELL_PRINTING_STATIC_METHOD =
  /\[\s*(?:system\.)?(string|console)\s*\]\s*::\s*(?:(?:out|error)\.)?(\w+)$/i;
const POWERSHELL_PRINTING_STATIC_METHODS = {
  string: new Set(['join', 'concat', 'format']),
  console: new Set(['writeline', 'write'])
};

// An index range that selects more elements than this (`(...)[0..100000]`)
// is read as passing the value on whole, the way an unbounded read is; a
// shorter literal range is a bound like `Select-Object -First`.
const POWERSHELL_INDEX_RANGE_LIMIT = 1000;

const MEMBER_NAME = /\.([A-Za-z_]\w*)/y;
const CHAIN_END = -1;
const CHAIN_REDUCED = -2;

// How long an index may be for its range bounds to be read as literals; a
// longer index (`[0..((Get-Content x).Count)]`) is not a literal range.
const INDEX_LITERAL_LENGTH = 64;

/**
 * Whether the index between `[` at `start` and `]` at `close` selects a range
 * wide enough to pass a value on whole: a literal range longer than the
 * limit, or a range whose bounds are not literals (`[0..$n]`, `[0..1e6]`,
 * `[(0..100000)]`).
 *
 * @param {string} command
 * @param {number} start
 * @param {number} close
 * @param {boolean} range - whether `..` appears at the index's own depth or in a grouping it holds
 * @returns {boolean}
 */
function indexPassesWhole(command, start, close, range) {
  if (!range) return false;
  if (close - start - 1 > INDEX_LITERAL_LENGTH) return true;
  const bounds = /^\s*(-?\d+)\s*\.\.\s*(-?\d+)\s*$/.exec(command.slice(start + 1, close));
  if (!bounds) return true;
  return Math.abs(Number(bounds[2]) - Number(bounds[1])) + 1 > POWERSHELL_INDEX_RANGE_LIMIT;
}

/**
 * For every `[` with a matching `]`, the index after that `]` when the index
 * passes the value on whole (see indexPassesWhole) or CHAIN_REDUCED, and for
 * every `{` the index of its matching `}`. One pass skips strings (with their
 * backtick escapes), comments and the grouping spans in `spans` (inside a
 * string too), and notes a `..` at each bracket's own depth or inside a
 * grouping it holds, so every bracket costs constant time beyond the grouping
 * bodies, each read once. An unmatched opener has no entry.
 *
 * @param {string} command
 * @param {Map<number, number>} spans - start to end of each outermost grouping
 * @returns {{links: Map<number, number>, braces: Map<number, number>}}
 */
function matchBrackets(command, spans) {
  const links = new Map();
  const braces = new Map();
  const open = []; // { start, range }
  const openBraces = [];
  for (let cursor = 0; cursor < command.length; cursor += 1) {
    const char = command[cursor];
    if (spans.has(cursor)) {
      const end = spans.get(cursor);
      if (char === '{') braces.set(cursor, end);
      if (open.length > 0 && command.slice(cursor, end).includes('..')) open[open.length - 1].range = true;
      cursor = end;
    } else if (char === '`') {
      cursor += 1;
    } else if (char === "'") {
      cursor = command.indexOf("'", cursor + 1);
      if (cursor === -1) break;
    } else if (char === '"') {
      cursor += 1;
      while (cursor < command.length && command[cursor] !== '"') {
        if (spans.has(cursor)) cursor = spans.get(cursor) + 1;
        else cursor += command[cursor] === '`' ? 2 : 1;
      }
    } else if (char === '<' && command[cursor + 1] === '#') {
      cursor = command.indexOf('#>', cursor + 2);
      if (cursor === -1) break;
      cursor += 1;
    } else if (char === '#' && (cursor === 0 || /[\s;&|()]/.test(command[cursor - 1]))) {
      cursor = command.indexOf('\n', cursor);
      if (cursor === -1) break;
    } else if (char === '.' && command[cursor + 1] === '.' && open.length > 0) {
      open[open.length - 1].range = true;
    } else if (char === '[') {
      open.push({ start: cursor, range: false });
    } else if (char === ']' && open.length > 0) {
      const { start, range } = open.pop();
      links.set(start, indexPassesWhole(command, start, cursor, range) ? cursor + 1 : CHAIN_REDUCED);
    } else if (char === '{') {
      openBraces.push(cursor);
    } else if (char === '}' && openBraces.length > 0) {
      braces.set(openBraces.pop(), cursor);
    }
  }
  return { links, braces };
}

/**
 * How many arguments the call list between `open` and `close` holds: the
 * commas outside strings and nested brackets, plus one, or 0 when it is empty.
 *
 * @param {string} command
 * @param {number} open - index of the call's `(`
 * @param {number} close - index of its `)`
 * @returns {number}
 */
function argumentCount(command, open, close) {
  if (command.slice(open + 1, close).trim() === '') return 0;
  let count = 1;
  let depth = 0;
  for (let cursor = open + 1; cursor < close; cursor += 1) {
    const char = command[cursor];
    if (char === '`') cursor += 1;
    else if (char === "'" || char === '"') {
      cursor += 1;
      while (cursor < close && command[cursor] !== char) cursor += char === '"' && command[cursor] === '`' ? 2 : 1;
    } else if ('([{'.includes(char)) depth += 1;
    else if (')]}'.includes(char)) depth -= 1;
    else if (char === ',' && depth === 0) count += 1;
  }
  return count;
}

/**
 * Read one member access, method call or index at `index`.
 *
 * @param {string} command
 * @param {number} index
 * @param {Map<number, number>} calls - start to end of each unquoted `(...)`
 * @param {Map<number, number>} brackets - from matchBrackets
 * @returns {number} the index after the link, CHAIN_END or CHAIN_REDUCED
 */
function accessLink(command, index, calls, brackets) {
  if (command[index] === '.' || (command[index] === '?' && command[index + 1] === '.')) {
    // `?.` reads a member only when the value is not null; it reduces the same.
    if (command[index] === '?') return CHAIN_REDUCED;
    MEMBER_NAME.lastIndex = index;
    const member = MEMBER_NAME.exec(command);
    if (!member) return CHAIN_REDUCED;
    const after = index + member[0].length;
    const name = member[1].toLowerCase();
    if (command[after] === '{' && POWERSHELL_SCRIPT_BLOCK_METHODS.has(name) && brackets.braces.has(after)) {
      return brackets.braces.get(after) + 1;
    }
    if (command[after] !== '(' || !calls.has(after)) return CHAIN_REDUCED;
    const close = calls.get(after);
    const preserves = Object.prototype.hasOwnProperty.call(POWERSHELL_PRESERVING_ARITY, name)
      ? argumentCount(command, after, close) === POWERSHELL_PRESERVING_ARITY[name]
      : POWERSHELL_PRESERVING_METHODS.has(name);
    return preserves ? close + 1 : CHAIN_REDUCED;
  }
  if (command[index] === '[') {
    const next = brackets.links.get(index);
    return next === undefined ? CHAIN_REDUCED : next;
  }
  return CHAIN_END;
}

/**
 * A test of whether the member accesses, method calls and indexes that follow
 * a value reduce it (`.Count`, `[0]`, `.Contains(...)`) rather than pass it on
 * whole (`.Trim()`, `.Replace(...)`, `[0..100000]`). Results are memoized by
 * position, so every chain in a statement is read once in total.
 *
 * @param {string} command
 * @param {object[]} groupings - outermost groupings, from findGroupings
 * @returns {(index: number) => boolean}
 */
function accessReducer(command, groupings) {
  const calls = new Map(groupings
    .filter(grouping => grouping.opener === '(' && !grouping.quoted)
    .map(grouping => [grouping.start, grouping.end]));
  const brackets = matchBrackets(command, new Map(groupings.map(grouping => [grouping.start, grouping.end])));
  const memo = new Map();
  return start => {
    const visited = [];
    let index = start;
    let result;
    for (;;) {
      if (memo.has(index)) { result = memo.get(index); break; }
      visited.push(index);
      const next = accessLink(command, index, calls, brackets);
      if (next === CHAIN_END || next === CHAIN_REDUCED) { result = next === CHAIN_REDUCED; break; }
      index = next;
    }
    for (const position of visited) memo.set(position, result);
    return result;
  };
}

/**
 * The static method a grouping is the argument list of, when that method
 * passes its arguments on whole: 'string' or 'console', or null.
 *
 * @param {string} before - the text before the grouping
 * @returns {string|null}
 */
function printingStaticMethod(before) {
  const call = POWERSHELL_PRINTING_STATIC_METHOD.exec(before);
  if (!call) return null;
  const type = call[1].toLowerCase();
  return POWERSHELL_PRINTING_STATIC_METHODS[type].has(call[2].toLowerCase()) ? type : null;
}

/**
 * The text just before a grouping, where a cast or method name is looked for.
 *
 * @param {string} command
 * @param {object} grouping
 * @returns {string}
 */
function textBefore(command, grouping) {
  return command.slice(Math.max(0, grouping.start - EXPRESSION_LOOKBEHIND), grouping.start);
}

/**
 * The printing static method a grouping is the argument list of, or null.
 *
 * @param {string} command
 * @param {object} grouping
 * @returns {string|null}
 */
function staticCallOf(command, grouping) {
  return grouping.opener === '(' && !grouping.quoted ? printingStaticMethod(textBefore(command, grouping)) : null;
}

/**
 * The groupings a statement writes straight to the console
 * (`[Console]::WriteLine(...)`, `[Console]::Out.Write(...)`). The console is
 * outside PowerShell's output stream, so an assignment, a pipe or a redirect
 * after the statement does not capture them.
 *
 * @param {string} command
 * @param {object[]} groupings - outermost groupings, from findGroupings
 * @returns {object[]}
 */
function consoleWrites(command, groupings) {
  return groupings.filter(grouping => staticCallOf(command, grouping) === 'console');
}

/**
 * The statement's own text, with strings, groupings and comments blanked
 * out, so an `=` or operator inside them is not read as the statement's, and
 * the starts of the quoted groupings whose string is reduced by member access
 * or an index (`"$(Get-Content big.log)".Length`).
 *
 * @param {string} command
 * @param {object[]} groupings - outermost groupings, from findGroupings
 * @param {(index: number) => boolean} reduces - from accessReducer
 * @returns {{ text: string, reduced: Set<number> }}
 */
function powerShellTopLevelText(command, groupings, reduces) {
  const spans = new Map(groupings.map(grouping => [grouping.start, grouping.end]));
  const reduced = new Set();
  let inString = []; // quoted grouping starts in the open double-quoted string
  let text = '';
  let quote = null;
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    if (spans.has(index)) {
      if (quote) inString.push(index);
      index = spans.get(index);
      text += ' ';
    } else if (quote) {
      if (quote === '"' && char === '`') index += 1;
      else if (char === quote) {
        if (reduces(index + 1)) inString.forEach(start => reduced.add(start));
        inString = [];
        quote = null;
        text += char;
      }
    } else if (char === '`') {
      index += 1;
    } else if (char === "'" || char === '"') {
      quote = char;
      text += char;
    } else if (char === '<' && command[index + 1] === '#') {
      const close = command.indexOf('#>', index + 2);
      if (close === -1) break;
      index = close + 1;
      text += ' ';
    } else if (char === '#' && (index === 0 || /[\s;&|()]/.test(command[index - 1]))) {
      const close = command.indexOf('\n', index);
      if (close === -1) break;
      index = close - 1;
    } else {
      text += char;
    }
  }
  return { text, reduced };
}

/**
 * The groupings whose whole value a PowerShell expression statement prints:
 * operands of `-join`, `-split`, `-replace`, `+`, `,` or a cast
 * (`(Get-Content big.log) -join ","`, `[string](Get-Content big.log)`,
 * `"" + (Get-Content big.log)`), groupings passed on by a preserving method or
 * a wide index range (`(Get-Content big.log -Raw).Trim()`,
 * `(Get-Content big.log)[0..100000]`), and the argument lists of static
 * methods that pass their arguments on (`[string]::Join(",", (...))`).
 *
 * Nothing is printed by an assignment (`$x = ...`) or when a reducing operator
 * applies (`(...) -contains 'x'`), except what `[Console]::WriteLine(...)`
 * writes straight to the console. A grouping followed by a reducing member
 * access or index (`(...).Count`, `(...)[0]`), cast to a scalar (`[void](...)`)
 * or used as any other method's argument list (`$s.Contains(...)`) is not
 * printed whole.
 *
 * @param {string} command - a PowerShell stage that starts with a value
 * @param {object[]} groupings - its outermost groupings, from findGroupings
 * @returns {object[]}
 */
function expressionOperands(command, groupings) {
  const reduces = accessReducer(command, groupings);
  const { text, reduced } = powerShellTopLevelText(command, groupings, reduces);
  const before = grouping => textBefore(command, grouping);
  const staticCall = grouping => staticCallOf(command, grouping);
  if (text.includes('=') || POWERSHELL_REDUCING_OPERATOR.test(text)) {
    return consoleWrites(command, groupings);
  }

  return groupings.filter(grouping => {
    if (grouping.quoted) return !reduced.has(grouping.start);
    if (staticCall(grouping) === 'console') return true;
    if (reduces(grouping.end + 1)) return false;
    const lead = before(grouping);
    if (grouping.opener === '(' && /(?:\.|::)\w+$/.test(lead)) return staticCall(grouping) !== null;
    return !POWERSHELL_SCALAR_CAST.test(lead);
  });
}

// Write-Error, Write-Warning and throw reach the console through the error and
// warning streams.
const POWERSHELL_STREAM_PRINT_COMMANDS = new Set(['write-error', 'write-warning', 'throw']);
// Language statements whose `{...}` blocks run in place and print what they
// output: `if ($x) { ... } else { ... }`, `foreach ($f in $files) { ... }`.
// Their `(...)` conditions print nothing.
const POWERSHELL_BLOCK_STATEMENTS = new Set([
  'if', 'elseif', 'else', 'foreach', 'for', 'while', 'do', 'try', 'catch', 'finally', 'switch'
]);
// Commands that run the script blocks among their arguments and pass on what
// the blocks output. `foreach` is ForEach-Object only after a `|`.
const POWERSHELL_BLOCK_RUNNERS = new Set(['invoke-command', 'icm', 'foreach-object', '%']);
const POWERSHELL_PIPED_BLOCK_RUNNERS = new Set(['foreach-object', '%', 'foreach']);

/**
 * The bodies of the groupings whose value a stage prints, or null when the
 * stage prints none and is judged as an ordinary command.
 *
 * A PowerShell stage that is one grouping (`(...)`, `$(...)`, `@(...)`) or one
 * double-quoted string prints its value; a POSIX `(...)` subshell or compound
 * command runs its body with the same output. A print command prints the
 * groupings among its arguments. A PowerShell statement that starts with a
 * value prints the groupings its operators, casts, preserving methods, wide
 * indexes or printing static methods pass on whole (see expressionOperands).
 * A PowerShell script block prints what it outputs when it is the body of a
 * language statement (`if`, `foreach`, `try`, ...) or Invoke-Command or
 * ForEach-Object runs it. A PowerShell grouping followed by a reducing member
 * access or index (`(Get-Content big.log).Count`, `(...)[0]`) prints only that
 * part, and an assignment (`$x = (...)`, `x=$(cat big.log)`) prints nothing.
 *
 * @param {string} command - the stage after its prefix is stripped
 * @param {string} [dialect]
 * @returns {string[]|null}
 */
function printedGroupings(command, dialect) {
  const powershell = dialect === SHELL_DIALECT_POWERSHELL;
  const groupings = findGroupings(command, dialect);
  if (groupings.length === 0) return null;
  const bodies = list => list.map(grouping => readBody(grouping.body, dialect));

  // A POSIX subshell may follow a reserved word or a case pattern:
  // `then (cd x && cat big.log)`, `case $x in a) (cat big.log);; esac`.
  const lead = powershell ? 0 :
    (/^(?:(?:then|do|else|elif|if|while|until|!|\{)(?:\s+|(?=\())|case\s+[^\s;]+\s+in\s+|[^\s()]+\)\s*)*/.exec(command) || [''])[0].length;
  // A compound command runs its script with the same output.
  const compound = !powershell && groupings.find(grouping => grouping.start === 0 &&
    Object.prototype.hasOwnProperty.call(POSIX_COMPOUND_CLOSERS, grouping.opener) &&
    onlyHandleRedirects(command.slice(grouping.end + 1)));
  if (compound) return [compoundScript(compound)];
  const whole = groupings.find(grouping =>
    grouping.start === lead && onlyHandleRedirects(command.slice(grouping.end + 1)));
  if (whole && (powershell ? ['(', '$(', '@('].includes(whole.opener) : whole.opener === '(')) return bodies([whole]);
  if (powershell && /^"[^]*"$/.test(command) && groupings.every(grouping => grouping.quoted)) {
    return bodies(groupings);
  }
  if (powershell && POWERSHELL_EXPRESSION_START.test(command)) {
    const printed = expressionOperands(command, groupings).filter(grouping => grouping.opener !== '{');
    return printed.length > 0 ? bodies(printed) : null;
  }

  // `Write-Output(...)` needs no space, and `/bin/echo`, `command echo` and a
  // module-qualified `Microsoft.PowerShell.Utility\Write-Output` still print.
  const words = /^(?:(?:command|builtin)\s+)?([^\s({]+)/.exec(command);
  if (!words) return null;
  const name = words[1].split(/[\\/]/).pop();
  const key = name.toLowerCase();
  const args = groupings.filter(grouping => grouping.start >= words[0].length);
  if (powershell && (POWERSHELL_BLOCK_STATEMENTS.has(key) || POWERSHELL_BLOCK_RUNNERS.has(key))) {
    const run = args.filter(grouping => grouping.opener === '{');
    return run.length > 0 ? bodies(run) : null;
  }
  const prints = powershell
    ? POWERSHELL_PRINT_COMMANDS.has(key) || POWERSHELL_STREAM_PRINT_COMMANDS.has(key)
    : POSIX_PRINT_COMMANDS.has(name);
  // `printf -v name` assigns instead of printing.
  if (!prints || (!powershell && name === 'printf' && /^-v/.test(command.slice(words[0].length).trim()))) return null;
  const reduces = powershell ? accessReducer(command, groupings) : null;
  const printed = args
    .filter(grouping => powershell ? ['(', '$(', '@('].includes(grouping.opener) : grouping.opener !== '(')
    .filter(grouping => !powershell || grouping.quoted || !reduces(grouping.end + 1));
  return printed.length > 0 ? bodies(printed) : null;
}

/**
 * The script a POSIX compound command runs where its output reaches the
 * console: the whole body of `{ ...; }`, `if` (conditions and branches) and
 * `while`/`until` (condition and loop body), only the loop body of `for` and
 * `select`, whose header is a word list, and the commands of each `case`
 * clause without its pattern.
 *
 * @param {{opener: string, body: string}} grouping
 * @returns {string}
 */
function compoundScript({ opener, body }) {
  if (opener === 'case') return caseScript(body);
  if (opener !== 'for' && opener !== 'select') return body;
  const pipelines = splitPipelines(body);
  const loop = pipelines.findIndex(pipeline => /^do(?:\s|$)/.test(pipeline));
  return loop === -1 ? '' : pipelines.slice(loop).join('\n');
}

/**
 * The commands of a `case` body (`word in pat) cmds;; pat2) cmds;;`), one
 * clause per line, without the word or the patterns. A pattern ends at the
 * first `)` outside quotes that is not part of an optional leading `(`.
 *
 * @param {string} body - the text between `case` and `esac`
 * @returns {string}
 */
function caseScript(body) {
  const header = /^\s*(?:"[^"]*"|'[^']*'|[^\s"'])+\s+in(?=\s)/.exec(body);
  if (!header) return '';
  const literal = literalMask(body);
  const clauses = [];
  let start = header[0].length;
  let inPattern = true;
  for (let index = start; index < body.length; index += 1) {
    if (literal[index]) continue;
    if (inPattern) {
      if (body[index] === '(' && !body.slice(start, index).trim()) continue;
      if (body[index] === ')') {
        inPattern = false;
        start = index + 1;
      }
    } else if (body[index] === ';' && body[index + 1] === ';') {
      clauses.push(body.slice(start, index));
      index += body[index + 2] === '&' ? 2 : 1;
      start = index + 1;
      inPattern = true;
    } else if (body[index] === ';' && body[index + 1] === '&') {
      clauses.push(body.slice(start, index));
      index += 1;
      start = index + 1;
      inPattern = true;
    }
  }
  if (!inPattern) clauses.push(body.slice(start));
  return clauses.map(clause => clause.trim()).filter(Boolean).join('\n');
}

/**
 * A POSIX command with the reserved words that may precede a command inside a
 * compound (`then`, `do`, `else`, `elif`, `!`) taken off its front, so
 * `then cat big.log` is judged as `cat big.log`.
 *
 * @param {string} command
 * @returns {string}
 */
function stripReservedPrefix(command) {
  return String(command || '').replace(/^(?:(?:then|do|else|elif|!)(?:\s+|$))+/, '');
}

/**
 * A grouping body as a script: bash reads `$(< file)` as `$(cat file)`.
 *
 * @param {string} body
 * @param {string} [dialect]
 * @returns {string}
 */
function readBody(body, dialect) {
  if (dialect === SHELL_DIALECT_POWERSHELL) {
    // `($x = Get-Content big.log)` assigns and prints the assigned value.
    const assignment = /^\s*(?:\[[^\]\n]*\]\s*)*\$[\w:{}]+\s*=(?!=)\s*/.exec(body);
    return assignment && !/[;\n]/.test(body) ? body.slice(assignment[0].length) : body;
  }
  const redirect = /^[ \t]*<[ \t]*([^\s<>|&;]+)[ \t]*$/.exec(body);
  return redirect ? `cat ${redirect[1]}` : body;
}

/**
 * Signals for one pipeline: its leading stage, plus the heredoc text it runs
 * as a script (`bash <<X`), judged in that script's dialect.
 *
 * @param {object} args
 * @param {string} args.pipeline
 * @param {string} [args.input] - the heredoc text the pipeline opened
 * @returns {object[]}
 */
function pipelineSignals({ pipeline, input = '', substitutions = [], cwd, thresholds, dialect, depth = 0, groupingDepth = 0, runsOutput = false }) {
  // A `cmd /c` command is staged in cmd.exe quote rules (only `"` quotes, `^`
  // escapes) and its command is judged in the PowerShell rules the body is read in.
  const judgeDialect = dialect === SHELL_DIALECT_CMD ? SHELL_DIALECT_POWERSHELL : dialect;

  // Output that lands in a file, or is capped by a final stage, cannot flood
  // the model's context whatever the leading command or its script is,
  // except what a PowerShell `[Console]::WriteLine(...)` writes past the pipe
  // or redirect.
  const stages = splitStages(pipeline, dialect);
  const toFile = redirectsToFile(pipeline, dialect);
  const bounded = !toFile && isTerminallyBounded(stages, judgeDialect);
  if (toFile || bounded) {
    const writes = consoleWriteSignals({ stages, cwd, thresholds, dialect, depth, groupingDepth });
    // A capped stage still warns about a followed log it never lets end.
    return bounded ? followedLogSignals(stages, judgeDialect).concat(writes) : writes;
  }

  // Where the pipeline's output is run as a command (`$(cat <<X ... )` as a
  // command word), a command that prints its heredoc runs it as a script.
  const scriptDialect = input && depth < MAX_EXECUTOR_DEPTH
    ? heredocScriptDialect(pipeline) ||
      (runsOutput && HEREDOC_ECHO_COMMANDS.has(heredocCommandName(stages[0])) ? SHELL_DIALECT_POSIX : null)
    : null;
  const script = scriptDialect
    ? judgeBodies([input], scriptDialect, inner =>
      pipelineSignals({ ...inner, cwd, thresholds, dialect: scriptDialect, depth: depth + 1, groupingDepth }))
    : [];
  // A command that prints the heredoc it reads (`cat <<X`) prints what the
  // substitutions of its unquoted body (`$(cat big.log)`) produce.
  const printed = !scriptDialect && substitutions.length && depth < MAX_EXECUTOR_DEPTH &&
    HEREDOC_ECHO_COMMANDS.has(heredocCommandName(stages[0]))
    ? judgeBodies(substitutions, SHELL_DIALECT_POSIX, inner =>
      pipelineSignals({ ...inner, cwd, thresholds, dialect: SHELL_DIALECT_POSIX, depth: depth + 1, groupingDepth }))
    : [];
  // A POSIX subshell, compound command or print command in a later stage
  // (`echo x | (cat big.log)`, `ls | while read f; do cat big.log; done`)
  // prints its own output whatever it reads from the pipe.
  const later = dialect === SHELL_DIALECT_POSIX || !dialect
    ? stages.slice(1).flatMap(stage => {
      const command = stripCommandPrefix(stripReservedPrefix(stage), SHELL_DIALECT_POSIX);
      if (!command || !printedGroupings(command, SHELL_DIALECT_POSIX)) return [];
      return leadingStageSignals({ stages: [stage], cwd, thresholds, dialect, judgeDialect, depth, groupingDepth });
    })
    : [];
  // Script blocks that later ForEach-Object stages run print like the first
  // stage, unless an assignment captures the pipeline (`$x = ls | % { ... }`);
  // what they write to the console escapes even that.
  const pipedBodies = dialect === SHELL_DIALECT_POWERSHELL && !POWERSHELL_ASSIGNMENT.test(stages[0])
    ? pipedBlockBodies(stages) : [];
  const piped = dialect !== SHELL_DIALECT_POWERSHELL ? []
    : POWERSHELL_ASSIGNMENT.test(stages[0])
      ? consoleWriteSignals({ stages, cwd, thresholds, dialect, depth, groupingDepth })
      : pipedBodies.length && descendInto(groupingDepth, pipedBodies)
        ? judgeBodies(pipedBodies, dialect, inner =>
          pipelineSignals({ ...inner, cwd, thresholds, dialect, depth, groupingDepth: groupingDepth + 1 }))
        : [];
  return script.concat(printed, leadingStageSignals({ stages, cwd, thresholds, dialect, judgeDialect, depth, groupingDepth }), later, piped);
}

// A PowerShell assignment (`$x = ...`, `[int]$n += ...`) captures what its
// pipeline outputs.
const POWERSHELL_ASSIGNMENT = /^\s*(?:\[[^\]]*\]+\s*)?\$[\w:{}.[\]]+\s*[-+*/%?]?=(?!=)/;

/**
 * The script blocks that ForEach-Object stages after the first run, whose
 * output flows on down the pipeline (`1..3 | ForEach-Object { ... }`).
 *
 * @param {string[]} stages
 * @returns {string[]}
 */
function pipedBlockBodies(stages) {
  const bodies = [];
  for (const stage of stages.slice(1)) {
    const command = stripCommandPrefix(stage, SHELL_DIALECT_POWERSHELL);
    const words = /^([^\s({]+)/.exec(command);
    if (!words || !POWERSHELL_PIPED_BLOCK_RUNNERS.has(words[1].toLowerCase())) continue;
    for (const grouping of findGroupings(command, SHELL_DIALECT_POWERSHELL)) {
      if (grouping.opener === '{' && grouping.start >= words[0].length) bodies.push(grouping.body);
    }
  }
  return bodies;
}

// What a console write prints when it writes the pipeline's current item.
const POWERSHELL_PIPELINE_ITEM = /\$(?:_|psitem)(?![\w])/i;

/**
 * Signals for what a PowerShell pipeline writes straight to the console,
 * which no pipe, redirect or assignment captures:
 * `[Console]::WriteLine((Get-Content big.log)) | Out-Null`, a console write
 * inside a script block the pipeline runs
 * (`& { [Console]::WriteLine(...) } | Out-Null`), and one that writes each
 * item a ForEach-Object block receives, which prints what the stages before
 * it output (`Get-Content big.log | % { [Console]::WriteLine($_) } | Out-Null`).
 *
 * @param {object} args
 * @param {string[]} args.stages
 * @param {string[]} [args.upstream] - the stages whose items a block at the
 *   start of these stages receives
 * @returns {object[]}
 */
function consoleWriteSignals({ stages, cwd, thresholds, dialect, depth, groupingDepth, upstream = [] }) {
  if (dialect !== SHELL_DIALECT_POWERSHELL || groupingDepth >= MAX_GROUPING_DEPTH) return [];
  if (!stages.some(stage => /console\s*\]/i.test(stage))) return [];
  // The items reach a console write once; judging them again for every later
  // block that writes `$_` would reread the pipeline once per stage.
  let itemsJudged = false;
  return stages.flatMap((stage, index) => {
    const command = stripCommandPrefix(stripPowerShellInvocationOperator(stage), dialect);
    if (!command || !/console\s*\]/i.test(command)) return [];
    const before = index > 0 ? stages.slice(0, index) : upstream;
    const words = /^([^\s({]+)/.exec(command);
    const runsItems = index > 0 && words && POWERSHELL_PIPED_BLOCK_RUNNERS.has(words[1].toLowerCase());
    return judgeFairly(findGroupings(command, dialect), grouping => grouping.body.length, grouping => {
      if (grouping.opener === '`' || !descendInto(groupingDepth, [grouping.body])) return [];
      const next = groupingDepth + 1;
      if (staticCallOf(command, grouping) !== 'console') {
        // A console write nested in a grouping or script block escapes too.
        const items = grouping.opener === '{' && runsItems ? before : [];
        return splitPipelines(grouping.body, dialect).flatMap(inner => consoleWriteSignals({
          stages: splitStages(inner, dialect), cwd, thresholds, dialect, depth, groupingDepth: next, upstream: items }));
      }
      const written = judgeBodies([readBody(grouping.body, dialect)], dialect, inner =>
        pipelineSignals({ ...inner, cwd, thresholds, dialect, depth, groupingDepth: next }));
      const items = !itemsJudged && POWERSHELL_PIPELINE_ITEM.test(grouping.body) && before.length > 0
        ? pipelineSignals({ pipeline: before.join(' | '), cwd, thresholds, dialect, depth, groupingDepth: next })
        : [];
      if (items.length || POWERSHELL_PIPELINE_ITEM.test(grouping.body)) itemsJudged = true;
      return written.concat(items);
    });
  });
}

/**
 * A final bounding stage caps a finite stream, but a followed log never ends:
 * `journalctl -f | tail -n 5` waits forever. Only a stage that exits after its
 * count (`head`, `Select-Object -First`) ends the follow.
 *
 * @param {string[]} stages - a terminally bounded pipeline
 * @param {string} [dialect]
 * @returns {object[]}
 */
function followedLogSignals(stages, dialect) {
  const last = stripCommandPrefix(stages[stages.length - 1], dialect).split(/\s+/).filter(Boolean);
  const name = String(last[0] || '').toLowerCase();
  if (name === 'head') return [];
  if ((name === 'select-object' || name === 'select') &&
    last.slice(1).some(token => isPowerShellParameter(token, ['-First']))) return [];
  const leading = stripCommandPrefix(stages[0], dialect);
  const signal = leading ? logStreamSignal(leading.split(/\s+/).filter(Boolean), dialect) : null;
  return signal && signal.follow ? [withCommandPrefix(signal, stages[0].trim(), leading)] : [];
}

/**
 * Put back the wrappers stripped before a command (`sudo journalctl ...`) in
 * front of a log-stream signal's suggestion, so the suggested command runs
 * the way the original did.
 *
 * @param {object|null} signal
 * @param {string} stage - the stage as written
 * @param {string} command - the stage with its prefix stripped
 * @returns {object|null}
 */
function withCommandPrefix(signal, stage, command) {
  if (!signal || !signal.suggestion || !stage.endsWith(command)) return signal;
  const prefix = stage.slice(0, stage.length - command.length);
  return prefix.trim() ? { ...signal, suggestion: `${prefix.trimEnd()} ${signal.suggestion}` } : signal;
}

// Commands that print the heredoc they read on stdin. Any other command
// (`python3 - <<X`, `psql <<X`, `git commit -F - <<X`, `echo <<X`) consumes
// or ignores it, so its substitutions' output does not reach the model.
const HEREDOC_ECHO_COMMANDS = new Set(['cat', 'tac', 'tee', 'nl', 'bat', 'less', 'more']);

/**
 * Signals for the leading stage of one pipeline whose output reaches the model.
 */
function leadingStageSignals({ stages, cwd, thresholds, dialect, judgeDialect, depth, groupingDepth }) {
  // An executor body (`bash -c "..."`) is a script of its own: split it into
  // pipelines and stages in the inner shell's dialect and judge each one, so
  // `bash -c "npm test; cat big.log"` sizes the `cat` and
  // `bash -c "cat big.log | head"` sees the bounding `head`.
  // A leading PowerShell call or dot-source operator runs the command it
  // names, quoted or not, so `& 'Get-Content' big.log` and
  // `. Get-Content big.log` are judged as `Get-Content big.log`.
  // Inside a POSIX compound, `then cat big.log` runs `cat big.log`.
  const posix = dialect !== SHELL_DIALECT_POWERSHELL && dialect !== SHELL_DIALECT_CMD;
  const first = dialect === SHELL_DIALECT_POWERSHELL ? stripPowerShellInvocationOperator(stages[0])
    : posix ? stripReservedPrefix(stages[0]) : stages[0];
  // The call or dot-source operator runs a script block in place: `& { ... }`.
  if (dialect === SHELL_DIALECT_POWERSHELL && /^\s*[&.]\s*\{/.test(stages[0])) {
    const block = findGroupings(first, dialect).find(grouping => grouping.start === 0 && grouping.opener === '{');
    if (block) {
      if (!descendInto(groupingDepth, [block.body])) return [];
      return judgeBodies([block.body], dialect, inner =>
        pipelineSignals({ ...inner, cwd, thresholds, dialect, depth, groupingDepth: groupingDepth + 1 }));
    }
  }
  // A POSIX executor is read word by word, so wrappers before the shell
  // (`env A=1`, `sudo -u x`), option spellings (`-lc`, `-c --`), arguments
  // after the script (`bash -c '...' arg0`), `eval` with several words, and
  // `$'...'` or adjacent-string bodies all reach the script. Its body
  // arrives already unquoted.
  const posixBody = posix && depth < MAX_EXECUTOR_DEPTH ? readPosixExecutorBody(first) : null;
  if (posixBody) {
    const body = normalizeShellCommand(posixBody.body, SHELL_DIALECT_POSIX);
    return judgeBodies([body], SHELL_DIALECT_POSIX, inner =>
      pipelineSignals({ ...inner, cwd, thresholds, dialect: SHELL_DIALECT_POSIX, depth: depth + 1, groupingDepth }));
  }
  // PowerShell joins the words after an unquoted `-c` / `-Command` into one
  // script: `pwsh -c Get-Content big.log` runs `Get-Content big.log`.
  const unquoted = depth < MAX_EXECUTOR_DEPTH ? unquotedPowerShellBody((posix && stripPosixWrappers(first)) || first) : null;
  if (unquoted) {
    const body = normalizeShellCommand(unquoted, SHELL_DIALECT_POWERSHELL);
    return judgeBodies([body], SHELL_DIALECT_POWERSHELL, inner =>
      pipelineSignals({ ...inner, cwd, thresholds, dialect: SHELL_DIALECT_POWERSHELL, depth: depth + 1, groupingDepth }));
  }
  // Wrappers before a PowerShell or cmd executor (`sudo -u x pwsh -c ...`) or
  // a command (`sudo -u x cat f`, `timeout 30 cat f`) are read past the same
  // way; the option-blind prefix strip would leave `-u x cat f` or `30 cat f`.
  const unwrapped = unwrapExecutor((posix && stripPosixWrappers(first)) || first, dialect);
  if (unwrapped.dialect && depth < MAX_EXECUTOR_DEPTH) {
    const body = normalizeShellCommand(String(unwrapped.command || ''), unwrapped.dialect);
    // cmd.exe splits its body on its own separators (`a & b` is two commands).
    const bodyDialect = unwrapped.cmd ? SHELL_DIALECT_CMD : unwrapped.dialect;
    const inner = judgeBodies([body], bodyDialect, entry =>
      pipelineSignals({ ...entry, cwd, thresholds, dialect: bodyDialect, depth: depth + 1, groupingDepth }));
    // cmd.exe expands no substitution, but the shell that starts it already
    // has: PowerShell runs `$(Get-Content big.log)` in
    // `cmd /c "echo $(Get-Content big.log)"` and cmd's echo prints the result.
    const expansions = unwrapped.cmd && dialect !== SHELL_DIALECT_CMD ? cmdEchoExpansions(first, judgeDialect) : [];
    const expanded = expansions.length && descendInto(groupingDepth, expansions)
      ? judgeBodies(expansions, judgeDialect, entry =>
        pipelineSignals({ ...entry, cwd, thresholds, dialect: judgeDialect, depth, groupingDepth: groupingDepth + 1 }))
      : [];
    return expanded.concat(inner);
  }
  const commandDialect = unwrapped.dialect || judgeDialect;
  const command = stripCommandPrefix(unwrapped.command || first, commandDialect);
  if (!command) return [];

  // A POSIX command word that is a substitution (`$(cat <<X ... X\n)`) runs
  // the substitution's output as a command.
  if (commandDialect === SHELL_DIALECT_POSIX && depth < MAX_EXECUTOR_DEPTH && /^(?:\$\(|`)/.test(command)) {
    const substitution = findGroupings(command, SHELL_DIALECT_POSIX).find(grouping => grouping.start === 0);
    if (substitution) {
      return splitPipelineEntries(substitution.body, SHELL_DIALECT_POSIX).flatMap(inner =>
        pipelineSignals({ ...inner, cwd, thresholds, dialect: SHELL_DIALECT_POSIX, depth: depth + 1, groupingDepth, runsOutput: true }));
    }
  }

  // A grouping whose value the stage prints (`(Get-Content big.log)`,
  // `Write-Output (...)`, `echo "$(cat big.log)"`) is a script of its own,
  // judged like an executor body, so a bound inside it still counts.
  // cmd.exe prints an argument's `(...)` or `$(...)` as text; only a whole
  // `( ... )` command block runs.
  const inCmd = dialect === SHELL_DIALECT_CMD && !unwrapped.dialect;
  const cmdBlock = inCmd ? /^\(([^]*)\)\s*$/.exec(command) : null;
  const printed = inCmd ? (cmdBlock ? [cmdBlock[1]] : null) : printedGroupings(command, commandDialect);
  if (printed) {
    if (!descendInto(groupingDepth, printed)) return [];
    return judgeBodies(printed, commandDialect, inner =>
      pipelineSignals({ ...inner, cwd, thresholds, dialect: commandDialect, depth, groupingDepth: groupingDepth + 1 }));
  }

  const tokens = command.split(/\s+/).filter(Boolean);
  if (commandDialect === SHELL_DIALECT_POWERSHELL) {
    const powerShell = powerShellSignals({ tokens, cwd, thresholds });
    if (powerShell) return powerShell;
  }

  const verb = tokens[0];
  const logStream = withCommandPrefix(logStreamSignal(tokens, commandDialect), first, command);

  // Build and package-manager commands are the project's own tooling; their
  // output is the point of running them. Log readers are the exception:
  // `docker logs` and `kubectl logs` pass the tooling allowlist yet stream
  // without bound, which is exactly what this hook exists to catch.
  if (logStream) return [logStream];
  try {
    if (isAllowedCommand(command, commandDialect)) return [];
  } catch { /* fall through to the signal checks */ }

  const signals = [];

  // Whole-file dumps: size the operands and flag the ones that flood context.
  // A POSIX operand is read the way the shell hands it over, so `cat "big.log"`
  // and `cat 'big log'` size the file; a process substitution operand
  // (`cat <(cat big.log)`) is a script whose output the dump prints.
  if (WHOLE_FILE_DUMP_COMMANDS.has(verb)) {
    const words = commandDialect === SHELL_DIALECT_POSIX ? lexPosixWords(command) : null;
    const operands = (words ? words.map(word => word.value).slice(1) : tokens.slice(1).map(unquote))
      .filter(token => !token.startsWith('-'));
    signals.push(...fileDumpSignals({ operands, verb, cwd, thresholds }));
    if (commandDialect === SHELL_DIALECT_POSIX) {
      for (const grouping of findGroupings(command, SHELL_DIALECT_POSIX)) {
        if (grouping.opener !== '(' || command[grouping.start - 1] !== '<') continue;
        if (!descendInto(groupingDepth, [grouping.body])) break;
        signals.push(...splitPipelines(grouping.body, SHELL_DIALECT_POSIX).flatMap(inner =>
          pipelineSignals({ pipeline: inner, cwd, thresholds, dialect: SHELL_DIALECT_POSIX, depth, groupingDepth: groupingDepth + 1 })));
      }
    }
  }

  // Recursive walks with no depth bound. Breadth is not volume, so a walk is
  // never blocked outright — a small repository makes this harmless.
  if (RECURSIVE_WALK_COMMANDS.has(verb) && !hasBoundingFlag(tokens, ['-maxdepth', '-L'])) {
    signals.push({ id: 'shell.recursive-walk', severity: 'warn', verb });
  }

  // Recursive content search with no narrowing flag.
  if (/^(grep|egrep|rg|ag|ack)$/.test(verb)) {
    const recursive = verb !== 'grep' && verb !== 'egrep'
      ? !hasShortFlag(tokens, 'cl')
      : hasShortFlag(tokens, 'rR');
    const narrowed = hasShortFlag(tokens, 'clm') || tokens.some(token =>
      token.startsWith('--include') || token.startsWith('--exclude') ||
      token.startsWith('-m') || token.startsWith('--max-count'));
    if (recursive && !narrowed && !searchesOnlyFiles(tokens, cwd)) {
      signals.push({ id: 'shell.recursive-search', severity: 'warn', verb });
    }
  }

  // History commands that print full diffs when given no bound.
  if (verb === 'git' && ['log', 'diff', 'show'].includes(tokens[1])) {
    const bounded = tokens.some(token =>
      /^-\d+$/.test(token) || token.startsWith('--stat') || token.startsWith('--name-only') ||
      token.startsWith('--oneline') || token.startsWith('-n') || token.startsWith('--max-count'));
    if (!bounded && tokens.length <= 2) {
      signals.push({ id: 'shell.verbose-history', severity: 'warn', verb: `git ${tokens[1]}` });
    }
  }

  return signals;
}

/**
 * Signals for a shell call, evaluated per pipeline so `a && b` is judged on
 * each command rather than on the concatenated string.
 */
function shellSignals({ toolInput, cwd, thresholds, dialect }) {
  const command = toolInput?.command;
  if (typeof command !== 'string' || !command.trim()) return { signals: [], facts: {} };

  const entries = splitPipelineEntries(normalizeShellCommand(command, dialect), dialect);
  const signals = [];
  for (const entry of entries) {
    groupingBudget = Math.max(GROUPING_BUDGET_FLOOR, GROUPING_BUDGET_FACTOR * entryLength(entry));
    groupingBudgetRefused = false;
    signals.push(...pipelineSignals({ ...entry, cwd, thresholds, dialect }));
    if (groupingBudgetRefused) signals.push(...unjudgedGroupingSignals(entry, { cwd, thresholds, dialect }));
  }
  return { signals, facts: { command, pipelines: entries.length } };
}

/**
 * Compute every blast-radius signal for one tool call.
 *
 * @param {object} args
 * @param {string} args.toolName
 * @param {object} args.toolInput
 * @param {string} args.cwd
 * @param {object} args.thresholds
 * @returns {{kind: string, signals: object[], facts: object}}
 */
function computeSignals({ toolName, toolInput, cwd, thresholds }) {
  const kind = classifyOperation(toolName, toolInput);
  if (kind === 'other' || !toolInput || typeof toolInput !== 'object') {
    return { kind, signals: [], facts: {} };
  }

  if (kind === 'read') return { kind, ...readSignals({ toolInput, cwd, thresholds }) };
  if (kind === 'search') return { kind, ...searchSignals({ toolInput, thresholds }) };
  return { kind, ...shellSignals({ toolInput, cwd, thresholds, dialect: shellDialect(toolName) }) };
}

/**
 * Characters charged to grouping budgets so far, for cost tests that must
 * not depend on host speed.
 *
 * @returns {number}
 */
function groupingCharge() {
  return groupingCharged;
}

module.exports = {
  computeSignals,
  groupingCharge,
  classifyOperation,
  fileBytes,
  splitPipelines,
  splitStages,
  redirectsToFile,
  isTerminallyBounded,
  WHOLE_FILE_DUMP_COMMANDS,
  LOG_STREAM_COMMANDS,
  RECURSIVE_WALK_COMMANDS
};
