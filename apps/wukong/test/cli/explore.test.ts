import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { explore, makeTask } from '#/cli/lib/explore/engine';
import { exportCase } from '#/cli/lib/explore/export';
import { caseStatus, denyClipboard, localAddress, viewport, type Attempt } from '#/cli/lib/explore/model';
import { baseRecipe, plan } from '#/cli/lib/explore/planner';
import { markdown } from '#/cli/lib/explore/report';
import { ExplorationStore } from '#/cli/lib/explore/store';
import { counter, download, form } from '../fixtures/explore.mjs';

const goal = 'Copy the command. Never show success if copying fails.';
const localUrl = 'http://localhost:5820/download';

describe('exploration contracts', () => {
  it('rejects non-local addresses, sensitive URL inputs and unsafe control selection', () => {
    for (const url of [
      'https://example.test',
      'file:///app',
      'http://user:secret@localhost',
      'http://localhost/?token=secret',
      'http://localhost/delete',
      'http://localhost/%64elete',
      'http://localhost/foo%2fdelete',
      'http://localhost/%ZZ',
      'http://127.0.0.1.example.test',
      'http://localhost/#session',
    ]) {
      expect(() => localAddress(url)).toThrow();
    }
    const task = makeTask({ url: localUrl, goal });
    const page = { controls: [{ role: 'button' as const, name: 'Copy' }], fields: [], sensitiveForm: false };
    expect(baseRecipe(task, page).variants).toEqual(['normal', 'denied', 'narrow', 'narrow-denied']);
    expect(() =>
      baseRecipe(task, { ...page, controls: [{ role: 'button', name: 'Delete and copy' }] }),
    ).toThrow();
    expect(() => makeTask({ url: localUrl, goal, planner: 'codex' })).toThrow(/charges/);
  });

  it('accepts only additional bounded conditions and preserves the fixed controls with a missing planner', async () => {
    const task = makeTask({ url: localUrl, goal, planner: 'codex', consent: true });
    const page = { controls: [{ role: 'button' as const, name: 'Copy' }], fields: [], sensitiveForm: false };
    const signal = new AbortController().signal;
    const reply = { modelAlias: 'test', providerId: 'test', finishReason: 'completed' };
    const condition = { width: 360, activation: 'keyboard', clipboard: 'deny' };
    let prompt = '';
    const generated = await plan(task, page, signal, async (input) => {
      prompt = input.userPrompt;
      return { ...reply, text: JSON.stringify(condition) };
    });
    expect(prompt).not.toContain(localUrl);
    expect(task.planning).toBe('model');
    expect(generated.variants).toEqual([...baseRecipe(task, page).variants, 'proposed']);
    expect(viewport('proposed', generated).width).toBe(360);
    expect(denyClipboard('proposed', generated)).toBe(true);
    for (const invalid of [
      { ...condition, url: 'http://example.test' },
      { ...condition, width: 50 },
      { ...condition, activation: 'pointer', width: 390 },
    ]) {
      const fallback = await plan(task, page, signal, async () => ({
        ...reply,
        text: JSON.stringify(invalid),
      }));
      expect(task.planning).toBe('model_unavailable');
      expect(fallback).toEqual(baseRecipe(task, page));
    }
    const offline = await plan(task, page, signal, async () => {
      throw new Error('Missing model');
    });
    expect(task.planning).toBe('model_unavailable');
    expect(offline).toEqual(baseRecipe(task, page));
  });

  it('locks a task against concurrent writers but recovers a dead writer without following paths', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wukong-lock-'));
    try {
      const store = await ExplorationStore.forWorkspace(dir, join(dir, 'home'));
      const task = makeTask({ url: localUrl, goal });
      await store.exclusive(task.id, true, async () => {
        await store.save(task);
        await expect(store.remove(task.id)).rejects.toThrow(/in use/);
      });
      expect((await store.read(task.id)).goal).toBe(goal);
      expect(() => store.path('../private')).toThrow(/Invalid/);
      await writeFile(store.path(task.id) + '.lock', '2147483646');
      await store.remove(task.id);
      expect(await store.list()).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('requires repeatable, comparable evidence', () => {
    const failed: Attempt = {
      status: 'failed',
      observation: 'false_success',
      steps: [],
      blocked: 0,
      intercepted: 0,
      artifact: 'a',
    };
    expect(caseStatus([failed])).toBe('unverified');
    expect(caseStatus([failed, { ...failed, status: 'passed' }])).toBe('unstable');
    expect(caseStatus([failed, { ...failed, artifact: 'b' }])).toBe('unverified');
    expect(caseStatus([failed, failed])).toBe('reproduced');
  });
});

describe.runIf(process.env['WUKONG_EXPLORATION_E2E'] === '1')('real isolated Chromium', () => {
  let env: { cwd: string; homeDir: string };
  let dir: string;
  let url: string;
  let html: string;
  let status: number;
  let writes: number;
  let script: (() => string) | undefined;
  let failAfterLoad: boolean;
  let server: ReturnType<typeof createServer>;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wukong-browser-'));
    env = { cwd: join(dir, 'app'), homeDir: join(dir, 'home') };
    await mkdir(env.cwd);
    html = download(true);
    status = 200;
    writes = 0;
    script = undefined;
    failAfterLoad = false;
    server = createServer((req, res) => {
      if (
        ['/app.js', '/main.ts', '/@vite/client'].includes(req.url ?? '') &&
        req.method === 'GET' &&
        script
      ) {
        res.writeHead(200, { 'Content-Type': 'text/javascript' });
        res.end(script());
        return;
      }
      if (req.method !== 'GET' || req.url !== '/download') writes++;
      if (status === 302) res.setHeader('Location', '/redirect-target');
      res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      if (failAfterLoad) status = 503;
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing local listener');
    url = 'http://127.0.0.1:' + address.port + '/download';
  });
  afterEach(async () => {
    await new Promise<void>((done) =>
      server.close(() => {
        done();
      }),
    );
    await rm(dir, { recursive: true, force: true });
  });

  it('discovers a denied-copy failure, verifies a fix and detects a revert even without a Git commit', async () => {
    const start = await explore({ action: 'start', options: { url, goal, capture: true } }, env);
    expect(
      start.cases.map((item) => item.status),
      JSON.stringify(start),
    ).toEqual(['passed', 'reproduced', 'passed', 'reproduced']);
    expect(start.cases[1]?.attempts[0]?.observation).toBe('false_success');
    expect(start.cases[1]?.attempts).toHaveLength(2);
    expect(start.fullGatePass).toBe(false);
    expect(markdown(start)).not.toContain('example text');
    const id = start.taskId;
    const store = await ExplorationStore.forWorkspace(env.cwd, env.homeDir);
    const task = await store.read(id);
    expect(task.runs[0]?.results[1]?.attempts[0]?.screenshot).toMatch(/\.png$/);
    html = download(false);
    const fixed = await explore({ action: 'replay', id }, env);
    expect(fixed.exitCode, JSON.stringify(fixed)).toBe(0);
    expect(fixed.current.build).not.toBe(start.current.build);
    expect(fixed.current.workspace).toBe(start.current.workspace);
    expect(fixed.cases[1]?.comparison).toBe('verified_fix');
    html = download(true);
    const reverted = await explore({ action: 'replay', id }, env);
    expect(reverted.cases[1]?.comparison).toBe('unchanged_failure');
    expect(reverted.cases[1]?.sincePrevious).toBe('regression');
    await writeFile(join(env.cwd, 'app.ts'), 'export {};');
    expect((await explore({ action: 'report', id }, env)).stale).toBe(true);
    const path = join(store.path(id), 'task.json');
    await writeFile(path, (await readFile(path, 'utf8')).replace('"denied"', '"narrow"'));
    await expect(explore({ action: 'replay', id }, env)).rejects.toThrow(/assertions changed/);
    await store.remove(id);
    expect(await store.list()).toEqual([]);
    expect(writes).toBe(0);
  }, 60_000);

  it('isolates form requests, observes duplicates and exercises network recovery', async () => {
    html = form(true);
    const first = await explore(
      {
        action: 'start',
        options: { url, goal: 'Submit a form exactly once', expected: 'Saved', fixture: true },
      },
      env,
    );
    const outcomes = Object.fromEntries(first.cases.map((item) => [item.variant, item.status]));
    expect(outcomes, JSON.stringify(first)).toMatchObject({
      normal: 'passed',
      'invalid-retry': 'passed',
      double: 'reproduced',
      'offline-retry': 'passed',
    });
    html = form(false);
    const fixed = await explore({ action: 'replay', id: first.taskId }, env);
    expect(fixed.cases.find((item) => item.variant === 'double')?.comparison).toBe('verified_fix');
    expect(writes).toBe(0);
  }, 60_000);

  it('clarifies an ambiguous counter rule, then isolates the reset transition without accounts or credentials', async () => {
    html = counter(true);
    const vague = await explore(
      { action: 'start', options: { url, goal: 'Limit five events', fixture: true } },
      env,
    );
    expect(vague.status).toBe('clarify');
    const options = {
      url,
      goal: 'Five consecutive failures reach the limit. Success resets the count.',
      fixture: true,
    };
    const first = await explore({ action: 'start', options }, env);
    expect(
      first.cases.map((row) => row.status),
      JSON.stringify(first),
    ).toEqual(['passed', 'reproduced', 'passed']);
    expect(first.cases[1]?.firstFailure?.observation).toBe('not_reset');
    html = counter(false);
    const replay = await explore({ action: 'replay', id: first.taskId }, env);
    expect(replay.cases[1]?.comparison).toBe('verified_fix');
    expect(writes).toBe(0);
  }, 30_000);

  it('keeps denied access, incomplete budgets and outside requests separate from findings', async () => {
    const options = { url, goal };
    const limited = await explore({ action: 'start', options: { ...options, steps: 1 } }, env);
    expect(limited.reason).toBe('step_limit');
    expect(limited.cases.every((c) => c.attempts.length === 0)).toBe(true);
    status = 403;
    const blocked = await explore({ action: 'start', options }, env);
    expect(blocked.status).toBe('clarify');
    expect(blocked.cases).toHaveLength(0);
    status = 200;
    html = download(false);
    const recovered = await explore({ action: 'replay', id: blocked.taskId }, env);
    expect(recovered.cases[0]).toMatchObject({ status: 'passed', comparison: 'baseline_unavailable' });
    expect(recovered.exitCode).toBe(1);
    html += '<script>fetch("/should-not-run",{method:"POST"}).catch(()=>{})</script>';
    const denied = await explore({ action: 'start', options }, env);
    expect(denied.exitCode).not.toBe(0);
    expect(writes).toBe(0);
  }, 30_000);

  it('permits dev modules, blocks file routes and redirects, and reports unavailable builds separately', async () => {
    const options = { url, goal: 'Show "Ready"' };
    html =
      '<h1>Ready</h1><script type="module" src="/@vite/client"></script><script type="module" src="/main.ts"></script>';
    script = () => 'export const ready = true;';
    expect((await explore({ action: 'start', options }, env)).exitCode).toBe(0);
    html += '<script type="module" src="/@fs/outside.js"></script>';
    expect((await explore({ action: 'start', options }, env)).reason).toContain('permitted scope');
    status = 302;
    expect((await explore({ action: 'start', options }, env)).reason).toContain('redirect');
    status = 503;
    const unavailable = await explore({ action: 'start', options }, env);
    expect(unavailable).toMatchObject({ status: 'error', exitCode: 2 });
    expect(unavailable.reason).toContain('development server');
    expect(writes).toBe(0);
  }, 30000);

  it('resumes a checkpoint only on the same served scripts and preserves a cancelled task', async () => {
    html = '<h1>Welcome</h1><script src="/app.js"></script>';
    let build = 'one';
    script = () => 'window.build = "' + build + '";';
    const options = { url, goal: 'Show "Welcome"', steps: 3 };
    const stopped = await explore({ action: 'start', options }, env);
    expect(stopped).toMatchObject({ reason: 'step_limit', steps: 3 });
    expect(stopped.cases.map((c) => c.status)).toEqual(['passed', 'unverified']);
    build = 'two';
    const resume = { action: 'resume' as const, id: stopped.taskId };
    await expect(explore(resume, env)).rejects.toThrow(/build or environment changed/);
    expect((await explore({ ...resume, action: 'report' }, env)).current.run).toBe(stopped.current.run);
    build = 'one';
    const completed = await explore(resume, env);
    expect(completed).toMatchObject({ status: 'complete', exitCode: 0 });
    expect(completed.cases.map((c) => c.status)).toEqual(['passed', 'passed']);
    const cancelled = await explore(
      { action: 'start', options: { ...options, steps: 10 } },
      { ...env, signal: AbortSignal.abort() },
    );
    expect(cancelled).toMatchObject({ reason: 'cancelled', steps: 0 });
    expect((await explore({ action: 'resume', id: cancelled.taskId }, env)).exitCode).toBe(0);
    let sequence = 0;
    script = () => 'window.n = ' + String(++sequence);
    const mixed = await explore({ action: 'start', options }, env);
    expect(mixed).toMatchObject({ reason: 'changed_build', stale: true });
    expect((await explore({ action: 'report', id: mixed.taskId }, env)).stale).toBe(true);
  }, 40_000);

  it('separates a server outage after planning from an application defect', async () => {
    html = '<p>Ready</p>';
    failAfterLoad = true;
    const interrupted = await explore({ action: 'start', options: { url, goal: 'Show "Ready"' } }, env);
    expect(interrupted).toMatchObject({ status: 'error', exitCode: 2 });
    expect(interrupted.cases.every((c) => c.comparison === 'execution_error')).toBe(true);
    failAfterLoad = false;
    status = 200;
    const restored = await explore({ action: 'resume', id: interrupted.taskId }, env);
    expect(restored).toMatchObject({ status: 'complete', exitCode: 0 });
    expect(restored.cases.some((c) => c.comparison === 'verified_fix')).toBe(false);
  }, 30000);

  it('never counts unrelated code, pre-existing feedback or a wrong copy as a successful path', async () => {
    html = download(false).replace("document.querySelector('#command').textContent", "'unrelated example'");
    const wrong = await explore({ action: 'start', options: { url, goal } }, env);
    expect(wrong.cases[0]).toMatchObject({
      status: 'reproduced',
      firstFailure: { observation: 'wrong_text' },
    });
    html = '<p>Ready</p><button>Expand</button>';
    const ambiguous = await explore(
      { action: 'start', options: { url, goal: 'Expand', expected: 'Ready' } },
      env,
    );
    expect(ambiguous.cases[0]?.attempts[0]?.observation).toBe('already_visible');
    expect(ambiguous.exitCode).toBe(1);
  }, 30_000);

  it('reproduces a control hidden by the narrow layout and keeps a renamed control inconclusive', async () => {
    const page =
      '<button onclick="document.querySelector(`output`).textContent=`Open`">Expand</button><output></output>';
    html = '<style>@media(max-width:500px){button{display:none}}</style>' + page;
    const first = await explore({ action: 'start', options: { url, goal: 'Expand', expected: 'Open' } }, env);
    expect(first.cases[0]?.status).toBe('passed');
    expect(first.cases[1], JSON.stringify(first)).toMatchObject({
      status: 'reproduced',
      firstFailure: { observation: 'unreachable' },
    });
    html = page;
    const fixed = await explore({ action: 'replay', id: first.taskId }, env);
    expect(fixed.cases[1]?.comparison).toBe('verified_fix');
    html = page.replace('Expand', 'Details');
    const different = await explore({ action: 'replay', id: first.taskId }, env);
    expect(different.cases[1]?.comparison).toBe('unverified');
  }, 30_000);

  it('replays an approved keyboard condition and requires a fresh, exact export preview', async () => {
    html =
      '<button onclick="document.querySelector(`output`).textContent=`Ready`">Expand</button><output></output>';
    const options = { url, goal: 'Expand', expected: 'Ready' };
    const recipe = baseRecipe(makeTask(options), {
      controls: [{ role: 'button', name: 'Expand' }],
      fields: [],
      sensitiveForm: false,
    });
    recipe.proposed = { width: 320, activation: 'keyboard', clipboard: 'allow' };
    recipe.variants.push('proposed');
    await writeFile(
      join(env.cwd, 'package.json'),
      JSON.stringify({
        scripts: { test: 'node --test' },
        devDependencies: { vitest: '*', '@playwright/test': '*' },
      }),
    );
    const result = await explore({ action: 'start', options: { url, recipe } }, env);
    expect(result.exitCode, JSON.stringify(result)).toBe(0);
    expect(result.cases.at(-1)).toMatchObject({
      activation: 'keyboard',
      status: 'passed',
      source: 'imported',
    });
    const store = await ExplorationStore.forWorkspace(env.cwd, env.homeDir);
    const id = result.taskId;
    for (const framework of ['playwright', 'vitest', 'node']) {
      const preview = await exportCase(store, id, framework);
      expect(preview.source).not.toContain(url);
      expect(preview.source).not.toContain('result.stderr ||');
      expect(preview.written).toBe(false);
      await expect(readFile(join(env.cwd, preview.path))).rejects.toMatchObject({ code: 'ENOENT' });
    }
    const old = await exportCase(store, id, 'node');
    await writeFile(join(env.cwd, 'index.html'), html);
    await expect(exportCase(store, id, 'node', old.approve)).rejects.toThrow(/workspace changed/);
    const preview = await exportCase(store, id, 'node');
    const written = await exportCase(store, id, 'node', preview.approve);
    expect(await readFile(join(env.cwd, written.path), 'utf8')).toBe(preview.source);
    const duplicate = await exportCase(store, id, 'node');
    await expect(exportCase(store, id, 'node', duplicate.approve)).rejects.toThrow(/never replaced/);
  }, 30_000);
});
