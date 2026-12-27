import { lstat, readFile, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { digest, ExplorationError, type Task } from './model';
import { assertAllowed, safeText } from './planner';
import { sourceState, type ExplorationStore } from './store';

type Framework = 'playwright' | 'vitest' | 'node';

async function project(cwd: string) {
  try {
    const file = join(cwd, 'package.json');
    const info = await lstat(file);
    if (!info.isFile() || info.size > 512_000) throw new Error('Invalid project manifest');
    const text = await readFile(file, 'utf8');
    const pkg = JSON.parse(text) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      scripts?: Record<string, string>;
    };
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    const frameworks: Framework[] = [];
    if (deps['@playwright/test']) frameworks.push('playwright');
    if (deps['vitest']) frameworks.push('vitest');
    if (Object.values(pkg.scripts ?? {}).some((s) => /\bnode\b[^;&|]*--test\b/u.test(s)))
      frameworks.push('node');
    return { frameworks, fingerprint: digest(text) };
  } catch {
    throw new ExplorationError(
      'Expected a local package.json with Playwright Test, Vitest or a node --test script.',
    );
  }
}

function regression(task: Task, framework: Framework): string {
  const entry = { node: 'node:test', vitest: 'vitest', playwright: '@playwright/test' }[framework];
  const timeout = (task.budget.seconds + 30) * 1000;
  const title = 'Wukong ' + task.recipe!.kind + ' regression ' + task.assertionDigest!.slice(0, 10);
  const body = [
    '// Generated from a reviewed local Wukong case. Only run against disposable loopback data.',
    "import { test } from '" + entry + "';",
    "import { spawnSync } from 'node:child_process';",
    "import assert from 'node:assert/strict';",
    '',
    'const recipe = ' + JSON.stringify(task.recipe, null, 2) + ';',
    '',
    'test(' +
      JSON.stringify(title) +
      (framework === 'node' ? ', { timeout: ' + timeout + ' }' : '') +
      ', () => {',
    ...(framework === 'playwright' ? ['  test.setTimeout(' + timeout + ');'] : []),
    '  const url = process.env.WUKONG_TEST_URL;',
    "  assert.ok(url, 'Set WUKONG_TEST_URL to the authorized local page.');",
    "  const result = spawnSync(process.env.WUKONG_BIN || 'wukong', [",
    "    'explore', url, '--case-json', JSON.stringify(recipe), '--json',",
    "    '--seconds', '" + task.budget.seconds + "', '--steps', '" + task.budget.steps + "',",
    ...(task.fixture ? ["    '--fixture',"] : []),
    '  ], {',
    "    encoding: 'utf8', timeout: " + timeout + ',',
    "    env: { ...process.env, WUKONG_CODE_EXPERIMENTAL_EXPLORE: '1' },",
    '  });',
    '  if (result.error) throw result.error;',
    "  assert.equal(result.status, 0, result.stdout || 'Wukong returned no browser report. Check the executable and driver.');",
    '  const report = JSON.parse(result.stdout);',
    "  assert.equal(report.status, 'complete');",
    '  assert.deepEqual(report.cases.map(c => c.variant), recipe.variants);',
    "  assert.ok(report.cases.every(c => c.status === 'passed'), result.stdout);",
    '}' + (framework === 'vitest' ? ', ' + timeout : '') + ');',
    '',
  ];
  return body.join('\n');
}

export async function exportCase(store: ExplorationStore, id: string, chosen?: string, approve?: string) {
  const task = await store.read(id);
  if (
    !task.recipe ||
    !task.runs.some(
      (r) =>
        r.status === 'complete' &&
        r.results.length === task.recipe!.variants.length &&
        r.results.every((c) => c.status === 'reproduced' || c.status === 'passed'),
    )
  ) {
    throw new ExplorationError('Complete a repeatable baseline or replay before exporting.');
  }
  assertAllowed(task, task.recipe);
  if (!safeText(task.recipe.expected ?? ''))
    throw new ExplorationError('Remove sensitive labels before export.');
  const { frameworks, fingerprint } = await project(store.cwd);
  const framework = frameworks.find((item) => !chosen || item === chosen);
  if (!framework)
    throw new ExplorationError(
      'No matching project framework. Keep the local replay or select an installed test runner.',
    );
  const source = regression(task, framework);
  const suffix = framework === 'playwright' ? '.spec.mjs' : '.test.mjs';
  let directory = '';
  for (const dir of ['tests', 'test']) {
    const path = join(store.cwd, dir);
    const info = await lstat(path).catch(() => undefined);
    if (!info) continue;
    if (!info.isDirectory() || (await realpath(path)) !== path)
      throw new ExplorationError('Unsafe test directory.');
    directory = dir + '/';
    break;
  }
  const path = directory + 'wukong-' + id + suffix;
  const workspace = (await sourceState(store.cwd)).workspace;
  const token = digest([path, source, workspace, fingerprint, task.assertionDigest]);
  if (!approve) return { path, framework, source, approve: token, written: false };
  if (approve !== token) throw new ExplorationError('Approval or workspace changed. Review a fresh preview.');
  try {
    await writeFile(join(store.cwd, path), source, { flag: 'wx', mode: 0o644 });
  } catch {
    throw new ExplorationError('Cannot create the regression test. Existing files are never replaced.');
  }
  return { path, framework, source, approve: token, written: true };
}
