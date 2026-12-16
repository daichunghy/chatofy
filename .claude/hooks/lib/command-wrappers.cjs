#!/usr/bin/env node
/**
 * command-wrappers.cjs - Find the command a shell command line really runs.
 *
 * Wrappers such as `sudo`, `env`, `timeout` and `nohup` run the command after
 * them, and `env -S "<string>"` / `env --split-string` runs <string> as a
 * command line of its own. Shared by scout-checker (through the path
 * extractor) and privacy-checker so both hooks skip wrappers, their options
 * and option values, and find env split strings the same way.
 * Pure logic: no I/O, no requires.
 *
 * @module command-wrappers
 */

// Commands that run the command after them (and their own options). `wsl`
// runs it in Linux (`wsl -e sh -c ...`, `wsl -- sh -c ...`); `builtin` runs
// a shell builtin (`builtin eval ...`).
const COMMAND_WRAPPERS = new Set([
  'sudo', 'doas', 'env', 'nice', 'nohup', 'time', 'timeout', 'exec', 'command', 'wsl', 'xargs',
  'start-process', '&', '.', 'chroot', 'taskset', 'chrt', 'builtin', 'setsid', 'stdbuf',
]);
// Wrappers that read positional arguments after their options and before the
// command they run: `chroot NEWROOT cmd`, `taskset MASK cmd`, `chrt PRIO cmd`.
const WRAPPER_POSITIONAL_ARGUMENTS = new Map([['chroot', 1], ['taskset', 1], ['chrt', 1]]);
const WRAPPER_ALIASES = new Map([['saps', 'start-process'], ['start', 'start-process']]);
// Wrapper options that take the next word as their value (`sudo -u bob`,
// `wsl -d Ubuntu`), so that value is not taken for the command the wrapper
// runs. Start-Process options are matched in any case, as PowerShell does.
const WRAPPER_VALUE_OPTIONS = new Map([
  ['sudo', new Set(['-u', '--user', '-g', '--group', '-h', '--host', '-p', '--prompt', '-C', '--close-from',
    '-D', '--chdir', '-r', '--role', '-t', '--type', '-U', '--other-user', '-R', '--chroot', '-T', '--command-timeout'])],
  ['doas', new Set(['-u', '-C', '-a'])],
  ['wsl', new Set(['-d', '--distribution', '--distribution-id', '-u', '--user', '--cd', '--shell-type'])],
  ['timeout', new Set(['-s', '--signal', '-k', '--kill-after'])],
  // GNU -u NAME, -C DIR, -a ARG; BSD -P PATH, -L USER. -S is handled apart.
  ['env', new Set(['-u', '--unset', '-C', '--chdir', '-a', '--argv0', '-P', '-L'])],
  ['nice', new Set(['-n', '--adjustment'])],
  ['stdbuf', new Set(['-i', '--input', '-o', '--output', '-e', '--error'])],
  ['exec', new Set(['-a'])],
  ['chroot', new Set(['--userspec', '--groups'])],
  ['chrt', new Set(['-T', '--sched-runtime', '-P', '--sched-period', '-D', '--sched-deadline'])],
  ['xargs', new Set(['-a', '--arg-file', '-d', '--delimiter', '-E', '-I', '-L', '--max-lines', '-n', '--max-args',
    '-P', '--max-procs', '-s', '--max-chars'])],
  ['start-process', new Set(['-workingdirectory', '-verb', '-windowstyle', '-credential', '-environment',
    '-redirectstandardinput', '-redirectstandardoutput', '-redirectstandarderror'])],
]);
// Wrapper options whose value is a file or directory the wrapper itself
// opens (`xargs -a list`, `env -C dir`, `sudo -D dir`).
const WRAPPER_PATH_OPTIONS = new Map([
  ['sudo', new Set(['-D', '--chdir', '-R', '--chroot'])],
  ['doas', new Set(['-C'])],
  ['wsl', new Set(['--cd'])],
  ['env', new Set(['-C', '--chdir', '-P'])],
  ['xargs', new Set(['-a', '--arg-file'])],
  ['start-process', new Set(['-workingdirectory'])],
]);
// GNU xargs `-i[replace]`, `-e[eof]` and `-l[lines]` take an optional value
// attached to the letter, so the rest of the word is that value, not options.
const WRAPPER_OPTIONAL_VALUE_LETTERS = new Map([['xargs', new Set(['-i', '-e', '-l'])]]);
// Reserved words that may come before the command of a simple command.
const RESERVED_WORDS = new Set(['!', '{', 'if', 'then', 'elif', 'else', 'while', 'until', 'do']);
const ASSIGNMENT = /^\$?[A-Za-z_][\w:]*=/;
/**
 * The lower-case command name of a word: its basename without `.exe`.
 * @param {string} word
 * @returns {string}
 */
function executableName(word) {
  const normalized = String(word).replace(/\\/g, '/');
  return normalized.slice(normalized.lastIndexOf('/') + 1).toLowerCase().replace(/\.exe$/, '');
}

/**
 * A word with every POSIX backslash escape removed, the way bash reads an
 * unquoted word (`e\nv` runs `env`, `\c\at` runs `cat`). The tokenizers keep
 * a backslash so that Windows paths (`dist\app.js`) still read as paths, so a
 * caller uses this only where the result names a command it knows.
 * @param {string} word
 * @returns {string}
 */
function unescapeShellWord(word) {
  return String(word).replace(/\\([^])/g, '$1');
}

/**
 * The wrapper a word names, or null when it names no wrapper. A backslash is
 * first read as a path separator (`C:\tools\env.exe`), then as a shell
 * escape (`e\nv`).
 * @param {string} word
 * @returns {string|null}
 */
function wrapperName(word) {
  const lookup = candidate => {
    const name = executableName(candidate);
    const wrapper = WRAPPER_ALIASES.get(name) || name;
    return COMMAND_WRAPPERS.has(wrapper) ? wrapper : null;
  };
  const text = String(word);
  return lookup(text) || (text.includes('\\') ? lookup(unescapeShellWord(text)) : null);
}

/**
 * How many positional arguments a wrapper reads before its command.
 * @param {string} wrapper - A name `wrapperName` returned
 * @returns {number}
 */
function wrapperPositionalCount(wrapper) {
  return WRAPPER_POSITIONAL_ARGUMENTS.get(wrapper) || 0;
}

/**
 * Whether a wrapper option takes the next word as its value. In a bundle of
 * short options the first one that takes a value takes the rest of the word
 * (`sudo -uroot`), or the next word when it is last (`sudo -iu bob`).
 * @param {string} wrapper - A name `wrapperName` returned
 * @param {string} word - The option word
 * @returns {boolean}
 */
function wrapperOptionTakesNext(wrapper, word) {
  const valueOptions = WRAPPER_VALUE_OPTIONS.get(wrapper);
  if (!valueOptions) return false;
  const option = wrapper === 'start-process' ? word.toLowerCase() : word;
  if (valueOptions.has(option)) return true;
  // getopt_long takes an unambiguous prefix of a long option (`chroot --user`
  // for --userspec, `chrt --sched-run` for --sched-runtime). An ambiguous one
  // also matches here: getopt_long refuses it, so the command never runs.
  if (wrapper !== 'start-process' && /^--[^=]+$/.test(option)) {
    return [...valueOptions].some(long => long.startsWith('--') && isLongOptionPrefix(option.slice(2), long.slice(2)));
  }
  const bundle = wrapper === 'start-process' ? null : /^-([A-Za-z0-9]{2,})$/.exec(option);
  if (!bundle) return false;
  return [...bundle[1]].findIndex(letter => valueOptions.has(`-${letter}`)) === bundle[1].length - 1;
}

/**
 * The value a wrapper path option names in the option word itself
 * (`--arg-file=list`, `-alist`), '' when the value is the next word, or null
 * when the word is not a path option of the wrapper.
 * @param {string} wrapper - A name `wrapperName` returned
 * @param {string} word - The option word
 * @returns {string|null}
 */
function wrapperPathOptionValue(wrapper, word) {
  const pathOptions = WRAPPER_PATH_OPTIONS.get(wrapper);
  if (!pathOptions) return null;
  if (wrapper === 'start-process') return startProcessPathValue(word);
  const long = /^--([^=]+)(?:=(.*))?$/s.exec(word);
  if (long) {
    const matches = [...pathOptions].some(option => option.startsWith('--') && isLongOptionPrefix(long[1], option.slice(2)));
    return matches ? (long[2] ?? '') : null;
  }
  // In a bundle (`xargs -ra list`, `env -iCdir`) the first option that takes
  // a value owns the rest of the word, or the next word when it is last.
  if (!/^-[A-Za-z0-9]/.test(word)) return null;
  const valueOptions = WRAPPER_VALUE_OPTIONS.get(wrapper) || new Set();
  const optionalValues = WRAPPER_OPTIONAL_VALUE_LETTERS.get(wrapper) || new Set();
  for (let index = 1; index < word.length; index++) {
    const option = `-${word[index]}`;
    if (pathOptions.has(option)) return word.slice(index + 1);
    if (valueOptions.has(option) || optionalValues.has(option)) return null;
  }
  return null;
}

/**
 * The working directory of `Start-Process` / `start`: PowerShell's
 * `-WorkingDirectory dir` (any prefix of at least two letters, or
 * `-WorkingDirectory:dir`) and cmd's `start /D dir` or `/Ddir`.
 * @returns {string|null} as wrapperPathOptionValue
 */
function startProcessPathValue(word) {
  const parameter = /^-([A-Za-z]{2,})(?::(.*))?$/s.exec(word);
  if (parameter) {
    return isLongOptionPrefix(parameter[1].toLowerCase(), 'workingdirectory') ? (parameter[2] ?? '') : null;
  }
  // An attached `/Ddir` holds no further `/`: Git Bash's `start /dist/x`
  // is a path, and MSYS rewrites it before cmd reads it.
  const cmdDirectory = /^\/[Dd](.*)$/s.exec(word);
  if (cmdDirectory && !cmdDirectory[1].includes('/')) return cmdDirectory[1];
  return null;
}

/**
 * getopt_long accepts any unambiguous prefix of a long option name.
 */
function isLongOptionPrefix(name, option) {
  return name.length > 0 && option.startsWith(name);
}

function commandWordIndex(words, parseOptions) {
  let envWords;
  let index = 0;
  while (index < words.length) {
    const word = words[index];
    if (RESERVED_WORDS.has(word) || ASSIGNMENT.test(word)) {
      index++;
      continue;
    }
    const wrapper = wrapperName(word);
    if (!wrapper) break;
    if (wrapper === 'env') {
      envWords ??= words.map(value => ({ value }));
      const env = parseOptions(envWords, index);
      if (env.splitString) return env.splitString.index;
      index = env.commandIndex;
      continue;
    }
    index++;
    // Options, their values, and the duration `timeout` takes. A wrapper with
    // positional arguments reads them after its options (`taskset -a 0x1`),
    // so a number there is a positional, not an option.
    const positionals = wrapperPositionalCount(wrapper);
    const optionWord = positionals ? /^[-–-―]/ : /^(?:[-–-―]|\d)/;
    while (index < words.length && optionWord.test(words[index])) {
      index += wrapperOptionTakesNext(wrapper, words[index]) ? 2 : 1;
    }
    index += positionals;
  }
  return index;
}



module.exports = {
  RESERVED_WORDS,
  unescapeShellWord,
  wrapperName,
  wrapperPositionalCount,
  wrapperOptionTakesNext,
  wrapperPathOptionValue,
  commandWordIndex,
};
