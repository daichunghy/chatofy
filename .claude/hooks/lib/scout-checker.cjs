#!/usr/bin/env node
/**
 * scout-checker.cjs - Facade for scout-block modules
 *
 * Provides unified interface to scout-block/* modules for reuse in both
 * Claude hooks and OpenCode plugins.
 *
 * @module scout-checker
 */

const fs = require('fs');
const path = require('path');

// Import scout-block modules
const { loadPatterns, createMatcher, matchPath, createMatchBudget } = require('../scout-block/pattern-matcher.cjs');
const {
  extractFromToolInput,
  definesTestCommand,
  createTestOperandState,
  testOperandPaths,
  readHeredocDelimiter,
  heredocWordSpanEnd,
  readParenBody,
  oddDollarRun,
  closesArithmetic,
  unmodelledHeredocs,
  skipHeredocBodies,
  substitutionReadingOn,
  withBaseSubstitutionReading,
  tokenizeShell,
  opensAnsiCQuote,
  createExpansionTracker,
  readBacktickBody,
  COMMENT_START_AFTER
} = require('../scout-block/path-extractor.cjs');
const { detectBroadPatternIssue } = require('../scout-block/broad-pattern-detector.cjs');
const { unescapeShellWord, commandWordIndex } = require('./command-wrappers.cjs');

// ═══════════════════════════════════════════════════════════════════════════
// COMMAND PATTERNS
// ═══════════════════════════════════════════════════════════════════════════

// Build command allowlist - these are allowed even if they contain blocked paths
// Handles flags and filters: npm build, pnpm --filter web run build, yarn workspace app build
const BUILD_COMMAND_PATTERN = /^(npm|pnpm|yarn|bun)\s+([^\s]+\s+)*(run\s+)?(build|test|lint|dev|start|install|ci|add|remove|update|publish|pack|init|create|exec)/;

// Tool commands - JS/TS, Go, Rust, Java, .NET, containers, IaC, Python, Ruby, PHP, Deno, Elixir
const TOOL_COMMAND_PATTERN = /^(\.\/)?(npx|pnpx|bunx|tsc|esbuild|vite|webpack|rollup|turbo|nx|jest|vitest|mocha|eslint|prettier|go|cargo|make|mvn|mvnw|gradle|gradlew|dotnet|docker|podman|kubectl|helm|terraform|ansible|bazel|cmake|sbt|flutter|swift|ant|ninja|meson|python3?|pip|uv|deno|bundle|rake|gem|php|composer|ruby|mix|elixir)/;

// Allow execution from .venv/bin/ or venv/bin/ (Unix) and .venv/Scripts/ or venv/Scripts/ (Windows)
const VENV_EXECUTABLE_PATTERN = /(^|[\/\\])\.?venv[\/\\](bin|Scripts)[\/\\]/;

// Allow Python venv creation commands (cross-platform):
// - python/python3 -m venv (Unix/macOS/Windows)
// - py -m venv (Windows py launcher, supports -3, -3.11, etc.)
// - uv venv (fast Rust-based Python package manager)
// - virtualenv (legacy but still widely used)
const VENV_CREATION_PATTERN = /^(python3?|py)\s+(-[\w.]+\s+)*-m\s+venv\s+|^uv\s+venv(\s|$)|^virtualenv\s+/;

// Command-prefix stripping (env assignments, then one wrapper, then env
// assignments again: `sudo env VAR=x cmd`).
const ENV_ASSIGNMENT_PREFIX_PATTERN = /^(\w+=\S+\s+)+/;
const COMMAND_WRAPPER_PREFIX_PATTERN = /^(sudo|env|nice|nohup|time|timeout)\s+/;

// POSIX-shell forms of the patterns above. `\s` also matches U+00A0 and other
// Unicode spaces, which bash keeps inside a word, so
// `X=1<U+00A0>npm cat node_modules/a test` would look like an env assignment
// followed by `npm ... test` while bash reads `X=1<U+00A0>npm` as one
// assignment word and runs `cat`. Only space and tab separate words there.
// TOOL_COMMAND_PATTERN matches no whitespace, so both dialects share it.
const POSIX_PATTERNS = {
  build: /^(npm|pnpm|yarn|bun)[ \t]+([^ \t]+[ \t]+)*(run[ \t]+)?(build|test|lint|dev|start|install|ci|add|remove|update|publish|pack|init|create|exec)/,
  tool: TOOL_COMMAND_PATTERN,
  venvCreation: /^(python3?|py)[ \t]+(-[\w.]+[ \t]+)*-m[ \t]+venv[ \t]+|^uv[ \t]+venv([ \t]|$)|^virtualenv[ \t]+/,
  // A quoted value keeps its blanks (`FOO='x npm run build' cat a` runs
  // `cat`), so a quote runs to its closing quote. A value with a
  // substitution, a backtick, `${`, `$[`, ANSI-C `$'...'` or an unquoted `(`
  // is not read here (a quote inside `$( )` does not end the outer string),
  // so no prefix is stripped and the line is checked as written.
  envAssignment: /^(\w+=(?:'[^']*'|"(?:\\[^`]|[^"\\$`]|\$(?![({[]))*"|\\[^`]|[^ \t'"\\$`()]|\$(?![({['"]))+[ \t]+)+/,
  wrapper: /^(sudo|env|nice|nohup|time|timeout)[ \t]+/
};

const POWERSHELL_PATTERNS = {
  build: BUILD_COMMAND_PATTERN,
  tool: TOOL_COMMAND_PATTERN,
  venvCreation: VENV_CREATION_PATTERN,
  envAssignment: ENV_ASSIGNMENT_PREFIX_PATTERN,
  wrapper: COMMAND_WRAPPER_PREFIX_PATTERN
};

// ═══════════════════════════════════════════════════════════════════════════
// SHELL DIALECTS
// ═══════════════════════════════════════════════════════════════════════════

// Claude Code exposes two command tools with the same `tool_input.command`
// shape: Bash (POSIX shell syntax, Git Bash on Windows) and PowerShell. The
// shell guards apply one policy to both; only the lexical rules differ. The
// difference that matters most for parsing is the escape character: a POSIX
// shell escapes with a backslash, PowerShell escapes with a backtick and
// treats a backslash as an ordinary path separator (`type C:\proj\.env`).
// Any other tool name parses as POSIX, which keeps every other runtime's
// shell tool on the behavior it already had.
const SHELL_DIALECT_POSIX = 'posix';
const SHELL_DIALECT_POWERSHELL = 'powershell';

/** Tools whose `tool_input.command` is a shell command line. */
const SHELL_TOOL_NAMES = Object.freeze(['Bash', 'PowerShell']);

/**
 * @param {unknown} toolName
 * @returns {boolean} true when the tool runs `tool_input.command` in a shell
 */
function isShellTool(toolName) {
  return SHELL_TOOL_NAMES.includes(toolName);
}

/**
 * The syntax a tool's command line is written in.
 * @param {unknown} toolName
 * @returns {'posix'|'powershell'}
 */
function shellDialect(toolName) {
  return toolName === 'PowerShell' ? SHELL_DIALECT_POWERSHELL : SHELL_DIALECT_POSIX;
}

/**
 * The character that escapes the next one outside single quotes.
 * @param {string} [dialect]
 * @returns {string}
 */
function shellEscapeChar(dialect) {
  return dialect === SHELL_DIALECT_POWERSHELL ? '`' : '\\';
}

// PowerShell accepts typographic quotes and dashes wherever it accepts the
// ASCII ones, so `gc “.env”` and `gc –Path:.env` are ordinary commands there.
const POWERSHELL_SINGLE_QUOTES = '‘’‚‛';
const POWERSHELL_DOUBLE_QUOTES = '“”„';
const POWERSHELL_DASHES = '–—―';
// Escape sequences PowerShell decodes inside double-quoted strings. `e (ESC)
// is left out: Windows PowerShell 5.1 reads it as a literal `e`, so decoding
// it would hide paths such as .`env from the guard.
const POWERSHELL_CHARACTER_ESCAPES = Object.freeze({
  0: '\0', a: '\x07', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v',
});
// Characters that end or change a PowerShell bare word unless escaped.
const POWERSHELL_BAREWORD_SYNTAX = /[\s'"`$;|&(){}@,<>#‘-„]/;

/**
 * Decode the PowerShell escape sequence at a backtick: `` `u{XXXX} `` or one
 * of the character escapes (`` `n ``, `` `t ``, ...).
 * @param {string} source
 * @param {number} index - Offset of the backtick
 * @returns {{value: string, length: number}|null} The decoded text and the
 *   source length it replaces; null when the backtick only escapes the next
 *   character literally
 */
function decodePowerShellEscape(source, index) {
  const next = source[index + 1];
  const unicode = next === 'u' ? source.slice(index + 2).match(/^\{([0-9A-Fa-f]{1,6})\}/) : null;
  const codePoint = unicode ? parseInt(unicode[1], 16) : -1;
  if (codePoint >= 0 && codePoint <= 0x10ffff) {
    return { value: String.fromCodePoint(codePoint), length: 2 + unicode[0].length };
  }
  if (Object.prototype.hasOwnProperty.call(POWERSHELL_CHARACTER_ESCAPES, next)) {
    return { value: POWERSHELL_CHARACTER_ESCAPES[next], length: 2 };
  }
  return null;
}

// PowerShell skips any whitespace it knows (tab, VT, FF, NBSP, U+0085 and
// Unicode separators) between `@'` and the line break that opens the body.
// Sticky, so it matches at an offset without copying the rest of the command.
const POWERSHELL_HERE_STRING_OPENER_AT = /[ \t\v\f\u00a0\u0085\p{Z}]*(?:\r\n?|\n)/uy;

/**
 * Find the here-string that opens at `index` (`@'` or `@"` followed by the end
 * of the line). The body runs to the first line that starts with the matching
 * `'@` or `"@`, as PowerShell requires.
 * @param {string} source
 * @param {number} index - Offset of the `@`
 * @param {ReturnType<typeof createHereStringCloserFinder>} findCloser - Closer
 *   finder created for this `source`
 * @returns {{quote: string, body: string, end: number}|null} `end` is the
 *   offset just past the closing marker; null when no here-string opens here
 *   or it is never closed
 */
function matchHereString(source, index, findCloser) {
  const quote = source[index + 1];
  if (source[index] !== '@' || (quote !== "'" && quote !== '"')) return null;
  POWERSHELL_HERE_STRING_OPENER_AT.lastIndex = index + 2;
  const opener = POWERSHELL_HERE_STRING_OPENER_AT.exec(source);
  if (!opener) return null;
  const bodyStart = index + 2 + opener[0].length;
  const close = findCloser(quote, bodyStart - 1);
  if (!close) return null;
  const body = close.index < bodyStart ? '' : source.slice(bodyStart, close.index);
  return { quote, body, end: close.index + close.length };
}

/**
 * Return a function that finds the first here-string closer (a line break,
 * then `'@` or `"@`) at or after an offset of `source`. It keeps its last
 * answer per quote, so a later search that answer still covers, including
 * "no closer after here" for an unclosed opener, does not rescan the command.
 * @param {string} source
 * @returns {(quote: string, from: number) => ({index: number, length: number}|null)}
 */
function createHereStringCloserFinder(source) {
  const last = {};
  return (quote, from) => {
    const cached = last[quote];
    if (cached && from >= cached.from && (cached.match === null || from <= cached.match.index)) {
      return cached.match;
    }
    const closer = new RegExp(`(?:\\r\\n?|\\n)${quote}@`, 'g');
    closer.lastIndex = from;
    const found = closer.exec(source);
    const match = found ? { index: found.index, length: found[0].length } : null;
    last[quote] = { from, match };
    return match;
  };
}

/**
 * Rewrite a here-string body as an ordinary quoted string with the same value.
 * @param {string} quote - `'` or `"`
 * @param {string} body
 * @returns {string}
 */
function quoteHereStringBody(quote, body) {
  if (quote === "'") return `'${body.replace(/'/g, "''")}'`;
  let quoted = '"';
  for (let index = 0; index < body.length; index++) {
    const char = body[index];
    if (char === '`' && index + 1 < body.length) {
      quoted += char + body[++index];
    } else {
      quoted += char === '"' ? '`"' : char;
    }
  }
  return `${quoted}"`;
}

/**
 * Rewrite PowerShell syntax that names the same value in another spelling, so
 * the guards' lexers only have to know the plain form: typographic quotes
 * become ASCII quotes, here-strings become quoted strings, a backtick line
 * continuation becomes a space, a Unicode dash that starts a word becomes `-`,
 * and the escape sequences of double-quoted strings (`` `n ``, `` `u{2e} ``)
 * are decoded. A block comment becomes a blank; its text, with the
 * characters that could open a string, group or variable or join two lines
 * blanked, is appended to `comments` when given, for the caller to check as
 * lines of their own.
 * @param {string} command
 * @param {string[]} [comments]
 * @returns {string}
 */
function normalizePowerShellCommand(command, comments) {
  let source = '';
  for (const char of command) {
    if (POWERSHELL_SINGLE_QUOTES.includes(char)) source += "'";
    else if (POWERSHELL_DOUBLE_QUOTES.includes(char)) source += '"';
    else source += char;
  }
  const state = { normalized: '', quote: null, outer: [], depth: 0, bracesUnclosed: false, comments: [] };
  normalizePowerShellText(source, state, createHereStringCloserFinder(source));
  if (comments) {
    for (const comment of state.comments) comments.push(comment.replace(POWERSHELL_BLOCK_COMMENT_SYNTAX, ' '));
  }
  return state.normalized;
}

// Characters before which a PowerShell `#` starts a new token, so a comment.
// After `=`, `:` (`-Name:#`) or a closing quote PowerShell may start one too;
// there the comment is also read this way, which keeps its words checked.
const POWERSHELL_COMMENT_AFTER = /[\s\u0085;,|&(){}=:'"]/;
// Characters with syntax inside a PowerShell line comment or `--%` text,
// blanked there so they open no string, group or variable for the lexers.
const POWERSHELL_COMMENT_SYNTAX = /['"`$(){}@<>]/g;
// Characters blanked in a block comment's text, which is checked as lines of
// its own: line-comment syntax and `#`.
const POWERSHELL_BLOCK_COMMENT_SYNTAX = /['"`$(){}@<>#\u0085]/g;
// Drives of `${drive:name}` that are not files (`${env:PATH}`, `${script:x}`).
const POWERSHELL_NON_FILE_DRIVES = new Set([
  'env', 'variable', 'function', 'alias', 'global', 'script', 'local', 'private', 'using', 'workflow'
]);

/**
 * Read a PowerShell braced variable `${...}` starting at its `$`. The name is
 * literal up to the first unescaped `}` (quotes in it open nothing). A name
 * with a drive (`${c:node_modules/x.js}`) reads that item, so it is
 * rewritten as the equivalent `$(Get-Content '...')` for the lexers to check;
 * any other name has its quotes blanked.
 * @param {string} source
 * @param {number} start - Index of the `$`
 * @returns {{text: string, end: number}|null} end is the index after `}`
 */
function readPowerShellBracedVariable(source, start) {
  let name = '';
  let i = start + 2;
  while (i < source.length && source[i] !== '}') {
    if (source[i] === '`' && i + 1 < source.length) i++;
    name += source[i++];
  }
  if (i >= source.length) return null;
  const drive = /^([A-Za-z]\w*):(.+)$/s.exec(name);
  if (drive && !POWERSHELL_NON_FILE_DRIVES.has(drive[1].toLowerCase())) {
    return { text: `$(Get-Content '${drive[2].replace(/'/g, "''")}')`, end: i + 1 };
  }
  return { text: `\${${name.replace(/['"`]/g, '_')}}`, end: i + 1 };
}

/**
 * The scanner behind normalizePowerShellCommand. It appends to
 * `state.normalized` and carries the open quote in `state.quote`, so a
 * rewritten here-string is scanned in place of the original text without
 * rebuilding the command, and normalization stays linear in its length.
 * @param {string} source - Command text with ASCII quotes
 * @param {{normalized: string, quote: string|null}} state
 * @param {ReturnType<typeof createHereStringCloserFinder>|null} findCloser -
 *   Closer finder for `source`; null for a rewritten here-string, which is
 *   quoted text throughout
 */
function normalizePowerShellText(source, state, findCloser) {
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (state.quote === "'") {
      state.normalized += char;
      if (char === "'") state.quote = null;
      continue;
    }
    if (char === '$' && source[index + 1] === '{' && findCloser && !state.bracesUnclosed) {
      // A braced variable name is literal text in code and in "...". Once
      // one has no `}`, no later one has either: none is read again.
      const braced = readPowerShellBracedVariable(source, index);
      if (!braced) state.bracesUnclosed = true;
      if (braced) {
        state.normalized += braced.text;
        index = braced.end - 1;
        continue;
      }
    }
    if (state.quote === '"' && char === '$' && source[index + 1] === '(' && findCloser) {
      // A subexpression in "..." is script, with its own quotes and
      // comments, up to its matching `)`.
      state.outer.push(state.depth);
      state.quote = null;
      state.depth = 0;
      state.normalized += '$(';
      index++;
      continue;
    }
    if (state.quote === '"') {
      if (char === '`' && index + 1 < source.length) {
        const escape = decodePowerShellEscape(source, index);
        if (escape) {
          state.normalized += /["`]/.test(escape.value) ? `\`${escape.value}` : escape.value;
          index += escape.length - 1;
        } else {
          state.normalized += char + source[++index];
        }
        continue;
      }
      state.normalized += char;
      if (char === '"') state.quote = null;
      continue;
    }
    if (char === '`' && index + 1 < source.length) {
      const next = source[index + 1];
      let continuation = 0;
      if (next === '\n') continuation = 1;
      else if (next === '\r') continuation = source[index + 2] === '\n' ? 2 : 1;
      const escape = continuation ? null : decodePowerShellEscape(source, index);
      if (continuation) {
        state.normalized += ' ';
        index += continuation;
      } else if (escape) {
        // A bare word decodes the same escapes; a decoded character with
        // syntax of its own stays escaped so it remains part of the word.
        state.normalized += POWERSHELL_BAREWORD_SYNTAX.test(escape.value) ? `\`${escape.value}` : escape.value;
        index += escape.length - 1;
      } else {
        state.normalized += char + source[++index];
      }
      continue;
    }
    if (char === '@' && findCloser) {
      const hereString = matchHereString(source, index, findCloser);
      if (hereString) {
        // Scan the rewritten string so its escapes are decoded like any other.
        normalizePowerShellText(quoteHereStringBody(hereString.quote, hereString.body), state, null);
        index = hereString.end - 1;
        continue;
      }
    }
    if (char === "'" || char === '"') {
      state.quote = char;
      state.normalized += char;
      continue;
    }
    if (findCloser && state.outer.length && (char === '(' || char === ')')) {
      if (char === '(') {
        state.depth++;
      } else if (state.depth > 0) {
        state.depth--;
      } else {
        // The `)` that ends a subexpression: back inside "...".
        state.depth = state.outer.pop();
        state.quote = '"';
      }
      state.normalized += char;
      continue;
    }
    if (findCloser && char === '<' && source[index + 1] === '#') {
      // A block comment runs nothing and ends no statement, so it reads as a
      // blank here. Its text is kept for scout-block to check as lines of
      // its own (see collectCommandLines), so a path named there is still
      // checked, and so is the text after a `<#` that PowerShell may read
      // inside a word (`a<#x ; gc y #>`).
      const close = source.indexOf('#>', index + 2);
      state.comments.push(source.slice(index + 2, close === -1 ? source.length : close));
      state.normalized += ' ';
      index = close === -1 ? source.length - 1 : close + 1;
      continue;
    }
    const tokenStart = index === 0 || POWERSHELL_COMMENT_AFTER.test(source[index - 1]);
    if (findCloser && tokenStart && (char === '#' || (source.startsWith('--%', index) && /^[\s\u0085]?$/.test(source[index + 3] || '')))) {
      // A line comment, or the literal text after the stop-parsing token
      // `--%` (to the line end or a pipe): its quotes, groups and variables
      // are text. Its words are kept, so a path named there is still checked.
      let end = index;
      while (end < source.length && source[end] !== '\n' && source[end] !== '\r' && (char === '#' || source[end] !== '|')) end++;
      state.normalized += source.slice(index, end).replace(POWERSHELL_COMMENT_SYNTAX, ' ');
      index = end - 1;
      continue;
    }
    if (char === '\u0085') {
      // NEL separates words in PowerShell (JavaScript's \s leaves it out).
      state.normalized += ' ';
      continue;
    }
    if (char === '\r' && source[index + 1] !== '\n') {
      // PowerShell ends a line at a lone CR as well as at LF and CRLF. A
      // quoted CR stays as written: it is text there, and an inner
      // `bash -c '...'` keeps it inside a word.
      state.normalized += '\n';
      continue;
    }
    if (POWERSHELL_DASHES.includes(char) && (index === 0 || /[\s(){};,|&=]/.test(source[index - 1]))) {
      state.normalized += '-';
      continue;
    }
    state.normalized += char;
  }
}

/**
 * Remove POSIX backslash-newline line continuations, which the shell deletes
 * before it splits words (`cat .env\<newline>.local` reads `.env.local`).
 * Single-quoted text is literal and kept as written. Heredoc bodies follow
 * the shell's own rule (see joinHeredocBodies): a quoted-delimiter body is
 * kept as written, and in an unquoted body quotes are plain text, so an
 * apostrophe there cannot stop the joining. A body that never reaches its
 * closing line is not treated as a body, matching splitCompoundCommand.
 * Without `heredocs`, every unquoted backslash-newline is joined, heredoc
 * bodies included: callers that scan body lines as commands (a script fed to
 * `bash <<'E'`, whose inner shell joins them) need that spelling. With
 * `heredocs`, a `$(...)` inside double quotes is read as a command of its own,
 * so a heredoc opened there (`git commit -m "$(cat <<'EOF' ...)"`) follows
 * the same rules, and an unquoted `#` comment is kept as written to the end of
 * its line. A heredoc opened inside a substitution still takes its body from
 * the next line, as bash reads it. `case` patterns (`a)`) are not modelled
 * and can end a substitution early; the rest is then read as double-quoted
 * text, which joins at least as much as before.
 * @param {string} command
 * @param {boolean} [heredocs] - Follow the heredoc rules above
 * @param {{inlineCloseLines: number}} [budget] - Heredoc index work shared by
 *   every command line of one check (see createHeredocCloseIndex)
 * @returns {string}
 */
function joinPosixLineContinuations(command, heredocs, budget) {
  // The joined text is built from parts: reading the last character of a
  // string grown by `+=` copies it in V8, so a check per unquoted `#` cost
  // quadratic time on a long run of them.
  const parts = [];
  let joinedLength = 0;
  let lastJoined = '';
  const append = (text) => {
    if (!text) return;
    parts.push(text);
    joinedLength += text.length;
    lastJoined = text[text.length - 1];
  };
  let quote = null;
  let pendingHeredocs = [];
  // Parenthesis depth inside `((...))` / `$((...))`, where `<<` is a shift.
  let arithmeticDepth = 0;
  // A `$(` inside double quotes starts a command of its own, with its own
  // quotes, heredocs and parentheses, until its matching `)`. Each entry saves
  // the enclosing state; `parenDepth` counts the open `(` of the innermost one.
  const substitutions = [];
  let parenDepth = 0;
  // Length of the joined text right after an escaped character (`\ `, `\;`): that
  // character is part of a word, so a `#` right after it is not a comment. A
  // deleted continuation leaves the length, and so this, unchanged.
  let escapedEnd = -1;
  // Open `${...}`, `$[...]` and `a[...]`, where `<<` opens no body and a
  // parenthesis is pattern text. Each substitution has its own.
  let expansion = createExpansionTracker();
  // Inside an unquoted or double-quoted backtick substitution, and the quote
  // open around it (`"` when it sits in a double-quoted string).
  let inBacktick = false;
  let backtickQuote = null;
  // Without the substitution-aware reading only a `$(` inside double quotes
  // is followed, and a heredoc in it ends only at an exact line.
  const aware = heredocs && substitutionReadingOn();
  let closeIndex = null;
  for (let index = 0; index < command.length; index++) {
    const char = command[index];
    if (quote === "'") {
      append(char);
      if (char === "'") quote = null;
      continue;
    }
    if (quote === "$'") {
      // ANSI-C quoting: a backslash escapes the next character, so `$'\''`
      // is one quote, and a backslash-newline inside it is kept.
      if (char === '\\' && index + 1 < command.length) {
        append(char + command[++index]);
      } else {
        append(char);
        if (char === "'") quote = null;
      }
      continue;
    }
    if (char === '\\' && index + 1 < command.length) {
      const continuation = continuationLength(command, index);
      if (continuation) {
        if (heredocs && quote === null) expansion.skip(index, index + continuation);
        index += continuation;
      } else {
        append(char + command[++index]);
        escapedEnd = joinedLength;
      }
      continue;
    }
    if (aware && (char === '`' || inBacktick)) {
      // Bash reads a backtick substitution, in a double-quoted string too,
      // up to the next unescaped backtick, past quotes and `#`, deleting
      // only backslash-newline (handled above). Its text opens no quote,
      // comment, heredoc, `$(`, `<(` or expansion out here, so none can keep
      // the closing backtick unseen, and an unclosed one ends with it.
      if (char === '`') {
        inBacktick = !inBacktick;
        if (inBacktick) backtickQuote = quote;
        quote = inBacktick ? null : backtickQuote;
      } else if (char === '\n') {
        pendingHeredocs = [];
      }
      append(char);
      continue;
    }
    // A command substitution `$(`, or outside double quotes and arithmetic a
    // process substitution `<(` / `>(`, is a command of its own. `<<(` and
    // `>>(` are not, unless the first `<` or `>` is escaped.
    // A `$` that ends an even run of `$` follows the PID `$$`, so `"$$("` is
    // text. `$((` is arithmetic only when bash finds its closing `))`.
    const opensSubstitution = !aware
      ? quote === '"' && char === '$' && command[index + 1] === '(' && command[index + 2] !== '('
        && oddDollarRun(command, index)
      : command[index + 1] === '(' && (
        (char === '$' && (command[index + 2] !== '(' || !closesArithmetic(command, index + 3))
          && (quote === '"' || quote === null) && oddDollarRun(command, index))
        || ((char === '<' || char === '>') && quote === null && arithmeticDepth === 0
          && expansion.dollarDepth === 0
          && (lastJoined !== char || joinedLength === escapedEnd)));
    if (heredocs && opensSubstitution) {
      substitutions.push({ parenDepth, arithmeticDepth, quote, expansion });
      quote = null;
      parenDepth = 0;
      arithmeticDepth = 0;
      if (aware) expansion = createExpansionTracker();
      append(char + '(');
      index++;
      continue;
    }
    if (heredocs && quote === null) {
      expansion.step(command, index);
      // Comment detection here does not depend on the expansion tracker: a
      // wrong tracker state must never let a comment's backslash join the
      // next line into it.
      if (arithmeticDepth === 0 && char === '#' && joinedLength !== escapedEnd
        && (joinedLength === 0 || COMMENT_START_AFTER.includes(lastJoined))) {
        // A comment runs to the end of its line and is kept as written: its
        // quotes, parentheses, `<<` and trailing backslash are plain text
        // (`echo a # don't \` still ends the command at the newline).
        const end = command.indexOf('\n', index);
        const stop = end === -1 ? command.length : end;
        append(command.slice(index, stop));
        index = stop - 1;
        continue;
      }
      // The shell deletes backslash-newline before it reads an operator, so
      // `(\<newline>(` is `((` and `<\<newline><<` is `<<<`.
      const afterChar = char === '(' || char === '<' ? pastContinuations(command, index + 1) : index + 1;
      if (arithmeticDepth === 0 && char === '(' && command[afterChar] === '(') {
        arithmeticDepth = 2;
        append('((');
        index = afterChar;
        continue;
      }
      if (arithmeticDepth > 0 && (char === '(' || char === ')')) {
        arithmeticDepth += char === '(' ? 1 : -1;
        append(char);
        continue;
      }
      if (substitutions.length && arithmeticDepth === 0
        && (!aware || expansion.dollarDepth === 0)
        && (char === '(' || char === ')')) {
        if (char === ')' && parenDepth === 0) {
          // The substitution ends; the enclosing word goes on (a double-quoted
          // string goes on as one).
          ({ parenDepth, arithmeticDepth, quote, expansion } = substitutions.pop());
        } else {
          parenDepth += char === '(' ? 1 : -1;
        }
        append(char);
        continue;
      }
      const thirdChar = char === '<' && command[afterChar] === '<' ? pastContinuations(command, afterChar + 1) : -1;
      if (thirdChar !== -1 && command[thirdChar] === '<') {
        // A here-string: its word is on the same line and opens no body.
        append('<<<');
        index = thirdChar;
        continue;
      }
      if (arithmeticDepth === 0 && expansion.depth === 0 && char === '<' && command[index + 1] === '<') {
        // The shell deletes backslash-newline before it reads the delimiter
        // word (`cat <<E\<newline>OF` ends at `EOF`), so read the word from
        // the joined text of this logical line and map its end back.
        const line = joinHeredocOperator(command, index);
        const dash = line.text[2] === '-';
        const heredoc = readHeredocDelimiter(line.text, dash ? 3 : 2, dash);
        if (heredoc.word) pendingHeredocs.push(heredoc);
        append(line.text.slice(0, heredoc.end));
        index = line.rawIndex[heredoc.end] - 1;
        continue;
      }
      if (char === '\n' && pendingHeredocs.length) {
        const substitution = aware && substitutions.length > 0;
        // The index answers first, so a body that never closes is not read.
        closeIndex ||= createHeredocCloseIndex(command, budget);
        const bodies = closeIndex.bodiesClose(index + 1, pendingHeredocs, { joined: true, substitution })
          ? joinHeredocBodies(command, index + 1, pendingHeredocs, substitution)
          : null;
        pendingHeredocs = [];
        if (bodies) {
          append('\n' + bodies.text);
          index = bodies.end - 1;
          continue;
        }
      }
    }
    if (char === "'" && quote === null && opensAnsiCQuote(command, index)) quote = "$'";
    else if (char === '"' || char === "'") quote = quote === char ? null : (quote || char);
    append(char);
  }
  return parts.join('');
}

/**
 * The index of the first character at or after `index` that is not part of
 * a backslash-newline the shell deletes.
 * @param {string} command
 * @param {number} index
 * @returns {number}
 */
function pastContinuations(command, index) {
  let i = index;
  while (command[i] === '\\' && continuationLength(command, i)) i += 2;
  return i;
}

/**
 * Length of the newline that makes the backslash at `index` a line
 * continuation (1 for LF), or 0.
 * @param {string} command
 * @param {number} index - Index of a backslash
 * @returns {number}
 */
function continuationLength(command, index) {
  // Only backslash + LF continues a line. Before CR + LF the backslash quotes
  // the CR, which stays in the word, and the LF still ends the command, as
  // bash runs it (`bash -c $'true \\\r\nls dist'` runs `ls dist`).
  return command[index + 1] === '\n' ? 1 : 0;
}

// Characters that end an unquoted heredoc delimiter word, as in the extractor.
const HEREDOC_WORD_END = ' \t\n&|;()<>';

/**
 * Read a heredoc operator (`<<` or `<<-`) at `index` and its delimiter word,
 * with backslash-newline deleted as the shell does before it reads the word
 * (`cat <<E\<newline>OF` ends at `EOF`). Quote-aware: a quoted newline is
 * part of the word (`<<'E<newline>F'`), and single-quoted text keeps a
 * backslash-newline as written. The scan stops where the word ends, so each
 * operator costs only its own length. `rawIndex[i]` is the index in
 * `command` of `text[i]`, and `rawIndex[text.length]` is where the word ends.
 * @param {string} command
 * @param {number} index
 * @returns {{text: string, rawIndex: number[]}}
 */
function joinHeredocOperator(command, index) {
  const dash = command[index + 2] === '-';
  const operatorEnd = index + (dash ? 3 : 2);
  let text = command.slice(index, operatorEnd);
  const rawIndex = [];
  for (let k = index; k < operatorEnd; k++) rawIndex.push(k);
  let i = operatorEnd;
  let quote = null;
  let inWord = false;
  // Length of the run of unquoted `$` right before `i`: after an odd run, a
  // `'` opens ANSI-C quoting, where a backslash escapes the next character
  // (`$'\''` is one quote), as readHeredocDelimiter reads it.
  let dollarRun = 0;
  while (i < command.length) {
    const char = command[i];
    if (quote === "$'") {
      if (char === '\\' && i + 1 < command.length) {
        rawIndex.push(i, i + 1);
        text += command[i] + command[i + 1];
        i += 2;
        continue;
      }
      if (char === "'") quote = null;
      rawIndex.push(i);
      text += command[i++];
      continue;
    }
    if (quote === "'") {
      // Single-quoted text, newlines and backslashes included, is literal.
      if (char === "'") quote = null;
      rawIndex.push(i);
      text += command[i++];
      continue;
    }
    if (char === '\\' && i + 1 < command.length) {
      const continuation = continuationLength(command, i);
      if (continuation) {
        i += 1 + continuation;
        continue;
      }
      inWord = true;
      dollarRun = 0;
      rawIndex.push(i, i + 1);
      text += command[i] + command[i + 1];
      i += 2;
      continue;
    }
    if (!quote) {
      if (!inWord && (char === ' ' || char === '\t')) {
        rawIndex.push(i);
        text += command[i++];
        continue;
      }
      if (HEREDOC_WORD_END.includes(char)) break;
    }
    inWord = true;
    // A substitution or expansion in the word stays in it, blanks and quotes
    // included (see heredocWordSpanEnd).
    const spanEnd = quote ? -1
      : char === '`' ? heredocWordSpanEnd(command, i)
        : char === '$' && dollarRun % 2 === 0 ? heredocWordSpanEnd(command, i) : -1;
    if (spanEnd !== -1) {
      for (let k = i; k < spanEnd; k++) rawIndex.push(k);
      text += command.slice(i, spanEnd);
      i = spanEnd;
      dollarRun = 0;
      continue;
    }
    if (!quote && char === "'" && dollarRun % 2 === 1) quote = "$'";
    else if (char === '"' || char === "'") quote = quote === char ? null : (quote || char);
    dollarRun = !quote && char === '$' ? dollarRun + 1 : 0;
    rawIndex.push(i);
    text += command[i++];
  }
  rawIndex.push(i);
  return { text, rawIndex };
}

/**
 * Join the lines of the heredoc bodies that start at `index` (just after the
 * newline that ends the heredoc's command line), as the shell reads them.
 * In the body of an unquoted delimiter (`<<E`) the shell deletes
 * backslash-newline before it compares a line with the delimiter, and quotes
 * are plain text there; a doubled backslash is an escaped backslash, not a
 * continuation. A quoted delimiter (`<<'E'`, `<<"E"`) keeps every body line
 * as written. An exact line ends a body (`<<-` strips leading tabs).
 * Inside `$( )` bash also ends a body at a line that starts with the
 * delimiter and has a `)` anywhere after it, and reads the rest of that line
 * as code (`EOF )` closes the substitution, `EOF # )` leaves a comment). The
 * delimiter is then put on a line of its own, so every later reader that
 * only knows the exact-line rule ends the body there too; for bash the added
 * newline changes nothing. Such a line before the last pending body is
 * treated as a body that never closes.
 * @param {string} command
 * @param {number} index
 * @param {Array<{word: string, quoted: boolean, dash: boolean}>} delimiters - In the order the heredocs were opened
 * @param {boolean} [substitution] - The heredocs were opened inside `$( )`,
 *   `<( )` or `>( )`
 * @returns {{text: string, end: number}|null} The joined bodies and the index after them, or null when a body never closes
 */
function joinHeredocBodies(command, index, delimiters, substitution) {
  let i = index;
  let text = '';
  for (let d = 0; d < delimiters.length; d++) {
    const delimiter = delimiters[d];
    let closed = false;
    while (i < command.length && !closed) {
      let line = '';
      // Index in `command` of each character of `line`.
      const rawIndex = [];
      while (i < command.length && command[i] !== '\n') {
        if (!delimiter.quoted && command[i] === '\\' && i + 1 < command.length) {
          const continuation = continuationLength(command, i);
          if (continuation) {
            i += 1 + continuation;
            continue;
          }
          if (command[i + 1] === '\\') {
            line += '\\\\';
            rawIndex.push(i, i + 1);
            i += 2;
            continue;
          }
        }
        rawIndex.push(i);
        line += command[i++];
      }
      const stripped = delimiter.dash ? line.replace(/^\t+/, '') : line;
      if (substitution && delimiter.word && stripped !== delimiter.word
        && stripped.startsWith(delimiter.word) && stripped.includes(')', delimiter.word.length)) {
        if (d !== delimiters.length - 1) return null;
        const cut = line.length - stripped.length + delimiter.word.length;
        return { text: text + line.slice(0, cut) + '\n', end: rawIndex[cut] };
      }
      const newline = i < command.length;
      if (newline) i++;
      text += line + (newline ? '\n' : '');
      closed = stripped === delimiter.word;
    }
    if (!closed) return null;
  }
  return { text, end: i };
}

/**
 * Index the heredoc body lines of `command` so that whether bodies reach
 * their closing lines is known without reading them. A body that never
 * closes would otherwise be read to the end of the command for every `<<`
 * that opens one, which is quadratic and can run past the hook timeout,
 * and a timed-out hook lets the command run.
 *
 * Lines are read as joinHeredocBodies (`joined`, for an unquoted delimiter)
 * or skipHeredocBodies (as written) reads them. Where a line ends does not
 * depend on where reading started: a body starts after a newline, and a
 * backslash run lies inside one physical line, so every reader pairs it the
 * same way. A body that starts after a newline a backslash continues (`# \`
 * on a comment line) starts inside an indexed joined line; that first line
 * is compared from its start without being read whole. Each reading is built
 * once, on first use.
 *
 * The lines that close a body inside a substitution without being its exact
 * closing line (see inlineCloseLines) are indexed once per delimiter length,
 * a pass over every line each time. That is quadratic in the worst case (a
 * few thousand delimiter lengths over a million lines takes longer than the
 * hook timeout), so those passes draw on a work budget, and past it the
 * command is refused as uninspectable rather than read slowly.
 * @param {string} command
 * @param {{inlineCloseLines: number}} [budget] - Lines the inline passes may
 *   still visit, shared by every index built for one check
 * @returns {{ bodiesClose: (index: number, delimiters: Array<{word: string, quoted: boolean, dash: boolean}>, options?: {joined?: boolean, substitution?: boolean}) => boolean }}
 */
function createHeredocCloseIndex(command, budget = { inlineCloseLines: MAX_INLINE_CLOSE_LINE_VISITS }) {
  const readings = new Map();
  const reading = (joined) => {
    if (!readings.has(joined)) readings.set(joined, indexHeredocLines(command, joined));
    return readings.get(joined);
  };
  return {
    /**
     * Whether every body starting at `index` reaches its closing line, as
     * joinHeredocBodies (`joined`) or skipHeredocBodies decides it: the
     * former returns null exactly when this is false, and for the latter the
     * last body then runs to the end of the command.
     * @param {number} index - The character after the newline that ends the heredoc's command line
     * @param {Array<{word: string, quoted: boolean, dash: boolean}>} delimiters - In the order the heredocs were opened
     * @param {{joined?: boolean, substitution?: boolean}} [options] - `joined`:
     *   join the lines of unquoted bodies; `substitution`: the heredocs were
     *   opened inside a substitution, where a line that starts with the
     *   delimiter and has a `)` after it ends the last body and fails an
     *   earlier one
     * @returns {boolean}
     */
    bodiesClose(index, delimiters, { joined = false, substitution = false } = {}) {
      let at = index;
      for (let d = 0; d < delimiters.length; d++) {
        const delimiter = delimiters[d];
        const last = d === delimiters.length - 1;
        if (at >= command.length) return false;
        const join = joined && !delimiter.quoted;
        const lines = reading(join);
        let line = lastAtOrBefore(lines.starts, at);
        if (lines.starts[line] < at) {
          const close = partialLineClose(command, at, lines, line, delimiter, join, substitution);
          if (close === 'exact') {
            at = lines.nexts[line];
            continue;
          }
          if (close === 'inline') return last;
          line++;
        }
        const exact = firstAtOrAfter((delimiter.dash ? lines.tabless : lines.exact).get(delimiter.word), line);
        const inline = substitution ? firstAtOrAfter(inlineCloseLines(lines, delimiter, budget), line) : -1;
        if (inline !== -1 && (exact === -1 || inline < exact)) return last;
        if (exact === -1) return false;
        at = lines.nexts[exact];
      }
      return true;
    },
    /**
     * Whether the last line of the command, read as written, is the closing
     * line of `delimiter`: heredocBodyClosed for a body that runs to the end.
     * @param {{word: string, dash: boolean}} delimiter
     * @returns {boolean}
     */
    lastLineCloses(delimiter) {
      const { texts, exact, tabless } = reading(false);
      const last = texts.length - 1;
      const lines = (delimiter.dash ? tabless : exact).get(delimiter.word);
      return lines !== undefined && lines[lines.length - 1] === last;
    }
  };
}

/**
 * Read every heredoc body line of `command` from its start, as
 * joinHeredocBodies (`joined`) or skipHeredocBodies reads them, and index
 * line numbers by text, as written and with leading tabs stripped (`<<-`).
 * @param {string} command
 * @param {boolean} joined - Delete backslash-newline; `\\` is an escaped backslash
 */
function indexHeredocLines(command, joined) {
  const starts = [];
  const nexts = [];
  const texts = [];
  // Index in `command` of each line's last `)`, or -1.
  const lastParens = [];
  const exact = new Map();
  const tabless = new Map();
  const add = (map, key, line) => {
    const list = map.get(key);
    if (list) list.push(line);
    else map.set(key, [line]);
  };
  for (let i = 0; i < command.length;) {
    const start = i;
    let text = '';
    let from = i;
    let lastParen = -1;
    while (i < command.length && command[i] !== '\n') {
      if (joined && command[i] === '\\' && i + 1 < command.length) {
        if (continuationLength(command, i)) {
          text += command.slice(from, i);
          i += 2;
          from = i;
          continue;
        }
        if (command[i + 1] === '\\') {
          i += 2;
          continue;
        }
      }
      if (command[i] === ')') lastParen = i;
      i++;
    }
    text += command.slice(from, i);
    const line = starts.length;
    if (i < command.length) i++;
    starts.push(start);
    nexts.push(i);
    texts.push(text);
    lastParens.push(lastParen);
    add(exact, text, line);
    add(tabless, text.replace(/^\t+/, ''), line);
  }
  return { starts, nexts, texts, lastParens, exact, tabless, inline: new Map() };
}

/**
 * Line numbers, ascending, of the lines that end a body inside a
 * substitution without being its exact closing line: the line (without
 * leading tabs under `<<-`) starts with the delimiter and has a `)` after
 * it, so the delimiter is a prefix of its text before its last `)`. Built
 * once per delimiter length and `<<-`, each build a pass over every line:
 * with up to the square root of twice the command's length distinct lengths,
 * that is O(n^1.5) in the command's length. Each pass is charged to
 * `budget` before it runs, and an exhausted budget throws, which the check
 * turns into a block.
 * @param {{texts: string[], lastParens: number[], inline: Map<string, Map<string, number[]>>}} lines
 * @param {{word: string, dash: boolean}} delimiter
 * @param {{inlineCloseLines: number}} budget
 * @returns {number[]|undefined}
 */
function inlineCloseLines(lines, delimiter, budget) {
  const length = delimiter.word.length;
  const key = (delimiter.dash ? 't' : 'x') + length;
  let byPrefix = lines.inline.get(key);
  if (!byPrefix) {
    budget.inlineCloseLines -= lines.texts.length;
    if (budget.inlineCloseLines < 0) {
      throw new Error('the command has too many heredocs inside command substitutions, with delimiters of too many lengths, to be checked in time');
    }
    byPrefix = new Map();
    for (let line = 0; line < lines.texts.length; line++) {
      if (lines.lastParens[line] === -1) continue;
      const text = delimiter.dash ? lines.texts[line].replace(/^\t+/, '') : lines.texts[line];
      const paren = text.lastIndexOf(')');
      if (paren < length) continue;
      const prefix = text.slice(0, length);
      const list = byPrefix.get(prefix);
      if (list) list.push(line);
      else byPrefix.set(prefix, [line]);
    }
    lines.inline.set(key, byPrefix);
  }
  return byPrefix.get(delimiter.word);
}

/**
 * How the part of an indexed line from `at` (after a newline a backslash
 * continued) ends a body: `exact` when it reads as the delimiter, `inline`
 * when inside a substitution it starts with the delimiter and has a `)`
 * after it, else null. It is read only as far as the delimiter, so a long
 * joined line costs no more than the delimiter for each body starting in it.
 * @returns {'exact'|'inline'|null}
 */
function partialLineClose(command, at, lines, line, delimiter, joined, substitution) {
  const next = lines.nexts[line];
  const end = command[next - 1] === '\n' ? next - 1 : next;
  const word = delimiter.word;
  let leading = delimiter.dash;
  let matched = 0;
  for (let i = at; i < end;) {
    let piece = command[i];
    if (joined && piece === '\\' && i + 1 < command.length) {
      if (continuationLength(command, i)) {
        i += 2;
        continue;
      }
      if (command[i + 1] === '\\') piece = '\\\\';
    }
    for (const char of piece) {
      if (leading && char === '\t') continue;
      leading = false;
      if (matched === word.length) return substitution && lines.lastParens[line] >= i ? 'inline' : null;
      if (word[matched] !== char) return null;
      matched++;
    }
    i += piece.length;
  }
  return matched === word.length ? 'exact' : null;
}

/** Index of the last entry of the ascending `values` at or before `target`, or -1. */
function lastAtOrBefore(values, target) {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (values[mid] <= target) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}

/** The first entry of the ascending `values` at or after `target`, or -1. */
function firstAtOrAfter(values, target) {
  if (!values) return -1;
  let low = 0;
  let high = values.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (values[mid] < target) low = mid + 1;
    else high = mid;
  }
  return low === values.length ? -1 : values[low];
}

/**
 * Rewrite a command line into the plain spelling the guards parse, without
 * changing which command it runs or which files it names.
 * @param {string} command
 * @param {string} [dialect] - 'posix' (default) or 'powershell'
 * @param {{heredocs?: boolean, budget?: {inlineCloseLines: number}, comments?: string[]}} [options] -
 *   `heredocs`: keep POSIX heredoc bodies the way the shell reads them (see
 *   joinPosixLineContinuations); `budget`: heredoc index work shared across
 *   calls (see createHeredocCloseIndex); `comments`: receives the text of
 *   each PowerShell block comment (see normalizePowerShellCommand)
 * @returns {string}
 */
function normalizeShellCommand(command, dialect, options = {}) {
  if (typeof command !== 'string' || !command) return command;
  return dialect === SHELL_DIALECT_POWERSHELL
    ? normalizePowerShellCommand(command, options.comments)
    : joinPosixLineContinuations(command, options.heredocs === true, options.budget);
}

/**
 * Decode a PowerShell `-EncodedCommand` value: Base64 of UTF-16LE text. Like
 * PowerShell, a trailing odd byte is dropped rather than rejected, so a value
 * PowerShell would still run is never treated as undecodable.
 * @param {unknown} value
 * @returns {string|null} The command text, or null when the value is not a
 *   well-formed encoding
 */
function decodePowerShellEncodedCommand(value) {
  if (typeof value !== 'string') return null;
  const compact = value.replace(/^(["'])(.*)\1$/s, '$2').replace(/\s+/g, '');
  if (!compact || compact.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) return null;
  const bytes = Buffer.from(compact, 'base64');
  if (bytes.length < 2) return null;
  return bytes.subarray(0, bytes.length - (bytes.length % 2)).toString('utf16le');
}

// pwsh/powershell switches that take the next argument as their value, and
// the switches after which every argument belongs to the script or command.
// A switch may be spelled by any prefix, so a prefix of these names counts;
// findPowerShellEncodedCommand still never takes an encoded spelling as a value.
const POWERSHELL_HOST_VALUE_SWITCHES = [
  'configurationfile', 'configurationname', 'custompipename', 'encodedarguments',
  'executionpolicy', 'inputformat', 'outputformat', 'psconsolefile', 'settingsfile',
  'version', 'windowstyle', 'workingdirectory',
];
const POWERSHELL_HOST_VALUE_ALIASES = new Set(['ea', 'ep', 'ex', 'if', 'of', 'wd']);
const POWERSHELL_HOST_FINAL_SWITCHES = ['command', 'commandwithargs', 'file'];
// Host switches that take no value on at least one host. A spelling that is a
// prefix of one of these and of a value switch (`-i`: pwsh -Interactive or
// Windows PowerShell -InputFormat; `-v`: pwsh -Version) is ambiguous.
const POWERSHELL_HOST_FLAG_SWITCHES = [
  'help', 'interactive', 'login', 'mta', 'noexit', 'nologo', 'noninteractive', 'noprofile',
  'noprofileloadtime', 'sta', 'version',
];

/**
 * Parse a `pwsh`/`powershell` host switch spelled with `-`, `--`, `/` or a
 * Unicode dash, optionally followed by `:VALUE`.
 * @param {unknown} word
 * @returns {{name: string, inline: (string|undefined)}|null} The lowercased
 *   switch name and inline value, or null when the word is not a switch
 */
function parsePowerShellHostSwitch(word) {
  const parsed = String(word || '')
    .replace(/^[–-―]/, '-')
    .match(/^(?:-{1,2}|\/)([A-Za-z]+)(?::([\s\S]*))?$/);
  return parsed ? { name: parsed[1].toLowerCase(), inline: parsed[2] } : null;
}

/**
 * Whether a switch name is a spelling of `-EncodedCommand` (any prefix, or
 * the `-ec` alias).
 * @param {string} name - Lowercased switch name
 * @returns {boolean}
 */
function isPowerShellEncodedSwitchName(name) {
  return name === 'ec' || 'encodedcommand'.startsWith(name);
}

/**
 * Find the `-EncodedCommand` value among a `pwsh`/`powershell` host's
 * arguments. The switch is matched in any case and by any prefix PowerShell
 * accepts (`-e`, `-ec`, `-enc`, ...), with a `-`, `--` or `/` prefix. Host
 * switches end at `-File`, `-Command` or the first argument that is not a
 * switch (a script path); later arguments, such as a script's own `-e prod`,
 * are never read as the host's switch. The value follows as the next
 * argument; a value after a colon (`-e:VALUE`) is reported as `inline`,
 * because neither pwsh nor Windows PowerShell runs that spelling as an
 * encoded command (pwsh rejects it as a script name, Windows PowerShell runs
 * the word as command text).
 * @param {string[]} args - The words after the host executable
 * @returns {{index: number, length: number, value: (string|undefined), inline: boolean, ambiguous: boolean}|null}
 *   The switch position, how many words it spans, and its value. `ambiguous`
 *   is set when reaching it took an ambiguous switch's value, so on another
 *   host the words may instead belong to a script (`pwsh -i x.ps1 -e prod`).
 */
function findPowerShellEncodedCommand(args) {
  let ambiguous = false;
  for (let index = 0; index < args.length; index++) {
    const parsed = parsePowerShellHostSwitch(args[index]);
    if (!parsed) return null;
    const { name, inline } = parsed;
    if (isPowerShellEncodedSwitchName(name)) {
      return inline === undefined
        ? { index, length: 2, value: args[index + 1], inline: false, ambiguous }
        : { index, length: 1, value: inline, inline: true, ambiguous };
    }
    if (name === 'cwa' || POWERSHELL_HOST_FINAL_SWITCHES.some(full => full.startsWith(name))) return null;
    const takesValue = POWERSHELL_HOST_VALUE_ALIASES.has(name)
      || POWERSHELL_HOST_VALUE_SWITCHES.some(full => full.startsWith(name));
    // A short spelling can name a different switch on another host (`-i` is
    // -Interactive in pwsh, which takes no value), so an encoded-command
    // spelling is never consumed as the previous switch's value.
    const next = parsePowerShellHostSwitch(args[index + 1]);
    if (takesValue && inline === undefined && !(next && isPowerShellEncodedSwitchName(next.name))) {
      if (POWERSHELL_HOST_FLAG_SWITCHES.some(full => full.startsWith(name))) ambiguous = true;
      index++;
    }
  }
  return null;
}

/**
 * Whether a command word names a PowerShell host executable.
 * @param {string} word
 * @returns {boolean}
 */
function isPowerShellHost(word) {
  const name = String(word || '').replace(/\\/g, '/').split('/').pop().toLowerCase().replace(/\.exe$/, '');
  return name === 'pwsh' || name === 'powershell' || name === 'pwsh-preview';
}

// ═══════════════════════════════════════════════════════════════════════════
// HELPER FUNCTIONS
// ═══════════════════════════════════════════════════════════════════════════

/**
 * The allowlist and prefix patterns for a shell dialect.
 * @param {string} [dialect] - 'posix' (default) or 'powershell'
 */
function commandPatterns(dialect) {
  return dialect === SHELL_DIALECT_POWERSHELL ? POWERSHELL_PATTERNS : POSIX_PATTERNS;
}

/**
 * Trim the characters the dialect treats as blanks between words: space, tab
 * and newline in POSIX shells, any whitespace in PowerShell. A carriage return
 * or Unicode space stays a word character in POSIX shells, as bash keeps it.
 * @param {string} command
 * @param {string} [dialect]
 * @returns {string}
 */
function trimCommand(command, dialect) {
  if (dialect === SHELL_DIALECT_POWERSHELL) return command.trim();
  // Index scan instead of /[ \t\n]+$/: that regex retries from every position
  // of an internal blank run, which is quadratic on a long run inside a command.
  let start = 0;
  let end = command.length;
  while (start < end && isPosixBlank(command.charCodeAt(start))) start++;
  while (end > start && isPosixBlank(command.charCodeAt(end - 1))) end--;
  return start === 0 && end === command.length ? command : command.slice(start, end);
}

/**
 * @param {number} code - UTF-16 code unit
 * @returns {boolean} true for space, tab or newline
 */
function isPosixBlank(code) {
  return code === 0x20 || code === 0x09 || code === 0x0a;
}

/**
 * Strip leading ENV variable assignments and command wrappers (sudo, env, etc.)
 * e.g., "NODE_ENV=production npm run build" → "npm run build"
 * @param {string} command - The command to strip
 * @param {string} [dialect] - 'posix' (default) or 'powershell'
 * @returns {string}
 */
function stripCommandPrefix(command, dialect) {
  if (!command || typeof command !== 'string') return command;
  const patterns = commandPatterns(dialect);
  let stripped = trimCommand(command, dialect);
  // Strip env var assignments (KEY=VALUE KEY2=VALUE2 ...)
  stripped = stripped.replace(patterns.envAssignment, '');
  // Strip common command wrappers (one level)
  stripped = stripped.replace(patterns.wrapper, '');
  // Strip env vars again (sudo env VAR=x cmd)
  stripped = stripped.replace(patterns.envAssignment, '');
  return trimCommand(stripped, dialect);
}

/**
 * Check if a command is a build/tooling command (should be allowed)
 * @param {string} command - The command to check
 * @param {string} [dialect] - 'posix' (default) or 'powershell'
 * @returns {boolean}
 */
function isBuildCommand(command, dialect) {
  if (!command || typeof command !== 'string') return false;
  const patterns = commandPatterns(dialect);
  const trimmed = trimCommand(command, dialect);
  return patterns.build.test(trimmed) || patterns.tool.test(trimmed);
}

/**
 * Whether the heredoc body that ends at `bodyEnd` stopped at its closing
 * delimiter line rather than running to the end of the command.
 * @param {string} command
 * @param {number} bodyEnd - Index returned by skipHeredocBodies
 * @param {{word: string, dash: boolean}} delimiter - The last heredoc opened
 * @returns {boolean}
 */
function heredocBodyClosed(command, bodyEnd, delimiter) {
  // Only the last line is read, so the check costs its length, not the
  // length of everything before it.
  const end = bodyEnd > 0 && command[bodyEnd - 1] === '\n' ? bodyEnd - 1 : bodyEnd;
  const line = command.slice(end > 0 ? command.lastIndexOf('\n', end - 1) + 1 : 0, end);
  return (delimiter.dash ? line.replace(/^\t+/, '') : line) === delimiter.word;
}

/**
 * Split a compound command into sub-commands on &&, ||, a lone |, ;, and a
 * lone & (background execution). A lone | or & is a real command separator:
 * "npm run build | cat secret.env" and "npm run build & cat secret.env" both
 * run `cat secret.env` as its own process and must be checked on its own,
 * not waved through because the whole string starts with an allowlisted
 * build command (BUILD_COMMAND_PATTERN has no end anchor). A `&` immediately
 * preceded by `>` (`2>&1`) or immediately followed by `>` (`&>out.log`) is a
 * redirect token, not a background separator, and is left untouched.
 * Quote-aware: operators inside a single- or double-quoted argument (e.g. a
 * grep/sed filter regex containing a literal |) are never split points.
 * The dialect's escape character (backslash for POSIX, backtick for
 * PowerShell) escapes the next character outside quotes and inside double
 * quotes (single-quoted text is fully literal in both, so no escaping applies
 * there; PowerShell's doubled '' inside single quotes closes and reopens the
 * quote, which leaves the quote state where it belongs). If a quote is left
 * unterminated the scan can no longer trust its own boundaries, so it fails
 * closed to the old quote-blind split instead of merging the rest of the
 * command into one part an allowlisted head could shield.
 * An unquoted newline ends a command like `;` does, because the shell runs
 * each line on its own ("npm run build\ncat secret.env" runs `cat`). A POSIX
 * heredoc body stays attached to the command that opened it (`cat <<EOF`),
 * since its lines are text, not commands; the newline after the body ends
 * that command. A newline inside quotes is part of the quoted argument.
 *
 * @param {string} command - The compound command string
 * @param {string} [dialect] - 'posix' (default) or 'powershell'
 * @param {{comments?: boolean}} [options] - `comments: false` turns off POSIX
 *   `#` comment tracking, for callers that already rewrote newlines to `;`
 *   (a comment would otherwise never end)
 * @returns {string[]} Array of sub-commands (trimmed, non-empty)
 */
function splitCompoundCommand(command, dialect, options = {}) {
  if (!command || typeof command !== 'string') return [];
  const escape = shellEscapeChar(dialect);
  const heredocs = dialect !== SHELL_DIALECT_POWERSHELL;
  const comments = heredocs && options.comments !== false;
  const parts = [];
  // The current part is built from chunks: reading the last character of a
  // string grown by `+=` copies it in V8, so a check per unquoted `#` cost
  // quadratic time on a long run of them.
  let chunks = [];
  let currentLength = 0;
  let lastCurrent = '';
  const add = (text) => {
    if (!text) return;
    chunks.push(text);
    currentLength += text.length;
    lastCurrent = text[text.length - 1];
  };
  const endPart = () => {
    parts.push(chunks.join(''));
    chunks = [];
    currentLength = 0;
    lastCurrent = '';
  };
  let quoteChar = null;
  let pendingHeredocs = [];
  // Parenthesis depth inside `((...))` / `$((...))`, where `<<` is a shift.
  let arithmeticDepth = 0;
  // Open `${...}`, `$[...]` and `a[...]`, where `<<` opens no body.
  const expansion = createExpansionTracker();
  // Inside a POSIX `#` comment, up to the next newline. Its quotes and `<<`
  // are text, so neither can hide the lines after it; it still splits at
  // separators, which only checks more of it.
  let inComment = false;
  // Index of the last escaped character: a `#` right after it is part of a
  // word, not a comment.
  let escapedIndex = -1;
  let closeIndex = null;
  // Inside an unquoted backtick substitution. Bash reads it up to the next
  // unescaped backtick, past quotes and `#`, so its text opens no quote,
  // comment, heredoc or expansion here; it still splits at separators,
  // which only checks more of it.
  let inBacktick = false;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (inComment && ch !== '\n') {
      if ((ch === '&' && command[i + 1] === '&') || (ch === '|' && command[i + 1] === '|')) {
        endPart();
        i++;
        continue;
      }
      if (ch === '|' || ch === ';' || ch === '&') {
        endPart();
        continue;
      }
      add(ch);
      continue;
    }
    if (quoteChar) {
      if (heredocs && quoteChar === '"' && ch === '`') {
        // A backtick substitution in a double-quoted string runs to the next
        // unescaped backtick; a `"` inside it does not close the string.
        const end = readBacktickBody(command, i + 1).end;
        add(command.slice(i, end));
        i = end - 1;
        continue;
      }
      add(ch);
      if (ch === escape && quoteChar === '"' && i + 1 < command.length) {
        add(command[++i]);
        continue;
      }
      if (ch === quoteChar) quoteChar = null;
      continue;
    }
    if (ch === escape && i + 1 < command.length) {
      add(ch + command[++i]);
      escapedIndex = i;
      continue;
    }
    if (heredocs && ch === '`') {
      inBacktick = !inBacktick;
      add(ch);
      continue;
    }
    const opaque = heredocs && inBacktick;
    if (heredocs && !opaque) expansion.step(command, i);
    if (!opaque && comments && arithmeticDepth === 0 && expansion.depth === 0 && ch === '#'
      && escapedIndex !== i - 1
      && (currentLength === 0 || COMMENT_START_AFTER.includes(lastCurrent))) {
      inComment = true;
      add(ch);
      continue;
    }
    if (!opaque && (ch === '"' || ch === "'")) {
      quoteChar = ch;
      add(ch);
      continue;
    }
    if (!opaque && heredocs && arithmeticDepth === 0 && ch === '(' && command[i + 1] === '(') {
      arithmeticDepth = 2;
      add('((');
      i++;
      continue;
    }
    if (arithmeticDepth > 0 && (ch === '(' || ch === ')')) {
      arithmeticDepth += ch === '(' ? 1 : -1;
      add(ch);
      continue;
    }
    if (heredocs && ch === '<' && command.startsWith('<<<', i)) {
      // A here-string: its word is on the same line and opens no body.
      add('<<<');
      i += 2;
      continue;
    }
    if (!opaque && heredocs && arithmeticDepth === 0 && expansion.depth === 0 && ch === '<' && command[i + 1] === '<') {
      const dash = command[i + 2] === '-';
      const heredoc = readHeredocDelimiter(command, i + (dash ? 3 : 2), dash);
      if (heredoc.word) pendingHeredocs.push(heredoc);
      add(command.slice(i, heredoc.end));
      i = heredoc.end - 1;
      continue;
    }
    if (ch === '\n') {
      inComment = false;
      // Inside backticks a pending body is not read: the lines split.
      if (opaque) pendingHeredocs = [];
      if (pendingHeredocs.length) {
        // A body that never closes runs to the end of the command; the index
        // tells so without reading the rest again for every `<<`.
        closeIndex ||= createHeredocCloseIndex(command);
        const lastHeredoc = pendingHeredocs[pendingHeredocs.length - 1];
        const closes = closeIndex.bodiesClose(i + 1, pendingHeredocs);
        const bodyEnd = closes ? skipHeredocBodies(command, i + 1, pendingHeredocs) : command.length;
        // A body that never reaches its closing line (`$((1<<2))` read as a
        // heredoc, or a missing delimiter) would hide every later line, so
        // only a closed body is kept attached; otherwise the lines split.
        // When one runs to the end, the last line of the command decides.
        if (closes ? heredocBodyClosed(command, bodyEnd, lastHeredoc) : closeIndex.lastLineCloses(lastHeredoc)) {
          add(command.slice(i, bodyEnd));
          i = bodyEnd - 1;
        }
        pendingHeredocs = [];
      }
      endPart();
      continue;
    }
    if ((ch === '&' && command[i + 1] === '&') || (ch === '|' && command[i + 1] === '|')) {
      endPart();
      i++;
      continue;
    }
    if (heredocs && ch === '>' && command[i + 1] === '|') {
      add('>|');
      i++;
      continue;
    }
    if (ch === '|' || ch === ';') {
      endPart();
      continue;
    }
    if (ch === '&' && command[i - 1] !== '>' && command[i + 1] !== '>') {
      endPart();
      continue;
    }
    add(ch);
  }
  if (quoteChar) {
    // PowerShell also ends a line at a lone CR; a quote the guard misread
    // (`# it's` in a comment) leaves that CR raw, so split on it here too.
    // No `\s*` around the separators: each part is trimmed below, and an
    // unanchored leading `\s*` rescans a run of blanks from every position.
    const lineBreak = dialect === SHELL_DIALECT_POWERSHELL ? /&&|\|\||\||;|\n|\r/ : /&&|\|\||\||;|\n/;
    return command
      .split(lineBreak)
      .map(cmd => cmd.trim())
      .filter(cmd => cmd.length > 0);
  }
  endPart();
  return parts.map(cmd => cmd.trim()).filter(cmd => cmd.length > 0);
}

// PowerShell's own executors: `pwsh -Command "..."` (optionally after the
// usual startup switches) and `Invoke-Expression "..."` / `iex "..."`.
// PowerShell resolves command and parameter names case-insensitively.
const POWERSHELL_EXECUTOR_PATTERN =
  /^(?:(?:pwsh|powershell)(?:\.exe)?(?:\s+-(?:NoProfile|NoLogo|NonInteractive|nop|nol|noni))*\s+-c(?:ommand)?|Invoke-Expression|iex)\s+(["'])(.+)\1\s*$/i;
// The `s` flag lets a quoted body span several lines (`bash -c "a\nb"`), so a
// multi-line script is unwrapped and each of its lines is checked.
const POSIX_EXECUTOR_PATTERN = /^(?:(?:bash|sh|zsh|dash|ksh)\s+-c|eval)\s+(["'])(.+)\1\s*$/s;

/**
 * Whether `body` is one string between the `quote` characters around it, so
 * those quotes are its own and not the ends of two different strings
 * (`iex "npm test"; gci 'node_modules'`).
 * @param {string} body
 * @param {string} quote - `'` or `"`
 * @param {string} dialect
 * @returns {boolean}
 */
function isWholeQuotedBody(body, quote, dialect) {
  const powershell = dialect === SHELL_DIALECT_POWERSHELL;
  for (let index = 0; index < body.length; index++) {
    const char = body[index];
    if (quote === '"' && char === shellEscapeChar(dialect)) {
      if (index + 1 >= body.length) return false;
      index++;
    } else if (char === quote) {
      // PowerShell doubles a quote to put it inside a string of that quote.
      if (!powershell || body[index + 1] !== quote) return false;
      index++;
    }
  }
  return true;
}

// `cmd /c "..."` (or /k, after any other switches). Git Bash spells the
// switches `//c` so they survive its path conversion. cmd keeps a backslash
// literal, so its inner command is parsed with the PowerShell escape rules.
// The body starts at a non-blank and runs greedily to the end of the already
// trimmed command; a lazy body followed by `\s*$` is quadratic on a long run of
// blanks inside it.
const CMD_EXECUTOR_PATTERN = /^cmd(?:\.exe)?(?:\s+\/{1,2}[A-Za-z](?::\S*)?)*?\s+\/{1,2}[ckCK]\s+(\S.*)$/i;

/**
 * Unwrap one shell executor wrapper and name the syntax of the inner command.
 * @param {string} command
 * @returns {{command: string, dialect: (string|null), quote?: string, cmd?: boolean}}
 *   dialect is null when the command is not a wrapper; `quote` names the quote
 *   around a POSIX or PowerShell `-Command`/`Invoke-Expression` body, and `cmd` marks a `cmd /c` body, which cmd.exe splits
 *   with its own separators although it is read in PowerShell escape rules
 */
function unwrapShellExecutorWithDialect(command) {
  if (!command || typeof command !== 'string') return { command, dialect: null };
  const trimmed = command.trim();
  // bash removes a backslash escape from the command name (`s\h -c`, `\b\ash -c`).
  const posix = unescapeExecutorName(trimmed).match(POSIX_EXECUTOR_PATTERN);
  if (posix && isWholeQuotedBody(posix[2], posix[1], SHELL_DIALECT_POSIX)) {
    return { command: posix[2], dialect: SHELL_DIALECT_POSIX, quote: posix[1] };
  }
  const powershell = trimmed.match(POWERSHELL_EXECUTOR_PATTERN);
  if (powershell && isWholeQuotedBody(powershell[2], powershell[1], SHELL_DIALECT_POWERSHELL)) {
    return { command: powershell[2], dialect: SHELL_DIALECT_POWERSHELL, quote: powershell[1] };
  }
  const cmd = trimmed.match(CMD_EXECUTOR_PATTERN);
  if (cmd) {
    return { command: cmd[1].replace(/^(["'])(.*)\1$/s, '$2'), dialect: SHELL_DIALECT_POWERSHELL, cmd: true };
  }

  const words = trimmed.split(/\s+/);
  if (isPowerShellHost(words[0])) {
    const encoded = findPowerShellEncodedCommand(words.slice(1));
    const decoded = encoded && !encoded.inline ? decodePowerShellEncodedCommand(encoded.value) : null;
    if (decoded) return { command: decoded, dialect: SHELL_DIALECT_POWERSHELL };
  }
  return { command, dialect: null };
}

/**
 * A command whose first word is a backslash-escaped POSIX shell or eval
 * (`s\h -c "..."`), with that word unescaped; any other command unchanged.
 * @param {string} command - Trimmed command
 * @returns {string}
 */
function unescapeExecutorName(command) {
  return command.replace(/^\S*\\\S*/, word => {
    const name = unescapeShellWord(word);
    return /^(?:bash|sh|zsh|dash|ksh|eval)$/.test(name) ? name : word;
  });
}

/**
 * Remove the backslashes a POSIX shell drops inside a double-quoted string:
 * before `\\`, `"`, `$`, a backtick, and a newline (which is removed with it).
 * Every other backslash stays literal.
 * @param {string} body - Text between the double quotes
 * @returns {string}
 */
function unescapeDoubleQuotedBody(body) {
  return body.replace(/\\([\\"$`\n])/g, (_, char) => (char === '\n' ? '' : char));
}

/**
 * Decode a PowerShell quoted executor body into the text PowerShell passes on:
 * a single-quoted body turns `''` into `'`; a double-quoted body turns `""`
 * into `"` and decodes backtick escapes with `decodePowerShellEscape` (so
 * `` `e `` stays literal, as in Windows PowerShell 5.1). Variables and `$( )`
 * stay as written; the inner command expands them itself.
 * @param {string} body - Text between the quotes
 * @param {string} quote - `'` or `"`
 * @returns {string}
 */
function decodePowerShellQuotedBody(body, quote) {
  if (quote !== '"') return body.replace(/''/g, "'");
  let decoded = '';
  for (let index = 0; index < body.length; index++) {
    const char = body[index];
    if (char === '`' && index + 1 < body.length) {
      const escape = decodePowerShellEscape(body, index);
      decoded += escape ? escape.value : body[index + 1];
      index += escape ? escape.length - 1 : 1;
    } else if (char === '"' && body[index + 1] === '"') {
      decoded += '"';
      index++;
    } else {
      decoded += char;
    }
  }
  return decoded;
}

/**
 * Unwrap shell executor wrappers (bash -c "...", sh -c '...', eval "...",
 * pwsh -Command "...", pwsh -EncodedCommand ..., Invoke-Expression "...",
 * cmd /c "...").
 * Returns the inner command string for re-processing.
 * @param {string} command - The command to unwrap
 * @returns {string} Inner command, or original if not a shell executor
 */
function unwrapShellExecutor(command) {
  return unwrapShellExecutorWithDialect(command).command;
}

/**
 * Lex one shell command segment into quote-aware words with source spans.
 * Operators that attach file operands are delimiters, never part of a path.
 * PowerShell escapes with a backtick (a backslash is a path separator there)
 * and also ends a word at script-block braces and the array comma.
 * @param {string} command - One executable command segment
 * @param {string} [dialect] - 'posix' (default) or 'powershell'
 * @returns {Array<{value: string, start: number, end: number, unquotedGlob: boolean}>}
 */
function lexShellWords(command, dialect) {
  const escape = shellEscapeChar(dialect);
  const powershell = dialect === SHELL_DIALECT_POWERSHELL;
  const delimiters = powershell ? '<>(){},' : '<>()';
  const words = [];
  let value = '';
  let start = -1;
  let quote = null;
  // A shell expands only the glob characters it sees unquoted.
  let unquotedGlob = false;

  const flush = end => {
    if (start >= 0) words.push({ value, start, end, unquotedGlob });
    value = '';
    start = -1;
    unquotedGlob = false;
  };

  for (let index = 0; index < command.length; index++) {
    const char = command[index];
    if (quote) {
      if (char === escape && quote === '"' && index + 1 < command.length) {
        value += command[++index];
      } else if (powershell && char === quote && command[index + 1] === quote) {
        // PowerShell doubles a quote to put it inside a string of that quote.
        value += command[++index];
      } else if (char === quote) {
        quote = null;
      } else {
        value += char;
      }
      continue;
    }
    if (/\s/.test(char) || delimiters.includes(char)) {
      flush(index);
      continue;
    }
    if (char === '"' || char === "'") {
      if (start < 0) start = index;
      quote = char;
      continue;
    }
    if (char === escape && index + 1 < command.length) {
      if (start < 0) start = index;
      value += command[++index];
      continue;
    }
    if (start < 0) start = index;
    if ('*?['.includes(char)) unquotedGlob = true;
    value += char;
  }
  flush(command.length);
  return words;
}

// env long options that take a value (GNU getopt_long accepts any unique
// prefix of a long option name) and env short options that take one (GNU
// -u, -C, -a; BSD -P, -L, -U).
const ENV_LONG_VALUE_OPTIONS = ['unset', 'chdir', 'argv0'];
const ENV_SHORT_VALUE_OPTIONS = 'uCaPLU';

/**
 * Whether a word names the env command (`env`, `/usr/bin/env`, `env.exe`).
 * @param {string} word
 * @returns {boolean}
 */
function isEnvWord(word) {
  const name = String(word || '').replace(/\\/g, '/');
  // A word ending in a separator names a directory, never a command. Names
  // match in any case: case-insensitive file systems (macOS, Windows) run
  // `ENV` as env.
  if (name.endsWith('/')) return false;
  return path.basename(name).replace(/\.exe$/i, '').toLowerCase() === 'env';
}

/**
 * Read the options of the env command at `envIndex` the way env's getopt
 * reads them: short options may be clustered (`-iS STRING`, `-iSSTRING`), a
 * long option may be any unique prefix of its name (`--split=STRING`,
 * `--s STRING`), and an option that takes a value (`-u NAME`, `-C DIR`,
 * `--ch DIR`) consumes it. NAME=value assignments are skipped.
 * @param {Array<{value: string}>} words - Lexed command words (lexShellWords)
 * @param {number} envIndex - Index of the env word
 * @param {(dir: string) => void} [onDirectory] - Receives working-directory operands
 * @returns {{splitString: ({index: number, value: string}|null), commandIndex: number}}
 *   the `-S` string and the index of the word after it, or else the index
 *   of the command env runs
 */
function parseEnvOptions(words, envIndex, onDirectory) {
  const splitAt = index => ({
    splitString: words[index] ? { index, value: words[index].value } : null,
    commandIndex: words[index] ? index + 1 : words.length
  });
  for (let index = envIndex + 1; index < words.length; index++) {
    const option = words[index].value;
    if (option === '--') return { splitString: null, commandIndex: index + 1 };
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(option) || option === '-') continue;
    const long = option.match(/^--([^=]+)(=(.*))?$/s);
    if (long) {
      const name = long[1];
      if ('split-string'.startsWith(name)) {
        return long[2] !== undefined
          ? { splitString: { index, value: long[3] }, commandIndex: index + 1 }
          : splitAt(index + 1);
      }
      if (onDirectory && 'chdir'.startsWith(name)) {
        const dir = long[2] === undefined ? words[index + 1]?.value : long[3];
        if (dir) onDirectory(dir);
      }
      if (long[2] === undefined && ENV_LONG_VALUE_OPTIONS.some(longName => longName.startsWith(name))) index++;
      continue;
    }
    if (!option.startsWith('-')) return { splitString: null, commandIndex: index };
    for (let letter = 1; letter < option.length; letter++) {
      const flag = option[letter];
      if (flag === 'S') {
        const rest = option.slice(letter + 1);
        return rest ? { splitString: { index, value: rest }, commandIndex: index + 1 } : splitAt(index + 1);
      }
      if (ENV_SHORT_VALUE_OPTIONS.includes(flag)) {
        if (flag === 'C' && onDirectory) {
          const dir = option.slice(letter + 1) || words[index + 1]?.value;
          if (dir) onDirectory(dir);
        }
        if (letter === option.length - 1) index++;
        break;
      }
    }
  }
  return { splitString: null, commandIndex: words.length };
}

// Nesting cap for `env -S` strings and command substitutions searched for
// them, and for the env commands one env command runs. Past it the command
// cannot be inspected and is blocked.
const MAX_ENV_SPLIT_DEPTH = 32;

// How many nested shell executors (`bash -c "sh -c '...'"`) are unwrapped
// before a command is refused as too deep to inspect.
const MAX_EXECUTOR_UNWRAP_DEPTH = 8;

// Total characters of command lines one shell command may expand into
// (env -S strings, the command lines they run). Past it the command cannot be
// inspected and is blocked.
const MAX_COLLECTED_COMMAND_CHARS = 4 * 1024 * 1024;

// Heredoc body lines the inline-close passes of one check may visit (see
// createHeredocCloseIndex). A heredoc in a substitution costs one pass over
// the command's lines per distinct delimiter length, so a 300 KB commit
// message costs a few thousand visits; past this budget, which takes well
// under a second, the command is blocked as uninspectable.
const MAX_INLINE_CLOSE_LINE_VISITS = 8 * 1000 * 1000;

const ENV_SPLIT_BLANKS = ' \t\n\r\f\v';
const ENV_SPLIT_ESCAPES = Object.freeze({ f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' });

/**
 * Split an `env -S` string into words the way GNU env does, which is not a
 * shell: blanks (space, tab, newline, CR, FF, VT) separate words; inside
 * single quotes only `\\` and `\'` are escapes; inside double quotes and
 * unquoted, `\_` is a space (a separator when unquoted), `\c` ends the
 * string, `\f \n \r \t \v` are those characters and any other escaped
 * character stands for itself; `#` at the start of a word starts a comment.
 * Shell operators, substitutions and heredocs mean nothing here: `;`, `<<`
 * and `$(` stay ordinary characters of a word. `${VAR}` is kept as written.
 * @param {string} value
 * @returns {string[]}
 */
function splitEnvString(value) {
  const words = [];
  let word = '';
  let inWord = false;
  let quote = null;
  const flush = () => {
    if (inWord) words.push(word);
    word = '';
    inWord = false;
  };
  for (let index = 0; index < value.length; index++) {
    const char = value[index];
    if (quote === "'") {
      if (char === '\\' && (value[index + 1] === '\\' || value[index + 1] === "'")) {
        word += value[++index];
      } else if (char === "'") {
        quote = null;
      } else {
        word += char;
      }
      continue;
    }
    if (char === '\\' && index + 1 < value.length) {
      const next = value[++index];
      if (next === 'c') break;
      if (next === '_') {
        if (quote) word += ' ';
        else flush();
        continue;
      }
      word += ENV_SPLIT_ESCAPES[next] || next;
      inWord = true;
      continue;
    }
    if (quote === '"') {
      if (char === '"') quote = null;
      else word += char;
      continue;
    }
    if (ENV_SPLIT_BLANKS.includes(char)) {
      flush();
      continue;
    }
    if (char === '#' && !inWord) break;
    if (char === '"' || char === "'") quote = char;
    else word += char;
    inWord = true;
  }
  flush();
  return words;
}

/**
 * Quote a word so a POSIX command line reads it back as the same word.
 * @param {string} word
 * @returns {string}
 */
function quotePosixWord(word) {
  return /^[A-Za-z0-9_\/.,:=@%+*?~-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`;
}

/**
 * The words of one simple command, as the shell that runs it reads them:
 * heredoc bodies are skipped and a command substitution is one opaque word.
 * @param {string} command
 * @param {string} dialect
 * @returns {{words: Array<{value: string}>, substitutions: string[]}}
 */
function shellCommandWords(command, dialect) {
  const { tokens, substitutions } = tokenizeShell(command, dialect === SHELL_DIALECT_POWERSHELL);
  return {
    words: tokens.filter(token => token.type === 'word').map(token => ({ value: token.text })),
    substitutions
  };
}

/**
 * The commands an allowlisted command runs before it: its command
 * substitutions (in its words and in an unquoted heredoc body) and, in a
 * POSIX shell, its process substitutions (`<(...)`, `>(...)`), found by a
 * scan that ignores quoting, so a misread only adds checks.
 * @param {string} command
 * @param {string} dialect
 * @returns {string[]}
 */
function allowedCommandSubstitutions(command, dialect) {
  // A PowerShell `( )` group may run a pipeline too (`npm run build (gc x)`).
  if (!(dialect === SHELL_DIALECT_POWERSHELL ? /[$`<>(]/ : /[$`<>]/).test(command)) return [];
  const { substitutions } = shellCommandWords(command, dialect);
  const found = substitutions.slice();
  if (dialect !== SHELL_DIALECT_POWERSHELL) {
    for (let i = command.indexOf('('); i !== -1; i = command.indexOf('(', i + 1)) {
      if (command[i - 1] !== '<' && command[i - 1] !== '>') continue;
      const body = readParenBody(command, i + 1);
      found.push(body.inner);
      // A nested one is checked with the body it sits in.
      i = body.end - 1;
    }
  }
  return found;
}

/**
 * Whether a word runs env once the shell removes its escapes: `e\\nv` is
 * `env` to a POSIX shell, and the tokenizer keeps the backslash. Quotes are
 * already removed (`e''nv`, `"e"nv`).
 * @param {string} word
 * @returns {boolean}
 */
function isEnvCommandWord(word) {
  return isEnvWord(word) || (word.includes('\\') && isEnvWord(word.replace(/\\(.)/gs, '$1')));
}

/**
 * Whether a command could name env once the shell removes quotes and escapes
 * (`e''nv`, `"e"nv`, `e\\nv`): a cheap test that lets commands without one
 * skip tokenizing.
 * @param {string} command
 * @returns {boolean}
 */
function mayNameEnv(command) {
  return /env/i.test(command.replace(/["'\\`]/g, ''));
}

/**
 * The command lines the env commands among these words run through `-S`.
 * Every word named env is read as an env command, wherever it stands, so no
 * wrapper (`sudo`, `nohup`, `doas`, `chroot`) or keyword (`!`, `{`, `if`,
 * `do`) before it can hide the string; a word that only looks like env
 * (`echo env -S '...'`) then has its string checked too, which can only block
 * more, never less.
 *
 * env reads its options the way GNU env does: it splits a `-S` string with
 * its own rules (splitEnvString, whichever shell ran env), puts the split
 * words before the words that follow it and reads options again, so
 * `env -S '-S' 'cat x'` and `env -iS -S 'cat x'` run `cat x`, an empty
 * `--split-string=` runs the command after it, and an env that runs env
 * (`env -S 'env -S' 'cat x'`) is read the same way. Each `-S` string is
 * returned twice, as its split words and as a shell line of its own (env
 * runs no shell, so a `;` in it only errs toward blocking), and so is the
 * command env finally runs, as words.
 * @param {Array<{value: string}>} words - Words of one simple command
 * @returns {{lines: string[], tooDeep: boolean}}
 */
function envSplitLinesFromWords(words) {
  const lines = [];
  const firstCommand = words.findIndex(word => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word.value));
  for (let index = 0; index < words.length; index++) {
    if (!isEnvCommandWord(words[index].value)) continue;
    // The env word at args[envIndex]; args is `words` until a -S string
    // is split, so no word list is copied before then.
    let args = words;
    let envIndex = index;
    let envCommands = 0;
    let split = false;
    let commandIndex;
    for (;;) {
      // Only a command changes directories. Text operands may also name env.
      const parsed = parseEnvOptions(args, envIndex, index === firstCommand
        ? dir => lines.push('cd ' + quotePosixWord(dir)) : undefined);
      commandIndex = parsed.commandIndex;
      if (parsed.splitString) {
        split = true;
        if (++envCommands > MAX_ENV_SPLIT_DEPTH) return { lines, tooDeep: true };
        const splitWords = splitEnvString(parsed.splitString.value);
        if (splitWords.length > 0) {
          // The words env runs, and the string read as a shell line of its
          // own as well, so a `;` or `&&` in it only errs toward blocking.
          lines.push(splitWords.map(quotePosixWord).join(' '));
          lines.push(parsed.splitString.value);
        }
        args = splitWords.map(value => ({ value })).concat(args.slice(commandIndex));
        envIndex = -1;
        continue;
      }
      if (commandIndex < args.length && isEnvCommandWord(args[commandIndex].value)) {
        if (++envCommands > MAX_ENV_SPLIT_DEPTH) return { lines, tooDeep: true };
        envIndex = commandIndex;
        continue;
      }
      if (split && commandIndex < args.length) {
        lines.push(args.slice(commandIndex).map(word => quotePosixWord(word.value)).join(' '));
      }
      break;
    }
    // After a -S string the lines above hold every word that follows, so
    // the scan ends here. Otherwise the scan resumes at the command env
    // runs, so it stays linear however many env-like words a command holds.
    if (split) break;
    index = Math.max(index, commandIndex - 1);
  }
  return { lines, tooDeep: false };
}

/**
 * The command lines the `env -S` strings of one sub-command run, read with
 * envSplitLinesFromWords. Shared by the scout and privacy hooks.
 * @param {string} subCommand - One sub-command
 * @param {string} dialect - Syntax of the shell that runs it
 * @returns {{lines: string[], tooDeep: boolean}}
 */
function envSplitCommandLines(subCommand, dialect) {
  if (!mayNameEnv(subCommand)) return { lines: [], tooDeep: false };
  return envSplitLinesFromWords(shellCommandWords(subCommand, dialect).words);
}

/**
 * Collect a shell command line, and every command line an `env -S "..."` in
 * any of its sub-commands or their command substitutions runs, as command
 * lines to check, each in the syntax of the shell that runs it. A wrapper
 * around a whole line (bash -c "...", eval "...", pwsh -c "...", cmd /c
 * "...") is unwrapped. The sub-command that holds an env -S string stays
 * checked too, so its own words are not skipped.
 * @param {string} command
 * @param {string} dialect - Syntax of the shell that runs `command`
 * @param {Array<{command: string, dialect: string, subCommands: string[], uninspectable?: boolean}>} lines - Appended to
 * @param {number} depth - Nesting depth of `command`
 * @param {{chars: number, seen: Set<string>, inlineCloseLines: number}} [budget] - Characters and lines
 *   collected so far, and heredoc index work left, shared by every line
 * @param {number} [executorLevel] - Shell executors already unwrapped around `command`
 */
function collectCommandLines(
  command, dialect, lines, depth,
  budget = { chars: 0, seen: new Set(), inlineCloseLines: MAX_INLINE_CLOSE_LINE_VISITS },
  executorLevel = 0
) {
  budget.substitutionLimit ??= Math.max(MIN_SUBSTITUTION_RECHECK_CHARS, command.length);
  let lineDialect = dialect;
  // Other readings of the same command, each collected as well (fail closed).
  const alternates = [];
  // The text of a PowerShell block comment is checked as lines of its own.
  const comments = [];
  const collectComments = level => {
    for (const comment of comments.splice(0)) alternates.push({ body: comment, dialect: SHELL_DIALECT_POWERSHELL, level });
  };
  let normalized = normalizeShellCommand(command, lineDialect, { heredocs: true, budget, comments });
  collectComments(executorLevel);
  // Unwrap nested executors (`bash -c "sh -c '...'"`) the way the shells run
  // them. A POSIX shell drops the backslash before \\ " $ ` and newline inside
  // a double-quoted string, so a double-quoted body under a POSIX shell is
  // unescaped before it is read as a command of its own.
  for (let level = executorLevel; ; level++) {
    const unwrapped = unwrapShellExecutorWithDialect(normalized);
    if (!unwrapped.dialect) break;
    if (level >= MAX_EXECUTOR_UNWRAP_DEPTH) {
      lines.push({ command: normalized.slice(0, 200), dialect: lineDialect, subCommands: [], uninspectable: true, executorTooDeep: true });
      return;
    }
    if (unwrapped.dialect === SHELL_DIALECT_POSIX && unwrapped.quote === '"' && lineDialect !== SHELL_DIALECT_POSIX) {
      // A double-quoted POSIX body under PowerShell or cmd reaches the POSIX
      // shell through that parent's quoting and the Windows argument rules,
      // which this checker does not model. Fail closed: keep the line in the
      // parent's syntax, and also read the body as the POSIX shell would.
      alternates.push({ body: unescapeDoubleQuotedBody(unwrapped.command), dialect: SHELL_DIALECT_POSIX, level: level + 1 });
      break;
    }
    if (unwrapped.dialect === SHELL_DIALECT_POWERSHELL && unwrapped.quote) {
      // PowerShell doubles a quote (and escapes with a backtick inside "...")
      // to put it in a string, so a nested `pwsh -Command '...'` is seen only
      // once its body is decoded. Which shell parsed those quotes (PowerShell,
      // or bash concatenating 'a''b') is not modelled, so the body is read
      // both decoded and as written.
      const decoded = decodePowerShellQuotedBody(unwrapped.command, unwrapped.quote);
      if (decoded !== unwrapped.command) {
        alternates.push({ body: decoded, dialect: SHELL_DIALECT_POWERSHELL, level: level + 1 });
      }
    }
    const body = unwrapped.dialect === SHELL_DIALECT_POSIX && unwrapped.quote === '"'
      ? unescapeDoubleQuotedBody(unwrapped.command)
      : unwrapped.command;
    if (lineDialect === SHELL_DIALECT_POSIX && unwrapped.dialect === SHELL_DIALECT_POSIX && unwrapped.quote === '"') {
      // Inspect substitutions in the outer double-quoted word before using
      // the inner shell's quoting rules for the decoded command.
      if (/\$\(|`/.test(unwrapped.command)) {
        alternates.push({ body: `: "${unwrapped.command}"`, dialect: lineDialect, level });
      }
      if (body !== unwrapped.command) {
        alternates.push({ body: unwrapped.command, dialect: lineDialect, level: level + 1 });
      }
    }
    if (unwrapped.cmd) {
      // cmd.exe has no single quotes and splits at `&` and `|`: read each of
      // its commands that way too (fail closed: both readings are checked).
      for (const segment of cmdBodySegments(unwrapped.command)) {
        alternates.push({ body: segment, dialect: SHELL_DIALECT_POWERSHELL, level: level + 1 });
      }
    }
    // The outer shell still runs the line itself first: it expands the
    // body's substitutions (`pwsh -c "$(cat x)"`) and, for `cmd /c`, runs
    // whatever follows the cmd command (`cmd /c dir; cat x`).
    pushOuterLine(normalized, lineDialect, lines, budget);
    lineDialect = unwrapped.dialect;
    normalized = normalizeShellCommand(body, lineDialect, { heredocs: true, budget, comments });
    collectComments(level + 1);
  }
  for (const alternate of alternates) {
    collectCommandLines(alternate.body, alternate.dialect, lines, depth, budget, alternate.level);
  }
  // A line already collected is checked once: nested env -S strings repeat
  // the same lines, and collecting each again grows exponentially.
  const key = `${lineDialect}\0${normalized}`;
  if (budget.seen.has(key)) return;
  budget.seen.add(key);
  budget.chars += normalized.length;
  if (budget.chars > MAX_COLLECTED_COMMAND_CHARS) {
    lines.push({ command: normalized.slice(0, 200), dialect: lineDialect, subCommands: [], uninspectable: true, tooLarge: true });
    return;
  }
  const subCommands = splitCompoundCommand(normalized, lineDialect);
  lines.push({ command: normalized, dialect: lineDialect, subCommands });
  collectEnvSplitLines(subCommands, lineDialect, lines, depth, budget);
  // An executor anywhere in the line, behind wrappers or assignments
  // (`echo ok && sudo sh -c "cat x"`), runs its body as a command line of
  // its own; so does a zsh glob qualifier's code (`*(e:'cat x':)`).
  for (const subCommand of subCommands) {
    for (const inner of executorBodies(subCommand, lineDialect)) {
      // At the cap a body that runs no further executor is still read (it
      // adds one level at most); one that does is refused.
      if (executorLevel + 1 >= MAX_EXECUTOR_UNWRAP_DEPTH && runsExecutor(inner.body, inner.dialect)) {
        lines.push({ command: subCommand.slice(0, 200), dialect: lineDialect, subCommands: [], uninspectable: true, executorTooDeep: true });
        return;
      }
      collectCommandLines(inner.body, inner.dialect, lines, depth, budget, executorLevel + 1);
    }
    // A substitution runs its commands too (`x=$(sh -c "cat x")`,
    // `echo "$(ls *(e:'cat x':))"`): one that may hand text to another shell
    // is collected as a command line of its own.
    if (lineDialect !== SHELL_DIALECT_POSIX || !/\$\(|`|[<>]\(/.test(subCommand)
      || !SUBSTITUTION_EXECUTOR_HINT.test(subCommand)) continue;
    for (const substitution of shellCommandWords(subCommand, lineDialect).substitutions) {
      if (!SUBSTITUTION_EXECUTOR_HINT.test(substitution)) continue;
      // Nested substitutions are each read again: their total length is
      // capped so a deep chain costs no more than a few readings of the line.
      budget.substitutionChars = (budget.substitutionChars || 0) + substitution.length;
      if (depth >= MAX_ENV_SPLIT_DEPTH || budget.substitutionChars > budget.substitutionLimit) {
        lines.push({ command: subCommand.slice(0, 200), dialect: lineDialect, subCommands: [subCommand], uninspectable: true });
        return;
      }
      collectCommandLines(substitution, lineDialect, lines, depth + 1, budget, executorLevel);
    }
  }
}

// Characters of substitutions read again as command lines of their own
// (see collectCommandLines): at least this many, or the command's
// length. Past it the command is not inspectable.
const MIN_SUBSTITUTION_RECHECK_CHARS = 16 * 1024;
// Text a substitution needs before it can run another shell or a zsh
// qualifier (the tests executorBodies starts with).
const SUBSTITUTION_EXECUTOR_HINT = /sh\b|eval|pwsh|powershell|cmd|iex|invoke-expression|\([^()\s'"]*?e[^\w\s()]/i;

/**
 * Whether a command line hands any of its text to another shell.
 * @param {string} command
 * @param {string} dialect
 * @returns {boolean}
 */
function runsExecutor(command, dialect) {
  const normalized = normalizeShellCommand(command, dialect);
  if (unwrapShellExecutorWithDialect(normalized).dialect) return true;
  return splitCompoundCommand(normalized, dialect).some(subCommand => executorBodies(subCommand, dialect).length > 0);
}

/**
 * Collect a line in its own syntax without unwrapping it again, once.
 * @param {string} normalized
 * @param {string} dialect
 * @param {Array<object>} lines
 * @param {{chars: number, seen: Set<string>}} budget
 */
function pushOuterLine(normalized, dialect, lines, budget) {
  const key = `${dialect}\0${normalized}`;
  if (budget.seen.has(key)) return;
  budget.seen.add(key);
  budget.chars += normalized.length;
  if (budget.chars > MAX_COLLECTED_COMMAND_CHARS) {
    lines.push({ command: normalized.slice(0, 200), dialect, subCommands: [], uninspectable: true, tooLarge: true });
    return;
  }
  lines.push({ command: normalized, dialect, subCommands: splitCompoundCommand(normalized, dialect), outer: true });
}

// POSIX shells whose `-c` option takes the command string.
const POSIX_SHELL_NAME = /^(?:bash|sh|zsh|dash|ksh|ash|mksh)$/;
// A zsh glob qualifier that runs code: `(e:code:)`, `(e'code')`, `(+cmd)`
// after a glob or word; the code is read between the delimiters.
const ZSH_EVAL_QUALIFIER = /\((?:[^()\s'"]*?)e([^\w\s()])/g;
const PAIRED_DELIMITERS = { '[': ']', '{': '}', '<': '>' };

/**
 * Indexes of the `(` characters a POSIX shell reads as code at the top
 * level of a sub-command: not escaped, not inside single, double or ANSI-C
 * quotes, a comment or a heredoc body, and not inside a `$( )`, backtick or
 * `${ }` (substitutions are read as command lines of their own, see
 * collectCommandLines). Quotes, comments and heredocs inside a substitution
 * are followed so that they do not hide the code after it.
 * @param {string} text
 * @returns {Set<number>}
 */
function unquotedCodeParens(text) {
  const parens = new Set();
  // Open contexts: { kind: 'sub', depth } for `$(`, 'dq' for "...", 'brace' for `${`.
  const stack = [];
  let pending = [];
  let i = 0;
  const skipBacktick = start => {
    let j = start + 1;
    while (j < text.length && text[j] !== '`') j += text[j] === '\\' ? 2 : 1;
    return j + 1;
  };
  while (i < text.length) {
    const context = stack[stack.length - 1];
    const char = text[i];
    if (char === '$') {
      let run = 0;
      while (text[i + run] === '$') run++;
      const next = text[i + run];
      if (run % 2 === 1 && (next === '(' || next === '{')) {
        // In a double-quoted `${ }` an apostrophe is text (`"${x:-it's}"`).
        stack.push(next === '(' ? { kind: 'sub', depth: 0 } : { kind: 'brace', literalApostrophe: context?.kind === 'dq' || context?.literalApostrophe });
        i += run + 1;
      } else if (run % 2 === 1 && next === "'" && context?.kind !== 'dq') {
        i += run + 1;
        while (i < text.length && text[i] !== "'") i += text[i] === '\\' ? 2 : 1;
        i++;
      } else {
        i += run;
      }
      continue;
    }
    if (char === '\\') {
      i += 2;
    } else if (char === '`') {
      i = skipBacktick(i);
    } else if (context?.kind === 'dq') {
      if (char === '"') stack.pop();
      i++;
    } else if (char === '"') {
      stack.push({ kind: 'dq' });
      i++;
    } else if (char === "'" && !context?.literalApostrophe) {
      const close = text.indexOf("'", i + 1);
      i = close === -1 ? text.length : close + 1;
    } else if (context?.kind === 'brace') {
      if (char === '}') stack.pop();
      i++;
    } else if (char === '#' && (i === 0 || COMMENT_START_AFTER.includes(text[i - 1]))) {
      const newline = text.indexOf('\n', i);
      i = newline === -1 ? text.length : newline;
    } else if (char === '<' && text[i + 1] === '<' && text[i + 2] !== '<') {
      const dash = text[i + 2] === '-';
      const heredoc = readHeredocDelimiter(text, i + (dash ? 3 : 2), dash);
      if (heredoc.word) pending.push(heredoc);
      i = Math.max(heredoc.end, i + 2);
    } else if (char === '<' && text[i + 1] === '<') {
      i += 3;
    } else if (char === '\n' && pending.length) {
      const delimiters = pending;
      pending = [];
      i = skipHeredocBodies(text, i + 1, delimiters, undefined, { substitution: context?.kind === 'sub' });
    } else if (char === '(') {
      if (!context) parens.add(i);
      else context.depth++;
      i++;
    } else if (char === ')' && context?.kind === 'sub') {
      if (context.depth) context.depth--;
      else stack.pop();
      i++;
    } else {
      i++;
    }
  }
  return parens;
}

/**
 * The command lines a sub-command hands to another shell, wherever the
 * executor sits behind wrappers or assignments: `sh -c BODY` (any option
 * cluster with `c`, `bash -lc`), `eval WORDS`, `pwsh -Command WORDS`,
 * `cmd /c WORDS`, and the code of zsh `e` glob qualifiers. Words are read
 * with the outer shell's quoting removed, as the inner shell receives them.
 * @param {string} subCommand
 * @param {string} dialect
 * @returns {Array<{body: string, dialect: string}>}
 */
function executorBodies(subCommand, dialect) {
  const bodies = [];
  const powershell = dialect === SHELL_DIALECT_POWERSHELL;
  if (!powershell && subCommand.includes('(') && subCommand.includes('e')) {
    const codeParens = unquotedCodeParens(subCommand);
    ZSH_EVAL_QUALIFIER.lastIndex = 0;
    let match;
    while ((match = ZSH_EVAL_QUALIFIER.exec(subCommand))) {
      // zsh reads no qualifier in quoted text or a heredoc body
      // (`git commit -m "fix (see: dist/x)"`); a substitution inside quotes
      // is read as a command line of its own (collectCommandLines).
      if (!codeParens.has(match.index)) {
        ZSH_EVAL_QUALIFIER.lastIndex = match.index + 1;
        continue;
      }
      const open = match[1];
      const close = PAIRED_DELIMITERS[open] || open;
      const start = match.index + match[0].length;
      let end;
      let code;
      if (subCommand[start] === "'") {
        const quote = subCommand.indexOf("'", start + 1);
        end = quote === -1 ? -1 : subCommand.indexOf(close, quote + 1);
        code = subCommand.slice(start + 1, quote === -1 ? subCommand.length : quote);
      } else {
        end = subCommand.indexOf(close, start);
        code = subCommand.slice(start, end === -1 ? subCommand.length : end);
      }
      bodies.push({ body: code, dialect: SHELL_DIALECT_POSIX });
      if (end === -1) break;
      ZSH_EVAL_QUALIFIER.lastIndex = end + 1;
    }
  }
  if (!/sh|eval|pwsh|powershell|cmd|iex|invoke-expression/i.test(subCommand)) return bodies;
  const { tokens } = tokenizeShell(subCommand, powershell);
  const words = [];
  // A subshell runs its command like any other: `(sh -c '...')`.
  let first = 0;
  if (!powershell) while (tokens[first]?.type === 'op' && tokens[first].text === '(') first++;
  for (const token of tokens.slice(first)) {
    if (token.type !== 'word') break;
    words.push(token.text);
  }
  wordExecutorBodies(words, powershell, bodies, 0);
  // A process substitution runs its command too: `diff <(sh -c '...') a`.
  if (!powershell) {
    for (let k = first + 1; k + 1 < tokens.length; k++) {
      if (tokens[k].type !== 'op' || tokens[k].text !== '(' || !['<', '>'].includes(tokens[k - 1].text)) continue;
      const inner = [];
      for (let j = k + 1; j < tokens.length && tokens[j].type === 'word'; j++) inner.push(tokens[j].text);
      wordExecutorBodies(inner, powershell, bodies, 0);
    }
  }
  return bodies;
}

/**
 * The bodies a command, given as its words, hands to another shell (see
 * executorBodies). `find -exec CMD ... ;` runs CMD, which is read the same way.
 * @param {string[]} words
 * @param {boolean} powershell
 * @param {Array<{body: string, dialect: string}>} bodies - Appended to
 * @param {number} depth - `find -exec` levels already read
 */
function wordExecutorBodies(words, powershell, bodies, depth) {
  const index = powershell ? 0 : commandWordIndex(words, (envWords, envIndex) => parseEnvOptions(envWords, envIndex));
  if (index >= words.length) return;
  let name = powershell ? words[index] : unescapeShellWord(words[index]);
  name = name.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '');
  const lower = name.toLowerCase();
  const rest = words.slice(index + 1);
  if (!powershell && name === 'find' && depth < MAX_EXECUTOR_UNWRAP_DEPTH) {
    for (let j = 0; j < rest.length; j++) {
      if (/^-(?:exec|execdir|ok|okdir)$/.test(rest[j])) {
        const end = rest.findIndex((word, k) => k > j && (word === ';' || word === '\\;' || word === '+'));
        wordExecutorBodies(rest.slice(j + 1, end === -1 ? rest.length : end), powershell, bodies, depth + 1);
      }
    }
    return;
  }
  if (POSIX_SHELL_NAME.test(name)) {
    let commandString = false;
    for (let j = 0; j < rest.length; j++) {
      const word = rest[j];
      if (word === '--' || word === '-') {
        if (commandString && j + 1 < rest.length) bodies.push({ body: rest[j + 1], dialect: SHELL_DIALECT_POSIX });
        break;
      }
      if (!/^[-+][A-Za-z]/.test(word) || word.startsWith('--')) {
        if (word.startsWith('--')) continue;
        if (commandString) bodies.push({ body: word, dialect: SHELL_DIALECT_POSIX });
        break;
      }
      if (/^[-+][oO]$/.test(word)) j++;
      if (word.slice(1).includes('c')) commandString = true;
    }
  } else if (!powershell && name === 'eval' && rest.length) {
    bodies.push({ body: rest.join(' '), dialect: SHELL_DIALECT_POSIX });
  } else if (powershell && (lower === 'iex' || lower === 'invoke-expression') && rest.length) {
    bodies.push({ body: rest.filter(word => !/^-command$/i.test(word)).join(' '), dialect: SHELL_DIALECT_POWERSHELL });
  } else if (isPowerShellHost(name)) {
    const at = rest.findIndex(word => /^[-–—―]c(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?$/i.test(word));
    if (at !== -1 && at + 1 < rest.length) bodies.push({ body: rest.slice(at + 1).join(' '), dialect: SHELL_DIALECT_POWERSHELL });
  } else if (lower === 'cmd') {
    const at = rest.findIndex(word => /^\/{1,2}[ckCK]$/.test(word));
    if (at !== -1 && at + 1 < rest.length) {
      const body = rest.slice(at + 1).join(' ');
      bodies.push({ body, dialect: SHELL_DIALECT_POWERSHELL });
      for (const segment of cmdBodySegments(body)) bodies.push({ body: segment, dialect: SHELL_DIALECT_POWERSHELL });
    }
  }
}

/**
 * The commands of a `cmd /c` body as cmd.exe splits them: outside double
 * quotes, `&`, `&&`, `|` and `||` separate commands and `^` escapes the next
 * character; an apostrophe is plain text, so it is dropped here rather than
 * read as a PowerShell quote. Bodies without an apostrophe read the same in
 * both syntaxes and give nothing.
 * @param {string} body
 * @returns {string[]}
 */
function cmdBodySegments(body) {
  if (!body.includes("'")) return [];
  const segments = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const char = body[i];
    if (char === '"') {
      quoted = !quoted;
      current += char;
    } else if (!quoted && char === '^' && i + 1 < body.length) {
      current += body[++i];
    } else if (!quoted && (char === '&' || char === '|')) {
      if (current.trim()) segments.push(current);
      current = '';
      if (body[i + 1] === char) i++;
    } else if (char !== "'") {
      current += char;
    }
  }
  if (current.trim()) segments.push(current);
  return segments;
}

/**
 * Add the command lines the `env -S` strings of these sub-commands, and of
 * the command substitutions inside them, run as command lines of their own.
 * @param {string[]} subCommands
 * @param {string} dialect
 * @param {Array<object>} lines - Appended to
 * @param {number} depth
 * @param {{chars: number, seen: Set<string>}} budget
 */
function collectEnvSplitLines(subCommands, dialect, lines, depth, budget) {
  for (const subCommand of subCommands) {
    if (!subCommand.includes('$(') && !subCommand.includes('`') && !mayNameEnv(subCommand)) continue;
    const { words, substitutions } = shellCommandWords(subCommand, dialect);
    const split = envSplitLinesFromWords(words);
    if (split.lines.length === 0 && !split.tooDeep && substitutions.length === 0) continue;
    if (split.tooDeep || depth >= MAX_ENV_SPLIT_DEPTH) {
      lines.push({ command: subCommand, dialect, subCommands: [subCommand], uninspectable: true });
      continue;
    }
    for (const splitLine of split.lines) {
      collectCommandLines(splitLine, SHELL_DIALECT_POSIX, lines, depth + 1, budget);
    }
    for (const substitution of substitutions) {
      collectEnvSplitLines(splitCompoundCommand(substitution, dialect), dialect, lines, depth + 1, budget);
    }
  }
}

/**
 * Check if command executes from a .venv bin directory
 * @param {string} command - The command to check
 * @returns {boolean}
 */
function isVenvExecutable(command) {
  if (!command || typeof command !== 'string') return false;
  // Only the program itself: an argument under `.venv/bin/` allowlists nothing.
  const blank = command.search(/[ \t]/);
  return VENV_EXECUTABLE_PATTERN.test(blank === -1 ? command : command.slice(0, blank));
}

/**
 * Check if command creates a Python virtual environment
 * @param {string} command - The command to check
 * @param {string} [dialect] - 'posix' (default) or 'powershell'
 * @returns {boolean}
 */
function isVenvCreationCommand(command, dialect) {
  if (!command || typeof command !== 'string') return false;
  return commandPatterns(dialect).venvCreation.test(trimCommand(command, dialect));
}

/**
 * Check if command should be allowed (build, venv executable, or venv creation)
 * Strips ENV prefixes and command wrappers before checking.
 * @param {string} command - The command to check
 * @param {string} [dialect] - 'posix' (default) or 'powershell'
 * @returns {boolean}
 */
function isAllowedCommand(command, dialect) {
  const stripped = stripCommandPrefix(command, dialect);
  return isBuildCommand(stripped, dialect) || isVenvExecutable(stripped) || isVenvCreationCommand(stripped, dialect);
}

function findGitRoot(startDir) {
  if (!startDir || typeof startDir !== 'string') return null;

  let dir = path.resolve(startDir);
  const root = path.parse(dir).root;

  while (true) {
    if (fs.existsSync(path.join(dir, '.git')) || dir === root) {
      return fs.existsSync(path.join(dir, '.git')) ? dir : null;
    }

    dir = path.dirname(dir);
  }
}

/**
 * Find an optional project-local .ckignore at the git root config directory.
 * This keeps overrides stable regardless of the caller cwd inside the repo.
 *
 * @param {string} startDir - Directory to start searching from
 * @param {string} [configDirName] - Config directory at git root (.claude, .opencode)
 * @returns {string|null}
 */
function findProjectCkignore(startDir, configDirName) {
  if (!configDirName || typeof configDirName !== 'string') return null;
  const gitRoot = findGitRoot(startDir);
  if (!gitRoot) return null;
  const candidate = path.join(gitRoot, configDirName, '.ckignore');
  return fs.existsSync(candidate) ? candidate : null;
}

// ═══════════════════════════════════════════════════════════════════════════
// MAIN ENTRY POINT
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Check if a tool call accesses blocked directories or uses overly broad patterns
 *
 * @param {Object} params
 * @param {string} params.toolName - Name of tool (Bash, PowerShell, Glob, Read, etc.)
 * @param {Object} params.toolInput - Tool input with file_path, path, pattern, command
 * @param {Object} [params.options]
 * @param {string} [params.options.ckignorePath] - Path to .ckignore file
 * @param {string} [params.options.projectCkignorePath] - Explicit project-local .ckignore path
 * @param {string} [params.options.claudeDir] - Path to .claude or .opencode directory
 * @param {string} [params.options.cwd] - Working directory used to discover a project .ckignore
 * @param {string} [params.options.projectConfigDirName] - Git-root config dir for project-local overrides
 * @param {boolean} [params.options.checkBroadPatterns] - Check for overly broad glob patterns (default: true)
 * @returns {{
 *   blocked: boolean,
  *   path?: string,
  *   pattern?: string,
  *   reason?: string,
 *   configPath?: string,
  *   isBroadPattern?: boolean,
  *   suggestions?: string[],
  *   isAllowedCommand?: boolean,
 *   uninspectable?: boolean,
 *   nextStep?: string,
 *   invalidPatterns?: Array<{pattern: string, error: string}>,
 *   ckignorePaths?: string[]
 * }}
 *   `invalidPatterns` lists the .ckignore patterns skipped because they cannot
 *   compile, with `ckignorePaths` naming the files they were read from; every
 *   other pattern was still checked.
 */
function checkScoutBlock(input) {
  const result = checkScoutBlockOnce(input);
  if (result.blocked || typeof input.toolInput?.command !== 'string') return result;
  // Read substitutions both ways and block when either reading blocks (see
  // withBaseSubstitutionReading).
  const base = withBaseSubstitutionReading(() => checkScoutBlockOnce(input));
  return base.blocked ? base : result;
}

/**
 * One reading of checkScoutBlock.
 * @param {{toolName: string, toolInput: object, options?: object}} input
 * @returns {object}
 */
function checkScoutBlockOnce({ toolName, toolInput, options = {} }) {
  const {
    ckignorePath,
    projectCkignorePath,
    claudeDir = path.join(process.cwd(), '.claude'),
    cwd = process.cwd(),
    projectConfigDirName,
    checkBroadPatterns = true
  } = options;

  // A shell command becomes command lines to check: the command itself and
  // the string of every `env -S "..."` in it. Executor wrappers (bash -c
  // "...", eval "...", pwsh -c "...") around a whole line are unwrapped so
  // the inner command is analyzed in the inner shell's syntax.
  //
  // Each line is split into sub-commands (&&, ||, a lone |, ;, a lone &, and
  // an unquoted newline outside a heredoc body) checked independently. This
  // prevents "echo msg && npm run build" from being blocked due to the
  // "build" token in the allowed build sub-command, and prevents "npm run
  // build | cat dist/file.js" from being waved through on the build
  // sub-command's allowlist match. Must split BEFORE isAllowedCommand because
  // BUILD_COMMAND_PATTERN has no end anchor and would match the prefix of
  // "npm run build && cat dist/file.js".
  let commandLines = null;
  const unmodelledBefore = unmodelledHeredocs();
  if (typeof toolInput.command === 'string' && toolInput.command) {
    commandLines = [];
    try {
      collectCommandLines(toolInput.command, shellDialect(toolName), commandLines, 0);
    } catch (error) {
      // Fail closed: an error here must not reach the hook's outer
      // allow-on-error catch and let the whole command through.
      return {
        blocked: true,
        uninspectable: true,
        path: toolInput.command.slice(0, 200),
        reason: `Command could not be checked against the ignore patterns (${error && error.message ? error.message : String(error)})`,
        nextStep: 'split the command into smaller commands, then run them again.'
      };
    }
    if (unmodelledHeredocs() !== unmodelledBefore) return unmodelledHeredocBlock(toolInput.command);
    const uninspectable = commandLines.find(line => line.uninspectable);
    if (uninspectable) {
      // Fail closed: past the nesting or size cap a command cannot be inspected.
      if (uninspectable.executorTooDeep) {
        return {
          blocked: true,
          uninspectable: true,
          path: uninspectable.command,
          reason: 'The command nests shell executors (bash -c, sh -c, eval, pwsh -Command, cmd /c) too deeply to be checked',
          nextStep: 'run the innermost command directly, or split the nested shell executors into separate commands, then run them again.'
        };
      }
      return uninspectable.tooLarge
        ? {
          blocked: true,
          uninspectable: true,
          path: uninspectable.command,
          reason: 'The command expands into too many env -S command lines to be checked'
        }
        : {
          blocked: true,
          uninspectable: true,
          path: uninspectable.command,
          tooDeep: true,
          reason: 'The command nests env -S strings or command substitutions too deeply to be checked'
        };
    }
    for (const line of commandLines) {
      const nonAllowed = [];
      // The allowlist covers the build command, not the commands its
      // substitutions run first (`npm run build $(cat node_modules/x)`):
      // each of those is checked as a command of its own.
      const substitutions = [];
      for (const cmd of line.subCommands) {
        if (isAllowedCommand(cmd, line.dialect)) {
          for (const inner of allowedCommandSubstitutions(cmd, line.dialect)) substitutions.push(inner);
        } else {
          nonAllowed.push(cmd);
        }
      }
      // Only extract paths from non-allowed sub-commands. A newline joins them
      // because it separates commands in both dialects and, unlike ` ; `,
      // leaves the closing line of a heredoc body exactly as the shell needs it.
      line.checked = nonAllowed.length === line.subCommands.length
        ? line.command
        : nonAllowed.join('\n');
      line.checkedSubstitutions = substitutions;
    }
    if (commandLines.every(line => !line.checked && line.checkedSubstitutions.length === 0)) {
      return { blocked: false, isAllowedCommand: true };
    }
  }

  // Check for overly broad glob patterns (Glob tool)
  if (checkBroadPatterns && (toolName === 'Glob' || toolInput.pattern)) {
    const broadResult = detectBroadPatternIssue(toolInput);
    if (broadResult.blocked) {
      return {
        blocked: true,
        isBroadPattern: true,
        pattern: toolInput.pattern,
        reason: broadResult.reason || 'Pattern too broad - may fill context with too many files',
        suggestions: broadResult.suggestions || []
      };
    }
  }

  // Resolve .ckignore path
  const resolvedCkignorePath = ckignorePath || path.join(claudeDir, '.ckignore');
  const discoveredProjectCkignorePath = projectCkignorePath || findProjectCkignore(cwd, projectConfigDirName);
  const resolvedProjectCkignorePath = discoveredProjectCkignorePath
    && path.resolve(discoveredProjectCkignorePath) !== path.resolve(resolvedCkignorePath)
      ? discoveredProjectCkignorePath
      : null;
  const configPath = resolvedProjectCkignorePath || resolvedCkignorePath;

  // Load patterns and create matcher
  const patterns = loadPatterns(resolvedCkignorePath, resolvedProjectCkignorePath);
  const matcher = createMatcher(patterns);
  const diagnostics = matcher.invalid.length > 0
    ? {
      invalidPatterns: matcher.invalid,
      ckignorePaths: [resolvedCkignorePath, resolvedProjectCkignorePath].filter(Boolean)
    }
    : {};

  // Extract paths from tool input. Fail closed: an extractor error (a command
  // with too many words, or any other throw) must not reach the hook's outer
  // allow-on-error catch and let the whole command through.
  // A test, [ or [[ redefined anywhere in the command (an earlier line may
  // define the function a later line calls) keeps their operands checked.
  // PowerShell lines (the PowerShell tool, `pwsh -c`, `iex`) also keep their
  // Test-Path operands checked when the command may replace Test-Path.
  const testCommandsRedefined = definesTestCommand(toolInput.command);
  const testPathRedefined = definesTestCommand(toolInput.command, true);
  const redefinedFor = dialect => (dialect === SHELL_DIALECT_POWERSHELL ? testPathRedefined : testCommandsRedefined);
  // Skipped test operands of every line, checked again at the end when an
  // expansion on any line may have replaced the test command.
  const testState = createTestOperandState();
  let extractedPaths;
  try {
    extractedPaths = extractFromToolInput(
      commandLines ? { ...toolInput, command: undefined } : toolInput,
      { dialect: shellDialect(toolName), testCommandsRedefined: redefinedFor(shellDialect(toolName)), testState }
    );
    // Lines collected later first: an `env -S` string is collected after the
    // line holding it, so a block names the path inside the string rather than
    // the whole quoted string around it.
    // An executor's outer line last, so a block names the path its body reads.
    const ordered = [...(commandLines || [])].reverse();
    for (const line of [...ordered.filter(entry => !entry.outer), ...ordered.filter(entry => entry.outer)]) {
      for (const checked of [line.checked, ...(line.checkedSubstitutions || [])]) {
        if (!checked) continue;
        // Appended one by one: spreading a huge array into push() overflows the stack.
        for (const extracted of extractFromToolInput({ command: checked }, { dialect: line.dialect, testCommandsRedefined: redefinedFor(line.dialect), testState })) {
          extractedPaths.push(extracted);
        }
      }
    }
    for (const extracted of testOperandPaths(testState)) extractedPaths.push(extracted);
  } catch (error) {
    const command = typeof toolInput.command === 'string' ? toolInput.command : '';
    return {
      blocked: true,
      uninspectable: true,
      path: command || toolInput.file_path || toolInput.path || toolInput.pattern || '',
      configPath,
      reason: `Command could not be checked against the ignore patterns (${error && error.message ? error.message : String(error)})`,
      nextStep: 'split the command into smaller commands (for example, pass long file lists through a file or xargs), then run them again.',
      ...diagnostics
    };
  }

  // Check each path against patterns
  // One work budget for the whole command, so no number or length of tokens
  // can add up to a check slower than the hook timeout.
  const budget = createMatchBudget();
  for (const extractedPath of extractedPaths) {
    let result;
    try {
      result = matchPath(matcher, extractedPath, budget);
    } catch (error) {
      // Fail closed: a matcher error on one token must not let the whole
      // command through the hook's outer allow-on-error catch.
      return {
        blocked: true,
        uninspectable: true,
        path: extractedPath,
        configPath,
        reason: `Path could not be checked against the ignore patterns (${error && error.message ? error.message : String(error)})`,
        ...diagnostics
      };
    }
    if (result.blocked) {
      return {
        blocked: true,
        path: extractedPath,
        pattern: result.pattern,
        configPath,
        reason: `Path matches blocked pattern: ${result.pattern}`,
        ...diagnostics
      };
    }
  }

  // Reading the paths may have read heredocs the command lines did not.
  if (unmodelledHeredocs() !== unmodelledBefore) {
    return { ...unmodelledHeredocBlock(toolInput.command || ''), configPath, ...diagnostics };
  }

  // All paths allowed
  return { blocked: false, ...diagnostics };
}

/**
 * The block for a command with a heredoc whose closing line bash finds in a
 * way this checker does not model (see readHeredocDelimiter): its body may
 * end on a different line than read here, and a line read as body text may
 * be a command bash runs.
 * @param {string} command
 * @returns {object}
 */
function unmodelledHeredocBlock(command) {
  return {
    blocked: true,
    uninspectable: true,
    path: command.slice(0, 200),
    reason: 'The command has a heredoc delimiter whose closing line cannot be determined (an empty quoted word, an ANSI-C escape that is not plain ASCII, or a tab at the start of a <<- word)',
    nextStep: 'use a plain delimiter word such as EOF or \'EOF\', then run the command again.'
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// EXPORTS
// ═══════════════════════════════════════════════════════════════════════════

module.exports = {
  // Main entry point
  checkScoutBlock,

  // Shell dialects
  SHELL_DIALECT_POSIX,
  SHELL_DIALECT_POWERSHELL,
  SHELL_TOOL_NAMES,
  isShellTool,
  shellDialect,
  shellEscapeChar,
  normalizeShellCommand,
  decodePowerShellEncodedCommand,
  findPowerShellEncodedCommand,
  isPowerShellHost,

  // Command checkers
  isBuildCommand,
  isVenvExecutable,
  isVenvCreationCommand,
  isAllowedCommand,
  splitCompoundCommand,
  stripCommandPrefix,
  unwrapShellExecutor,
  lexShellWords,
  envSplitCommandLines,
  collectCommandLines,
  MAX_ENV_SPLIT_DEPTH,
  MAX_EXECUTOR_UNWRAP_DEPTH,
  MAX_COLLECTED_COMMAND_CHARS,
  isEnvWord,
  isEnvCommandWord,
  parseEnvOptions,
  splitEnvString,
  unwrapShellExecutorWithDialect,
  findGitRoot,
  findProjectCkignore,

  // Re-export scout-block modules for direct access
  loadPatterns,
  createMatcher,
  matchPath,
  extractFromToolInput,
  detectBroadPatternIssue,

  // Patterns (for testing)
  BUILD_COMMAND_PATTERN,
  TOOL_COMMAND_PATTERN,
  VENV_EXECUTABLE_PATTERN,
  VENV_CREATION_PATTERN
};
