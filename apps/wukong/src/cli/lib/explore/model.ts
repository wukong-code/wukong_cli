import { createHash } from 'node:crypto';

import { z } from 'zod';

export class ExplorationError extends Error {}

export function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export const idSchema = z.string().regex(/^q[0-9a-f]{16}$/u);
export const localeSchema = z.string().regex(/^[a-z]{2,3}(?:-[A-Z]{2})?$/u);
export const goalSchema = z
  .string()
  .trim()
  .min(1)
  .max(600)
  .regex(/^[^\p{Cc}]+$/u);
export const targetSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^\p{Cc}]+$/u);
export const plannerSchema = z.enum(['local', 'codex', 'claude', 'gemini']);
export const secondsSchema = z.number().int().min(1).max(180);
export const stepsSchema = z.number().int().min(1).max(250);
export const variantSchema = z.enum([
  'normal',
  'denied',
  'narrow',
  'narrow-denied',
  'invalid-retry',
  'double',
  'offline-retry',
  'locale',
  'proposed',
  'reset',
]);
export type Variation = z.infer<typeof variantSchema>;

// The only new condition a model may supply. Replaying this requires neither
// the original planner nor an interpreter for arbitrary model output.
export const proposedSchema = z
  .object({
    width: z.number().int().min(320).max(1280),
    activation: z.enum(['pointer', 'keyboard']),
    clipboard: z.enum(['allow', 'deny']),
  })
  .strict();

export const controlSchema = z
  .object({
    role: z.enum(['button', 'link']),
    name: targetSchema,
  })
  .strict();
export type Control = z.infer<typeof controlSchema>;

// A portable replay contains data from a closed vocabulary, never script,
// source paths, passwords, request bodies or an executable model response.
export const recipeSchema = z
  .object({
    schema: z.literal(1),
    kind: z.enum(['copy', 'form', 'click', 'read', 'counter']),
    control: controlSchema.optional(),
    expected: targetSchema.optional(),
    input: z.enum(['text', 'email', 'number', 'search']).optional(),
    locale: localeSchema.optional(),
    proposed: proposedSchema.optional(),
    limit: z.number().int().min(2).max(9).optional(),
    variants: z.array(variantSchema).min(2).max(8),
  })
  .strict()
  .superRefine((r, ctx) => {
    const invalid = (reason: string) => {
      ctx.addIssue({ code: 'custom', message: reason });
    };
    if (r.variants[0] !== 'normal' || new Set(r.variants).size !== r.variants.length)
      invalid('Missing control or duplicate variation.');
    if ((r.kind === 'read') !== !r.control || (r.kind === 'form') !== !!r.input)
      invalid('Inconsistent controls.');
    if (r.kind === 'read' && !r.expected) invalid('Reading needs an observable expectation.');
    if (r.variants.includes('locale') && !r.locale) invalid('Missing locale.');
    if ((r.kind === 'counter') !== !!r.limit || (r.kind === 'counter') !== r.variants.includes('reset'))
      invalid('Counter tasks need an explicit threshold and reset comparison.');
    if (r.kind === 'counter' && (r.control?.name !== 'Failure' || r.control.role !== 'button' || r.expected))
      invalid('A local counter uses only fixed events and a numeric output.');
    if (r.variants.includes('proposed') !== !!r.proposed) invalid('Missing proposed condition.');
    if (r.proposed) {
      if (r.proposed.clipboard === 'deny' && r.kind !== 'copy')
        invalid('Only copying uses clipboard permissions.');
      if (r.proposed.activation === 'keyboard' && !r.control)
        invalid('Keyboard activation requires a control.');
      if (r.proposed.activation === 'pointer' && [390, 1280].includes(r.proposed.width))
        invalid('Already covered by a required control.');
    }
    for (const v of r.variants) {
      if ((v === 'denied' || v === 'narrow-denied') && r.kind !== 'copy')
        invalid('Clipboard case requires a copy control.');
      if (['invalid-retry', 'double', 'offline-retry'].includes(v) && r.kind !== 'form')
        invalid('Requires a disposable form.');
    }
  });
export type Recipe = z.infer<typeof recipeSchema>;

export interface StartOptions {
  url: string;
  goal?: string;
  target?: string;
  expected?: string;
  locale?: string;
  fixture?: boolean;
  capture?: boolean;
  planner?: z.infer<typeof plannerSchema>;
  consent?: boolean;
  recipe?: Recipe;
  seconds?: number;
  steps?: number;
}

export const observations = {
  copied: 'The pasted text matches the displayed value in the isolated input.',
  recovered: 'The denied copy did not report success and manual recovery was available.',
  false_success: 'The page reported success after both clipboard paths failed.',
  wrong_text: 'The pasted text differs from the displayed value.',
  no_write: 'The copy action did not supply text to the isolated clipboard.',
  no_recovery: 'The page gave no visible failure feedback or manual copy instructions.',
  not_denied: 'The denied clipboard path was not exercised.',
  no_reference: 'No unambiguous visible value was available for comparison.',
  duplicate: 'Two intercepted submissions were observed for one double click.',
  single: 'One simulated submission was observed.',
  no_request: 'The number of writes could not be observed.',
  retry_ok: 'The simulated first request failed and the retry succeeded.',
  retry_missing: 'No successful retry was observed after the simulated failure.',
  premature_success: 'The page reported success while the simulated request failed.',
  invalid_accepted: 'The form submitted a value that violated its declared constraint.',
  validation_missing: 'There was no observable constraint or validation response.',
  retained: 'The invalid value was rejected and a corrected submission was observed.',
  visible: 'The requested feedback was visible.',
  missing: 'The requested feedback was absent after the action.',
  changed: 'The control changed the page. Confirm the intended result to verify correctness.',
  unchanged: 'No unambiguous change was visible. Supply the required feedback.',
  already_visible: 'The expected text was visible before the action. Its effect could not be verified.',
  ambiguous_requests: 'The page submitted to multiple destinations. Duplicate writes could not be inferred.',
  counter_missing: 'The disposable counter or its initial zero state was unavailable.',
  incremented: 'One failure event advanced the visible counter to one.',
  reset: 'A success reset the visible count and the next event started at one.',
  wrong_count: 'The visible event count did not match the expected sequence.',
  not_reset: 'A success did not reset the visible counter before the next event.',
  control_missing: 'The frozen control was not uniquely identifiable.',
  input_missing: 'The frozen input was unavailable or ambiguous.',
  unreachable: 'The control was not reachable within this viewport.',
  blocked: 'A request or operation was outside the frozen scope.',
  denied_access: 'The test page denied access.',
  unavailable: 'The test build was unavailable.',
  timeout: 'The browser operation timed out.',
  error: 'The browser could not complete this action.',
  cancelled: 'Execution was interrupted.',
  changed_build: 'The serving build changed while collecting evidence.',
} as const;
export type Observation = keyof typeof observations;
export type AttemptStatus = 'passed' | 'failed' | 'unverified' | 'error';
export type CaseStatus = 'passed' | 'reproduced' | 'unstable' | 'unverified' | 'error';

export interface Attempt {
  status: AttemptStatus;
  observation: Observation;
  steps: string[];
  artifact?: string;
  blocked: number;
  intercepted: number;
  screenshot?: string;
}

export interface CaseResult {
  variant: Variation;
  attempts: Attempt[];
  status: CaseStatus;
}

export interface SourceState {
  workspace: string;
  revision?: string;
}

export interface Run {
  id: string;
  started: string;
  source: SourceState;
  browser: string;
  settings: string;
  document?: string;
  results: CaseResult[];
  steps: number;
  status: 'running' | 'complete' | 'stopped' | 'error' | 'clarify';
  reason?: string;
}

export interface Task {
  schema: 1;
  id: string;
  url: string;
  goal: string;
  origin: string;
  actions: string[];
  budget: { seconds: number; steps: number };
  capture: boolean;
  fixture: boolean;
  planner: z.infer<typeof plannerSchema>;
  planning: 'templates' | 'model' | 'model_unavailable' | 'imported' | 'pending';
  manual: boolean;
  target?: string;
  expected?: string;
  locale?: string;
  recipe?: Recipe;
  assertionDigest?: string;
  runs: Run[];
}

export function freezeRecipe(task: Task, recipe: Recipe): void {
  const parsed = recipeSchema.parse(recipe);
  task.recipe = parsed;
  task.assertionDigest = assertionDigest(task);
}

export function assertionDigest(task: Task): string {
  return digest([task.goal, task.url, task.actions, task.recipe, task.fixture, 'browser-assertions/v1']);
}

export function viewport(variant: Variation, recipe?: Recipe) {
  if (variant === 'proposed' && recipe?.proposed) {
    const width = recipe.proposed.width;
    return { width, height: width <= 600 ? 844 : 800 };
  }
  return variant.startsWith('narrow') ? { width: 390, height: 844 } : { width: 1280, height: 800 };
}

export function denyClipboard(variant: Variation, recipe?: Recipe): boolean {
  return variant.endsWith('denied') || (variant === 'proposed' && recipe?.proposed?.clipboard === 'deny');
}

export function useKeyboard(variant: Variation, recipe: Recipe): boolean {
  return variant === 'proposed' && recipe.proposed?.activation === 'keyboard';
}

export function expectation(recipe: Recipe, variant: Variation): string {
  if (recipe.kind === 'counter')
    return variant === 'reset'
      ? 'At one below the limit, reset the count to zero on success. Count the next failure as one.'
      : 'Start at zero and count a single simulated failure.';
  if (denyClipboard(variant, recipe))
    return 'No false success after denied writes and a failed fallback. Offer manual copy.';
  if (recipe.kind === 'copy')
    return (
      'Paste into an isolated field and compare with the displayed text.' +
      (recipe.expected ? ' Require the requested feedback.' : '')
    );
  if (variant === 'invalid-retry') return 'Reject invalid input and allow a corrected submission.';
  if (variant === 'double') return 'At most one simulated submission for a double click.';
  if (variant === 'offline-retry') return 'No false success on a failed request. Allow retry after recovery.';
  if (recipe.kind === 'form') return 'One simulated submission with valid input and the requested feedback.';
  return recipe.expected
    ? 'The specified feedback must be visible.'
    : 'Observe the effect. No required feedback was supplied.';
}

export function localAddress(raw: string): URL {
  let url: URL;
  let path: string;
  try {
    url = new URL(raw);
    path = decodeURIComponent(url.pathname).normalize('NFKC');
  } catch {
    throw new ExplorationError('Supply a local HTTP address.');
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname.length > 512 ||
    /%(?:2f|5c|2e|25|00)/iu.test(url.pathname) ||
    /[\p{Cc}\p{Cf}\\?#@]|\/\/|(?:^|\/)(?:logout|delete|unsubscribe|payment|checkout|admin|api|send|oauth|password|token|reset-password|auth|secrets?)(?:[/.;_-]|$)/iu.test(
      path,
    )
  ) {
    throw new ExplorationError(
      'Only a local test page is allowed. Remove credentials, query parameters, fragments and side-effect routes.',
    );
  }
  return url;
}

export function caseStatus(attempts: Attempt[]): CaseStatus {
  const first = attempts[0];
  if (!first) return 'unverified';
  if (attempts.some((a) => a.status === 'error')) return 'error';
  if (attempts.some((a) => a.status === 'unverified')) return 'unverified';
  if (attempts.some((a) => a.artifact !== first.artifact)) return 'unverified';
  if (attempts.some((a) => a.status !== first.status || a.observation !== first.observation))
    return 'unstable';
  if (first.status === 'failed') return attempts.length > 1 ? 'reproduced' : 'unverified';
  return 'passed';
}
