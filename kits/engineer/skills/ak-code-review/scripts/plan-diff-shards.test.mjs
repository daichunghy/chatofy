import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { parseUnifiedDiff, planDiffShards } from './plan-diff-shards.mjs';

const SCRIPT_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  'plan-diff-shards.mjs',
);

function makeFileDiff(filePath, addedLines = [], removedLines = []) {
  const body = [
    `diff --git a/${filePath} b/${filePath}`,
    'index 1111111..2222222 100644',
    `--- a/${filePath}`,
    `+++ b/${filePath}`,
    `@@ -1,${removedLines.length} +1,${addedLines.length} @@`,
    ...removedLines.map((l) => `-${l}`),
    ...addedLines.map((l) => `+${l}`),
  ];
  return `${body.join('\n')}\n`;
}

function fillerLines(count, prefix = 'const v') {
  return Array.from({ length: count }, (_, i) => `${prefix}_${i} = ${i};`);
}

test('falls back to single review when diff is below gate (lines and files)', () => {
  const diff = [
    makeFileDiff('src/a.ts', fillerLines(30)),
    makeFileDiff('src/b.ts', fillerLines(40)),
    makeFileDiff('src/c.ts', fillerLines(20), fillerLines(10)),
  ].join('');

  const plan = planDiffShards(diff);
  assert.equal(plan.mode, 'single');
  assert.equal(plan.shouldShard, false);
  assert.equal(plan.totals.files, 3);
  assert.equal(plan.totals.lines, 100);
  assert.match(plan.reason, /below sharded threshold/i);
  assert.deepEqual(plan.shards, []);
});

test('falls back to single review when diff has >=300 lines in only one file', () => {
  const diff = makeFileDiff('src/monolith.ts', fillerLines(350));
  const plan = planDiffShards(diff);
  assert.equal(plan.mode, 'single');
  assert.equal(plan.shouldShard, false);
  assert.match(plan.reason, /only 1 file/i);
});

test('shards when file count meets gate (>=8 files) even with <300 changed lines', () => {
  const diff = [
    makeFileDiff('api/a.ts', fillerLines(10)),
    makeFileDiff('api/b.ts', fillerLines(10)),
    makeFileDiff('web/c.ts', fillerLines(10)),
    makeFileDiff('web/d.ts', fillerLines(10)),
    makeFileDiff('db/e.ts', fillerLines(10)),
    makeFileDiff('db/f.ts', fillerLines(10)),
    makeFileDiff('worker/g.ts', fillerLines(10)),
    makeFileDiff('worker/h.ts', fillerLines(10)),
  ].join('');

  const plan = planDiffShards(diff);
  assert.equal(plan.mode, 'sharded');
  assert.equal(plan.shouldShard, true);
  assert.equal(plan.shardCount, 2);
  assert.equal(plan.shards.length, 2);
  const allFiles = plan.shards.flatMap((s) => s.files).sort();
  assert.equal(allFiles.length, 8);
});

test('computes k = clamp(2, maxShards, ceil(lines / 400)) and respects maxShards default 4 and cap 6', () => {
  // 2000 lines across 10 directories -> ceil(2000/400) = 5; default maxShards=4 clamps to 4, maxShards=6 yields 5.
  const dirs = ['d0', 'd1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'd8', 'd9'];
  const diff = dirs.map((d) => makeFileDiff(`${d}/index.ts`, fillerLines(200))).join('');

  const defaultPlan = planDiffShards(diff);
  assert.equal(defaultPlan.mode, 'sharded');
  assert.equal(defaultPlan.shardCount, 4);

  const widePlan = planDiffShards(diff, { maxShards: 6 });
  assert.equal(widePlan.shardCount, 5);

  const hugeDiff = dirs.map((d) => makeFileDiff(`${d}/index.ts`, fillerLines(400))).join('');
  const cappedPlan = planDiffShards(hugeDiff, { maxShards: 6 });
  assert.equal(cappedPlan.shardCount, 6);
});

test('splits an oversized directory (> 1.25x average shard weight) across shards', () => {
  // 1200 lines total -> k = 3 -> avg = 400 -> 1.25x limit = 500.
  // pkg/core has 800 lines across 4 files (exceeds 500) so it must be split across shards.
  const diff = [
    makeFileDiff('pkg/core/a.ts', fillerLines(200)),
    makeFileDiff('pkg/core/b.ts', fillerLines(200)),
    makeFileDiff('pkg/core/c.ts', fillerLines(200)),
    makeFileDiff('pkg/core/d.ts', fillerLines(200)),
    makeFileDiff('pkg/ui/view.ts', fillerLines(200)),
    makeFileDiff('pkg/api/route.ts', fillerLines(200)),
  ].join('');

  const plan = planDiffShards(diff);
  assert.equal(plan.shardCount, 3);
  const coreShards = plan.shards.filter((s) => s.files.some((f) => f.startsWith('pkg/core/')));
  assert.ok(coreShards.length >= 2, `expected pkg/core/ split across >=2 shards, got ${coreShards.length}`);
  for (const shard of plan.shards) {
    assert.ok(shard.lines <= 600, `shard ${shard.id} unbalanced with ${shard.lines} lines`);
  }
});

test('extracts cross-shard seam hints (imports, CSS tokens, env keys, tests, exports) without same-shard noise', () => {
  const diff = [
    makeFileDiff('packages/tokens/theme.css', [
      ':root {',
      '  --brand-accent: #1a73e8;',
      '  --local-only: #000;',
      '}',
      ...fillerLines(180, '/* css */'),
    ]),
    makeFileDiff('apps/api/billing.ts', [
      'export function computeInvoiceTotal(amount: number) { return amount; }',
      'const key = process.env.BILLING_API_KEY;',
      'const url = "/api/v1/invoices";',
      ...fillerLines(180, 'const apiLine'),
    ]),
    makeFileDiff('apps/web/checkout.tsx', [
      "import { computeInvoiceTotal } from '../api/billing';",
      'const style = "color: var(--brand-accent)";',
      'const key = process.env.BILLING_API_KEY;',
      'const endpoint = "/api/v1/invoices";',
      'computeInvoiceTotal(42);',
      ...fillerLines(180, 'const webLine'),
    ]),
    makeFileDiff('tests/billing.test.ts', [
      "import { computeInvoiceTotal } from '../apps/api/billing';",
      'computeInvoiceTotal(10);',
      ...fillerLines(180, 'const testLine'),
    ]),
  ].join('');

  const plan = planDiffShards(diff);
  assert.equal(plan.mode, 'sharded');
  assert.equal(plan.shardCount, 2);

  const categories = new Set(plan.seamHints.map((h) => h.category));
  assert.ok(categories.has('css-design-token'), 'expected css-design-token seam hint');
  assert.ok(categories.has('config-env-key'), 'expected config-env-key seam hint');
  assert.ok(
    categories.has('cross-shard-import') || categories.has('exported-symbol'),
    'expected cross-shard-import or exported-symbol seam hint',
  );
  assert.ok(categories.has('cross-shard-test'), 'expected cross-shard-test seam hint');
  assert.ok(categories.has('api-route'), 'expected api-route seam hint');

  // Local-only CSS token must not produce a cross-shard hint.
  assert.equal(
    plan.seamHints.some((h) => h.symbol === '--local-only'),
    false,
  );
});

test('ignores Go test functions and boilerplate Error/Unwrap methods in exported-symbol hints', () => {
  const diff = [
    makeFileDiff('pkg/alpha/service.go', [
      'type BillingQuotaError struct{}',
      'func (e *BillingQuotaError) Error() string { return "quota" }',
      'func (e *BillingQuotaError) Unwrap() error { return nil }',
      ...fillerLines(180, '// alpha'),
    ]),
    makeFileDiff('pkg/alpha/service_test.go', [
      'func TestBillingQuotaBehavior(t *testing.T) {}',
      ...fillerLines(20, '// alpha test'),
    ]),
    makeFileDiff('pkg/beta/handler.go', [
      'var _ = &BillingQuotaError{}',
      'func (h *Handler) Unwrap() error { return nil }',
      '// references TestBillingQuotaBehavior in comment',
      ...fillerLines(180, '// beta'),
    ]),
  ].join('');

  const plan = planDiffShards(diff);
  assert.equal(plan.mode, 'sharded');
  assert.equal(
    plan.seamHints.some((h) => h.category === 'exported-symbol' && h.symbol === 'BillingQuotaError'),
    true,
  );
  assert.equal(
    plan.seamHints.some((h) => h.category === 'exported-symbol' && h.symbol === 'Unwrap'),
    false,
  );
  assert.equal(
    plan.seamHints.some(
      (h) => h.category === 'exported-symbol' && h.symbol === 'TestBillingQuotaBehavior',
    ),
    false,
  );
});

test('is deterministic regardless of file order in diff input', () => {
  const parts = [
    makeFileDiff('a/one.ts', fillerLines(160)),
    makeFileDiff('b/two.ts', fillerLines(160)),
    makeFileDiff('c/three.ts', fillerLines(160)),
    makeFileDiff('d/four.ts', fillerLines(160)),
  ];

  const forward = planDiffShards(parts.join(''));
  const reversed = planDiffShards(parts.slice().reverse().join(''));
  assert.deepEqual(forward, reversed);
});

test('handles binary files and renames cleanly in unified diff parsing', () => {
  const diff = [
    'diff --git a/assets/logo.png b/assets/logo.png',
    'Binary files a/assets/logo.png and b/assets/logo.png differ',
    'diff --git a/old/name.ts b/new/name.ts',
    'similarity index 95%',
    'rename from old/name.ts',
    'rename to new/name.ts',
    '--- a/old/name.ts',
    '+++ b/new/name.ts',
    '@@ -1,1 +1,2 @@',
    '-const x = 1;',
    '+const x = 2;',
    '+const y = 3;',
  ].join('\n');

  const files = parseUnifiedDiff(diff);
  assert.equal(files.length, 2);
  assert.equal(files[0].path, 'assets/logo.png');
  assert.equal(files[0].binary, true);
  assert.equal(files[1].path, 'new/name.ts');
  assert.equal(files[1].added, 2);
  assert.equal(files[1].deleted, 1);
});

test('preserves unquoted spaces and Git octal-quoted UTF-8 in shard paths', () => {
  const spaced = 'design/UI panel b/mock.ts';
  const quoted = String.raw`web/caf\303\251.ts`;
  const diff = [
    makeFileDiff(spaced, fillerLines(160)),
    makeFileDiff(quoted, fillerLines(160))
      .replace(`a/${quoted} b/${quoted}`, `"a/${quoted}" "b/${quoted}"`)
      .replace(`--- a/${quoted}`, `--- "a/${quoted}"`)
      .replace(`+++ b/${quoted}`, `+++ "b/${quoted}"`),
  ].join('');
  const plan = planDiffShards(diff);
  assert.equal(plan.shouldShard, true);
  assert.equal(plan.totals.lines, 320);
  assert.deepEqual(plan.shards.flatMap((shard) => shard.files).sort(), [spaced, 'web/café.ts']);
});

test('uses rename metadata for different paths containing unquoted spaces', () => {
  const diff = [
    'diff --git a/design/Old UI panel.md b/web/New UI card.md',
    'similarity index 100%',
    'rename from design/Old UI panel.md',
    'rename to web/New UI card.md',
  ].join('\n');
  const [file] = parseUnifiedDiff(diff);
  assert.equal(file.oldPath, 'design/Old UI panel.md');
  assert.equal(file.path, 'web/New UI card.md');
});

test('counts hunk lines that look like old and new file headers', () => {
  const diff = makeFileDiff('notes/changes.md', ['++ new content'], ['-- previous content']);
  const [file] = parseUnifiedDiff(diff);
  assert.equal(file.path, 'notes/changes.md');
  assert.equal(file.changedLines, 2);
  assert.deepEqual(file.addedLines, ['++ new content']);
  assert.deepEqual(file.removedLines, ['-- previous content']);
});

test('refuses to shard incomplete path or hunk coverage', () => {
  const complete = makeFileDiff('a/file.ts', fillerLines(310));
  assert.throws(
    () => planDiffShards(`${complete}diff --git a/Old path b/New path\n`),
    /could not identify every Git diff path/i,
  );
  assert.throws(() => planDiffShards(`${complete}diff --cc mixed.ts\n`), /unsupported Git diff header/i);
  const truncated = complete.replace('@@ -1,0 +1,310 @@', '@@ -1,0 +1,311 @@');
  assert.throws(() => planDiffShards(truncated), /git diff hunk/i);
  assert.throws(() => planDiffShards(`${complete}+++ b/stray.ts\n`), /outside a Git diff hunk/i);
});

test('CLI runs via stdin and --diff-file and rejects out-of-range --max-shards with exit 2', () => {
  const diff = [
    makeFileDiff('a/one.ts', fillerLines(200)),
    makeFileDiff('b/two.ts', fillerLines(200)),
  ].join('');

  const stdinOut = execFileSync(process.execPath, [SCRIPT_PATH, '--json'], {
    input: diff,
    encoding: 'utf8',
  });
  const stdinPlan = JSON.parse(stdinOut);
  assert.equal(stdinPlan.mode, 'sharded');
  assert.equal(stdinPlan.shardCount, 2);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-code-review-shards-'));
  try {
    const diffFile = path.join(tmpDir, 'fixture.diff');
    fs.writeFileSync(diffFile, diff, 'utf8');
    const fileOut = execFileSync(process.execPath, [SCRIPT_PATH, '--diff-file', diffFile], {
      encoding: 'utf8',
    });
    assert.deepEqual(JSON.parse(fileOut), stdinPlan);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  assert.throws(
    () =>
      execFileSync(process.execPath, [SCRIPT_PATH, '--max-shards', '9'], {
        input: diff,
        stdio: 'pipe',
      }),
    (err) => err.status === 2,
  );
});
