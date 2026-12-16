#!/usr/bin/env node
/**
 * pattern-matcher.cjs - Gitignore-spec compliant pattern matching
 *
 * Uses 'ignore' package for .ckignore parsing and path matching.
 * Supports negation patterns (!) for allowlisting.
 */

const Ignore = require('./vendor/ignore.cjs');
const fs = require('fs');
const path = require('path');

// The ignore lib tests a path by recursing through every parent directory,
// so a path a few thousand folders deep (for example a run of backslash
// escapes, which normalize to slashes) overflows the stack. Paths up to this
// length (Linux PATH_MAX) go to the lib unchanged.
const MAX_MATCH_PATH_LENGTH = 4096;

// Work one command's checks may spend, in characters scanned by the ignore
// lib's rules (folders tested x path length x rules): about a second on a
// typical machine. Every path is charged, short or long, and so is the search
// for the pattern named in a block message. Past the budget a path is
// reported as uninspectable (the caller blocks it), so no number or length of
// tokens can push the hook into its timeout, which the runtime treats as an
// allow. A token's length is never a reason to allow it: the shell can expand
// a long token such as a brace or parameter expansion into a short path.
const MATCH_WORK_BUDGET = 512 * 1024 * 1024;

/**
 * @returns {{ remaining: number }} A work budget shared by every path of one
 *   check (pass the same object for all tokens of one command).
 */
function createMatchBudget() {
  return { remaining: MATCH_WORK_BUDGET };
}

/**
 * Same answer as `ig.ignores(normalized)`, without recursion for paths longer
 * than MAX_MATCH_PATH_LENGTH: the lib ignores a path when its own test or any
 * parent directory's test (with a trailing slash) ignores it, because a file
 * under an ignored directory cannot be re-included. This walks those parents
 * root first, with the lib's own single-path test, and keeps nothing cached.
 *
 * @param {object} ig - Ignore instance (vendored, so its private test is stable)
 * @param {string} normalized - Slash-separated relative path, no empty segments
 * @param {{ remaining: number }} [budget] - Shared work budget (createMatchBudget)
 * @returns {boolean}
 * @throws {Error} When checking the path would exceed the work budget
 */
function ignoresExact(ig, normalized, budget = createMatchBudget()) {
  const slices = normalized.split('/');
  budget.remaining -= slices.length * normalized.length * Math.max(1, ig._rules.length);
  if (budget.remaining < 0) {
    throw new Error(`path is too long to check (${normalized.length} characters, ${slices.length} folders)`);
  }
  if (normalized.length <= MAX_MATCH_PATH_LENGTH) {
    return ig.ignores(normalized);
  }
  let prefix = '';
  for (let i = 0; i < slices.length; i++) {
    const isLast = i === slices.length - 1;
    if (ig._testOne(prefix + slices[i] + (isLast ? '' : '/'), false).ignored) {
      return true;
    }
    prefix += slices[i] + '/';
  }
  return false;
}

// Default patterns if .ckignore doesn't exist or is empty
// Only includes directories with HEAVY file counts (1000+ files typical)
const DEFAULT_PATTERNS = [
  // JavaScript/TypeScript - package dependencies & build outputs
  'node_modules',
  'dist',
  'build',
  '.next',
  '.nuxt',
  // Python - virtualenvs & cache
  '__pycache__',
  '.venv',
  'venv',
  // Go/PHP - vendor dependencies
  'vendor',
  // Rust/Java - compiled outputs
  'target',
  // Version control
  '.git',
  // Test coverage (can be large with reports)
  'coverage',
];

/**
 * Parse ignore-file content into patterns: one per line, blank lines and
 * `#` comments dropped.
 * @param {string} content
 * @returns {string[]}
 */
function parsePatterns(content) {
  return String(content)
    .split('\n')
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('#'));
}

function readPatternsFromFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    return [];
  }

  try {
    return parsePatterns(fs.readFileSync(filePath, 'utf-8'));
  } catch (error) {
    console.error('WARN: Failed to read .ckignore:', error.message);
    return [];
  }
}

/**
 * Load patterns from the shipped .ckignore plus an optional project override.
 * Falls back to DEFAULT_PATTERNS if the shipped file doesn't exist or is empty.
 *
 * @param {string} ckignorePath - Path to shipped/global .ckignore file
 * @param {string} [projectCkignorePath] - Optional project-local .ckignore path
 * @returns {string[]} Array of patterns
 */
function loadPatterns(ckignorePath, projectCkignorePath) {
  const shippedPatterns = readPatternsFromFile(ckignorePath);
  const projectPatterns = readPatternsFromFile(projectCkignorePath);
  // A baseline with no pattern that compiles is treated like an empty one, so
  // a broken file can never leave the defaults switched off.
  const basePatterns = shippedPatterns.some(p => !patternError(p)) ? shippedPatterns : DEFAULT_PATTERNS;
  return [...basePatterns, ...projectPatterns];
}

/**
 * Expand one .ckignore pattern into the gitignore rules it stands for.
 * A bare name (`node_modules`) matches that directory and its contents
 * anywhere in the tree; a pattern with a `/` or `*` is used as written.
 *
 * @param {string} p - Pattern from .ckignore
 * @returns {string[]}
 */
function expandPattern(p) {
  const negated = p.startsWith('!');
  const inner = negated ? p.slice(1) : p;
  if (inner.includes('/') || inner.includes('*')) return [p];
  if (negated) return [`!**/${inner}`, `!**/${inner}/**`];
  return [`**/${p}`, `**/${p}/**`, p, `${p}/**`];
}

/**
 * Why a pattern cannot be compiled, or null when it can. The ignore library
 * turns each rule into a regular expression, and some glob text (`[/`,
 * `src/[a`) is not a valid one, so the library throws.
 *
 * @param {string} p - Pattern from .ckignore
 * @returns {string|null}
 */
function patternError(p) {
  try {
    Ignore().add(expandPattern(p));
    return null;
  } catch (error) {
    return error && error.message ? error.message : String(error);
  }
}

/**
 * Create a matcher from patterns
 * Normalizes patterns to match anywhere in the path tree
 *
 * @param {string[]} patterns - Array of patterns from .ckignore
 * @returns {{ ig: Object, patterns: string[], original: string[], invalid: Array<{pattern: string, error: string}> }}
 *   `original` holds the patterns in use; `invalid` the ones dropped because
 *   they cannot compile.
 */
function createMatcher(patterns) {
  const ig = Ignore();
  const normalizedPatterns = [];
  const original = [];
  const invalid = [];

  // Each pattern is checked on its own, so one that cannot compile is dropped
  // and reported while every other pattern stays active.
  for (const p of patterns) {
    const error = patternError(p);
    if (error) {
      invalid.push({ pattern: p, error });
      continue;
    }
    original.push(p);
    normalizedPatterns.push(...expandPattern(p));
  }

  ig.add(normalizedPatterns);

  return {
    ig,
    patterns: normalizedPatterns,
    original,
    invalid
  };
}

/**
 * Check if a path should be blocked
 *
 * @param {Object} matcher - Matcher object from createMatcher
 * @param {string} testPath - Path to test
 * @param {{ remaining: number }} [budget] - Work budget shared across one command
 * @returns {Object} { blocked: boolean, pattern?: string }
 */
function matchPath(matcher, testPath, budget = createMatchBudget()) {
  if (!testPath || typeof testPath !== 'string') {
    return { blocked: false };
  }

  // Normalize path separators (Windows backslash to forward slash)
  let normalized = testPath.replace(/\\/g, '/');

  // Strip Windows drive prefix ("C:/Users/x" -> "/Users/x", "C:src" -> "src").
  // The ignore lib throws a RangeError on drive-qualified paths when running
  // on win32, which would otherwise make every absolute path fail open.
  normalized = normalized.replace(/^[a-zA-Z]:/, '');

  // Remove leading ./ if present
  if (normalized.startsWith('./')) {
    normalized = normalized.slice(2);
  }

  // Strip leading / for absolute paths (ignore lib requires relative paths)
  while (normalized.startsWith('/')) {
    normalized = normalized.slice(1);
  }

  // Strip leading ../ segments (resolve parent references)
  while (normalized.startsWith('../')) {
    normalized = normalized.slice(3);
  }

  // Drop `.`, `..`, and other dot-only segments: the ignore lib throws on
  // them, and none of them names a directory a pattern can block.
  normalized = normalized.split('/').filter(segment => segment && !/^\.+$/.test(segment)).join('/');

  // Empty after normalization = not a blockable path
  if (!normalized) {
    return { blocked: false };
  }

  // Check if path is ignored (blocked)
  if (ignoresExact(matcher.ig, normalized, budget)) {
    // Find which original pattern matched for error message
    const matchedPattern = findMatchingPattern(matcher.original, normalized, budget);
    return { blocked: true, pattern: matchedPattern };
  }

  return { blocked: false };
}

/**
 * Find which original pattern matched (for error messages)
 *
 * @param {string[]} originalPatterns - Original patterns from .ckignore
 * @param {string} path - The path that was blocked
 * @param {{ remaining: number }} [budget] - Work budget shared across one command
 * @returns {string} The pattern that matched
 */
function findMatchingPattern(originalPatterns, path, budget = createMatchBudget()) {
  for (const p of originalPatterns) {
    if (p.startsWith('!')) continue; // Skip negations

    // Simple substring check for common cases
    const pattern = p.replace(/\*\*/g, '').replace(/\*/g, '');
    if (pattern && path.includes(pattern)) {
      return p;
    }

    // For more complex patterns, use ignore to test individually
    let tempIg;
    try {
      tempIg = Ignore().add(expandPattern(p));
    } catch {
      // A pattern that cannot compile names no match; try the next one.
      continue;
    }

    if (ignoresExact(tempIg, path, budget)) {
      return p;
    }
  }

  return originalPatterns.find(p => !p.startsWith('!')) || 'unknown';
}

module.exports = {
  parsePatterns,
  loadPatterns,
  createMatcher,
  matchPath,
  createMatchBudget,
  findMatchingPattern,
  patternError,
  DEFAULT_PATTERNS
};
