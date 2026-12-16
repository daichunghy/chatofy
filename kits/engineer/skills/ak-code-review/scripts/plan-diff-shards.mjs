#!/usr/bin/env node
/**
 * Deterministic shard planner and cross-shard seam-hint extractor for
 * ak-code-review diff `parallel` mode.
 *
 * Reads a unified diff from `--diff-file <path>` or stdin and prints a JSON plan
 * deciding whether the diff meets the sharding gate, how changed files group
 * into balanced directory-oriented shards, and which cross-shard seams warrant
 * closer inspection during the reduce pass.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_MIN_LINES = 300;
export const DEFAULT_MIN_FILES = 8;
export const DEFAULT_MAX_SHARDS = 4;
export const MIN_SHARDS = 2;
export const HARD_MAX_SHARDS = 6;
export const LINES_PER_SHARD = 400;
export const DIR_SPLIT_FACTOR = 1.25;

function toPosix(filePath) {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '');
}

const gitEscapes = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 };
const utf8PathDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function unquoteGitPath(raw) {
  if (!raw.startsWith('"')) return raw;
  if (!/^"(?:\\.|[^"\\])*"$/.test(raw)) throw new Error('Invalid quoted Git path.');
  const bytes = [];
  // Git uses C-style escapes and octal bytes, not JSON escapes.
  for (const match of raw.slice(1, -1).matchAll(/\\([0-7]{3}|.)|[^\\]+/g)) {
    if (match[1] === undefined) {
      for (const byte of Buffer.from(match[0], 'utf8')) bytes.push(byte);
    } else if (/^[0-7]{3}$/.test(match[1])) {
      const byte = Number.parseInt(match[1], 8);
      if (byte === 0 || byte > 255) throw new Error('Invalid byte in Git path.');
      bytes.push(byte);
    } else {
      const byte = gitEscapes[match[1]];
      if (byte === undefined) throw new Error('Unknown escape in Git path.');
      bytes.push(byte);
    }
  }
  return utf8PathDecoder.decode(Uint8Array.from(bytes));
}

function stripGitPrefix(value, prefix) {
  if (!value.startsWith(prefix) || value.length === prefix.length) {
    throw new Error('Invalid Git path prefix.');
  }
  return value.slice(prefix.length);
}

function parseDiffHeaderPath(header) {
  const tokens = header.match(/^("(?:\\.|[^"\\])*"|\S+) ("(?:\\.|[^"\\])*"|\S+)$/);
  if (tokens) {
    return {
      oldPath: stripGitPrefix(unquoteGitPath(tokens[1]), 'a/'),
      path: stripGitPrefix(unquoteGitPath(tokens[2]), 'b/'),
    };
  }

  // Git leaves spaces unquoted. A same-name pair splits exactly in the middle;
  // a rename or copy with unequal paths carries explicit path metadata below.
  const halfway = Math.floor(header.length / 2);
  const oldPath = header.slice(2, halfway);
  if (header.startsWith('a/') && oldPath && header.slice(halfway) === ` b/${oldPath}`) {
    return { oldPath, path: oldPath };
  }
  return {};
}

function readPatchPath(line, prefix) {
  const raw = unquoteGitPath(line.slice(4).split('\t')[0]);
  return raw === '/dev/null' ? null : stripGitPrefix(raw, prefix);
}

/**
 * Parse unified git diff text into per-file records with line counts and
 * changed lines for static seam-hint extraction. Refuse incomplete coverage
 * so the controller can review the original diff without sharding.
 */
export function parseUnifiedDiff(diffText) {
  const lines = String(diffText || '').split(/\r?\n/);
  const files = [];
  let current = null;
  let hunk = null;
  let startedHunks = false;

  const finalizeCurrent = () => {
    if (!current) return;
    if (hunk) throw new Error('Incomplete Git diff hunk.');
    if (!current.path || !current.oldPath) throw new Error('Could not identify every Git diff path.');
    current.changedLines = current.added + current.deleted;
    files.push(current);
    current = null;
  };

  for (const line of lines) {
    if (line === '\\ No newline at end of file') continue;
    if (hunk) {
      switch (line[0]) {
        case '+':
          current.addedLines.push(line.slice(1));
          hunk.added--;
          break;
        case '-':
          current.removedLines.push(line.slice(1));
          hunk.removed--;
          break;
        case ' ':
          hunk.added--;
          hunk.removed--;
          break;
        default:
          throw new Error('Unexpected line in Git diff hunk.');
      }
      if (hunk.added < 0 || hunk.removed < 0) throw new Error('Invalid Git diff hunk counts.');
      if (hunk.added === 0 && hunk.removed === 0) hunk = null;
      continue;
    }

    if (line.startsWith('diff --git ')) {
      finalizeCurrent();
      startedHunks = false;
      current = {
        ...parseDiffHeaderPath(line.slice('diff --git '.length)),
        added: 0,
        deleted: 0,
        changedLines: 0,
        binary: false,
        addedLines: [],
        removedLines: [],
      };
      continue;
    }
    if (line.startsWith('diff --')) throw new Error('Unsupported Git diff header.');
    if (!current || current.binary) continue;

    if (startedHunks && !line.startsWith('@@')) {
      if (line.startsWith('+') || line.startsWith('-') || line.startsWith(' ')) {
        throw new Error('Unexpected content outside a Git diff hunk.');
      }
      continue;
    }
    if (line.startsWith('rename to ') || line.startsWith('copy to ')) {
      current.path = unquoteGitPath(line.slice(line.indexOf(' to ') + 4));
    } else if (line.startsWith('rename from ') || line.startsWith('copy from ')) {
      current.oldPath = unquoteGitPath(line.slice(line.indexOf(' from ') + 6));
    } else if (line.startsWith('+++ ')) {
      current.path = readPatchPath(line, 'b/') ?? current.oldPath;
    } else if (line.startsWith('--- ')) {
      current.oldPath = readPatchPath(line, 'a/') ?? current.path;
    } else if (line.startsWith('Binary files ') || line.startsWith('GIT binary patch')) {
      current.binary = true;
    } else if (line.startsWith('@@')) {
      startedHunks = true;
      const match = line.match(/^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/);
      if (!match) throw new Error('Unsupported Git diff hunk header.');
      const removed = Number(match[1] ?? 1);
      const added = Number(match[2] ?? 1);
      if (!Number.isSafeInteger(removed) || !Number.isSafeInteger(added)) {
        throw new Error('Invalid Git diff hunk counts.');
      }
      current.added += added;
      current.deleted += removed;
      if (removed || added) hunk = { added, removed };
    }
  }

  finalizeCurrent();

  // Deduplicate if the same path appears twice in concatenated diffs.
  const byPath = new Map();
  for (const file of files) {
    const existing = byPath.get(file.path);
    if (!existing) {
      byPath.set(file.path, file);
    } else {
      existing.added += file.added;
      existing.deleted += file.deleted;
      existing.changedLines += file.changedLines;
      existing.binary = existing.binary || file.binary;
      existing.addedLines.push(...file.addedLines);
      existing.removedLines.push(...file.removedLines);
    }
  }

  return [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path));
}

function fileWeight(file) {
  return Math.max(1, file.changedLines);
}

function dirOf(filePath) {
  const dir = path.posix.dirname(filePath);
  return dir === '.' ? '.' : dir;
}

/**
 * Group files by directory boundary and split any directory whose total weight
 * exceeds `splitLimit` (1.25x average shard weight) into balanced sub-units.
 */
function buildDirectoryUnits(files, splitLimit) {
  const byDir = new Map();
  for (const file of files) {
    const dir = dirOf(file.path);
    const list = byDir.get(dir) || [];
    list.push(file);
    byDir.set(dir, list);
  }

  const units = [];
  const sortedDirs = [...byDir.keys()].sort((a, b) => a.localeCompare(b));

  for (const dir of sortedDirs) {
    const dirFiles = byDir.get(dir).slice().sort((a, b) => a.path.localeCompare(b.path));
    const totalWeight = dirFiles.reduce((sum, f) => sum + fileWeight(f), 0);

    if (totalWeight <= splitLimit || dirFiles.length === 1) {
      units.push({
        key: dir,
        dir,
        weight: totalWeight,
        files: dirFiles,
      });
      continue;
    }

    // Split oversized directory deterministically: assign largest files first
    // into the lightest sub-chunk that stays within splitLimit when possible.
    const ordered = dirFiles
      .slice()
      .sort((a, b) => fileWeight(b) - fileWeight(a) || a.path.localeCompare(b.path));
    const chunks = [];

    for (const file of ordered) {
      const w = fileWeight(file);
      let target = null;
      for (const chunk of chunks) {
        if (chunk.weight + w <= splitLimit) {
          if (!target || chunk.weight < target.weight) {
            target = chunk;
          }
        }
      }
      if (!target) {
        target = { weight: 0, files: [] };
        chunks.push(target);
      }
      target.files.push(file);
      target.weight += w;
    }

    chunks.forEach((chunk, index) => {
      chunk.files.sort((a, b) => a.path.localeCompare(b.path));
      units.push({
        key: `${dir}#${index + 1}`,
        dir,
        weight: chunk.weight,
        files: chunk.files,
      });
    });
  }

  return units;
}

function summarizeShardLabel(files) {
  const dirs = [...new Set(files.map((f) => dirOf(f.path)))].sort();
  if (dirs.length === 1) return dirs[0];
  const topSegments = [...new Set(files.map((f) => {
    const parts = f.path.split('/');
    return parts.length > 1 ? parts[0] : '.';
  }))].sort();
  if (topSegments.length === 1) return topSegments[0];
  return `${dirs[0]} (+${dirs.length - 1} dirs)`;
}

function stripExt(filePath) {
  return filePath.replace(/\.(?:[cm]?[jt]sx?|css|scss|less|json|py|go)$/i, '');
}

function isTestFile(filePath) {
  const base = path.posix.basename(filePath);
  return (
    /(?:\.test|\.spec)\.[^/]+$/i.test(base) ||
    /_test\.go$/i.test(base) ||
    /^test_.*\.py$/i.test(base) ||
    filePath.includes('/__tests__/')
  );
}

function testTargetStem(filePath) {
  const base = path.posix.basename(filePath);
  return base
    .replace(/(?:\.test|\.spec)\.[^/]+$/i, '')
    .replace(/_test\.go$/i, '')
    .replace(/^test_/, '')
    .replace(/\.py$/i, '');
}

function resolveImportCandidates(fromFile, specifier) {
  if (!specifier.startsWith('.')) return [];
  const baseDir = dirOf(fromFile);
  const resolved = toPosix(path.posix.normalize(path.posix.join(baseDir, specifier)));
  const stripped = stripExt(resolved);
  return [resolved, stripped, `${stripped}/index`];
}

/**
 * Extract deterministic cross-shard seam hints from parsed diff files and their
 * shard assignments.
 */
export function extractSeamHints(files, fileToShard) {
  const hints = new Map();
  const addHint = (category, symbol, fromShard, toShard, involvedFiles) => {
    const pair = [fromShard, toShard].sort();
    const sortedFiles = [...new Set(involvedFiles)].sort();
    const key = `${category}|${symbol}|${pair[0]}|${pair[1]}|${sortedFiles.join(',')}`;
    if (!hints.has(key)) {
      hints.set(key, {
        category,
        symbol,
        shards: pair,
        files: sortedFiles,
      });
    }
  };

  // Lookup maps for changed files by exact path, extensionless path, and stem.
  const pathIndex = new Map();
  const stemIndex = new Map();
  for (const file of files) {
    pathIndex.set(file.path, file.path);
    const noExt = stripExt(file.path);
    if (!pathIndex.has(noExt)) pathIndex.set(noExt, file.path);
    if (noExt.endsWith('/index')) {
      const dirKey = noExt.slice(0, -'/index'.length);
      if (!pathIndex.has(dirKey)) pathIndex.set(dirKey, file.path);
    }
    if (!isTestFile(file.path)) {
      const stem = path.posix.basename(noExt);
      const list = stemIndex.get(stem) || [];
      list.push(file.path);
      stemIndex.set(stem, list);
    }
  }

  // Track CSS custom properties, env/config keys, exported symbols, and API routes across shards.
  const cssDefined = new Map(); // token -> Set<file>
  const cssUsed = new Map(); // token -> Set<file>
  const envRefs = new Map(); // key -> Set<file>
  const exportedSymbols = new Map(); // symbol -> Set<file>
  const apiRoutes = new Map(); // route -> Set<file>

  const recordMapSet = (map, key, filePath) => {
    let set = map.get(key);
    if (!set) {
      set = new Set();
      map.set(key, set);
    }
    set.add(filePath);
  };

  const importRegex = /(?:from\s+['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)|import\(\s*['"]([^'"]+)['"]\s*\))/g;
  const cssDefRegex = /(--[a-zA-Z0-9_-]{2,})\s*:/g;
  const cssVarRegex = /var\(\s*(--[a-zA-Z0-9_-]{2,})/g;
  const envKeyRegex = /(?:process\.env\.|import\.meta\.env\.|os\.Getenv\(\s*["']|os\.LookupEnv\(\s*["']|os\.environ(?:\.get)?\(\s*["']|os\.environ\[\s*["'])([A-Z][A-Z0-9_]{2,})/g;
  const exportRegex = /\bexport\s+(?:default\s+)?(?:async\s+)?(?:function|const|let|class|type|interface|enum)\s+([A-Za-z_$][A-Za-z0-9_$]{2,})/g;
  const goExportRegex = /^\s*(?:func\s+(?:\([^)]+\)\s*)?|type\s+)([A-Z][A-Za-z0-9_]{2,})\b/g;
  const goBoilerplateMethods = new Set(['Error', 'Unwrap', 'String', 'Close', 'Read', 'Write']);
  const apiRouteRegex = /['"`](\/api\/[a-zA-Z0-9_./:${}-]+)['"`]/g;

  for (const file of files) {
    const shard = fileToShard.get(file.path);
    const allLines = [...file.addedLines, ...file.removedLines];

    // 1. Cross-shard relative imports + cross-shard test-to-target links.
    if (isTestFile(file.path)) {
      const stem = testTargetStem(file.path);
      const targets = stemIndex.get(stem) || [];
      for (const targetFile of targets) {
        const targetShard = fileToShard.get(targetFile);
        if (targetShard && targetShard !== shard) {
          addHint('cross-shard-test', stem, shard, targetShard, [file.path, targetFile]);
        }
      }
    }

    for (const line of allLines) {
      for (const match of line.matchAll(importRegex)) {
        const spec = match[1] || match[2] || match[3];
        if (!spec) continue;
        for (const candidate of resolveImportCandidates(file.path, spec)) {
          const targetFile = pathIndex.get(candidate);
          if (!targetFile || targetFile === file.path) continue;
          const targetShard = fileToShard.get(targetFile);
          if (targetShard && targetShard !== shard) {
            const category = isTestFile(file.path) ? 'cross-shard-test' : 'cross-shard-import';
            addHint(category, spec, shard, targetShard, [file.path, targetFile]);
          }
          break;
        }
      }

      for (const match of line.matchAll(cssDefRegex)) {
        recordMapSet(cssDefined, match[1], file.path);
      }
      for (const match of line.matchAll(cssVarRegex)) {
        recordMapSet(cssUsed, match[1], file.path);
      }
      for (const match of line.matchAll(envKeyRegex)) {
        recordMapSet(envRefs, match[1], file.path);
      }
      for (const match of line.matchAll(exportRegex)) {
        recordMapSet(exportedSymbols, match[1], file.path);
      }
      if (file.path.endsWith('.go') && !isTestFile(file.path)) {
        for (const match of line.matchAll(goExportRegex)) {
          if (!goBoilerplateMethods.has(match[1])) {
            recordMapSet(exportedSymbols, match[1], file.path);
          }
        }
      }
      for (const match of line.matchAll(apiRouteRegex)) {
        recordMapSet(apiRoutes, match[1], file.path);
      }
    }
  }

  // 2. CSS / design tokens defined in one shard and used/defined in another.
  for (const [token, defFiles] of cssDefined.entries()) {
    const consumers = new Set([...(cssUsed.get(token) || []), ...defFiles]);
    for (const defFile of defFiles) {
      const defShard = fileToShard.get(defFile);
      for (const useFile of consumers) {
        const useShard = fileToShard.get(useFile);
        if (defShard && useShard && defShard !== useShard) {
          addHint('css-design-token', token, defShard, useShard, [defFile, useFile]);
        }
      }
    }
  }

  // 3. Config / env keys referenced across different shards.
  const emitMultiShardGroup = (category, map) => {
    for (const [symbol, fileSet] of map.entries()) {
      const fileList = [...fileSet].sort();
      const shards = [...new Set(fileList.map((f) => fileToShard.get(f)).filter(Boolean))].sort();
      if (shards.length < 2) continue;
      for (let i = 0; i < shards.length; i += 1) {
        for (let j = i + 1; j < shards.length; j += 1) {
          const pairFiles = fileList.filter((f) => {
            const s = fileToShard.get(f);
            return s === shards[i] || s === shards[j];
          });
          addHint(category, symbol, shards[i], shards[j], pairFiles);
        }
      }
    }
  };

  emitMultiShardGroup('config-env-key', envRefs);
  emitMultiShardGroup('api-route', apiRoutes);

  // 4. Exported symbols changed in one shard and referenced in changed lines of another shard.
  if (exportedSymbols.size > 0) {
    const fileTextByPath = new Map();
    for (const file of files) {
      fileTextByPath.set(file.path, [...file.addedLines, ...file.removedLines].join('\n'));
    }
    for (const [symbol, defFiles] of exportedSymbols.entries()) {
      const wordRegex = new RegExp(`\\b${symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
      for (const defFile of defFiles) {
        const defShard = fileToShard.get(defFile);
        for (const otherFile of files) {
          const otherShard = fileToShard.get(otherFile.path);
          if (!defShard || !otherShard || otherShard === defShard) continue;
          if (wordRegex.test(fileTextByPath.get(otherFile.path) || '')) {
            addHint('exported-symbol', symbol, defShard, otherShard, [defFile, otherFile.path]);
          }
        }
      }
    }
  }

  return [...hints.values()].sort(
    (a, b) =>
      a.category.localeCompare(b.category) ||
      a.symbol.localeCompare(b.symbol) ||
      a.shards.join(',').localeCompare(b.shards.join(',')),
  );
}

/**
 * Compute the sharded review plan from unified diff text.
 */
export function planDiffShards(diffText, options = {}) {
  const minLines = options.minLines ?? DEFAULT_MIN_LINES;
  const minFiles = options.minFiles ?? DEFAULT_MIN_FILES;
  const maxShards = options.maxShards ?? DEFAULT_MAX_SHARDS;

  if (!Number.isInteger(maxShards) || maxShards < MIN_SHARDS || maxShards > HARD_MAX_SHARDS) {
    throw new Error(`maxShards must be an integer between ${MIN_SHARDS} and ${HARD_MAX_SHARDS}`);
  }
  if (!Number.isInteger(minLines) || minLines < 1) {
    throw new Error('minLines must be a positive integer');
  }
  if (!Number.isInteger(minFiles) || minFiles < 1) {
    throw new Error('minFiles must be a positive integer');
  }

  const files = parseUnifiedDiff(diffText);
  const totalFiles = files.length;
  const totalAdded = files.reduce((sum, f) => sum + f.added, 0);
  const totalDeleted = files.reduce((sum, f) => sum + f.deleted, 0);
  const totalLines = totalAdded + totalDeleted;

  const totals = {
    files: totalFiles,
    lines: totalLines,
    added: totalAdded,
    deleted: totalDeleted,
  };
  const thresholds = { minLines, minFiles, maxShards };

  if (totalFiles === 0) {
    return {
      mode: 'single',
      shouldShard: false,
      reason: 'Diff is empty; nothing to shard.',
      thresholds,
      totals,
      shards: [],
      seamHints: [],
    };
  }

  const meetsGate = totalLines >= minLines || totalFiles >= minFiles;
  if (!meetsGate) {
    return {
      mode: 'single',
      shouldShard: false,
      reason: `Diff below sharded threshold (${totalLines} changed lines, ${totalFiles} files; requires >=${minLines} lines or >=${minFiles} files).`,
      thresholds,
      totals,
      shards: [],
      seamHints: [],
    };
  }

  if (totalFiles < MIN_SHARDS) {
    return {
      mode: 'single',
      shouldShard: false,
      reason: `Diff touches only ${totalFiles} file; cannot partition into at least ${MIN_SHARDS} shards.`,
      thresholds,
      totals,
      shards: [],
      seamHints: [],
    };
  }

  const rawK = Math.ceil(totalLines / LINES_PER_SHARD);
  const k = Math.min(totalFiles, Math.max(MIN_SHARDS, Math.min(maxShards, rawK)));

  const totalWeight = files.reduce((sum, f) => sum + fileWeight(f), 0);
  const avgWeight = totalWeight / k;
  const splitLimit = avgWeight * DIR_SPLIT_FACTOR;

  const units = buildDirectoryUnits(files, splitLimit);
  units.sort((a, b) => b.weight - a.weight || a.key.localeCompare(b.key));

  const buckets = Array.from({ length: k }, (_, i) => ({
    index: i,
    weight: 0,
    files: [],
  }));

  for (const unit of units) {
    buckets.sort((a, b) => a.weight - b.weight || a.index - b.index);
    buckets[0].files.push(...unit.files);
    buckets[0].weight += unit.weight;
  }

  const nonEmptyBuckets = buckets
    .filter((b) => b.files.length > 0)
    .sort((a, b) => a.index - b.index);

  // If directory grouping packed all units into a single bucket (e.g. one directory
  // with totalWeight <= splitLimit), balance by splitting the files directly so
  // sharded mode always delivers at least 2 shards when totalFiles >= 2.
  let finalBuckets = nonEmptyBuckets;
  if (finalBuckets.length < MIN_SHARDS) {
    const orderedFiles = files
      .slice()
      .sort((a, b) => fileWeight(b) - fileWeight(a) || a.path.localeCompare(b.path));
    const fallbackBuckets = Array.from({ length: k }, (_, i) => ({
      index: i,
      weight: 0,
      files: [],
    }));
    for (const file of orderedFiles) {
      fallbackBuckets.sort((a, b) => a.weight - b.weight || a.index - b.index);
      fallbackBuckets[0].files.push(file);
      fallbackBuckets[0].weight += fileWeight(file);
    }
    finalBuckets = fallbackBuckets
      .filter((b) => b.files.length > 0)
      .sort((a, b) => a.index - b.index);
  }

  const fileToShard = new Map();
  const shards = finalBuckets.map((bucket, idx) => {
    const id = `shard-${idx + 1}`;
    bucket.files.sort((a, b) => a.path.localeCompare(b.path));
    for (const file of bucket.files) {
      fileToShard.set(file.path, id);
    }
    const added = bucket.files.reduce((sum, f) => sum + f.added, 0);
    const deleted = bucket.files.reduce((sum, f) => sum + f.deleted, 0);
    return {
      id,
      label: summarizeShardLabel(bucket.files),
      fileCount: bucket.files.length,
      lines: added + deleted,
      added,
      deleted,
      files: bucket.files.map((f) => f.path),
    };
  });

  const seamHints = extractSeamHints(files, fileToShard);

  return {
    mode: 'sharded',
    shouldShard: true,
    reason: `Diff meets sharded gate (${totalLines} changed lines, ${totalFiles} files) -> ${shards.length} shards.`,
    thresholds,
    totals,
    shardCount: shards.length,
    shards,
    seamHints,
  };
}

function parseCliArgs(argv) {
  const args = {
    diffFile: null,
    maxShards: DEFAULT_MAX_SHARDS,
    minLines: DEFAULT_MIN_LINES,
    minFiles: DEFAULT_MIN_FILES,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      args.help = true;
    } else if (arg === '--json') {
      // JSON is the default output format; flag accepted for consistency.
    } else if (arg === '--diff-file') {
      const val = argv[++i];
      if (!val) throw new Error('--diff-file requires a path');
      args.diffFile = val;
    } else if (arg === '--max-shards') {
      const val = Number(argv[++i]);
      if (!Number.isInteger(val)) throw new Error('--max-shards requires an integer');
      args.maxShards = val;
    } else if (arg === '--min-lines') {
      const val = Number(argv[++i]);
      if (!Number.isInteger(val)) throw new Error('--min-lines requires an integer');
      args.minLines = val;
    } else if (arg === '--min-files') {
      const val = Number(argv[++i]);
      if (!Number.isInteger(val)) throw new Error('--min-files requires an integer');
      args.minFiles = val;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return args;
}

function printHelp() {
  console.log(
    [
      'Usage: node plan-diff-shards.mjs [--diff-file <path>] [--max-shards <2..6>] [--min-lines <n>] [--min-files <n>] [--json]',
      '',
      'Reads a unified git diff from --diff-file (or stdin) and prints a deterministic JSON shard plan and cross-shard seam hints.',
    ].join('\n'),
  );
}

function main() {
  let cli;
  try {
    cli = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`plan-diff-shards: ${err.message}`);
    process.exit(2);
  }

  if (cli.help) {
    printHelp();
    process.exit(0);
  }

  let diffText = '';
  try {
    if (cli.diffFile && cli.diffFile !== '-') {
      diffText = fs.readFileSync(cli.diffFile, 'utf8');
    } else {
      diffText = fs.readFileSync(0, 'utf8');
    }
  } catch (err) {
    console.error(`plan-diff-shards: cannot read diff input: ${err.message}`);
    process.exit(2);
  }

  try {
    const plan = planDiffShards(diffText, {
      maxShards: cli.maxShards,
      minLines: cli.minLines,
      minFiles: cli.minFiles,
    });
    process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
  } catch (err) {
    console.error(`plan-diff-shards: ${err.message}`);
    process.exit(2);
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  main();
}
