import type { Browser, Locator, Page } from 'playwright-core';

import { inventory, openTestPage, type TestPage } from './browser';
import {
  caseStatus,
  denyClipboard,
  ExplorationError,
  useKeyboard,
  type Attempt,
  type CaseResult,
  type Observation,
  type Recipe,
  type Run,
  type Task,
  type Variation,
} from './model';
import { assertAllowed } from './planner';
import type { ExplorationStore } from './store';

const SUCCESS =
  /\b(?:copied|success(?:fully)?|saved|submitted|sent|done)\b|\u5DF2\u590D\u5236|\u590D\u5236\u6210\u529F|\u63D0\u4EA4\u6210\u529F/iu;
const FAILURE =
  /\b(?:couldn.t|cannot|could not|failed|failure|denied|unable|manually|manual|not copied|try again|error|offline)\b|\u5931\u8D25|\u624B\u52A8|\u91CD\u8BD5|\u62D2\u7EDD/iu;
const MANUAL = /\b(?:manually|manual|select|ctrl|cmd|command[- +]c|press)\b|\u624B\u52A8|\u9009\u4E2D/iu;

export class StopRun extends Error {}
export class Budget {
  readonly controller = new AbortController();
  readonly signal: AbortSignal = this.controller.signal;
  readonly start = Date.now();
  private readonly timer: NodeJS.Timeout;
  private readonly stop = () => {
    this.controller.abort(new StopRun('cancelled'));
  };

  constructor(
    private readonly task: Task,
    private readonly run: Run,
    private readonly external?: AbortSignal,
  ) {
    this.timer = setTimeout(() => {
      this.controller.abort(new StopRun('time_limit'));
    }, task.budget.seconds * 1000);
    external?.addEventListener('abort', this.stop, { once: true });
    if (external?.aborted) this.stop();
  }

  remaining() {
    this.signal.throwIfAborted();
    return Math.max(1, this.task.budget.seconds * 1000 - (Date.now() - this.start));
  }

  use(count = 1) {
    this.signal.throwIfAborted();
    if (this.run.steps + count > this.task.budget.steps) throw new StopRun('step_limit');
    this.run.steps += count;
  }

  dispose() {
    clearTimeout(this.timer);
    this.external?.removeEventListener('abort', this.stop);
  }
}

function initial(): Attempt {
  return { status: 'unverified', observation: 'error', steps: [], blocked: 0, intercepted: 0 };
}

function mark(a: Attempt, status: Attempt['status'], observation: Observation) {
  a.observation = observation;
  a.status = status;
}

export async function navigate(env: TestPage, task: Task, budget: Budget) {
  budget.use();
  const response = await env.page.goto(task.url, {
    waitUntil: 'load',
    timeout: Math.min(8000, budget.remaining()),
  });
  if (!response?.ok() || !env.sandbox.document || env.page.url() !== task.url)
    throw new Error('Missing test page.');
  await env.page.waitForTimeout(100);
}

async function feedback(page: Page): Promise<string[]> {
  // Adjacent inline controls can be concatenated by body.innerText (e.g.
  // "CopyCopied"). Compare individual visible text nodes, including live regions.
  return page.locator('body:visible,body *:visible').evaluateAll((nodes) => {
    const lines: string[] = [];
    for (const element of nodes) {
      const el = element as { childNodes: ArrayLike<{ nodeType: number; textContent: string | null }> };
      for (const node of Array.from(el.childNodes)) {
        if (node.nodeType !== 3) continue;
        const text = node.textContent?.trim();
        if (text) lines.push(text.slice(0, 400));
      }
      if (lines.length >= 800) break;
    }
    return lines;
  });
}

function changes(before: string[], after: string[]): string {
  return after.filter((line) => !before.includes(line)).join('\n');
}

async function textVisible(page: Page, text: string) {
  try {
    await page
      .getByText(text, { exact: true })
      .filter({ visible: true })
      .first()
      .waitFor({ state: 'visible', timeout: 1050 });
    return true;
  } catch {
    return false;
  }
}

async function activate(
  control: Locator,
  variant: Variation,
  recipe: Recipe,
  result: Attempt,
  budget: Budget,
  twice = false,
) {
  budget.use(twice ? 2 : 1);
  if (twice) {
    await control.dblclick();
    result.steps.push('Double-click once');
  } else if (useKeyboard(variant, recipe)) {
    await control.press('Enter');
    result.steps.push('Activate the frozen control with Enter');
  } else {
    await control.click();
    result.steps.push(recipe.kind === 'copy' ? 'Click the frozen copy control' : 'Click the frozen control');
  }
}

async function reachable(locator: Locator, page: Page) {
  if ((await locator.count()) !== 1) return false;
  await locator.scrollIntoViewIfNeeded().catch(() => {});
  const box = await locator.boundingBox();
  return (
    !!box &&
    box.width > 0 &&
    box.height > 0 &&
    box.x >= -1 &&
    box.x + box.width <= (page.viewportSize()?.width ?? 0) + 1 &&
    (await locator.isVisible()) &&
    (await locator.isEnabled())
  );
}

async function copyReference(button: Locator): Promise<string | undefined> {
  // A page can contain several unrelated code samples. Do not use the copied
  // value itself to choose between them. Resolve one source before clicking.
  let container = button;
  for (let depth = 0; depth < 10; depth++) {
    container = container.locator('xpath=..');
    const refs = await container
      .locator(
        'code:visible,pre:not(:has(code)):visible,kbd:visible,[data-copy-source]:visible,input[readonly]:not([type=password]):visible,textarea[readonly]:visible',
      )
      .evaluateAll((elements) =>
        elements.slice(0, 31).map((el) => {
          const node = el as {
            value?: string;
            innerText: string;
            firstElementChild?: { textContent?: string };
          };
          let text = (node.value ?? node.innerText).trim();
          if (node.value === undefined && node.firstElementChild?.textContent?.trim() === '$') {
            text = text.replace(/^\$\s*/u, '');
          } else if (node.value === undefined) {
            text = text.replace(/^\$\s+/u, '');
          }
          return text.length > 16_384 ? '' : text;
        }),
      );
    if (refs.length > 0) return refs.length <= 30 && new Set(refs).size === 1 ? refs[0] : undefined;
    if (!(await container.count())) break;
  }
  return undefined;
}

async function copy(
  env: TestPage,
  button: Locator,
  recipe: Recipe,
  variant: Variation,
  result: Attempt,
  budget: Budget,
) {
  const { page, context } = env;
  const expected = await copyReference(button);
  const before = await feedback(page);
  await activate(button, variant, recipe, result, budget);
  await page
    .waitForFunction(
      () => {
        const observation = (
          globalThis as unknown as {
            __wukongObservation: () => { writes: number; fallback: boolean };
          }
        ).__wukongObservation();
        return observation.writes > 0 || observation.fallback;
      },
      undefined,
      { timeout: 1000 },
    )
    .catch(() => {});
  await page.waitForTimeout(250);
  const state = await page.evaluate(() =>
    (
      globalThis as unknown as {
        __wukongObservation: () => { writes: number; fallback: boolean; value: string };
      }
    ).__wukongObservation(),
  );
  const after = await feedback(page);
  const diff = changes(before, after);
  if (denyClipboard(variant, recipe)) {
    if (!state.writes && !state.fallback) {
      mark(result, 'unverified', 'not_denied');
      return;
    }
    result.steps.push(
      state.fallback ? 'Observe the failed fallback' : 'Observe a denied write without a fallback',
    );
    if (diff.split('\n').some((line) => SUCCESS.test(line) && !FAILURE.test(line))) {
      mark(result, 'failed', 'false_success');
      return;
    }
    const manual = MANUAL.test(after.filter((line) => line !== expected).join('\n'));
    if (!FAILURE.test(diff) || !manual) {
      mark(result, 'failed', 'no_recovery');
      return;
    }
    mark(result, 'passed', 'recovered');
    return;
  }
  if (!state.writes && !state.fallback) {
    mark(result, 'unverified', 'no_write');
    return;
  }
  if (!state.value) {
    mark(result, 'failed', 'no_write');
    return;
  }
  if (!expected) {
    mark(result, 'unverified', 'no_reference');
    return;
  }
  budget.use();
  const isolated = await context.newPage();
  try {
    await isolated.setContent('<textarea aria-label="Comparison"></textarea>');
    const field = isolated.getByRole('textbox');
    await field.focus();
    await isolated.keyboard.insertText(state.value);
    result.steps.push('Insert the isolated clipboard value in a separate input and compare');
    const agrees = expected === (await field.inputValue()).trim();
    if (agrees && recipe.expected && !(await textVisible(page, recipe.expected))) {
      mark(result, 'failed', 'missing');
      return;
    }
    mark(result, agrees ? 'passed' : 'failed', agrees ? 'copied' : 'wrong_text');
  } finally {
    await isolated.close().catch(() => {});
  }
}

async function form(
  env: TestPage,
  recipe: Recipe,
  control: Locator,
  variant: Variation,
  result: Attempt,
  budget: Budget,
) {
  const { page, sandbox } = env;
  const found = await inventory(page);
  if (found.sensitiveForm || found.fields.length !== 1 || found.fields[0] !== recipe.input) {
    mark(result, 'unverified', 'input_missing');
    return;
  }
  const field = page.locator(
    'textarea:visible,input:not([type]):visible,input[type=text]:visible,input[type=email]:visible,input[type=number]:visible,input[type=search]:visible',
  );
  if (!(await reachable(field, page))) {
    mark(result, 'unverified', 'input_missing');
    return;
  }
  const valid =
    recipe.input === 'email' ? 'qa@example.test' : recipe.input === 'number' ? '4' : 'Sample entry';
  const fill = async (text: string) => {
    budget.use();
    await field.fill(text);
    result.steps.push(text === valid ? 'Fill one synthetic valid value' : 'Try an empty or invalid value');
  };
  const submit = async (twice = false) => {
    sandbox.submitting = true;
    try {
      await activate(control, variant, recipe, result, budget, twice);
      await page.waitForTimeout(300);
    } finally {
      sandbox.submitting = false;
    }
  };
  const initialWrites = sandbox.intercepted;
  const before = await feedback(page);
  if (variant === 'invalid-retry') {
    const invalid = recipe.input === 'email' ? 'invalid' : '';
    await fill(invalid);
    const constraint = await field.evaluate((el) => !(el as { validity: { valid: boolean } }).validity.valid);
    await submit();
    const rejected = /required|invalid|please enter|missing|\u5FC5\u586B|\u8BF7\u8F93\u5165/iu.test(
      changes(before, await feedback(page)),
    );
    if (!constraint && !rejected) {
      mark(result, 'unverified', 'validation_missing');
      return;
    }
    if (sandbox.intercepted > initialWrites) {
      mark(result, 'failed', 'invalid_accepted');
      return;
    }
    if ((await field.inputValue()) !== invalid) {
      mark(result, 'unverified', 'validation_missing');
      return;
    }
  }
  await fill(valid);
  if (variant === 'offline-retry') {
    sandbox.offline = true;
    await submit();
    sandbox.offline = false;
    const message = changes(before, await feedback(page));
    if (sandbox.intercepted === initialWrites) {
      mark(result, 'unverified', 'no_request');
      return;
    }
    if (SUCCESS.test(message) && !FAILURE.test(message)) {
      mark(result, 'failed', 'premature_success');
      return;
    }
    result.steps.push('Restore the simulated connection and retry');
    if (!(await reachable(control, page))) {
      mark(result, 'failed', 'retry_missing');
      return;
    }
    await fill(valid);
  }
  const start = sandbox.intercepted;
  await submit(variant === 'double');
  const requests = sandbox.intercepted - start;
  if (sandbox.ambiguousRequests) {
    mark(result, 'unverified', 'ambiguous_requests');
    return;
  }
  if (requests > 1) {
    mark(result, 'failed', 'duplicate');
    return;
  }
  if (requests === 0 && variant === 'offline-retry') {
    mark(result, 'failed', 'retry_missing');
    return;
  }
  if (requests === 0) {
    mark(result, 'unverified', 'no_request');
    return;
  }
  if (recipe.expected && !(await textVisible(page, recipe.expected))) {
    mark(result, 'failed', 'missing');
    return;
  }
  mark(
    result,
    'passed',
    variant === 'offline-retry' ? 'retry_ok' : variant === 'invalid-retry' ? 'retained' : 'single',
  );
}

// A deliberately inert fixture for testing a sequence rule. It has two
// fixed event buttons and a numeric output. It cannot fill or submit a form.
async function counter(page: Page, recipe: Recipe, variant: Variation, a: Attempt, budget: Budget) {
  const board = page.locator('[data-wukong-counter]:visible');
  const output = board.locator('output:visible');
  const failure = board.getByRole('button', { name: 'Failure', exact: true });
  const success = board.getByRole('button', { name: 'Success', exact: true });
  if (
    (await page.locator('form,input,textarea,[contenteditable]').count()) ||
    (await board.count()) !== 1 ||
    (await output.count()) !== 1 ||
    !(await reachable(failure, page)) ||
    !(await reachable(success, page)) ||
    (await output.innerText()).trim() !== '0'
  ) {
    mark(a, 'unverified', 'counter_missing');
    return;
  }
  const event = async (positive: boolean, expected: number) => {
    const control = positive ? success : failure;
    await activate(control, variant, recipe, a, budget);
    a.steps.push((positive ? 'Success' : 'Failure') + ' event. Expect count ' + String(expected));
    try {
      await output
        .filter({ hasText: new RegExp('^\\s*' + String(expected) + '\\s*$', 'u') })
        .waitFor({ timeout: 750 });
      return true;
    } catch {
      const value = (await output.innerText()).trim();
      if (!/^\d{1,2}$/u.test(value)) mark(a, 'unverified', 'counter_missing');
      else {
        a.steps.push('Observed count ' + value);
        mark(a, 'failed', positive ? 'not_reset' : 'wrong_count');
      }
      return false;
    }
  };
  const end = variant === 'reset' ? recipe.limit! - 1 : 1;
  for (let i = 1; i <= end; i++) if (!(await event(false, i))) return;
  if (variant === 'reset' && (!(await event(true, 0)) || !(await event(false, 1)))) return;
  mark(a, 'passed', variant === 'reset' ? 'reset' : 'incremented');
}

async function exercise(env: TestPage, task: Task, variant: Variation, a: Attempt, budget: Budget) {
  const { page } = env;
  const recipe = task.recipe!;
  assertAllowed(task, recipe);
  if (recipe.kind === 'counter') return counter(page, recipe, variant, a, budget);
  if (recipe.control) {
    const button = page.getByRole(recipe.control.role, { name: recipe.control.name, exact: true });
    const count = await button.count();
    if (count === 0 && variant !== 'locale') {
      const hidden = page.getByRole(recipe.control.role, {
        name: recipe.control.name,
        exact: true,
        includeHidden: true,
      });
      if ((await hidden.count()) === 1 && !(await hidden.isVisible())) {
        a.steps.push('Find the original control hidden in this viewport');
        mark(a, 'failed', 'unreachable');
        return;
      }
    }
    if (count !== 1) {
      mark(a, 'unverified', 'control_missing');
      return;
    }
    if (!(await reachable(button, page))) {
      mark(a, 'failed', 'unreachable');
      return;
    }
    if (
      recipe.expected &&
      !denyClipboard(variant, recipe) &&
      (await page.getByText(recipe.expected, { exact: true }).filter({ visible: true }).count())
    ) {
      mark(a, 'unverified', 'already_visible');
      return;
    }
    if (recipe.kind === 'copy') return copy(env, button, recipe, variant, a, budget);
    if (recipe.kind === 'form') return form(env, recipe, button, variant, a, budget);
    const before = await feedback(page);
    await activate(button, variant, recipe, a, budget);
    if (!recipe.expected) {
      await page.waitForTimeout(250);
      mark(a, 'unverified', changes(before, await feedback(page)) ? 'changed' : 'unchanged');
      return;
    }
  }
  if (!recipe.expected) {
    mark(a, 'unverified', 'unchanged');
    return;
  }
  budget.use();
  a.steps.push('Look for the required visible text');
  const visible = await textVisible(page, recipe.expected);
  mark(a, visible ? 'passed' : 'failed', visible ? 'visible' : 'missing');
}

async function attempt(
  browser: Browser,
  store: ExplorationStore,
  task: Task,
  run: Run,
  variant: Variation,
  budget: Budget,
): Promise<Attempt> {
  const result = initial();
  const env = await openTestPage(browser, task, variant, budget.signal);
  try {
    await navigate(env, task, budget);
    result.steps.push('Open a fresh isolated test page');
    if (denyClipboard(variant, task.recipe))
      result.steps.push('Use denied clipboard access and a failing fallback');
    if (run.document !== env.sandbox.artifact) mark(result, 'unverified', 'changed_build');
    else await exercise(env, task, variant, result, budget);
    if (task.capture && result.status === 'failed') {
      // Evidence is opt-in and local. The shareable summary omits all attachments.
      const image = await env.page
        .screenshot({
          mask: [env.page.locator('input,textarea,code,pre,[contenteditable],img,video,canvas,svg')],
          animations: 'disabled',
          timeout: 1500,
        })
        .catch(() => undefined);
      if (image) result.screenshot = await store.screenshot(task.id, image);
    }
  } catch (error) {
    budget.signal.throwIfAborted();
    if (error instanceof StopRun || error instanceof ExplorationError) throw error;
    mark(result, 'error', (error as Error).name === 'TimeoutError' ? 'timeout' : 'error');
  } finally {
    result.artifact = env.sandbox.artifact;
    result.blocked = env.sandbox.blocked;
    result.intercepted = env.sandbox.intercepted;
    if (env.sandbox.problem) {
      mark(result, env.sandbox.problem === 'unavailable' ? 'error' : 'unverified', env.sandbox.problem);
    }
    await env.close();
  }
  return result;
}

export async function runCase(
  browser: Browser,
  store: ExplorationStore,
  task: Task,
  run: Run,
  variant: Variation,
  budget: Budget,
  checkpoint: () => Promise<void>,
): Promise<CaseResult> {
  const item: CaseResult = { variant, attempts: [], status: 'unverified' };
  run.results.push(item);
  for (let index = 0; index < 2; index++) {
    const current = await attempt(browser, store, task, run, variant, budget);
    item.attempts.push(current);
    item.status = caseStatus(item.attempts);
    await checkpoint();
    if (current.status !== 'failed') break;
  }
  return item;
}
