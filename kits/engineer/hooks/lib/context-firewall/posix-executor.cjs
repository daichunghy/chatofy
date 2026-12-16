/**
 * POSIX shell shapes the context firewall reads past to reach the command
 * that actually prints: wrapper commands (`env A=1`, `sudo -u x`,
 * `timeout 30`), shell executors written with any option spelling
 * (`bash -lc`, `bash -c -- '...'`, `bash -c '...' arg0`, `$'...'` and
 * adjacent-string bodies), and the redirect targets that lead back to the
 * terminal.
 *
 * The readers here only decide what text to judge; the judgement itself stays
 * in signals.cjs. Anything they cannot read with confidence (an unterminated
 * quote, an option they do not know) returns null so the caller falls back to
 * its existing handling instead of guessing.
 */

'use strict';

const path = require('path');

// Shells whose `-c` option takes the script as its first operand.
const POSIX_SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'mksh', 'ash', 'yash']);
// Shell options that consume the next word (`bash -o pipefail -c '...'`).
const SHELL_VALUE_OPTIONS = new Set(['-o', '+o', '-O', '+O']);
const SHELL_LONG_VALUE_OPTIONS = new Set(['--rcfile', '--init-file']);

// Wrapper commands that run the command after their own options, with the
// options that take a value. `null` lists mean the wrapper takes no options
// the firewall reads past; `operands` counts leading positional words the
// wrapper consumes before the command (`timeout DURATION cmd`).
const COMMAND_WRAPPERS = {
  env: { values: new Set(['-u', '-C', '-a', '-P', '-L', '-U', '--unset', '--chdir', '--argv0']) },
  sudo: { values: new Set(['-u', '-g', '-C', '-D', '-h', '-p', '-r', '-t', '-U', '-T', '-R',
    '--user', '--group', '--close-from', '--chdir', '--host', '--prompt', '--role', '--type',
    '--other-user', '--command-timeout', '--chroot']) },
  doas: { values: new Set(['-u', '-C']) },
  nice: { values: new Set(['-n', '--adjustment']) },
  nohup: { values: new Set() },
  time: { values: new Set(['-f', '-o', '--format', '--output']) },
  timeout: { values: new Set(['-s', '-k', '--signal', '--kill-after']), operands: 1 },
  command: { values: new Set() },
  exec: { values: new Set(['-a']) },
  stdbuf: { values: new Set(['-i', '-o', '-e', '--input', '--output', '--error']) },
  ionice: { values: new Set(['-c', '-n', '-p', '-P', '-u', '--class', '--classdata']) },
  setsid: { values: new Set() },
  xargs: null
};

// How many nested wrappers (`sudo env A=1 nice bash -c ...`) are read past.
const MAX_WRAPPERS = 8;

const ANSI_C_ESCAPES = {
  a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v',
  '\\': '\\', "'": "'", '"': '"', '?': '?'
};

/**
 * Decode one ANSI-C quoted string (`$'...'`) starting after its opening quote.
 *
 * @param {string} text
 * @param {number} start - index just after `$'`
 * @returns {{value: string, end: number}|null} end is the index after the closing quote
 */
function readAnsiCString(text, start) {
  let value = '';
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (char === "'") return { value, end: index + 1 };
    if (char !== '\\' || index + 1 >= text.length) {
      value += char;
      continue;
    }
    const next = text[index + 1];
    if (Object.prototype.hasOwnProperty.call(ANSI_C_ESCAPES, next)) {
      value += ANSI_C_ESCAPES[next];
      index += 1;
      continue;
    }
    const numeric = /^(?:[0-7]{1,3}|x[0-9A-Fa-f]{1,2}|u[0-9A-Fa-f]{1,4}|U[0-9A-Fa-f]{1,8})/.exec(text.slice(index + 1));
    if (numeric) {
      const digits = numeric[0];
      const code = /^[0-7]/.test(digits) ? parseInt(digits, 8) : parseInt(digits.slice(1), 16);
      value += code <= 0x10ffff ? String.fromCodePoint(code) : '';
      index += digits.length;
      continue;
    }
    if (next === 'c' && index + 2 < text.length) {
      value += String.fromCharCode(text.charCodeAt(index + 2) & 0x1f);
      index += 2;
      continue;
    }
    value += `\\${next}`;
    index += 1;
  }
  return null;
}

/**
 * Index after the `)` that closes a `$(` or `(` opened just before `start`,
 * skipping quoted text, or -1 when it never closes.
 *
 * @param {string} text
 * @param {number} start
 * @returns {number}
 */
function closingParen(text, start) {
  let depth = 1;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (char === '\\') {
      index += 1;
    } else if (char === "'") {
      const close = text.indexOf("'", index + 1);
      if (close === -1) return -1;
      index = close;
    } else if (char === '"') {
      index += 1;
      while (index < text.length && text[index] !== '"') index += text[index] === '\\' ? 2 : 1;
      if (index >= text.length) return -1;
    } else if (char === '(') {
      depth += 1;
    } else if (char === ')') {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
  }
  return -1;
}

/**
 * Split one POSIX command into its words the way bash reads them: blanks
 * separate words, quotes and escapes are removed, `$'...'` is decoded, and
 * adjacent quoted and unquoted parts join into one word. `$(...)` and
 * backtick substitutions are kept as their source text. Reading stops at the
 * first unquoted redirect or control operator, which ends the command words.
 *
 * @param {string} text
 * @returns {Array<{value: string, start: number}>|null} null on an unterminated quote
 */
function lexPosixWords(text) {
  const words = [];
  let value = '';
  let start = -1;
  const flush = () => {
    if (start >= 0) words.push({ value, start });
    value = '';
    start = -1;
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === ' ' || char === '\t' || char === '\n') {
      flush();
      continue;
    }
    if ('<>|&;()'.includes(char)) break;
    if (start < 0) start = index;
    if (char === '\\') {
      if (index + 1 < text.length && text[index + 1] !== '\n') value += text[index + 1];
      index += 1;
    } else if (char === "'") {
      const close = text.indexOf("'", index + 1);
      if (close === -1) return null;
      value += text.slice(index + 1, close);
      index = close;
    } else if (char === '$' && text[index + 1] === "'") {
      const decoded = readAnsiCString(text, index + 2);
      if (!decoded) return null;
      value += decoded.value;
      index = decoded.end - 1;
    } else if (char === '"' || (char === '$' && text[index + 1] === '"')) {
      let cursor = index + (char === '$' ? 2 : 1);
      while (cursor < text.length && text[cursor] !== '"') {
        if (text[cursor] === '\\' && cursor + 1 < text.length && '"\\$`\n'.includes(text[cursor + 1])) {
          if (text[cursor + 1] !== '\n') value += text[cursor + 1];
          cursor += 2;
          continue;
        }
        value += text[cursor];
        cursor += 1;
      }
      if (cursor >= text.length) return null;
      index = cursor;
    } else if (char === '$' && text[index + 1] === '(') {
      const end = closingParen(text, index + 2);
      if (end === -1) return null;
      value += text.slice(index, end);
      index = end - 1;
    } else if (char === '`') {
      const close = text.indexOf('`', index + 1);
      if (close === -1) return null;
      value += text.slice(index, close + 1);
      index = close;
    } else {
      value += char;
    }
  }
  flush();
  return words;
}

/**
 * The command name a word runs, without its directory or `.exe`.
 *
 * @param {string} word
 * @returns {string}
 */
function commandName(word) {
  return path.posix.basename(String(word || '').replace(/\\/g, '/')).replace(/\.exe$/i, '');
}

/**
 * Index of the first word after a wrapper's own options and operands, or -1
 * when the wrapper's options cannot be read with confidence.
 *
 * @param {Array<{value: string}>} words
 * @param {number} index - index of the wrapper word
 * @param {{values: Set<string>, operands?: number}} spec
 * @returns {number}
 */
function skipWrapperOptions(words, index, spec) {
  const name = commandName(words[index].value);
  let cursor = index + 1;
  while (cursor < words.length) {
    const word = words[cursor].value;
    if (word === '--') {
      cursor += 1;
      break;
    }
    if (name === 'env' && /^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) {
      cursor += 1;
      continue;
    }
    if (!/^-./.test(word)) break;
    // `env -S` splits its argument into a new command line; scout-checker
    // owns that reading, so this reader stops.
    if (name === 'env' && (/^-[^-]*S/.test(word) || word.startsWith('--split-string'))) return -1;
    if (word.startsWith('--')) {
      const option = word.split('=')[0];
      cursor += spec.values.has(option) && !word.includes('=') ? 2 : 1;
      continue;
    }
    // A short cluster: an option that takes a value consumes the rest of the
    // cluster (`-ux`, `-n10`), or the next word when it ends the cluster (`-u x`).
    let consumesNext = false;
    for (let letter = 1; letter < word.length; letter += 1) {
      if (spec.values.has(`-${word[letter]}`)) {
        consumesNext = letter === word.length - 1;
        break;
      }
    }
    cursor += consumesNext ? 2 : 1;
  }
  return cursor + (spec.operands || 0);
}

/**
 * Skip leading `NAME=value` assignments and wrapper commands, returning the
 * words of the command that actually runs.
 *
 * @param {Array<{value: string, start: number}>} words
 * @returns {number} index of the command word, or -1 when it cannot be read
 */
function commandWordIndex(words) {
  let index = 0;
  for (let wrappers = 0; index < words.length; ) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[index].value)) {
      index += 1;
      continue;
    }
    const name = commandName(words[index].value);
    if (!Object.prototype.hasOwnProperty.call(COMMAND_WRAPPERS, name)) return index;
    const spec = COMMAND_WRAPPERS[name];
    if (!spec || wrappers >= MAX_WRAPPERS) return -1;
    index = skipWrapperOptions(words, index, spec);
    if (index < 0) return -1;
    wrappers += 1;
  }
  return index < words.length ? index : -1;
}

/**
 * Read the script a POSIX shell executor runs, whatever the spelling:
 * wrappers before the shell (`env A=1 bash -c`, `sudo -u x bash -lc`), options
 * clustered with `c` or written after it (`bash -c -- '...'`), positional
 * arguments after the script (`bash -c '...' arg0`), an `eval` with several
 * words, and a body quoted as `$'...'` or built from adjacent strings.
 *
 * @param {string} stage - one pipeline stage, in POSIX syntax
 * @returns {{body: string}|null} the decoded script, or null when the stage
 *   is not a shell executor this reader understands
 */
function readPosixExecutorBody(stage) {
  const words = lexPosixWords(String(stage || ''));
  if (!words) return null;
  const index = commandWordIndex(words);
  if (index < 0) return null;
  const name = commandName(words[index].value);

  if (name === 'eval') {
    const rest = words.slice(index + 1).map(word => word.value);
    return rest.length ? { body: rest.join(' ') } : null;
  }
  if (!POSIX_SHELLS.has(name)) return null;

  let hasScriptOption = false;
  let cursor = index + 1;
  while (cursor < words.length) {
    const word = words[cursor].value;
    if (word === '--' || word === '-') {
      cursor += 1;
      break;
    }
    if (SHELL_VALUE_OPTIONS.has(word) || SHELL_LONG_VALUE_OPTIONS.has(word)) {
      cursor += 2;
      continue;
    }
    if (word.startsWith('--')) {
      cursor += 1;
      continue;
    }
    if (!/^[-+][A-Za-z]+$/.test(word)) break;
    if (word[0] === '-' && word.includes('c')) hasScriptOption = true;
    // A cluster ending in `o` or `O` takes the next word (`-euo pipefail`).
    cursor += /[oO]$/.test(word) ? 2 : 1;
  }
  if (!hasScriptOption || cursor >= words.length) return null;
  return { body: words[cursor].value };
}

/**
 * The raw text of a POSIX stage from its command word on, past any leading
 * assignments and wrapper commands (`sudo -u x cat f` → `cat f`), or null
 * when there is no wrapper to skip or it cannot be read.
 *
 * @param {string} stage
 * @returns {string|null}
 */
function stripPosixWrappers(stage) {
  const text = String(stage || '');
  const words = lexPosixWords(text);
  if (!words || !words.length) return null;
  const index = commandWordIndex(words);
  if (index <= 0) return null;
  return text.slice(words[index].start);
}

/**
 * Whether a redirect target sends the output back to the terminal, and so to
 * the model, rather than to a file.
 *
 * @param {string} target - the redirect target, quotes removed
 * @returns {boolean}
 */
function isTerminalTarget(target) {
  return /^\/(?:dev\/(?:stdout|stderr|tty|fd\/[12])|proc\/self\/fd\/[12])$/.test(target);
}

module.exports = {
  lexPosixWords,
  readPosixExecutorBody,
  stripPosixWrappers,
  isTerminalTarget
};
