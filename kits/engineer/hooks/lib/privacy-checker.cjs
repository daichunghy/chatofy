#!/usr/bin/env node
/**
 * privacy-checker.cjs - Privacy pattern matching logic for sensitive file detection
 *
 * Extracted from privacy-block.cjs for reuse in both Claude hooks and OpenCode plugins.
 * Pure logic module - no stdin/stdout, no exit codes.
 *
 * @module privacy-checker
 */

const path = require('path');
const { resolvePrefs } = require('./ak-prefs-client.cjs');
const { commandWordIndex: wrappedCommandIndex } = require('./command-wrappers.cjs');
const {
  createExpansionTracker,
  quotedSubscriptSubstitutions,
  readBacktickBody,
  readHeredocDelimiter,
  skipHeredocBodies,
  substitutionReadingOn,
  startsPosixComment,
  tokenizeShell,
} = require('../scout-block/path-extractor.cjs');
const {
  SHELL_DIALECT_POSIX,
  SHELL_DIALECT_POWERSHELL,
  decodePowerShellEncodedCommand,
  envSplitCommandLines,
  MAX_COLLECTED_COMMAND_CHARS,
  MAX_ENV_SPLIT_DEPTH,
  findPowerShellEncodedCommand,
  isPowerShellHost,
  lexShellWords,
  normalizeShellCommand,
  parseEnvOptions,
  shellDialect,
  shellEscapeChar,
  splitCompoundCommand,
} = require('./scout-checker.cjs');

// ═══════════════════════════════════════════════════════════════════════════
// CONSTANTS
// ═══════════════════════════════════════════════════════════════════════════

const APPROVED_PREFIX = 'APPROVED:';
const DENO_EVAL_OPTIONS_WITH_VALUES = new Set([
  '-c',
  '-L',
  '--cert',
  '--config',
  '--env-file',
  '--ext',
  '--import-map',
  '--location',
  '--log-level',
  '--seed',
  '--v8-flags',
]);

// Safe file patterns - exempt from privacy checks (documentation/template files)
const SAFE_PATTERNS = [
  /\.example$/i,   // .env.example, config.example
  /\.sample$/i,    // .env.sample
  /\.template$/i,  // .env.template
];

// Privacy-sensitive patterns
const PRIVACY_PATTERNS = [
  /^\.env$/,              // .env
  /^\.env\./,             // .env.local, .env.production, etc.
  /\.env$/,               // path/to/.env
  /\/\.env\./,            // path/to/.env.local
  /credentials/i,         // credentials.json, etc.
  /secrets?\.ya?ml$/i,    // secrets.yaml, secret.yml
  /\.pem$/,               // Private keys
  /\.key$/,               // Private keys
  /id_rsa/,               // SSH keys
  /id_ed25519/,           // SSH keys
];

// A command whose paths `.akignore` may skip: one program that only reads
// the files named as its operands, with arguments only, so every path is read
// relative to the hook's working directory. Operators, redirection, grouping,
// substitution and PowerShell's comma lists are refused, because a command
// could then move (`cd ..`), link (`ln -s .. up`), run another program or name
// more files than the check sees. Programs that take globs, directories or
// file lists (`grep -r`, `rg -g`, `diff`) are left out for the same reason,
// and so is any argument with a wildcard or a `..` segment: a filter such as
// `gc ../* -Include .env` reads files the sensitive-path check never sees.
// Anything else keeps the guard's default.
const SIMPLE_READ_COMMAND = /^\s*(?:cat|head|tail|less|more|wc|cut|bat|type|get-content|gc)(?:[ \t](?!(?:.*[\s\\/'":=])?\.\.(?:[\s\\/'"]|$))[^;&|<>()`$\r\n{},*?[\]]*)?$/i;

// Names a dotenv glob is tested against: a glob that matches one of them
// (`.e*`, `.en?`, `.[e]nv`) names those files once the shell expands it.
const DOTENV_GLOB_PROBES = ['.env', '.env.local'];

// PowerShell operators whose right operand is a regex matched against a
// string, never a path the shell opens. `-like` is left out: its wildcard
// operand selects file names the way a path does.
const POWERSHELL_PATTERN_OPERATOR = /^-[ci]?(?:not)?(?:match|replace|split)$|^-pattern$/i;

// ═══════════════════════════════════════════════════════════════════════════
// HELPER FUNCTIONS
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Drop an NTFS alternate data stream suffix from a file name: `.env::$DATA`
 * and `.env:stream` open the stream of `.env` on Windows.
 * @param {string} basename
 * @returns {string}
 */
function stripNtfsStream(basename) {
  const colon = basename.indexOf(':');
  return colon > 0 ? basename.slice(0, colon) : basename;
}

/**
 * Whether a file name is a Windows 8.3 short name of a dotenv file. Windows
 * drops the leading dot, so `.env` is `ENV~1` and `.env.local` is `ENVLOC~1`.
 * @param {string} basename
 * @returns {boolean}
 */
function isDotenvShortName(basename) {
  return /^env[^~./]{0,3}~\d+(?:\.[^./]{0,3})?$/i.test(basename);
}

/**
 * Whether a dot-leading glob file name can match a dotenv file.
 * @param {string} basename
 * @returns {boolean}
 */
function isDotenvGlob(basename) {
  if (!basename.startsWith('.') || !/[*?[]/.test(basename)) return false;
  const tokens = globTokens(basename.toLowerCase());
  return DOTENV_GLOB_PROBES.some(name => globTokensMatch(tokens, name));
}

/**
 * Split a glob into literal characters, `?`, `*` and bracket classes. An
 * unterminated `[` is a literal, as the shell treats it.
 * @param {string} glob
 * @returns {Array<{kind: string, char?: string, test?: (c: string) => boolean}>}
 */
function globTokens(glob) {
  const tokens = [];
  for (let index = 0; index < glob.length; index++) {
    const char = glob[index];
    const close = char === '[' ? glob.indexOf(']', index + 2) : -1;
    if (char === '*') {
      if (tokens.at(-1)?.kind !== 'star') tokens.push({ kind: 'star' });
    } else if (char === '?') {
      tokens.push({ kind: 'any' });
    } else if (close > 0) {
      let body = glob.slice(index + 1, close);
      const negated = body[0] === '!' || body[0] === '^';
      if (negated) body = body.slice(1);
      tokens.push({ kind: 'class', test: c => classIncludes(body, c) !== negated });
      index = close;
    } else {
      tokens.push({ kind: 'char', char });
    }
  }
  return tokens;
}

function classIncludes(body, char) {
  for (let index = 0; index < body.length; index++) {
    if (body[index + 1] === '-' && index + 2 < body.length) {
      if (char >= body[index] && char <= body[index + 2]) return true;
      index += 2;
    } else if (body[index] === char) {
      return true;
    }
  }
  return false;
}

/**
 * Match glob tokens against a name in linear passes: a failed match resumes
 * after the last star instead of retrying every split, so no pattern can
 * make the check slow.
 * @param {ReturnType<typeof globTokens>} tokens
 * @param {string} name
 * @returns {boolean}
 */
function globTokensMatch(tokens, name) {
  let t = 0;
  let n = 0;
  let starToken = -1;
  let starName = 0;
  while (n < name.length) {
    const token = tokens[t];
    if (token?.kind === 'star') {
      starToken = t++;
      starName = n;
    } else if (token && (token.kind === 'any' || (token.kind === 'char' ? token.char === name[n] : token.test(name[n])))) {
      t++;
      n++;
    } else if (starToken >= 0) {
      t = starToken + 1;
      n = ++starName;
    } else {
      return false;
    }
  }
  while (tokens[t]?.kind === 'star') t++;
  return t === tokens.length;
}

/**
 * Whether a command word names a dotenv file by an alias that does not spell
 * `.env`: a dot-leading glob or a Windows short name.
 * @param {string} value
 * @returns {boolean}
 */
function isDotenvAlias(value, options = {}) {
  const rawBasename = path.basename(String(value).replace(/\\/g, '/'));
  return [rawBasename, stripNtfsStream(rawBasename)].some(basename =>
    (options.glob !== false && isDotenvGlob(basename)) || (options.shortName !== false && isDotenvShortName(basename)));
}

/**
 * Check if path is a safe file (example/sample/template)
 * @param {string} testPath - Path to check
 * @returns {boolean} true if file matches safe patterns
 */
function isSafeFile(testPath) {
  if (!testPath) return false;
  const basename = path.basename(testPath);
  return SAFE_PATTERNS.some(p => p.test(basename));
}

/**
 * Check if path has APPROVED: prefix
 * @param {string} testPath - Path to check
 * @returns {boolean} true if path starts with APPROVED:
 */
function hasApprovalPrefix(testPath) {
  return typeof testPath === 'string' && testPath.startsWith(APPROVED_PREFIX);
}

/**
 * Strip APPROVED: prefix from path
 * @param {string} testPath - Path to process
 * @returns {string} Path without APPROVED: prefix
 */
function stripApprovalPrefix(testPath) {
  if (hasApprovalPrefix(testPath)) {
    return testPath.slice(APPROVED_PREFIX.length);
  }
  return testPath;
}

/**
 * Check if stripped path is suspicious (path traversal or absolute)
 * @param {string} strippedPath - Path after stripping APPROVED: prefix
 * @returns {boolean} true if path looks suspicious
 */
function isSuspiciousPath(strippedPath) {
  return strippedPath.includes('..') || path.isAbsolute(strippedPath);
}

/**
 * Check if path matches privacy patterns
 * @param {string} testPath - Path to check
 * @param {Object} [options]
 * @param {boolean} [options.ignoreCase] - Match in any letter case, as a
 *   Windows filesystem resolves names (`.ENV` opens `.env`)
 * @returns {boolean} true if path matches privacy-sensitive patterns
 */
function isPrivacySensitive(testPath, options = {}) {
  if (!testPath) return false;

  // Strip prefix for pattern matching
  const cleanPath = stripApprovalPrefix(testPath);
  let normalized = cleanPath.replace(/\\/g, '/');
  if (options.ignoreCase) normalized = normalized.toLowerCase();

  // Decode URI components to catch obfuscated paths (%2e = '.')
  try {
    normalized = decodeURIComponent(normalized);
  } catch (e) {
    // Invalid encoding, use as-is
  }

  // Windows opens a file through its alternate data stream spelling too
  // (`.env::$DATA`), while `HEAD:.env` and `host:.env` name the file after
  // the colon, so both spellings are checked.
  const rawBasename = path.basename(normalized);
  const spellings = [normalized];
  const streamBasename = stripNtfsStream(rawBasename);
  if (streamBasename !== rawBasename) {
    spellings.push(normalized.slice(0, normalized.length - rawBasename.length) + streamBasename);
    spellings.push(rawBasename.slice(rawBasename.lastIndexOf(':') + 1));
  }
  return spellings.some(spelling => matchesPrivacyPatterns(spelling, options));
}

function matchesPrivacyPatterns(normalized, options) {
  const basename = path.basename(normalized);
  // Check safe patterns first - exempt example/sample/template files
  if (isSafeFile(normalized)) {
    return false;
  }

  if (isDotenvAlias(basename, { glob: options.glob === true, shortName: options.shortName !== false })) return true;

  for (const pattern of PRIVACY_PATTERNS) {
    if (pattern.test(basename) || pattern.test(normalized)) {
      return true;
    }
  }
  return false;
}

// Interpreters that run code given to a short option, as the next word
// (`python3 -c CODE`) or attached (`python3 -cCODE`, `ruby -e'CODE'`), alone
// or ending a cluster of flags (`python3 -Ic CODE`, `perl -ne CODE`). Each
// entry names the code letters, the letters that take a value (the rest of
// the word, or the next word when none is left), and the letters that end
// the options (`python3 -m mod`). Any other letter is read as a flag, so an
// unknown letter cannot hide a code letter after it. `py` is the Windows
// Python launcher (`py -3.12 -c CODE`).
const SCRIPT_EVALUATORS = [
  { name: /^(?:(?:python|pypy)[\d.]*|py)$/, code: 'c', value: 'WX', end: 'm' },
  { name: /^ruby[\d.]*$/, code: 'e', value: 'rICEF', end: '' },
  { name: /^perl[\d.]*$/, code: 'eE', value: 'IMm', end: '' },
];
// Project and tool runners that run a command named by a later word, after
// their own options and option values, before or after a subcommand (`uv
// --directory x run python -c CODE`, `uvx python -c CODE`, `uv tool run`,
// `pipx run --spec x python`, `conda run -n base python`).
const PROJECT_RUNNERS = new Set(['uv', 'uvx', 'poetry', 'pipenv', 'pdm', 'hatch', 'rye', 'pipx', 'conda', 'mamba', 'micromamba']);
// A runner's later words are each tried as the evaluator; past this many
// evaluator names the command is uninspectable rather than read in
// quadratic time.
const MAX_RUNNER_EVALUATORS = 8;
const TOO_MANY_RUNNER_EVALUATORS = Symbol('too many runner evaluators');
// node options whose value is the next word, not a script operand.
const NODE_OPTIONS_WITH_VALUES = new Set([
  '-r', '--require', '--import', '--loader', '--experimental-loader', '-C', '--conditions', '--input-type', '--env-file',
]);

function commandBasename(word) {
  return path.basename((word || '').replace(/\\/g, '/')).replace(/\.exe$/i, '');
}

function isEvaluatorName(name) {
  return name === 'node' || name === 'bun' || name === 'deno' || SCRIPT_EVALUATORS.some(script => script.name.test(name));
}

/**
 * The code a python, ruby or perl command line runs from its options, or
 * null when it runs a script file or module instead. A long option may take
 * the next word as its value (`--check-hash-based-pycs never`), so a word
 * after one that is not itself an option is skipped rather than ending the
 * scan; the first operand after that (a script file) ends the options. With
 * no operand, or `-`, the program is read from stdin (`{stdin: true}`).
 * @param {Array<{value: string}>} words
 * @param {number} executableIndex
 * @param {{code: string, value: string, end: string}} script
 * @returns {{index: number, value: string}|{stdin: true}|null}
 */
function scriptEvaluatorSource(words, executableIndex, script) {
  for (let index = executableIndex + 1; index < words.length; index++) {
    const flag = words[index].value;
    if (flag === '-') return { stdin: true };
    if (flag === '--') return !words[index + 1] || words[index + 1].value === '-' ? { stdin: true } : null;
    if (!flag.startsWith('-')) return null;
    if (flag.startsWith('--')) {
      if (!flag.includes('=') && words[index + 1] && !words[index + 1].value.startsWith('-')) index++;
      continue;
    }
    for (let letter = 1; letter < flag.length; letter++) {
      const rest = flag.slice(letter + 1);
      if (script.code.includes(flag[letter])) {
        if (rest) return { index, value: rest };
        return words[index + 1] ? { index: index + 1, value: words[index + 1].value } : null;
      }
      if (script.end.includes(flag[letter])) return null;
      if (script.value.includes(flag[letter])) {
        if (!rest) index++;
        break;
      }
    }
  }
  return { stdin: true };
}

/**
 * Resolve only the exact source argument owned by a node/bun/deno, python,
 * ruby or perl evaluator. `{stdin: true}` means the evaluator reads its
 * program from stdin (`python3 -`, a bare `node`), so what earlier pipeline
 * segments print is its code.
 * @param {Array<{value: string}>} words - Lexed command words
 * @returns {{index: number, value: string}|{stdin: true}|null|symbol}
 *   TOO_MANY_RUNNER_EVALUATORS when a runner names too many evaluators to read
 */
function findEvaluatorSource(words) {
  // The evaluator is the command after assignments and the same command
  // wrappers the shell-executor lookup steps over (`sudo`, `nohup`,
  // `timeout 5`, `env -i env`), with their options. An env -S string is
  // scanned as a segment of its own (splitPrivacyCommandSegments), so here
  // it is opaque.
  let splitString = null;
  let executableIndex = wrappedCommandIndex(words.map(word => word.value), (envWords, index) => {
    const parsed = parseEnvOptions(envWords, index);
    if (parsed.splitString) splitString = parsed.splitString;
    return parsed;
  });
  if (splitString) return { index: splitString.index, value: '`' };

  const executable = commandBasename(words[executableIndex]?.value);
  if (!PROJECT_RUNNERS.has(executable)) return evaluatorSourceAt(words, executableIndex, executable);
  // The runner's own options and their values come first, and an option
  // value may itself name an evaluator (`uv run --with python node -e
  // CODE`), so each later word that names one is tried until one runs code.
  let tried = 0;
  let stdin = null;
  for (let index = executableIndex + 1; index < words.length; index++) {
    const name = commandBasename(words[index].value);
    if (!isEvaluatorName(name)) continue;
    if (++tried > MAX_RUNNER_EVALUATORS) return TOO_MANY_RUNNER_EVALUATORS;
    const source = evaluatorSourceAt(words, index, name);
    if (source?.stdin) stdin = source;
    else if (source) return source;
  }
  return stdin;
}

/**
 * The source of the evaluator named `executable` at `executableIndex`.
 * @param {Array<{value: string}>} words
 * @param {number} executableIndex
 * @param {string} executable - Its basename
 * @returns {{index: number, value: string}|{stdin: true}|null}
 */
function evaluatorSourceAt(words, executableIndex, executable) {
  const source = evaluatorOwnSource(words, executableIndex, executable);
  // `node --version` and `python3 -h` print and exit without reading stdin
  // (python's `-v` is verbose and still reads it).
  const exits = executable === 'node' || /^perl/.test(executable) ? /^(?:--version|--help|-[hvV])$/ : /^(?:--version|--help|-[hV])$/;
  if (source?.stdin && words.slice(executableIndex + 1).some(word => exits.test(word.value))) return null;
  return source;
}

function evaluatorOwnSource(words, executableIndex, executable) {
  const script = SCRIPT_EVALUATORS.find(({ name }) => name.test(executable));
  if (script) return scriptEvaluatorSource(words, executableIndex, script);
  if (executable !== 'node' && executable !== 'bun' && executable !== 'deno') return null;
  if (executable === 'deno' && words[executableIndex + 1]?.value === 'eval') {
    let sourceIndex = executableIndex + 2;
    while (words[sourceIndex]?.value.startsWith('-')) {
      const option = words[sourceIndex].value;
      if (option === '--') {
        sourceIndex++;
        break;
      }
      sourceIndex += DENO_EVAL_OPTIONS_WITH_VALUES.has(option) ? 2 : 1;
    }
    return words[sourceIndex] ? { index: sourceIndex, value: words[sourceIndex].value } : null;
  }

  // node with no script operand, or `-`, runs its program from stdin.
  let scriptOperand = false;
  for (let index = executableIndex + 1; index < words.length; index++) {
    const flag = words[index].value;
    const inline = flag.match(/^--(?:eval|print)=(.*)$/s);
    if (inline) return { index, value: inline[1] };
    // `-e CODE`, `-pe CODE`, and the code attached: `-eCODE`.
    if (/^(?:-[ep]+|--(?:eval|print))$/.test(flag)) {
      return words[index + 1] ? { index: index + 1, value: words[index + 1].value } : null;
    }
    const attached = flag.match(/^-[ep](.+)$/s);
    if (attached) return { index, value: attached[1] };
    if (NODE_OPTIONS_WITH_VALUES.has(flag)) index++;
    else if (flag !== '-' && !flag.startsWith('-')) scriptOperand = true;
  }
  return executable === 'node' && !scriptOperand ? { stdin: true } : null;
}

function isRuntimeEnvironmentReference(value) {
  return /^\$?(?:(?:(?:globalThis|global)\.)?process(?:\.|\?\.)env|(?:Deno|Bun)(?:\.|\?\.)env|import\.meta(?:\.|\?\.)env)(?:(?:\.|\?\.)[A-Za-z_$][\w$]*)*$/.test(value);
}

/**
 * Common evaluator quoting is inspected, but legacy backticks are deliberately
 * opaque: partially parsing them alternates between false blocks and missed
 * nested shell reads.
 */
function extractEvaluatorTokens(source) {
  if (source.includes('`')) return [];
  return (source.match(/[^\s"'`|;&<>(){}\[\],]+/g) || [])
    .filter(value => !isRuntimeEnvironmentReference(value));
}
/**
 * Extract balanced command-substitution bodies while respecting shell quotes.
 * PowerShell's `$(...)` subexpression has the same shape.
 * Each `$(` that never closes scans to the end of the command, so a long run
 * of them costs quadratic time; once `scan.scanned` passes
 * MAX_SUBSTITUTION_SCAN_CHARS this returns null and the caller fails closed.
 * @param {string} command - Whole command string
 * @param {string} [dialect] - 'posix' (default) or 'powershell'
 * @param {{scanned: number}} [scan] - Characters scanned so far, shared by
 *   every call for one tool input
 * @returns {string[]|null}
 */
function extractCommandSubstitutions(command, dialect, scan = { scanned: 0 }) {
  const escape = shellEscapeChar(dialect);
  const substitutions = [];
  let quote = null;

  for (let index = 0; index < command.length - 1; index++) {
    const char = command[index];
    if (char === escape && quote !== "'" && index + 1 < command.length) {
      index++;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = quote === char ? null : (quote || char);
      continue;
    }
    if (char !== '$' || command[index + 1] !== '(' || quote === "'") continue;

    const start = index + 2;
    let depth = 1;
    let innerQuote = null;
    for (let cursor = start; cursor < command.length; cursor++) {
      if (++scan.scanned > MAX_SUBSTITUTION_SCAN_CHARS) return null;
      const inner = command[cursor];
      if (inner === escape && innerQuote !== "'" && cursor + 1 < command.length) {
        cursor++;
        continue;
      }
      if (inner === '"' || inner === "'") {
        innerQuote = innerQuote === inner ? null : (innerQuote || inner);
        continue;
      }
      if (innerQuote) continue;
      if (inner === '(') depth++;
      if (inner === ')' && --depth === 0) {
        substitutions.push(command.slice(start, cursor));
        index = cursor;
        break;
      }
    }
  }
  return substitutions;
}

/**
 * Split a command into the command lines it runs. A command line already read
 * is read once: nested env -S strings repeat the same lines, and reading each
 * again grows exponentially. Past the nesting or size cap a reason is added to
 * `result.uninspectable`, so the command fails closed.
 * @param {string} command - Whole command string
 * @param {string} [dialect] - 'posix' (default) or 'powershell'
 * @param {{uninspectable: string[]}} result - Collector for uninspectable reasons
 * @param {number} [depth] - Nesting depth of `command`
 * @param {string[]} [segments] - Appended to and returned
 * @param {{chars: number, seen: Set<string>, scan: {scanned: number}}} [budget] -
 *   Characters and command lines read so far; `scan` counts the characters the
 *   command-substitution scan reads and is shared by every executor argument
 * @param {{substitution?: boolean, text?: boolean}} [context] - Where the
 *   output of `command` goes: `substitution` when it is the body of a command
 *   substitution, and `text` when that substitution is a message argument
 *   (see isMessageValueWord) rather than a word the outer command may open
 * @returns {string[]}
 */
function splitPrivacyCommandSegments(command, dialect, result, depth = 0, segments = [], budget = { chars: 0, seen: new Set(), scan: { scanned: 0 } }, context = TOP_LEVEL_CONTEXT) {
  const key = `${dialect}\0${context.substitution ? (context.text ? 't' : 's') : ''}\0${command}`;
  if (budget.seen.has(key)) return segments;
  budget.seen.add(key);
  if (depth > MAX_ENV_SPLIT_DEPTH) {
    result.uninspectable.push('the command nests env -S strings or command substitutions too deeply to inspect');
    return segments;
  }
  budget.chars += command.length;
  if (budget.chars > MAX_COLLECTED_COMMAND_CHARS) {
    result.uninspectable.push('the command expands into too many env -S command lines to inspect');
    return segments;
  }
  // Without a heredoc or a command substitution there is nothing to separate,
  // and the legacy reading is the same.
  if (dialect === SHELL_DIALECT_POWERSHELL || !/<<|\$\(|`/.test(command)) {
    if (dialect !== SHELL_DIALECT_POWERSHELL) noteCommandRedefinition(command, result);
    return splitLegacySegments(command, dialect, result, depth, segments, budget);
  }
  return splitPosixSegments(command, result, depth, segments, budget, context);
}

// Where a command's output goes: printed or written (top level), into a
// command substitution whose text the outer command may use as a path, or
// into a substitution that is a message argument.
const TOP_LEVEL_CONTEXT = Object.freeze({ substitution: false, text: false });
const SUBSTITUTION_CONTEXT = Object.freeze({ substitution: true, text: false });
const TEXT_SUBSTITUTION_CONTEXT = Object.freeze({ substitution: true, text: true });

// A command substitution is replaced in the separated text by a parameter
// expansion that names it, so its text (quotes, heredocs, newlines) cannot
// change how the outer command line splits; its body is read on its own.
const SUBSTITUTION_PLACEHOLDER = /\$__agentkit_substitution_(\d+)__/g;
// Shell operators, longest first, as the scout tokenizer reads them.
const SHELL_OPERATOR = /<<<|<<-|<<|&>>|&>|>>|>&|>\||<&|&&|\|\||\|&|;;|[&|;()<>]/y;
const SHELL_OPERATOR_CHARS = '&|;()<>';
// Characters a POSIX backslash escapes outside quotes (as tokenizeShell).
const POSIX_ESCAPABLE = ` \t'"\\$\`${SHELL_OPERATOR_CHARS}`;
// Operators that end a pipeline: the commands after them do not read the
// heredoc's output.
const PIPELINE_ENDS = new Set([';', '&', '&&', '||', ';;']);
// Operators after which a new simple command starts.
const COMMAND_STARTS = new Set([';', '&', '&&', '||', ';;', '|', '|&', '(', ')']);
// Command words that open or close a compound command. A heredoc inside one
// may feed a pipeline that starts or ends on another line (`{ cat <<E; } | sh`),
// so a command that has any keeps reading heredoc bodies as scripts.
const COMPOUND_COMMAND_WORDS = new Set([
  '{', '}', '!', 'if', 'then', 'else', 'elif', 'fi', 'for', 'select', 'while', 'until', 'do', 'done',
  'case', 'esac', 'function', 'coproc', 'time',
]);

/**
 * Read a `$( ... )` body starting just after the `(`, the way the scout
 * extractor's readParenBody reads it (that reader is not exported, and only it
 * gives the end index needed here): nested parentheses, quotes, backticks,
 * heredocs and `#` comments are followed. Every substitution read this way is
 * compared with the scout tokenizer's own substitutions (see
 * separatePosixCommand), so a difference from the reference reader makes the
 * caller fall back instead of trusting this one.
 * @param {string} source
 * @param {number} start
 * @returns {{inner: string, end: number, closed: boolean}} end is the index
 *   after `)`, or the source length when no `)` closes the body
 */
function readSubstitutionBody(source, start) {
  const aware = substitutionReadingOn();
  let depth = 1;
  let pendingHeredocs = [];
  const splits = [];
  let expansion = createExpansionTracker();
  const levels = [];
  let escaped = -1;
  const inner = end => {
    let text = '';
    let from = start;
    for (const split of splits) {
      if (split >= end) break;
      text += source.slice(from, split) + '\n';
      from = split;
    }
    return text + source.slice(from, end);
  };
  for (let i = start; i < source.length; i++) {
    const char = source[i];
    if (char === '\\') {
      escaped = ++i;
      continue;
    }
    if (char === '\n' && pendingHeredocs.length) {
      const bodyEnd = skipHeredocBodies(source, i + 1, pendingHeredocs, undefined, { substitution: aware });
      if (source[bodyEnd - 1] !== '\n' && bodyEnd < source.length) splits.push(bodyEnd);
      i = bodyEnd - 1;
      pendingHeredocs = [];
      continue;
    }
    expansion.step(source, i);
    if (char === '`') {
      const body = readBacktickBody(source, i + 1);
      if (body.closed) i = body.end - 1;
    } else if (expansion.depth === 0 && escaped !== i - 1 && startsPosixComment(source, i)) {
      const newline = source.indexOf('\n', i);
      i = (newline === -1 ? source.length : newline) - 1;
    } else if (expansion.depth === 0 && char === '<' && source[i + 1] === '<' && source[i + 2] !== '<') {
      const dash = source[i + 2] === '-';
      const heredoc = readHeredocDelimiter(source, i + (dash ? 3 : 2), dash);
      if (heredoc.word) pendingHeredocs.push(heredoc);
      i = heredoc.end - 1;
    } else if (char === "'") {
      const close = source.indexOf("'", i + 1);
      if (close !== -1) i = close;
    } else if (char === '"') {
      i++;
      while (i < source.length && source[i] !== '"') {
        if (source[i] === '`') {
          const body = readBacktickBody(source, i + 1);
          if (body.closed) i = body.end - 1;
        } else if (source[i] === '\\') {
          i++;
        }
        i++;
      }
    } else if (aware && char === '$' && source[i + 1] === '(' && source[i + 2] !== '(') {
      depth++;
      levels.push(expansion);
      expansion = createExpansionTracker();
      i++;
    } else if ((!aware || expansion.dollarDepth === 0) && char === '(') {
      depth++;
      levels.push(null);
    } else if ((!aware || expansion.dollarDepth === 0) && char === ')') {
      if (--depth === 0) return { inner: inner(i), end: i + 1, closed: true };
      expansion = levels.pop() || expansion;
    }
  }
  return { inner: inner(source.length), end: source.length, closed: false };
}

/**
 * Separate a POSIX command into the text of its command lines, the bodies of
 * its command substitutions and the bodies of its heredocs, the way the scout
 * tokenizer reads them: quotes, escapes, comments, arithmetic and parameter
 * expansions are followed, `$(...)` and backticks are read with the
 * extractor's readers, and a heredoc body ends at its exact delimiter line.
 *
 * In `text` each substitution is a placeholder parameter (see
 * SUBSTITUTION_PLACEHOLDER), each heredoc operator and delimiter word is a
 * plain `<`, and heredoc bodies are removed. Whether the bodies were found
 * where the scout tokenizer finds them is checked by tokenizing the command
 * with the bodies removed: the words and operators must be the same as the
 * whole command's. When they are not, null is returned and the caller reads
 * the command the old way.
 * @param {string} command - A command normalized with heredoc-aware joining
 * @param {{scanned: number}} scan - Substitution scan budget
 * @returns {{text: string, substitutions: string[][], heredocs: Array<Object>, grouping: boolean}|{tooDeep: true}|{overBudget: true}|null}
 */
function separatePosixCommand(command, scan) {
  // Both texts are built from runs of the command copied as written, with a
  // replacement between runs; `plain` keeps the substitutions as written, for
  // the tokenizer check.
  const textParts = [];
  const plainParts = [];
  let textLength = 0;
  let runStart = 0;
  let i = 0;
  const textOffset = () => textLength + (i - runStart);
  const flush = () => {
    if (i > runStart) {
      const chunk = command.slice(runStart, i);
      textParts.push(chunk);
      plainParts.push(chunk);
      textLength += chunk.length;
    }
  };
  const replace = (end, textChunk, plainChunk) => {
    flush();
    textParts.push(textChunk);
    plainParts.push(plainChunk);
    textLength += textChunk.length;
    i = end;
    runStart = end;
  };
  const substitutions = [];
  const heredocs = [];
  let pending = [];
  let arithmeticDepth = 0;
  const expansion = createExpansionTracker();
  let inComment = false;
  let inWord = false;
  let commandStart = 0;
  // A subshell or group: its pipeline can continue past a `)`.
  let grouping = false;
  // Every substitution in the order the scout tokenizer collects it.
  const order = [];
  const substitute = (end, readings) => {
    replace(end, `$__agentkit_substitution_${substitutions.length}__`, command.slice(i, end));
    substitutions.push(readings);
    for (const reading of readings) order.push(reading);
  };
  // A `$(` that never closes is a syntax error to bash; such a command is
  // read the old way (see splitPosixSegments).
  let unclosed = false;
  const readDollarParen = (at) => {
    const body = readSubstitutionBody(command, at + 2);
    if (!body.closed) unclosed = true;
    return body;
  };

  while (i < command.length) {
    const char = command[i];
    const next = command[i + 1];
    if (char === '\n') {
      if (!inComment) expansion.step(command, i);
      i++;
      inComment = false;
      inWord = false;
      if (pending.length) {
        const lineEnd = textOffset() - 1;
        for (const heredoc of pending) {
          const bodySubstitutions = [];
          const end = skipHeredocBodies(command, i, [heredoc], bodySubstitutions);
          for (const substitution of bodySubstitutions) order.push(substitution);
          heredocs.push({
            quoted: heredoc.quoted,
            body: command.slice(i, end),
            substitutions: bodySubstitutions,
            ownerStart: heredoc.ownerStart,
            pipelineEnd: heredoc.pipelineEnd ?? lineEnd,
          });
          replace(end, '', '');
        }
        pending = [];
      }
      commandStart = textOffset();
      continue;
    }
    if (char === ' ' || char === '\t') {
      if (!inComment) expansion.step(command, i);
      inWord = false;
      i++;
      continue;
    }
    if (!inComment && !inWord && arithmeticDepth === 0 && expansion.depth === 0 && startsPosixComment(command, i)) {
      inComment = true;
    }
    if (inComment) {
      i++;
      continue;
    }
    expansion.step(command, i);
    inWord = true;
    if (char === "'") {
      const close = command.indexOf("'", i + 1);
      i = close === -1 ? command.length : close + 1;
    } else if (char === '"') {
      i++;
      while (i < command.length && command[i] !== '"') {
        const inner = command[i];
        const after = command[i + 1];
        if (inner === '\\' && after !== undefined && '"\\$`\n'.includes(after)) {
          i += 2;
        } else if (inner === '$' && after === '(') {
          const body = readDollarParen(i);
          substitute(body.end, [body.inner]);
        } else if (inner === '`') {
          // Bash removes the backslash of `\"` in a double-quoted backtick
          // body but keeps it inside `"${...}"`; both readings are checked.
          const body = readBacktickBody(command, i + 1, true);
          const kept = readBacktickBody(command, i + 1).inner;
          substitute(body.end, kept === body.inner ? [body.inner] : [body.inner, kept]);
        } else {
          i++;
        }
      }
      if (i < command.length) i++;
    } else if (char === '$' && next === '(') {
      const body = readDollarParen(i);
      substitute(body.end, [body.inner]);
    } else if (char === '`') {
      const body = readBacktickBody(command, i + 1);
      substitute(body.end, [body.inner]);
    } else if (char === '\\' && next !== undefined && POSIX_ESCAPABLE.includes(next)) {
      i += 2;
    } else if (SHELL_OPERATOR_CHARS.includes(char)) {
      SHELL_OPERATOR.lastIndex = i;
      const op = SHELL_OPERATOR.exec(command)[0];
      const after = i + op.length;
      inWord = false;
      if (op === '(' || op === ')') grouping = true;
      if (op === '(' && (arithmeticDepth > 0 || command[after] === '(')) {
        arithmeticDepth++;
      } else if (op === ')' && arithmeticDepth > 0) {
        arithmeticDepth--;
      } else if (arithmeticDepth === 0 && expansion.depth === 0 && (op === '<<' || op === '<<-')) {
        const heredoc = readHeredocDelimiter(command, after, op === '<<-');
        if (heredoc.word) pending.push({ ...heredoc, ownerStart: commandStart });
        replace(heredoc.end, '<', '<');
        continue;
      }
      if (PIPELINE_ENDS.has(op)) {
        for (const heredoc of pending) heredoc.pipelineEnd ??= textOffset();
      }
      i = after;
      if (COMMAND_STARTS.has(op)) commandStart = textOffset();
    } else {
      i++;
    }
  }
  flush();
  runStart = i;
  if (unclosed) return null;
  const text = textParts.join('');
  const plain = plainParts.join('');

  // The bodies were removed where the scout tokenizer skips them only when
  // the command reads the same without them, and the substitutions were read
  // as it reads them only when it collects the same ones.
  scan.scanned += command.length + plain.length;
  if (scan.scanned > MAX_SUBSTITUTION_SCAN_CHARS) return { overBudget: true };
  const whole = tokenizeShell(command, false);
  if (whole.tooDeep) return { tooDeep: true };
  if (whole.substitutions.length !== order.length || whole.substitutions.some((value, index) => value !== order[index])) return null;
  if (plain !== command) {
    const stripped = tokenizeShell(plain, false);
    if (stripped.tooDeep) return { tooDeep: true };
    if (!sameShellTokens(whole.tokens, stripped.tokens)) return null;
  }
  return { text, substitutions, heredocs, grouping };
}

/**
 * Whether two token lists read the same, with a heredoc operator read as `<`.
 * @param {Array<{type: string, text: string}>} a
 * @param {Array<{type: string, text: string}>} b
 * @returns {boolean}
 */
function sameShellTokens(a, b) {
  if (a.length !== b.length) return false;
  const text = token => (token.type === 'op' && (token.text === '<<' || token.text === '<<-') ? '<' : token.text);
  return a.every((token, index) => token.type === b[index].type && text(token) === text(b[index]));
}

/**
 * Split separated POSIX text into its command segments: a newline outside
 * quotes ends a command like `;`.
 * @param {string} text
 * @returns {string[]}
 */
function posixCommandSegments(text) {
  let normalized = '';
  let quote = null;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '\\' && quote !== "'" && index + 1 < text.length) {
      normalized += char + text[++index];
      continue;
    }
    if (char === '"' || char === "'") {
      quote = quote === char ? null : (quote || char);
      normalized += char;
      continue;
    }
    normalized += char === '\n' && !quote ? ';' : char;
  }
  return splitCompoundCommand(normalized, SHELL_DIALECT_POSIX, { comments: false });
}

// Shell text that can make a command name run something else, or give it
// options the command line does not show: a function or alias, a sourced
// script, an evaluated string, or a changed variable. A command
// that has any keeps reading message arguments and text-sink heredoc bodies
// as possible paths and scripts (`cat() { sh; }; cat <<'E'` runs the body),
// and skips no search pattern operand (`grep() { cat "$@"; }; grep .env`).
// It is checked on the code of
// each command level (see noteCommandRedefinition) and, once seen, stays.
// A variable that changes the lookup or the options (`PATH`, `BASH_ENV`,
// `ENV`, `RIPGREP_CONFIG_PATH`, `GREP_OPTIONS`) counts wherever its name appears as a word, not only in an
// assignment, because `printf -v PATH`, `read PATH` and `mapfile PATH` set it
// too; and the builtins that set a variable named by an expansion
// (`read "$n"`, `printf -v "$n"`) count by themselves.
const COMMAND_REDEFINITION = new RegExp([
  /(?:^|[\s;&|(`{])(?:alias|unalias|hash|enable|disable|function|functions|autoload|source|eval|export|declare|typeset|read|mapfile|readarray|getopts)(?=[\s;&|)]|$)/.source,
  /(?:^|[\s;&|(`{])printf\s+-v/.source,
  /(?:^|[\s;&|(`{])\.(?=\s)|\(\s*\)|BASH_ALIASES|aliases\[/.source,
  /(?:(?<![\w$])|(?:^|\s)-[A-Za-z]*?)(?:PATH|BASH_ENV|ENV|RIPGREP_CONFIG_PATH|GREP_OPTIONS)(?!\w)/.source,
].join('|'));

/**
 * Mark the tool input untrusted when shell code it runs can redefine a
 * command name. Heredoc bodies and substitution bodies are left out of
 * `code` by the caller where they are read on their own, so prose in a
 * commit message body does not count; a quoted string does, since `eval`
 * or `bash -c` may run it.
 * @param {string} code
 * @param {{commandsTrusted: boolean}} result
 */
function noteCommandRedefinition(code, result) {
  if (result.commandsTrusted && COMMAND_REDEFINITION.test(code)) result.commandsTrusted = false;
}

// git subcommands whose -m / --message value is the message text.
const GIT_MESSAGE_SUBCOMMANDS = new Set(['commit', 'tag', 'merge', 'notes', 'stash']);
// gh's built-in commands. An extension (`gh <name>`) is any program, so its
// options are not known to be text.
const GH_BUILTIN_COMMANDS = new Set([
  'api', 'gist', 'issue', 'label', 'pr', 'project', 'release', 'repo', 'ruleset', 'discussion',
]);
// gh options whose value is text sent to GitHub, never a file gh opens.
const GH_TEXT_OPTIONS = new Set(['--body', '-b', '--title', '-t', '--notes']);

/**
 * Whether a word is the text of a message argument: a `git commit -m` or
 * `gh ... --body` value, or a `gh api -f key=value` field. git and gh send it
 * as text and never open it as a file, so a dotenv name in it is not a read,
 * while a command substitution in it still runs and is checked.
 * @param {string[]} values - The words of one command segment
 * @param {number} index
 * @returns {boolean}
 */
function isMessageValueWord(values, index) {
  if (index < 2) return false;
  const word = values[index];
  const previous = values[index - 1];
  if (values[0] === 'git' && GIT_MESSAGE_SUBCOMMANDS.has(values[1])) {
    return previous === '-m' || previous === '--message' || /^-[asnqv]+m$/.test(previous)
      || word.startsWith('--message=') || (index > 2 && /^-m./s.test(word) && !values.slice(2, index).includes('--'));
  }
  if (values[0] === 'gh' && GH_BUILTIN_COMMANDS.has(values[1])) {
    if (GH_TEXT_OPTIONS.has(previous) || /^--(?:body|title|notes)=/.test(word)) return true;
    return values[1] === 'api' && (previous === '-f' || previous === '--raw-field') && /^[^=@]+=/.test(word);
  }
  return false;
}

/**
 * Whether a command reads its standard input as text and only prints,
 * writes or sends it: `cat`, `tee`, `git commit -F -`, and gh's
 * `--body-file -` / `--input -`. A heredoc body fed to one is data, not a
 * script and not a list of paths.
 * @param {Array<{value: string}>} words
 * @returns {boolean}
 */
function isHeredocTextSink(words) {
  const values = words.map(word => word.value);
  const readsStdin = options => values.some((value, index) =>
    (options.includes(value) && values[index + 1] === '-')
    || options.some(option => option.startsWith('--') && value === `${option}=-`));
  if (values[0] === 'cat' || values[0] === 'tee') return true;
  if (values[0] === 'git') return (values[1] === 'commit' || values[1] === 'tag') && readsStdin(['-F', '--file']);
  if (values[0] === 'gh') return GH_BUILTIN_COMMANDS.has(values[1]) && readsStdin(['--body-file', '-F', '--input']);
  return false;
}

// Commands that run no program and no file they are given, so a file a
// text-sink heredoc writes stays data when only these run beside it (not
// `rg`, whose --pre runs a program on each file).
const INERT_COMMANDS = new Set([
  'cat', 'tee', 'echo', 'printf', 'true', 'false', ':', 'mkdir', 'ls', 'pwd', 'touch', 'rm', 'rmdir',
  'chmod', 'wc', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'test', '[',
]);
// git subcommands that run no program named on the command line (not
// `rebase -x`, `bisect run`, `submodule foreach` or an alias). They are inert
// only while no written file can be a hook or git configuration
// (GIT_CONTROL_FILE), and only without global options such as `-c`.
const GIT_INERT_SUBCOMMANDS = new Set([
  'add', 'rm', 'mv', 'status', 'diff', 'log', 'show', 'restore', 'notes', 'tag', 'commit', 'push',
]);
// A file git may read as a hook, a config (which can name programs, such as
// core.pager, core.fsmonitor, aliases and diff drivers) or attributes.
// Matched in any letter case: the default macOS (APFS) and Windows (NTFS)
// file systems open `.Husky/Pre-Commit` as `.husky/pre-commit`.
const GIT_CONTROL_FILE = /(?:^|\/)(?:\.git|\.husky|hooks)\/|(?:^|\/)(?:config|\.gitconfig|\.gitattributes|\.gitmodules|pre-[\w-]+|post-[\w-]+|[\w-]*commit-msg|reference-transaction|fsmonitor-watchman|push-to-checkout|sendemail-validate)$/i;

/**
 * Whether a command segment runs no program beyond itself: an inert command,
 * a built-in gh command, or a git subcommand that runs nothing it is given.
 * A segment that starts with an assignment, `cd`, a wrapper or a git global
 * option is not, since it may change what runs next.
 * @param {Array<{value: string}>} words
 * @param {boolean} gitHooksSafe - Whether no written file can be a git hook or config
 * @returns {boolean}
 */
function isInertSegment(words, gitHooksSafe) {
  const values = words.map(word => word.value);
  if (values.length === 0) return true;
  if (INERT_COMMANDS.has(values[0])) return true;
  // gh runs git (and its hooks) for some commands, so it is held to the
  // same condition as git.
  if (!gitHooksSafe) return false;
  if (values[0] === 'gh') return GH_BUILTIN_COMMANDS.has(values[1]);
  // `git push --receive-pack=./p .` runs that program for a local remote.
  return values[0] === 'git' && GIT_INERT_SUBCOMMANDS.has(values[1])
    && !values.some(value => /^--(?:receive-pack|upload-pack|exec)(?:=|$)/.test(value));
}

/**
 * The facts about one separated command that every heredoc in it needs,
 * computed once so that many heredocs cost linear time: whether a compound
 * command or grouping can carry a body's output elsewhere, and, on first
 * use, whether everything else the command runs is inert.
 * @param {{text: string, substitutions: string[][], heredocs: Array<Object>, grouping: boolean}} separated
 * @param {string[]} segments - The command segments of `separated.text`
 * @param {{scanned: number}} scan - Substitution scan budget
 * @returns {Object}
 */
function heredocCommandFacts(separated, segments, scan) {
  const segmentWords = segments.map(segment => lexShellWords(segment));
  let inert = null;
  return {
    segmentWords,
    compound: separated.grouping || segmentWords.some(words => COMPOUND_COMMAND_WORDS.has(words[0]?.value)),
    // Whether nothing in the command can run a file a heredoc writes: every
    // segment, and every segment of every substitution, is inert, with git
    // and gh inert only while no write target anywhere in the command can be
    // a git hook or config.
    everythingInert() {
      inert ??= commandIsInert(segments, segmentWords, separated, scan);
      return inert;
    },
  };
}

// git subcommands among GIT_INERT_SUBCOMMANDS that write the working-tree
// paths they are given: `git mv p .husky/pre-commit` moves a written file
// into a hook, `git restore` writes a file from another tree.
const GIT_PATH_WRITING_SUBCOMMANDS = new Set(['mv', 'restore']);

/**
 * The files a command segment writes by itself: its output redirection
 * targets, the operands of `tee`, and every operand of `git mv` and `git
 * restore` (fail closed: an option value counts too). Only inert segments
 * matter (any other segment already makes the command non-inert), and none
 * of them writes a file any other way.
 * @param {string} segment
 * @param {Array<{value: string, start: number}>} words - lexShellWords(segment)
 * @returns {string[]}
 */
function segmentWriteTargets(segment, words) {
  const targets = [];
  const gitWrites = words[0]?.value === 'git' && GIT_PATH_WRITING_SUBCOMMANDS.has(words[1]?.value);
  for (const [index, word] of words.entries()) {
    if (index === 0) continue;
    const redirect = redirectTargetName(segment, word);
    if (redirect !== null) {
      targets.push(redirect.replace(/\\/g, '/'));
    } else if (words[0].value === 'tee' && !word.value.startsWith('-')) {
      targets.push(word.value.replace(/\\/g, '/'));
    } else if (gitWrites && index > 1) {
      // `--pathspec-from-file` names the paths in a file, so they may be any.
      if (/^--pathspec-from-file(?:=|$)/.test(word.value)) targets.push('$');
      else if (!word.value.startsWith('-')) targets.push(word.value.replace(/\\/g, '/'));
    }
  }
  return targets;
}

// A write target whose name the shell builds when it runs (a substitution,
// a parameter expansion, a glob or a brace) may be any file.
const EXPANDED_TARGET = /[$`*?[{]/;

/**
 * Whether a written file can be a git hook or configuration: its name says
 * so (GIT_CONTROL_FILE), or the shell builds the name when it runs.
 * @param {string} target
 * @returns {boolean}
 */
function mayBeGitControlFile(target) {
  return EXPANDED_TARGET.test(target) || GIT_CONTROL_FILE.test(target);
}

function commandIsInert(segments, segmentWords, separated, scan) {
  const readings = [];
  for (const reading of separated.substitutions.flat()) {
    const inner = separatePosixCommand(reading, scan);
    if (!inner || inner.tooDeep || inner.overBudget || inner.substitutions.length > 0) return false;
    for (const segment of posixCommandSegments(inner.text)) readings.push([segment, lexShellWords(segment)]);
  }
  const all = segments.map((segment, index) => [segment, segmentWords[index]]).concat(readings);
  const gitHooksSafe = !all.some(([segment, words]) => segmentWriteTargets(segment, words).some(mayBeGitControlFile));
  return all.every(([, words]) => isInertSegment(words, gitHooksSafe));
}

/**
 * Whether a heredoc body is data rather than commands. It is when every
 * command of the pipeline that reads it is a text sink (isHeredocTextSink),
 * no process substitution or compound command can feed its output to a
 * shell, and, when the pipeline writes a file or redirects to a descriptor,
 * everything else the command runs is inert (isInertSegment): a file it
 * writes could otherwise be run by name, by a glob, by `git -c alias...`, as
 * a hook, or implicitly (`make` reads a written Makefile). Inside a command
 * substitution it is data only when that substitution is a message argument.
 * Anything else (`bash <<E`, `cat <<E | sh`, `cat <<E | xargs cat`, `while
 * read f; do ...; done <<E`) keeps the body's lines checked as commands.
 * @param {Object} heredoc - An entry of separatePosixCommand's `heredocs`
 * @param {{text: string}} separated
 * @param {{substitution?: boolean, text?: boolean}} context
 * @param {Object} facts - heredocCommandFacts of the command
 * @returns {boolean}
 */
function heredocBodyIsText(heredoc, separated, context, facts) {
  if (context.substitution && !context.text) return false;
  if (facts.compound) return false;
  const pipeline = separated.text.slice(heredoc.ownerStart, heredoc.pipelineEnd);
  const stages = splitCompoundCommand(pipeline, SHELL_DIALECT_POSIX, { comments: false });
  if (stages.length === 0) return false;
  let writes = pipeline.includes('>');
  for (const stage of stages) {
    const words = lexShellWords(stage);
    if (!isHeredocTextSink(words)) return false;
    if (segmentWriteTargets(stage, words).length > 0) writes = true;
  }
  return !writes || facts.everythingInert();
}

/**
 * Split a POSIX command into the command lines it runs, reading heredoc
 * bodies and command substitutions the way bash does (see
 * separatePosixCommand). A body fed to a text sink is data: only the
 * substitutions an unquoted body runs are checked. Any other body is a script
 * and its lines are checked as commands. Backtick and `$(...)` bodies are
 * checked as commands of their own. When the command cannot be separated,
 * it is read the old way, with the scout tokenizer's substitutions added.
 */
function splitPosixSegments(command, result, depth, segments, budget, context) {
  const separated = separatePosixCommand(command, budget.scan);
  if (separated?.overBudget) {
    result.uninspectable.push('the command needs too much command-substitution scanning to inspect');
    return segments;
  }
  noteCommandRedefinition(separated && !separated.tooDeep ? separated.text : command, result);
  if (!separated || separated.tooDeep) {
    // Read the old way; the scout tokenizer's substitutions add the backtick
    // and heredoc-body substitutions that reading misses. A legacy reading
    // that already failed closed needs no more.
    splitLegacySegments(normalizeShellCommand(command, SHELL_DIALECT_POSIX), SHELL_DIALECT_POSIX, result, depth, segments, budget);
    if (result.uninspectable.length > 0) return segments;
    budget.scan.scanned += command.length;
    if (budget.scan.scanned > MAX_SUBSTITUTION_SCAN_CHARS) {
      result.uninspectable.push('the command needs too much command-substitution scanning to inspect');
      return segments;
    }
    const { substitutions, tooDeep } = tokenizeShell(command, false);
    if (tooDeep) result.uninspectable.push('the command nests command substitutions too deeply to inspect');
    for (const substitution of substitutions) {
      if (result.uninspectable.length > 0) break;
      // The body of a `$(` that runs to the end without closing: bash rejects
      // the line, and the legacy reading above already read its words.
      if (command.endsWith(`$(${substitution}`)) continue;
      splitPrivacyCommandSegments(substitution, SHELL_DIALECT_POSIX, result, depth + 1, segments, budget, SUBSTITUTION_CONTEXT);
    }
    return segments;
  }

  const lineSegments = posixCommandSegments(separated.text);
  for (const segment of lineSegments) segments.push(segment);
  for (const segment of lineSegments) {
    if (result.uninspectable.length > 0) return segments;
    if (segment.includes('$__agentkit_substitution_')) {
      const words = lexShellWords(segment);
      const values = words.map(word => word.value);
      for (const [index, word] of words.entries()) {
        for (const match of word.value.matchAll(SUBSTITUTION_PLACEHOLDER)) {
          const readings = separated.substitutions[Number(match[1])] || [];
          const inner = result.commandsTrusted && isMessageValueWord(values, index) && !isRedirectOperand(segment, word.start)
            ? TEXT_SUBSTITUTION_CONTEXT
            : SUBSTITUTION_CONTEXT;
          for (const reading of readings) {
            splitPrivacyCommandSegments(reading, SHELL_DIALECT_POSIX, result, depth + 1, segments, budget, inner);
          }
        }
      }
    }
    // Arithmetic reads a quoted array subscript again and runs the
    // substitution in it (`[[ 'a[$(cat .env)]' -eq 0 ]]`).
    if (segment.includes('$(') || segment.includes('`')) {
      budget.scan.scanned += segment.length;
      if (budget.scan.scanned > MAX_SUBSTITUTION_SCAN_CHARS) {
        result.uninspectable.push('the command needs too much command-substitution scanning to inspect');
        return segments;
      }
      const quoted = quotedSubscriptSubstitutions(segment);
      if (quoted === null) {
        result.uninspectable.push('the command nests command substitutions too deeply to inspect');
        return segments;
      }
      for (const inner of quoted) {
        splitPrivacyCommandSegments(inner, SHELL_DIALECT_POSIX, result, depth + 1, segments, budget, SUBSTITUTION_CONTEXT);
      }
    }
    // `env -S` splits its string itself, with POSIX rules.
    const split = envSplitCommandLines(segment, SHELL_DIALECT_POSIX);
    if (split.tooDeep) {
      result.uninspectable.push('the command nests env -S strings too deeply to inspect');
      continue;
    }
    for (const splitLine of split.lines) {
      splitPrivacyCommandSegments(splitLine, SHELL_DIALECT_POSIX, result, depth + 1, segments, budget, context);
    }
  }

  const facts = separated.heredocs.length > 0 ? heredocCommandFacts(separated, lineSegments, budget.scan) : null;
  for (const heredoc of separated.heredocs) {
    if (result.uninspectable.length > 0) return segments;
    const text = result.commandsTrusted && heredocBodyIsText(heredoc, separated, context, facts);
    if (!text) {
      // The shell that runs the body joins its line continuations.
      let script;
      try {
        script = normalizeShellCommand(heredoc.body, SHELL_DIALECT_POSIX, { heredocs: true });
      } catch (error) {
        result.uninspectable.push(error.message);
        return segments;
      }
      splitPrivacyCommandSegments(script, SHELL_DIALECT_POSIX, result, depth + 1, segments, budget, context);
    }
    for (const substitution of heredoc.substitutions) {
      splitPrivacyCommandSegments(
        substitution, SHELL_DIALECT_POSIX, result, depth + 1, segments, budget,
        text ? TEXT_SUBSTITUTION_CONTEXT : SUBSTITUTION_CONTEXT,
      );
    }
  }
  return segments;
}

/**
 * The legacy reading of a command: newlines outside quotes end commands,
 * balanced command substitutions are additional executable contexts, and the
 * command lines `env -S` strings run are segments too. PowerShell commands
 * are read this way; a POSIX command only when it cannot be separated.
 */
function splitLegacySegments(command, dialect, result, depth, segments, budget) {
  const escape = shellEscapeChar(dialect);
  let normalized = '';
  let quote = null;

  for (let index = 0; index < command.length; index++) {
    const char = command[index];
    if (char === escape && quote !== "'" && index + 1 < command.length) {
      normalized += char + command[++index];
      continue;
    }
    if (char === '"' || char === "'") {
      quote = quote === char ? null : (quote || char);
      normalized += char;
      continue;
    }
    normalized += char === '\n' && !quote ? ';' : char;
  }

  // Newlines are `;` here, so a `#` comment could not end at its line:
  // split without comment tracking.
  const lineSegments = splitCompoundCommand(normalized, dialect, { comments: false });
  // Appended one by one: spreading a huge array into push() overflows the stack.
  for (const segment of lineSegments) segments.push(segment);
  for (const segment of lineSegments) {
    const substitutions = extractCommandSubstitutions(segment, dialect, budget.scan);
    if (substitutions === null) {
      result.uninspectable.push('the command needs too much command-substitution scanning to inspect');
      return segments;
    }
    // Arithmetic reads a quoted array subscript again and runs the
    // substitution in it (`[[ 'a[$(cat .env)]' -eq 0 ]]`).
    if (dialect !== SHELL_DIALECT_POWERSHELL) {
      // The tokenizer reads the whole segment, so it is charged to the same
      // scan budget as the substitution scan above, and fails closed on it.
      let quoted = [];
      if (segment.includes('$(') || segment.includes('`')) {
        budget.scan.scanned += segment.length;
        if (budget.scan.scanned > MAX_SUBSTITUTION_SCAN_CHARS) {
          result.uninspectable.push('the command needs too much command-substitution scanning to inspect');
          return segments;
        }
        quoted = quotedSubscriptSubstitutions(segment);
      }
      if (quoted === null) {
        result.uninspectable.push('the command nests command substitutions too deeply to inspect');
        return segments;
      }
      for (const inner of quoted) substitutions.push(inner);
    }
    for (const substitution of substitutions) {
      splitPrivacyCommandSegments(substitution, dialect, result, depth + 1, segments, budget, SUBSTITUTION_CONTEXT);
    }
    // `env -S` splits its string itself, with POSIX rules, whichever shell ran env.
    const split = envSplitCommandLines(segment, dialect);
    if (split.tooDeep) {
      result.uninspectable.push('the command nests env -S strings too deeply to inspect');
      continue;
    }
    for (const splitLine of split.lines) {
      splitPrivacyCommandSegments(splitLine, SHELL_DIALECT_POSIX, result, depth + 1, segments, budget);
    }
  }
  return segments;
}

// Patch envelope headers (Codex apply_patch, which also answers the Edit and
// Write matchers). Only these header lines name files; for the patch tool the
// body is file content and is never scanned, so source text such as
// process.env.API_KEY inside a hunk cannot become a fabricated path. The
// patch tool is identified by name, never by command content: any shell
// command can carry a "*** Begin Patch" line, and that must not switch off the
// shell scan.
const PATCH_TOOL_NAME = 'apply_patch';
// The path is taken with trimEnd() rather than a lazy capture before `\s*$`,
// which rescans the trailing blanks each time the capture grows and is
// quadratic on a long inner run of blanks.
const PATCH_HEADER_PREFIX = /^\*\*\* (Add File|Update File|Delete File|Move to): /;
// The characters `.` does not match: a path never spans them.
const LINE_TERMINATOR = /[\n\r\u2028\u2029]/;
const PATCH_HEADER_OPERATIONS = {
  'Add File': 'write',
  'Delete File': 'write',
  'Update File': 'edit',
  'Move to': 'write',
};

/**
 * Whether the tool's `command` field is a patch envelope rather than a shell
 * command. Decided by tool name only.
 * @param {string} toolName
 * @returns {boolean}
 */
function isPatchTool(toolName) {
  return String(toolName || '').toLowerCase() === PATCH_TOOL_NAME;
}

/**
 * Read a patch header line: its kind and the path after it, without trailing
 * blanks. A path that is only blanks keeps its first one, and a line
 * terminator inside the path is no header, as a lazy `(.+?)\s*$` capture reads
 * them.
 * @param {string} line
 * @returns {{kind: string, path: string}|null}
 */
function matchPatchHeader(line) {
  const prefix = PATCH_HEADER_PREFIX.exec(line);
  if (!prefix) return null;
  const rest = line.slice(prefix[0].length);
  const trimmed = rest.trimEnd();
  const value = trimmed || rest.slice(0, 1);
  if (!value || LINE_TERMINATOR.test(value)) return null;
  return { kind: prefix[1], path: value };
}

/**
 * Extract the file paths a patch envelope touches, with the operation each
 * header performs.
 * @param {string} patch - Patch text
 * @returns {Array<{value: string, field: string, operation: string}>}
 */
function extractPatchPaths(patch) {
  const paths = [];
  for (const line of patch.split(/\r?\n/)) {
    const header = matchPatchHeader(line);
    if (header) paths.push({ value: header.path, field: 'command', operation: PATCH_HEADER_OPERATIONS[header.kind] });
  }
  return paths;
}

/**
 * Whether the word starting at `start` follows a redirection operator, so the
 * shell opens it as a file (`<.env`, `>.env`, `>| .env`, `>& .env`) whatever
 * option precedes it: in `gh pr create --title <.env x` the title is `x` and
 * .env is read.
 * @param {string} segment - Command segment the word was lexed from
 * @param {number} start - Word start offset within the segment
 * @returns {boolean}
 */
function isRedirectOperand(segment, start) {
  return /(?:[<>]|>[|&])$/.test(segment.slice(0, start).trimEnd());
}

// `>&N`, `>&N-` and `>&-` duplicate or close a descriptor; they write no file.
const DESCRIPTOR_DUPLICATION = /^(?:\d+-?|-)$/;

/**
 * The file an output redirection writes when the word is its target, or null.
 * Bash writes the target of `>`, `>>`, `&>`, `N>`, `<>`, `>|` (which
 * overrides noclobber) and `>& file` (stdout and stderr). The lexer keeps a
 * `|` or `&` written right after `>` in the word (`>|x` is the word `|x`),
 * so it is taken off the name here.
 * @param {string} segment - Command segment the word was lexed from
 * @param {{value: string, start: number}} word
 * @returns {string|null}
 */
function redirectTargetName(segment, word) {
  const prefix = segment.slice(0, word.start).trimEnd();
  let name = word.value;
  if (prefix.endsWith('>')) {
    const operator = segment[word.start];
    if ((operator === '|' || operator === '&') && name[0] === operator) {
      name = name.slice(1);
      if (operator === '&' && DESCRIPTOR_DUPLICATION.test(name)) return null;
    }
  } else if (prefix.endsWith('>&')) {
    if (DESCRIPTOR_DUPLICATION.test(name)) return null;
  } else if (!prefix.endsWith('>|')) {
    return null;
  }
  return name || null;
}

/**
 * Whether the word is the target of an output redirection that writes a file.
 * @param {string} segment - Command segment the word was lexed from
 * @param {{value: string, start: number}} word
 * @returns {boolean}
 */
function isRedirectTarget(segment, word) {
  return redirectTargetName(segment, word) !== null;
}

/**
 * Extract paths from tool input
 * @param {Object} toolInput - Tool input object with file_path, path, pattern, or command
 * @param {string} [toolName] - Tool name; only the patch tool gets headers-only parsing,
 *   and the PowerShell tool's command is lexed with PowerShell quoting and escapes
 * @returns {Array<{value: string, field: string, operation?: string, ignoreCase?: boolean}>}
 *   Extracted paths with field names. `operation` is present only when the
 *   command itself determines it (a patch header or an output redirection
 *   target). `ignoreCase` marks a path from PowerShell syntax, which names a
 *   Windows file in any letter case.
 */
function extractPaths(toolInput, toolName) {
  return analyzeToolInput(toolInput, toolName).paths;
}

// Executors that run their arguments as a command line, by the syntax the
// inner command is written in. cmd keeps a backslash literal, so its inner
// command is lexed with the PowerShell rules, and with cmd's own quoting too
// (see scanCmdCommand).
// `su -c` and `runuser -c` run their argument as a shell command line too.
const POSIX_SHELL_EXECUTORS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'ash', 'eval', 'su', 'runuser']);
const POWERSHELL_EXPRESSION_EXECUTORS = new Set(['iex', 'invoke-expression']);
const CMD_EXECUTORS = new Set(['cmd']);

// PowerShell calls that turn their string argument into a script block.
const POWERSHELL_SCRIPT_TEXT_EXECUTOR = /^(?:\[(?:system\.management\.automation\.)?scriptblock\]::create|.*\.invokecommand\.(?:invokescript|newscriptblock))$/i;
// Wrappers deeper than this are not unwrapped further; the call is blocked
// instead, since what it runs can no longer be inspected.
const EXECUTOR_DEPTH_LIMIT = 8;
// A closed substitution body is read again at each nesting level and at each
// executor level, so the scan of a command under the size cap can read it
// several times; this leaves that room and still finishes in about a second.
const MAX_SUBSTITUTION_SCAN_CHARS = EXECUTOR_DEPTH_LIMIT * MAX_COLLECTED_COMMAND_CHARS;
// Executor arguments, piped text, env -S strings and substitution bodies are
// read again as commands; four times the command size cap leaves room for a few levels of a
// real command and bounds the work a crafted one causes.
const MAX_SCANNED_COMMAND_CHARS = 4 * MAX_COLLECTED_COMMAND_CHARS;

/**
 * The executable a command word names: basename, lower-cased, without `.exe`.
 * @param {string} word
 * @returns {string}
 */
function executableName(word) {
  return path.basename(String(word).replace(/\\/g, '/')).toLowerCase().replace(/\.exe$/, '');
}

/**
 * Trim the trailing dots and spaces Windows strips from a path, unless that
 * would leave nothing but dots (`..`) or a bare directory separator.
 * @param {string} value
 * @returns {string}
 */
function trimWindowsTrailing(value) {
  const trimmed = value.replace(/[. ]+$/, '');
  return /[^\\/.]$/.test(trimmed) ? trimmed : value;
}

// The search commands whose first operand is the pattern they search for,
// not a file they read (`grep -rn '.env.local' scripts`). The pattern operand
// is skipped only when every option in the command is one listed here, so an
// option the guard does not know (an abbreviation such as `--rege=x`, or one
// that supplies the pattern, such as `-e`, `-f` or `--files`) keeps every
// operand checked. Short letters take no value unless listed as value letters.
const SEARCH_OPTIONS = {
  grep: {
    flags: 'abcEFGHhIiLlnoPqRrsTUVvwxyZz0123456789',
    valueLetters: 'ABCDdm',
    longFlags: new Set([
      'extended-regexp', 'fixed-strings', 'basic-regexp', 'perl-regexp', 'ignore-case', 'no-ignore-case',
      'word-regexp', 'line-regexp', 'null-data', 'no-messages', 'invert-match', 'byte-offset', 'line-number',
      'no-line-number', 'line-buffered', 'with-filename', 'no-filename', 'only-matching', 'quiet', 'silent',
      'text', 'recursive', 'dereference-recursive', 'files-with-matches', 'files-without-match', 'count',
      'initial-tab', 'null', 'no-group-separator', 'color', 'colour',
    ]),
    longValues: new Set([
      // Not `context`: BSD grep (macOS) gives `--context` an optional value,
      // so `grep --context x .env` searches for x in .env there.
      'after-context', 'before-context', 'max-count', 'directories', 'devices', 'label', 'binary-files', 'include', 'exclude', 'exclude-dir', 'exclude-from', 'group-separator', 'color', 'colour',
    ]),
  },
  rg: {
    flags: 'abcFHhIiLlNnopqSsUuVvwxz0',
    valueLetters: 'ABCdEgjMmrTt',
    longFlags: new Set([
      'ignore-case', 'smart-case', 'case-sensitive', 'word-regexp', 'line-regexp', 'invert-match', 'line-number',
      'no-line-number', 'files-with-matches', 'files-without-match', 'count', 'count-matches', 'fixed-strings',
      'multiline', 'multiline-dotall', 'pcre2', 'search-zip', 'text', 'follow', 'with-filename', 'no-filename',
      'hidden', 'no-ignore', 'no-ignore-vcs', 'no-ignore-parent', 'no-ignore-dot', 'no-ignore-global',
      'no-ignore-exclude', 'no-ignore-files', 'unrestricted', 'null', 'quiet', 'only-matching', 'vimgrep', 'json',
      'no-json', 'heading', 'no-heading', 'trim', 'no-trim', 'stats', 'no-messages', 'column', 'no-column',
      'byte-offset', 'passthru', 'crlf', 'null-data', 'one-file-system', 'no-config', 'binary', 'no-binary',
      'no-require-git', 'glob-case-insensitive', 'line-buffered', 'block-buffered', 'pretty', 'no-unicode',
      'sort-files', 'max-columns-preview', 'auto-hybrid-regex', 'no-follow', 'no-hidden',
    ]),
    longValues: new Set([
      'after-context', 'before-context', 'context', 'max-count', 'glob', 'iglob', 'type', 'type-not', 'threads',
      'max-columns', 'replace', 'encoding', 'sort', 'sortr', 'max-depth', 'max-filesize', 'context-separator',
      'color', 'colors', 'path-separator', 'engine', 'type-add', 'type-clear', 'dfa-size-limit',
      'regex-size-limit', 'ignore-file', 'field-match-separator', 'field-context-separator',
    ]),
  },
};
SEARCH_OPTIONS.egrep = SEARCH_OPTIONS.grep;
SEARCH_OPTIONS.fgrep = SEARCH_OPTIONS.grep;


/**
 * The index of the word a `grep`, `egrep`, `fgrep` or `rg` segment searches
 * for, when it is the first operand: the command word is the bare command
 * name, every option is known, and no option supplies the pattern or turns
 * the operands into a file list. Later operands, `-f` files and redirections
 * stay checked as paths.
 * @param {string} segment - The segment the words were lexed from
 * @param {Array<{value: string, start: number, end: number, unquotedGlob: boolean}>} words
 * @returns {number} The pattern word's index, or -1
 */
function searchPatternIndex(segment, words) {
  const options = SEARCH_OPTIONS[words[0]?.value];
  // A path or quoted spelling of the name can be any program.
  if (!options || segment.slice(words[0].start, words[0].end) !== words[0].value) return -1;
  let pattern = -1;
  let operands = false;
  for (let index = 1; index < words.length; index++) {
    const { value, start, end } = words[index];
    const before = segment.slice(0, start).trimEnd();
    // A redirection target, or the descriptor number in front of one.
    if (before.endsWith('<') || before.endsWith('>')) continue;
    if (/^\d+$/.test(value) && /^[<>]/.test(segment.slice(end))) continue;
    if (operands || value === '-' || !value.startsWith('-')) {
      if (pattern === -1) pattern = index;
      continue;
    }
    if (value === '--') {
      operands = true;
      continue;
    }
    const long = /^--([^=]+)(=?)/s.exec(value);
    if (long) {
      if (long[2] ? !options.longValues.has(long[1]) : !options.longFlags.has(long[1])) {
        if (long[2] || !options.longValues.has(long[1])) return -1;
        index++;
      }
      continue;
    }
    // A cluster of short letters: the first value letter takes the rest of
    // the word, or the next word when it is last.
    for (let letter = 1; letter < value.length; letter++) {
      const char = value[letter];
      if (options.valueLetters.includes(char)) {
        if (letter === value.length - 1) index++;
        break;
      }
      if (!options.flags.includes(char)) return -1;
    }
  }
  if (pattern === -1) return -1;
  // The pattern stays one word only when nothing in it expands: a glob, a
  // brace expression or a substitution could turn it into several words.
  const word = words[pattern];
  if (word.unquotedGlob || /[{}$`]/.test(segment.slice(word.start, word.end)) || hasApprovalPrefix(word.value)) return -1;
  return pattern;
}

/**
 * Collect the dotenv and approval-marked paths a shell command names, and the
 * reasons any part of it cannot be inspected.
 *
 * Words are checked as tokens rather than matching from every ".env" substring
 * to the next whitespace. Keeping each token intact prevents source
 * expressions such as process.env.API_KEY from becoming fabricated ".env.*"
 * file paths, while shell punctuation and quotes no longer contaminate real
 * filenames. Arguments of a shell executor (`bash -c`, `pwsh -Command`,
 * `iex`, `cmd /c`) are scanned again as commands in the executor's syntax,
 * and a `-EncodedCommand` value is decoded first.
 *
 * @param {string} command
 * @param {string} dialect
 * @param {{paths: Array<Object>, uninspectable: string[], substitutionScan: {scanned: number}, scannedCommands: Set<string>, scannedChars: number}} result - Collector
 * @param {number} depth - Executor nesting depth of `command`
 */
function scanShellCommand(command, dialect, result, depth) {
  // An uninspectable command is blocked whatever paths it names, so reading
  // the rest of it only spends time.
  if (result.uninspectable.length > 0) return;
  // The same text can reach this scan by several routes at one depth (an
  // executor argument, a pipe into a shell, PowerShell script text), and each
  // route rescans it again one level down, so without this the work grows
  // exponentially with the executor depth. Scanning it again adds nothing.
  const key = `${depth}\0${dialect}\0${command}`;
  if (result.scannedCommands.has(key)) return;
  result.scannedCommands.add(key);
  // Text a shell and PowerShell read with different quoting still reaches
  // this scan as several distinct commands per level, so the total read per
  // tool input is capped too; past it the command fails closed.
  result.scannedChars += command.length;
  if (result.scannedChars > MAX_SCANNED_COMMAND_CHARS) {
    result.uninspectable.push('the command runs too much text through shell executors to inspect');
    return;
  }
  if (depth > EXECUTOR_DEPTH_LIMIT) {
    result.uninspectable.push('the command nests shell executors too deeply to inspect');
    return;
  }
  const powershell = dialect === SHELL_DIALECT_POWERSHELL;
  // PowerShell binds `-Path:.env` in one token and assigns with `$name=` or
  // `$env:NAME=`; POSIX shells assign with a bare `NAME=`.
  const assignmentPattern = powershell
    ? /^\$?[A-Za-z_][\w:]*=(.+)$/
    : /^[A-Za-z_][A-Za-z0-9_]*=(.+)$/;

  const source = powershell ? foldPowerShellStringConcatenation(command) : command;
  // Every executor argument is scanned again, so the substitution scan shares
  // one budget per tool input; a fresh budget per argument would let many
  // arguments multiply the work past the hook timeout, which fails open.
  const budget = { chars: 0, seen: new Set(), scan: result.substitutionScan };
  let normalized;
  try {
    // A POSIX command keeps its heredoc bodies as bash reads them, so a body
    // ends at the line bash ends it.
    normalized = normalizeShellCommand(source, dialect, { heredocs: !powershell });
  } catch (error) {
    result.uninspectable.push(error.message);
    return;
  }
  const lines = splitPrivacyCommandSegments(normalized, dialect, result, 0, [], budget);
  // The env -S strings and substitutions read past the command's own text
  // count toward the same cap, or nesting them in many arguments multiplies
  // the work just the same.
  result.scannedChars += Math.max(0, budget.chars - command.length);
  if (result.scannedChars > MAX_SCANNED_COMMAND_CHARS && result.uninspectable.length === 0) {
    result.uninspectable.push('the command runs too much text through shell executors to inspect');
  }
  if (result.uninspectable.length > 0) return;
  const segments = lines.map(segment => ({ segment, words: lexShellWords(segment, dialect) }));
  // A shell given no command argument (`sh`, `bash -s`, `iex`) runs what the
  // earlier pipeline segments print, so their command-line words are scanned
  // in that shell's syntax.
  const stdinExecutors = segments.map(({ words }) => findStdinExecutor(words.map(word => word.value)));
  const stdinDialect = stdinExecutors.find(Boolean)?.dialect;
  const stdinCmd = stdinExecutors.some(executor => executor?.cmd);

  const evaluatorSources = segments.map(({ words }) => findEvaluatorSource(words));
  if (evaluatorSources.includes(TOO_MANY_RUNNER_EVALUATORS)) {
    result.uninspectable.push('the command names too many evaluators after a runner to inspect');
    return;
  }
  // An evaluator that reads its program from stdin (`echo CODE | python3 -`)
  // runs what the other segments print, so their words are read as code too.
  const stdinProgram = evaluatorSources.some(source => source?.stdin);

  for (const [segmentIndex, { segment, words }] of segments.entries()) {
    if (result.uninspectable.length > 0) return;
    const evaluatorSource = evaluatorSources[segmentIndex];
    const values = words.map(word => word.value);
    const executor = findShellExecutor(values);
    // The search pattern of grep or rg is text it matches, not a file it reads.
    const searchPattern = powershell || !result.commandsTrusted ? -1 : searchPatternIndex(segment, words);

    for (let index = 0; index < words.length; index++) {
      if (index === searchPattern) continue;
      // A message argument (`git commit -m`, `gh --body`) is text the
      // command sends, never a file it opens.
      if (
        !powershell && result.commandsTrusted && evaluatorSource?.index !== index
        && isMessageValueWord(values, index) && !isRedirectOperand(segment, words[index].start)
      ) continue;
      // A command line an executor runs is checked word by word below, not
      // as one path: `bash -c 'cat .env'` reads .env, not "cat .env".
      if (
        executor && index > executor.index && /\s/.test(values[index])
        && !isRedirectTarget(segment, words[index])
      ) continue;
      // A POSIX shell expands unquoted braces before it opens a file
      // (`cat .e{n,x}v` reads .env), so each word they build is checked.
      let candidates;
      if (evaluatorSource?.index === index) {
        candidates = extractEvaluatorTokens(evaluatorSource.value).map(value => ({ value, unquotedGlob: false }));
      } else {
        candidates = powershell ? null : braceExpansionWords(segment.slice(words[index].start, words[index].end));
        if (candidates === TOO_MANY_BRACE_WORDS) {
          result.uninspectable.push('the command has brace expansions that build too many words to inspect');
          return;
        }
        candidates ||= [words[index]];
        if (stdinProgram && !evaluatorSource?.stdin) {
          candidates = candidates.concat(extractEvaluatorTokens(values[index]).map(value => ({ value, unquotedGlob: false })));
        }
      }

      for (const { value: rawWord, unquotedGlob } of candidates) {
        const colonParameter = powershell ? rawWord.match(/^[-–-―][A-Za-z][\w-]*:(.+)$/) : null;
        const rawValue = colonParameter ? colonParameter[1] : rawWord;
        const assignment = rawValue.match(assignmentPattern);
        let value = assignment && !hasApprovalPrefix(rawValue) ? assignment[1] : rawValue;
        // Windows resolves names in any case and drops trailing dots and spaces.
        if (powershell) value = trimWindowsTrailing(value);
        if (!value) continue;

        // Command extraction historically covers dotenv paths plus explicitly
        // approved paths. Other sensitive filename classes remain direct-path
        // checks; do not silently broaden the shell hooks' scope here.
        // A POSIX shell expands only unquoted glob characters, and a
        // PowerShell pattern operand (`-match '.*'`) is a regex, not a path.
        // Windows short names (`ENV~1`) resolve in PowerShell and in any
        // shell running on Windows, such as Git Bash.
        const glob = powershell
          ? !POWERSHELL_PATTERN_OPERATOR.test(values[index - 1] || '')
          : evaluatorSource?.index !== index && unquotedGlob;
        const matchOptions = { ignoreCase: powershell, glob, shortName: powershell || process.platform === 'win32' };
        const isDotenvCandidate = ((powershell ? value.toLowerCase() : value).includes('.env') || isDotenvAlias(value, matchOptions))
          && (isPrivacySensitive(value, matchOptions) || isSafeFile(value));
        if (isDotenvCandidate || hasApprovalPrefix(value)) {
          const entry = { value, field: 'command' };
          if (powershell) entry.ignoreCase = true;
          if (glob) entry.glob = true;
          if (evaluatorSource?.index !== index && isRedirectTarget(segment, words[index])) {
            entry.operation = 'write';
          }
          result.paths.push(entry);
        }
      }
    }

    if (executor) scanExecutorArguments(values.slice(executor.index + 1), executor, result, depth);
    if (stdinDialect && !stdinExecutors[segmentIndex]) {
      for (const value of values) {
        if (!/\s/.test(value)) continue;
        scanShellCommand(value, stdinDialect, result, depth + 1);
        if (stdinCmd) scanCmdCommand(value, result, depth + 1);
      }
    }
    const scriptTextIndex = powershell ? values.findIndex(value => POWERSHELL_SCRIPT_TEXT_EXECUTOR.test(value)) : -1;
    if (scriptTextIndex >= 0) {
      for (const value of values.slice(scriptTextIndex + 1)) {
        if (/\s/.test(value)) scanShellCommand(value, SHELL_DIALECT_POWERSHELL, result, depth + 1);
      }
    }
  }
}

// Brace expansion multiplies words (`{a,b}{c,d}` is four); past this many
// words, or this many characters, from one word the command is uninspectable
// rather than slow.
const MAX_BRACE_WORDS = 1024;
const MAX_BRACE_CHARS = 1 << 20;
const TOO_MANY_BRACE_WORDS = Symbol('too many brace words');
const BRACE_SEQUENCE = /^(?:(-?\d+)\.\.(-?\d+)|([A-Za-z])\.\.([A-Za-z]))(?:\.\.(-?\d+))?$/;

/**
 * The words a POSIX shell builds from one word by brace expansion: `{a,b}`
 * alternatives and `{x..y}` sequences, nested and side by side, outside
 * quotes, escapes and `${`. Each is lexed again, so its quotes are removed
 * and its glob characters are known.
 * @param {string} raw - The word as written in the command
 * @returns {Array<{value: string, unquotedGlob: boolean}>|null|symbol} null
 *   when the word has no brace expansion; TOO_MANY_BRACE_WORDS past the cap
 */
function braceExpansionWords(raw) {
  if (!raw.includes('{') || !raw.includes('}')) return null;
  const parts = parseBraceParts(raw);
  if (parts === TOO_MANY_BRACE_WORDS) return parts;
  if (parts.every(part => typeof part === 'string')) return null;
  if (braceWordCount(parts) > MAX_BRACE_WORDS) return TOO_MANY_BRACE_WORDS;
  const expanded = expandBraceParts(parts, { chars: 0 });
  if (expanded === null) return TOO_MANY_BRACE_WORDS;
  return expanded.flatMap(word => lexShellWords(word, SHELL_DIALECT_POSIX));
}

/**
 * Parse a word into literal text and brace groups, as bash reads it. One
 * pass pairs every brace outside quotes and escapes with a stack and files
 * each comma under the innermost open brace, so an unclosed `{` costs
 * nothing afterwards. A pair with no comma that is not a sequence is
 * literal text, and the braces inside it are read on their own (`{a{b,c}}`).
 * @param {string} word
 * @returns {Array<string|Array<Array>>|symbol} Parts: a string is literal
 *   text, an array is a group whose items are parts lists;
 *   TOO_MANY_BRACE_WORDS when groups nest deeper than the word cap
 */
function parseBraceParts(word) {
  const close = new Map();
  const commas = new Map();
  const open = [];
  let quote = null;
  for (let index = 0; index < word.length; index++) {
    const char = word[index];
    if (char === '\\' && quote !== "'") {
      index++;
      continue;
    }
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
    } else if (char === '{') {
      open.push(index);
    } else if (char === '}' && open.length > 0) {
      close.set(open.pop(), index);
    } else if (char === ',' && open.length > 0) {
      const top = open[open.length - 1];
      if (!commas.has(top)) commas.set(top, []);
      commas.get(top).push(index);
    }
  }
  // Every nested group adds at least one word, so nesting deeper than the
  // cap is over it; stopping there also bounds the recursion.
  const readParts = (from, to, depth) => {
    if (depth > MAX_BRACE_WORDS) return TOO_MANY_BRACE_WORDS;
    const parts = [];
    let text = from;
    let quoted = null;
    for (let index = from; index < to; index++) {
      const char = word[index];
      if (char === '\\' && quoted !== "'") {
        index++;
        continue;
      }
      if (quoted) {
        if (char === quoted) quoted = null;
        continue;
      }
      if (char === "'" || char === '"') {
        quoted = char;
        continue;
      }
      if (char !== '{' || word[index - 1] === '$' || !close.has(index)) continue;
      const end = close.get(index);
      let items = null;
      if (commas.has(index)) {
        items = [];
        let start = index + 1;
        for (const comma of [...commas.get(index), end]) {
          const item = readParts(start, comma, depth + 1);
          if (item === TOO_MANY_BRACE_WORDS) return item;
          items.push(item);
          start = comma + 1;
        }
      } else {
        items = braceSequence(word.slice(index + 1, end))?.map(item => [item]) ?? null;
      }
      if (!items) continue;
      if (index > text) parts.push(word.slice(text, index));
      parts.push(items);
      text = end + 1;
      index = end;
    }
    if (to > text) parts.push(word.slice(text, to));
    return parts;
  };
  return readParts(0, word.length, 0);
}

/**
 * The number of words a parts list expands to, stopping just past the cap.
 * @param {Array<string|Array<Array>>} parts
 * @returns {number}
 */
function braceWordCount(parts) {
  let count = 1;
  for (const part of parts) {
    if (typeof part === 'string') continue;
    let items = 0;
    for (const item of part) {
      items += braceWordCount(item);
      if (items > MAX_BRACE_WORDS) break;
    }
    count = Math.min(count * items, MAX_BRACE_WORDS + 1);
  }
  return count;
}

/**
 * Build the words of a parts list in order.
 * @param {Array<string|Array<Array>>} parts
 * @param {{chars: number}} budget - Characters built so far
 * @returns {string[]|null} null past MAX_BRACE_CHARS
 */
function expandBraceParts(parts, budget) {
  let words = [''];
  for (const part of parts) {
    if (typeof part === 'string') {
      words = words.map(word => word + part);
      budget.chars += part.length * words.length;
    } else {
      const items = [];
      for (const item of part) {
        const expanded = expandBraceParts(item, budget);
        if (expanded === null) return null;
        items.push(...expanded);
      }
      const next = [];
      for (const word of words) {
        for (const item of items) {
          next.push(word + item);
          budget.chars += word.length + item.length;
        }
      }
      words = next;
    }
    if (budget.chars > MAX_BRACE_CHARS) return null;
  }
  return words;
}

/**
 * The items of a bash brace sequence body (`1..3`, `a..e`, `1..9..2`), or
 * null when the body is not one. A sequence longer than the word cap stops
 * at the cap; the caller then fails closed.
 * @param {string} body
 * @returns {string[]|null}
 */
function braceSequence(body) {
  const match = BRACE_SEQUENCE.exec(body);
  if (!match) return null;
  const numeric = match[1] !== undefined;
  const from = numeric ? Number(match[1]) : match[3].charCodeAt(0);
  const to = numeric ? Number(match[2]) : match[4].charCodeAt(0);
  const step = Math.abs(Number(match[5] || 1)) || 1;
  const items = [];
  for (let value = from; from <= to ? value <= to : value >= to; value += from <= to ? step : -step) {
    items.push(numeric ? String(value) : String.fromCharCode(value));
    if (items.length > MAX_BRACE_WORDS) break;
  }
  return items;
}

/**
 * Join PowerShell string literals concatenated with `+` (`'.e' + 'nv'`), so a
 * file name split across literals is checked as the name it builds. A double
 * quoted literal is joined only when it expands nothing. Strings built at run
 * time (variables, `-join`, `[char]` casts) are not resolved, nor are globs a
 * tool expands itself (`find -name`, `rg -g`), brace expansion, or PowerShell
 * wildcards without a leading dot (`gc *nv`).
 * @param {string} command
 * @returns {string}
 */
function foldPowerShellStringConcatenation(command) {
  const pair = /(?:'([^']*)'|"([^"`$]*)")\s*\+\s*(?:'([^']*)'|"([^"`$]*)")/g;
  let folded = command;
  for (let previous = ''; previous !== folded;) {
    previous = folded;
    folded = folded.replace(pair, (match, a, b, c, d) => {
      const joined = (a ?? b) + (c ?? d);
      return `'${joined.replace(/'/g, "''")}'`;
    });
  }
  return folded;
}

/**
 * The index of the command a segment runs, after variable assignments and
 * command wrappers with their options and option values.
 * @param {string[]} words
 * @returns {number}
 */
function commandWordIndex(words) {
  return wrappedCommandIndex(words, parseEnvOptions);
}

/**
 * The shell a segment runs with no command argument, reading its commands
 * from the pipeline instead (`sh`, `bash -s`, `iex`, `pwsh -Command -`).
 * @param {string[]} words
 * @returns {{dialect: string, cmd?: boolean}|null}
 */
function findStdinExecutor(words) {
  const index = commandWordIndex(words);
  if (index >= words.length) return null;
  const name = executableName(words[index]);
  if (!words.slice(index + 1).every(word => /^(?:[-–-―]|\/[A-Za-z]+$)/.test(word))) return null;
  if (POSIX_SHELL_EXECUTORS.has(name) && name !== 'eval') return { dialect: SHELL_DIALECT_POSIX };
  if (POWERSHELL_EXPRESSION_EXECUTORS.has(name) || CMD_EXECUTORS.has(name) || isPowerShellHost(name)) {
    return { dialect: SHELL_DIALECT_POWERSHELL, cmd: CMD_EXECUTORS.has(name) };
  }
  return null;
}

/**
 * Find the shell executor a command segment runs, when it runs one. The
 * executor must be the command itself, after any variable assignments and
 * command wrappers (`sudo`, `env`, `nohup`, the PowerShell `&` and `.`
 * operators) with their options; an argument that merely spells `eval`
 * (`deno eval ...`) is not an executor.
 * @param {string[]} words
 * @returns {{index: number, dialect: string, powerShellHost: boolean, cmd?: boolean}|null}
 */
function findShellExecutor(words) {
  const index = commandWordIndex(words);
  if (index >= words.length - 1) return null;
  const name = executableName(words[index]);
  if (POSIX_SHELL_EXECUTORS.has(name)) {
    return { index, dialect: SHELL_DIALECT_POSIX, powerShellHost: false };
  }
  if (POWERSHELL_EXPRESSION_EXECUTORS.has(name) || CMD_EXECUTORS.has(name) || isPowerShellHost(name)) {
    return { index, dialect: SHELL_DIALECT_POWERSHELL, powerShellHost: isPowerShellHost(name), cmd: CMD_EXECUTORS.has(name) };
  }
  return null;
}

/**
 * Scan what a shell executor runs. Every argument is scanned as a command in
 * the executor's syntax (an argument that is not a command line only yields
 * the words it already had). A `-EncodedCommand` value among a PowerShell
 * host's own switches is decoded first; one that cannot be decoded, or the
 * `-EncodedCommand:value` spelling, makes the command uninspectable.
 * @param {string[]} args - The words after the executor
 * @param {{dialect: string, powerShellHost: boolean, cmd?: boolean}} executor
 * @param {{paths: Array<Object>, uninspectable: string[], substitutionScan: {scanned: number}, scannedCommands: Set<string>, scannedChars: number}} result
 * @param {number} depth
 */
function scanExecutorArguments(args, executor, result, depth) {
  const { dialect: innerDialect, powerShellHost } = executor;
  const encoded = powerShellHost ? findPowerShellEncodedCommand(args) : null;
  if (encoded?.inline) {
    result.uninspectable.push('PowerShell does not run the -EncodedCommand:value spelling as an encoded command; pass the value as a separate argument');
  } else if (encoded) {
    const decoded = decodePowerShellEncodedCommand(encoded.value);
    if (decoded === null) {
      // Behind an ambiguous switch the value may be a script's own argument;
      // one that does not decode runs nothing as a command on either host.
      if (!encoded.ambiguous) result.uninspectable.push('the PowerShell -EncodedCommand value could not be decoded');
    } else {
      scanShellCommand(decoded, SHELL_DIALECT_POWERSHELL, result, depth + 1);
    }
  }
  for (let index = 0; index < args.length; index++) {
    if (encoded && index >= encoded.index && index < encoded.index + encoded.length) continue;
    const arg = args[index];
    // Option names (`-c`, `-NoProfile`, `/c`) are not command lines.
    if (/^(?:[-–-―]|\/{1,2}[A-Za-z]$)/.test(arg) && !/\s/.test(arg)) continue;
    scanShellCommand(arg, innerDialect, result, depth + 1);
    // cmd.exe has no single-quoted strings, so the PowerShell reading above
    // can hide the commands after an apostrophe; cmd's own reading is added.
    if (executor.cmd) scanCmdCommand(arg, result, depth + 1);
  }
}

/**
 * Scan a command line the way cmd.exe reads it: `"` toggles quoting, `'` is
 * a plain character, `^` escapes the next character outside quotes, and `&`,
 * `&&`, `||`, `|` and a newline separate commands. Each command is rewritten
 * with every word single-quoted for PowerShell, which reads such a word as
 * the same text, and scanned in that dialect.
 * @param {string} command
 * @param {Object} result - Collector, as scanShellCommand
 * @param {number} depth
 */
function scanCmdCommand(command, result, depth) {
  for (const line of cmdCommandLines(command)) {
    if (result.uninspectable.length > 0) return;
    scanShellCommand(line, SHELL_DIALECT_POWERSHELL, result, depth);
  }
}

/**
 * Split a cmd.exe command line into its commands, each rewritten as
 * PowerShell text whose words read as cmd's words (quotes removed, `^`
 * escapes applied). `<`, `>`, `(` and `)` outside quotes stay operators;
 * cmd's other argument delimiters (`,`, `;`, `=`) also end a word.
 * @param {string} command
 * @returns {string[]}
 */
function cmdCommandLines(command) {
  const lines = [];
  let parts = [];
  let word = null;
  let quoted = false;
  const endWord = () => {
    if (word !== null) parts.push(`'${word.replace(/'/g, "''")}'`);
    word = null;
  };
  const endLine = () => {
    endWord();
    if (parts.length) lines.push(parts.join(' '));
    parts = [];
  };
  for (let index = 0; index < command.length; index++) {
    const char = command[index];
    if (char === '"') {
      quoted = !quoted;
      word ??= '';
    } else if (quoted) {
      word += char;
    } else if (char === '^' && index + 1 < command.length) {
      word = (word ?? '') + command[++index];
    } else if (char === '&' || char === '|' || char === '\n' || char === '\r') {
      if (command[index + 1] === char) index++;
      endLine();
    } else if ('<>()'.includes(char)) {
      endWord();
      parts.push(char);
    } else if (' \t,;='.includes(char)) {
      endWord();
    } else {
      word = (word ?? '') + char;
    }
  }
  endLine();
  return lines;
}

/**
 * Collect the paths a tool input names, and the reasons its command cannot be
 * inspected.
 * @param {Object} toolInput
 * @param {string} [toolName]
 * @returns {{paths: Array<{value: string, field: string, operation?: string, ignoreCase?: boolean}>, uninspectable: string[], substitutionScan: {scanned: number}, scannedCommands: Set<string>, scannedChars: number}}
 */
function analyzeToolInput(toolInput, toolName) {
  const result = { paths: [], uninspectable: [], substitutionScan: { scanned: 0 }, scannedCommands: new Set(), scannedChars: 0, commandsTrusted: true };
  if (!toolInput) return result;

  if (toolInput.file_path) result.paths.push({ value: toolInput.file_path, field: 'file_path' });
  if (toolInput.path) result.paths.push({ value: toolInput.path, field: 'path' });
  if (toolInput.pattern) result.paths.push({ value: toolInput.pattern, field: 'pattern' });

  if (typeof toolInput.command === 'string') {
    // A patch header names a file in both cases: as the patch tool's input, or
    // inside a shell command (for example an apply_patch heredoc).
    for (const patchPath of extractPatchPaths(toolInput.command)) result.paths.push(patchPath);
    if (!isPatchTool(toolName)) {
      try {
        scanShellCommand(toolInput.command, shellDialect(toolName), result, 0);
      } catch (error) {
        // Fail closed: a reader error (a stack overflow on deep nesting, a
        // budget it throws on) must not reach the hook's allow-on-error
        // catch and let the whole command through.
        result.uninspectable.push(`the command could not be read (${readerErrorDetail(error)})`);
      }
    }
  }

  result.paths = result.paths.filter(p => p.value);
  return result;
}

/**
 * One bounded line describing a reader error. Never throws, so the fail-closed
 * catch above cannot itself reach the hook's allow-on-error path.
 * @param {unknown} error
 * @returns {string}
 */
function readerErrorDetail(error) {
  let detail = 'unknown error';
  try {
    detail = String((error && error.message) || error || 'unknown error');
  } catch (_) {
    detail = 'unprintable error';
  }
  return detail.split(/\r?\n/, 1)[0].slice(0, 240);
}

/**
 * Name the file operation a tool performs on a direct path argument.
 * Provider-neutral: covers the shared tool vocabulary every adapter projects.
 * @param {string} toolName
 * @returns {'read'|'write'|'edit'}
 */
function toolOperation(toolName) {
  const name = String(toolName || '').toLowerCase();
  if (name === 'write') return 'write';
  if (name === 'edit' || name === 'multiedit' || name === 'notebookedit') return 'edit';
  return 'read';
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// The approved path is the shell-unescaped value, while the command still holds
// the raw text: `C:\Users\x\.env` in Bash unescapes to `C:Usersx.env`. Let an
// escape character (POSIX backslash or PowerShell backtick) precede any
// character so the marker is found in front of the raw spelling.
function rawPathPattern(value) {
  return Array.from(value, char => `[\\\\\`]?${escapeRegExp(char)}`).join('');
}

/**
 * Remove approval markers from the tool input so the tool receives the real
 * path. Only markers that directly precede one of the given approved paths are
 * removed; unrelated text is left untouched.
 *
 * @param {Object} toolInput - Original tool input
 * @param {string[]} approvedPaths - Paths (without marker) approved for this call
 * @returns {Object} A shallow copy of toolInput with markers removed
 */
function stripApprovalMarkers(toolInput, approvedPaths) {
  const updated = { ...toolInput };
  for (const field of ['file_path', 'path', 'pattern']) {
    if (typeof updated[field] === 'string') updated[field] = stripApprovalPrefix(updated[field]);
  }
  if (typeof updated.command === 'string') {
    let command = updated.command;
    for (const approvedPath of new Set(approvedPaths)) {
      const marker = new RegExp(
        `(^|[\\s'"‘-„=<>(|;&\`:])${escapeRegExp(APPROVED_PREFIX)}(?=["'‘-„]?${rawPathPattern(approvedPath)}(?:$|[\\s'"‘-„<>()|;&\`,]))`,
        'gm'
      );
      command = command.replace(marker, '$1');
    }
    updated.command = command;
  }
  return updated;
}

/**
 * Check whether the user turned the privacy guard off in their AgentKit config.
 *
 * Only an explicit `privacyBlock: false` disables it. Anything else — no
 * setting, an unreadable config, no `ak` on the host — leaves the guard on:
 * this is the check that stands between the model and a `.env`, so the failure
 * direction has to be "keep blocking", never "assume they meant off".
 *
 * @param {object} [options]
 * @param {string} [options.cwd] - Project scope for the resolve.
 * @returns {boolean} true if privacy block should be skipped
 */
function isPrivacyBlockDisabled(options) {
  const prefs = resolvePrefs(options);
  return Boolean(prefs) && prefs.privacyBlock === false;
}

/**
 * Build the provider-neutral approval question for a blocked access. Each
 * runtime presents it through its own ask-user capability.
 * @param {string} filePath - Blocked file path
 * @param {'read'|'write'|'edit'} [operation='read'] - Blocked operation
 * @param {string} [cwd] - Directory the path is relative to; when given, the
 *   question names the resolved absolute path so the user sees which file it is.
 * @param {{files: string[], patterns: string[]}} [projectIgnore] - Untrusted
 *   project `.akignore` rules that would skip this path; the question then
 *   shows them and also asks to trust them.
 * @returns {Object} Prompt data object
 */
function buildPromptData(filePath, operation = 'read', cwd, projectIgnore) {
  const basename = path.basename(filePath);
  const resolvedPath = cwd ? path.resolve(cwd, filePath) : filePath;
  const trustOffer = Boolean(projectIgnore?.files?.length);
  const text = trustOffer
    ? `I need to ${operation} "${basename}" (${resolvedPath}), which may contain sensitive data (API keys, passwords, tokens). `
      + `This project's .akignore (${projectIgnore.files.join(', ')}) allows it, but those rules come with the repository and are not trusted yet. `
      + `Approving also trusts these rules, which skip the privacy check for every project path they match until the files change: ${formatIgnoreRules(projectIgnore.patterns)}. `
      + 'Do you approve this access and trust these rules?'
    : `I need to ${operation} "${basename}" (${resolvedPath}), which may contain sensitive data (API keys, passwords, tokens). Do you approve this one time?`;
  return {
    type: 'PRIVACY_PROMPT',
    file: filePath,
    resolvedPath,
    basename: basename,
    operation,
    question: {
      header: 'File Access',
      text,
      options: [
        trustOffer
          ? { label: 'Yes, approve and trust', description: `Allow this ${operation} of ${basename} and apply this project's .akignore rules until they change` }
          : { label: 'Yes, approve once', description: `Allow one ${operation} of ${basename}` },
        { label: 'No, skip this file', description: 'Continue without accessing this file' }
      ]
    }
  };
}

const MAX_SHOWN_IGNORE_RULES = 20;
const MAX_SHOWN_RULE_LENGTH = 120;

// The approval question lists every rule it asks the user to trust; trust is
// not offered for rules too many or too long to show in full.
function rulesFitQuestion(patterns = []) {
  return patterns.length <= MAX_SHOWN_IGNORE_RULES
    && patterns.every(rule => rule.length <= MAX_SHOWN_RULE_LENGTH);
}

function formatIgnoreRules(patterns = []) {
  return patterns.map(rule => JSON.stringify(rule)).join(', ');
}

// ═══════════════════════════════════════════════════════════════════════════
// MAIN ENTRY POINT
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Collect every privacy-sensitive access a tool call makes, de-duplicated by
 * path, operation, and whether the approval marker was written.
 * @param {string} toolName
 * @param {Array<{value: string, field: string, operation?: string, ignoreCase?: boolean}>} paths
 *   The paths the call names, as analyzeToolInput collects them
 * @returns {Array<{filePath: string, operation: string, approvalClaimed: boolean}>}
 */
function collectSensitiveAccesses(toolName, paths) {
  const accesses = [];
  const seen = new Set();
  const defaultOperation = toolOperation(toolName);
  for (const { value, field, operation, ignoreCase, glob } of paths) {
    if (!isPrivacySensitive(value, { ignoreCase, glob })) continue;
    const approvalClaimed = Boolean(hasApprovalPrefix(value));
    const access = {
      filePath: stripApprovalPrefix(value),
      operation: operation || (field === 'command' ? 'read' : defaultOperation),
      approvalClaimed,
      fromCommand: field === 'command',
    };
    const key = JSON.stringify([access.filePath, access.operation, approvalClaimed]);
    if (seen.has(key)) continue;
    seen.add(key);
    accesses.push(access);
  }
  return accesses;
}

/**
 * Check if a tool call accesses privacy-sensitive files.
 *
 * Every first access is blocked, on every tool and every runtime. A retry is
 * allowed only when each sensitive path carries the approval marker AND the
 * caller confirms a matching pending grant through `isGranted`. A marker alone
 * is never accepted: the model can write it without asking anyone. The grant
 * makes approval cooperative and single-use; it is not proof of user consent.
 *
 * @param {Object} params
 * @param {string} params.toolName - Name of tool (Read, Write, Bash, PowerShell, apply_patch, etc.)
 * @param {Object} params.toolInput - Tool input with file_path, path, command, etc.
 * @param {Object} [params.options]
 * @param {boolean} [params.options.disabled] - Skip checks if true
 * @param {string} [params.options.cwd] - Project scope for the preference resolve
 * @param {(access: {filePath: string, operation: string}) => boolean} [params.options.isGranted]
 *   Reports whether a pending allow-once grant matches the access. Defaults to
 *   no grant, so a marker without a grant is blocked.
 * @param {Object} [params.options.akignore] - Loaded `.akignore` rules
 *   (lib/akignore.cjs). Accesses they skip are dropped; a skip by untrusted
 *   project rules keeps the access guarded and adds `projectIgnoreTrust` to
 *   the result, and a skip by trusted project rules is listed in
 *   `projectSkipped` so the caller can surface it.
 * @param {boolean} [params.options.offerTrust=true] - Whether an approval
 *   can record trust in project rules; when false the question never offers it.
 * @param {ReturnType<typeof analyzeToolInput>} [params.options.analysis] - The
 *   result of analyzeToolInput for this same toolInput and toolName, when the
 *   caller already has it.
 * A command that cannot be inspected (an undecodable PowerShell
 * `-EncodedCommand`, executors or substitutions nested past the inspection
 * depth, or more text than the size and scan caps allow) is blocked with
 * `uninspectable: true` and no accesses.
 *
 * @returns {{
 *   blocked: boolean,
 *   uninspectable?: boolean,
 *   approved?: boolean,
 *   filePath?: string,
 *   operation?: string,
 *   accesses?: Array<{filePath: string, operation: string, approvalClaimed: boolean}>,
 *   reason?: string,
 *   suspicious?: boolean,
 *   promptData?: Object,
 *   projectIgnoreTrust?: {projectRoot: string, digest: string, files: string[]},
 *   projectSkipped?: Array<{filePath: string, operation: string}>
 * }}
 */
function checkPrivacy({ toolName, toolInput, options = {} }) {
  const { disabled, cwd, isGranted = () => false, akignore, offerTrust = true, analysis } = options;

  // Check if disabled via options or config
  if (disabled || isPrivacyBlockDisabled({ cwd })) {
    return { blocked: false };
  }

  const { paths, uninspectable } = analysis || analyzeToolInput(toolInput, toolName);
  // A command whose effect cannot be read cannot be cleared: block it. No
  // approval applies, because there is no path to approve.
  if (uninspectable.length > 0) {
    return {
      blocked: true,
      uninspectable: true,
      accesses: [],
      reason: `Command cannot be checked for sensitive file access: ${uninspectable[0]}`,
    };
  }

  const { accesses, projectSkipped } = applyAkignore(
    collectSensitiveAccesses(toolName, paths),
    akignore,
    typeof toolInput?.command !== 'string' || SIMPLE_READ_COMMAND.test(toolInput.command),
  );
  if (accesses.length === 0) {
    return projectSkipped.length > 0 ? { blocked: false, projectSkipped } : { blocked: false };
  }

  const pending = accesses.filter(access => !(access.approvalClaimed && isGranted(access)));
  if (pending.length === 0) {
    const approved = {
      blocked: false,
      approved: true,
      filePath: accesses[0].filePath,
      operation: accesses[0].operation,
      accesses,
      suspicious: accesses.some(access => isSuspiciousPath(access.filePath))
    };
    if (projectSkipped.length > 0) approved.projectSkipped = projectSkipped;
    return approved;
  }

  // Ask about the path the project rules would skip, so the trust offer
  // describes the file it names.
  // Trust is offered only when the question can show every rule in full.
  const offered = offerTrust && rulesFitQuestion(akignore?.projectPatterns)
    ? pending.find(access => access.projectIgnorePending)
    : undefined;
  const first = offered || pending[0];
  const projectIgnoreTrust = offered
    ? {
      projectRoot: akignore.projectRoot,
      digest: akignore.projectDigest,
      files: akignore.projectFiles,
      patterns: akignore.projectPatterns,
    }
    : null;
  const result = {
    blocked: true,
    filePath: first.filePath,
    operation: first.operation,
    accesses: pending,
    reason: `Sensitive file ${first.operation} requires user approval`,
    promptData: buildPromptData(first.filePath, first.operation, cwd, projectIgnoreTrust)
  };
  if (projectIgnoreTrust) result.projectIgnoreTrust = projectIgnoreTrust;
  return result;
}

/**
 * Drop the accesses `.akignore` rules skip. User-scope rules apply directly;
 * project-scope rules apply only once the user trusted their content, and
 * until then the access stays guarded and is marked so the approval question
 * can offer that trust. A path written with the approval marker keeps the
 * grant flow, so the marker never reaches the tool. Paths from a command are
 * skipped only when the command is a simple read, so they are relative to
 * the directory the rules were resolved against.
 * @param {Array<{filePath: string, approvalClaimed: boolean, fromCommand: boolean}>} accesses
 * @param {ReturnType<import('./akignore.cjs')['loadAkignore']>} [akignore]
 * @param {boolean} [commandSkippable]
 * @returns {{accesses: Array<Object>, projectSkipped: Array<Object>}}
 */
function applyAkignore(accesses, akignore, commandSkippable) {
  if (!akignore) return { accesses, projectSkipped: [] };
  const guarded = [];
  const projectSkipped = [];
  for (const access of accesses) {
    const skippable = !access.approvalClaimed && (!access.fromCommand || commandSkippable);
    const scope = skippable ? akignore.allowedBy(access.filePath) : null;
    if (scope === 'user') continue;
    if (scope === 'project' && akignore.projectTrusted) {
      projectSkipped.push(access);
      continue;
    }
    guarded.push(scope === 'project' ? { ...access, projectIgnorePending: true } : access);
  }
  return { accesses: guarded, projectSkipped };
}

// ═══════════════════════════════════════════════════════════════════════════
// EXPORTS
// ═══════════════════════════════════════════════════════════════════════════

module.exports = {
  // Main entry point
  checkPrivacy,

  // Helper functions (for testing and direct use)
  isSafeFile,
  isPrivacySensitive,
  hasApprovalPrefix,
  stripApprovalPrefix,
  isSuspiciousPath,
  extractPaths,
  analyzeToolInput,
  isPatchTool,
  toolOperation,
  stripApprovalMarkers,
  isPrivacyBlockDisabled,
  buildPromptData,

  // Constants
  APPROVED_PREFIX,
  SAFE_PATTERNS,
  PRIVACY_PATTERNS
};
