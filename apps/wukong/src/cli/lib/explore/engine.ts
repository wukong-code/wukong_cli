import { resolveWukongHome, createWukongHarness } from '@wukong/wukong-sdk';

import { createWukongCodeHostIdentity } from '#/cli/version';

import { inventory, launchBrowser, openTestPage } from './browser';
import { Budget, navigate, runCase, StopRun } from './exercise';
import {
  digest,
  ExplorationError,
  freezeRecipe,
  goalSchema,
  localeSchema,
  localAddress,
  plannerSchema,
  secondsSchema,
  stepsSchema,
  targetSchema,
  type Run,
  type StartOptions,
  type Task,
} from './model';
import { assertAllowed, plan, safeProposal, safeText } from './planner';
import { report } from './report';
import { ExplorationStore, newId, sourceState } from './store';

export async function explorationEnabled(homeDir?: string): Promise<boolean> {
  const harness = createWukongHarness({ homeDir, identity: createWukongCodeHostIdentity() });
  try {
    const features = await harness.getExperimentalFeatures();
    return features.some((f) => f.id === 'explore' && f.enabled);
  } finally {
    await harness.close();
  }
}

export function makeTask(options: StartOptions): Task {
  const url = localAddress(options.url);
  if (options.planner && options.planner !== 'local' && !options.consent) {
    throw new ExplorationError(
      'A planner sends the goal and abstract control types to the selected CLI provider and may incur charges. Confirm with --consent-model.',
    );
  }
  const goal = options.goal ? goalSchema.parse(options.goal) : '';
  const target = targetSchema.optional().parse(options.target);
  const expected = targetSchema.optional().parse(options.expected);
  if ([target, expected].some((t) => t && !safeText(t))) {
    throw new ExplorationError('Use non-sensitive UI labels without URLs, paths or credentials.');
  }
  if (
    /(?:bearer\s+|(?:password|token|api[_-]?key|secret)\s*[:=]|https?:\/\/\S+\?|\S+@\S+\.\w+)/iu.test(goal) ||
    (options.consent && options.planner !== 'local' && !safeText(goal))
  ) {
    throw new ExplorationError('Remove private data from the goal before starting an exploration.');
  }
  const task: Task = {
    schema: 1,
    id: newId(),
    url: url.href,
    origin: url.origin,
    goal,
    target,
    expected,
    locale: localeSchema.optional().parse(options.locale),
    capture: !!options.capture,
    fixture: !!options.fixture,
    manual: !!(target ?? expected ?? options.recipe),
    planner: plannerSchema.parse(options.planner ?? 'local'),
    planning: 'pending',
    actions: [
      'inspect',
      'read',
      'click',
      'isolated-clipboard',
      ...(options.fixture ? ['synthetic-input', 'simulated-post', 'counter-events'] : []),
    ],
    budget: {
      steps: stepsSchema.parse(options.steps ?? 80),
      seconds: secondsSchema.parse(options.seconds ?? 60),
    },
    runs: [],
  };
  if (options.recipe) {
    freezeRecipe(task, options.recipe);
    assertAllowed(task, task.recipe!);
    task.planning = 'imported';
  }
  return task;
}

export type Request =
  | { action: 'start'; options: StartOptions }
  | { action: 'report' | 'resume' | 'replay'; id: string };

export interface Environment {
  cwd: string;
  homeDir?: string;
  signal?: AbortSignal;
}

export async function explore(request: Request, env: Environment) {
  const store = await ExplorationStore.forWorkspace(env.cwd, env.homeDir);
  if (request.action === 'report') {
    const task = await store.read(request.id);
    const run = task.runs.at(-1);
    if (!run) throw new ExplorationError('This task has not collected observations.');
    const source = await sourceState(store.cwd);
    return report(task, run.source.workspace !== source.workspace, true);
  }
  const fresh = request.action === 'start' ? makeTask(request.options) : undefined;
  const id = request.action === 'start' ? fresh!.id : request.id;
  return store.exclusive(id, !!fresh, async () => {
    const task = fresh ?? (await store.read(id));
    const previous = task.runs.at(-1);
    const resume = request.action === 'resume';
    if (resume && (!previous || !['running', 'stopped', 'error'].includes(previous.status))) {
      throw new ExplorationError('Only an interrupted task can be resumed. Use --replay for a new build.');
    }
    if (!fresh && !task.recipe && (!task.goal || task.planner !== 'local')) {
      throw new ExplorationError('No frozen case. Supply the goal and conditions again for a new baseline.');
    }
    if (task.recipe) assertAllowed(task, task.recipe);
    const source = await sourceState(store.cwd);
    if (resume && previous?.source.workspace !== source.workspace) {
      throw new ExplorationError(
        'The workspace changed. Use --replay to keep the previous observations separate.',
      );
    }
    const run: Run = {
      id: newId(),
      started: new Date().toISOString(),
      source,
      steps: 0,
      results: [],
      status: 'running',
      browser: 'unknown',
      settings: '',
    };
    // Resuming does not replace initial evidence until identity checks have passed.
    const original = resume ? previous : undefined;
    if (!resume) {
      task.runs.push(run);
      await store.save(task);
    }
    const budget = new Budget(task, run, env.signal);
    let browser: Awaited<ReturnType<typeof launchBrowser>> | undefined;
    const cancel = () => {
      void browser?.close().catch(() => {});
    };
    budget.signal.addEventListener('abort', cancel, { once: true });
    let stale = false;
    try {
      browser = await launchBrowser(resolveWukongHome(env.homeDir), Math.min(10_000, budget.remaining()));
      budget.signal.throwIfAborted();
      run.browser = browser.version();
      const page = await openTestPage(browser, task, 'normal', budget.signal);
      try {
        await navigate(page, task, budget);
        run.document = page.sandbox.artifact;
        if (page.sandbox.problem) throw new Error('Unable to inspect the starting page.');
        if (!task.recipe) {
          const found = await inventory(page.page);
          if (!task.goal) throw new ExplorationError(safeProposal(found));
          const recipe = await plan(task, found, budget.signal);
          assertAllowed(task, recipe);
          freezeRecipe(task, recipe);
        }
      } catch (error) {
        if (page.sandbox.problem === 'denied_access')
          throw new ExplorationError('The test server denied access. Supply an accessible disposable page.');
        if (page.sandbox.problem === 'blocked')
          throw new ExplorationError(
            'A page operation or redirect exceeded the permitted scope. Use a self-contained local page.',
          );
        if (page.sandbox.problem === 'changed_build') throw new StopRun('changed_build');
        if (page.sandbox.problem === 'unavailable') {
          run.reason =
            'The local build or a required script could not be loaded. Check the development server.';
        } else if (error instanceof Error && error.name === 'TimeoutError')
          run.reason = 'The test page timed out before the initial inspection completed.';
        throw error;
      } finally {
        await page.close();
      }
      run.settings = digest([
        run.browser,
        task.assertionDigest,
        task.budget,
        'clean-storage',
        'UTC',
        'en-US',
        'v1',
      ]);
      if (original) {
        if (
          (original.document && run.document !== original.document) ||
          (original.settings && run.settings !== original.settings)
        ) {
          throw new ExplorationError(
            'The build or environment changed. Start a fresh replay instead of resuming.',
          );
        }
        for (const item of original.results) {
          if (!['passed', 'reproduced'].includes(item.status)) break;
          run.results.push(item);
        }
        task.runs[task.runs.length - 1] = run;
      }
      await store.save(task);
      for (const variant of task.recipe!.variants) {
        if (run.results.some((c) => c.variant === variant)) continue;
        const item = await runCase(browser, store, task, run, variant, budget, () => store.save(task));
        if (item.attempts.some((a) => a.observation === 'changed_build')) {
          stale = true;
          throw new StopRun('changed_build');
        }
      }
      budget.signal.throwIfAborted();
      stale = (await sourceState(store.cwd)).workspace !== run.source.workspace;
      if (stale) throw new StopRun('workspace_changed');
      if (run.results.some((item) => item.status === 'error')) {
        run.status = 'error';
        run.reason =
          'At least one browser case could not finish. Inspect the failed operation and resume on the same build.';
      } else run.status = 'complete';
    } catch (caughtError) {
      const error = budget.signal.aborted ? budget.signal.reason : caughtError;
      if (original && task.runs.at(-1) !== run) {
        throw error instanceof ExplorationError
          ? error
          : new ExplorationError('Resume failed. The prior checkpoint is unchanged.');
      }
      if (error instanceof StopRun) {
        run.status = 'stopped';
        run.reason = error.message;
      } else if (error instanceof ExplorationError) {
        run.status = task.recipe || run.browser === 'unknown' ? 'error' : 'clarify';
        run.reason = error.message;
      } else {
        run.status = 'error';
        run.reason ??=
          'Could not run the local test page. Check the server, Chromium and the permitted operations.';
      }
    } finally {
      budget.dispose();
      budget.signal.removeEventListener('abort', cancel);
      await browser?.close().catch(() => {});
    }
    await store.save(task);
    return report(task, stale);
  });
}
