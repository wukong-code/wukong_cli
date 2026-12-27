import {
  denyClipboard,
  digest,
  expectation,
  observations,
  useKeyboard,
  viewport,
  type CaseResult,
  type Run,
  type Task,
} from './model';

export type Comparison =
  | 'observed'
  | 'reproduced'
  | 'verified_fix'
  | 'unchanged_failure'
  | 'both_passed'
  | 'regression'
  | 'different_failure'
  | 'unverified'
  | 'incomparable'
  | 'unstable'
  | 'execution_error'
  | 'baseline_unavailable'
  | 'stale';

export function compare(item: CaseResult, run: Run, baseline?: Run): Comparison {
  if (item.status === 'error') return 'execution_error';
  if (item.status === 'unstable') return 'unstable';
  if (item.status === 'unverified' || !item.attempts[0]?.artifact) return 'unverified';
  if (!baseline) return item.status === 'reproduced' ? 'reproduced' : 'observed';
  const original = baseline.results.find((r) => r.variant === item.variant);
  const current = item.attempts[0];
  const prior = original?.attempts[0];
  if (
    baseline.status !== 'complete' ||
    !original ||
    !prior?.artifact ||
    !['passed', 'reproduced'].includes(original.status)
  )
    return 'baseline_unavailable';
  if (baseline.settings !== run.settings) return 'incomparable';
  if (original.status === 'passed' && item.status === 'passed') return 'both_passed';
  if (original.status === 'reproduced' && item.status === 'reproduced') {
    return current.observation === prior.observation ? 'unchanged_failure' : 'different_failure';
  }
  // Identical artifacts with contradictory results indicate nondeterminism.
  if (prior.artifact === current.artifact) return 'unstable';
  if (item.status === 'reproduced') return 'regression';
  if (
    item.variant !== 'normal' &&
    (baseline.results[0]?.status !== 'passed' || run.results[0]?.status !== 'passed')
  )
    return 'incomparable';
  return run.status === 'complete' ? 'verified_fix' : 'unverified';
}

export function buildId(run: Run): string | undefined {
  const observed = run.results.flatMap((row) => row.attempts.map((a) => a.artifact).filter(Boolean));
  return observed.length > 0
    ? digest([...new Set(observed)].toSorted((a, b) => a!.localeCompare(b!)))
    : undefined;
}

function plannerNote(task: Task) {
  switch (task.planning) {
    case 'pending':
      return 'No case was frozen.';
    case 'imported':
      return 'Imported executable case. No new scenarios generated.';
    case 'model':
      return 'Independent CLI planner with pre-approved operations and deterministic controls.';
    case 'model_unavailable':
      return 'Planner unavailable. No model scenarios generated. Using deterministic templates.';
    case 'templates':
      return 'Local templates selected from the goal and page. No model scenarios generated.';
  }
}

function version(run?: Run) {
  if (!run) return undefined;
  return {
    run: run.id,
    started: run.started,
    build: buildId(run),
    workspace: run.source.workspace,
    sourceRevision: run.source.revision,
    browser: run.browser,
    settings: run.settings,
  };
}

export function report(task: Task, stale = false, historical = false) {
  const run = task.runs.at(-1)!;
  stale ||= run.reason === 'changed_build' || run.reason === 'workspace_changed';
  const baseline = task.runs.length > 1 ? task.runs[0] : undefined;
  const previous = task.runs.length > 2 ? task.runs.at(-2) : undefined;
  const cases = (task.recipe?.variants ?? []).map((variant) => {
    const item = run.results.find((r) => r.variant === variant);
    const observation = item?.attempts.at(-1);
    const original = baseline?.results.find((r) => r.variant === variant);
    const failure = item?.attempts.find((a) => a.status === 'failed');
    const comparison = stale ? 'stale' : item ? compare(item, run, baseline) : 'unverified';
    return {
      variant,
      viewport: viewport(variant, task.recipe),
      source: task.planning === 'imported' ? 'imported' : variant === 'proposed' ? task.planner : 'template',
      executor: observation ? 'playwright' : 'not_run',
      activation: !task.recipe?.control ? 'none' : useKeyboard(variant, task.recipe) ? 'keyboard' : 'pointer',
      clipboard:
        task.recipe?.kind !== 'copy' ? undefined : denyClipboard(variant, task.recipe) ? 'denied' : 'allowed',
      firstFailure: failure ? { after: failure.steps.at(-1), observation: failure.observation } : undefined,
      locale: variant === 'locale' ? task.recipe?.locale : 'en-US',
      status: item?.status ?? 'not_run',
      comparison,
      sincePrevious: previous && item && !stale ? compare(item, run, previous) : undefined,
      expected: expectation(task.recipe!, variant),
      actual: observation ? observations[observation.observation] : 'Not executed.',
      original: original?.attempts[0] ? observations[original.attempts[0].observation] : undefined,
      steps: observation?.steps ?? [],
      attempts: (item?.attempts ?? []).map((a) => ({
        status: a.status,
        observation: a.observation,
        artifact: a.artifact,
        blocked: a.blocked,
        simulatedRequests: a.intercepted,
      })),
    };
  });
  const gaps = new Set([
    'Physical devices, production services, analytics and independent model review were not verified.',
    'Source revisions describe the working tree, not the provenance of served assets.',
  ]);
  if (task.recipe?.kind === 'form') gaps.add('POST requests were simulated. No server writes were verified.');
  if (task.recipe?.kind === 'counter')
    gaps.add('Only a disposable local event simulation was tested. No accounts or backend were involved.');
  if (task.recipe?.kind === 'copy')
    gaps.add('The clipboard is isolated and simulated. System clipboard access was not tested.');
  if (task.manual) gaps.add('A target, expected result or case was supplied by a person or coding client.');
  if (historical) gaps.add('Saved observations only. Replay to check the currently served build.');
  if (stale) gaps.add('Inputs changed since execution. Do not reuse this report for the current workspace.');
  for (const row of cases) {
    if (row.attempts.some((a) => a.blocked > 0))
      gaps.add('Requests outside the authorized scope were blocked.');
    if (['unverified', 'unstable', 'not_run', 'error'].includes(row.status))
      gaps.add(row.variant + ' lacks repeatable evidence.');
  }
  const exitCode =
    run.status === 'error' || cases.some((c) => c.status === 'error')
      ? 2
      : stale ||
        run.status !== 'complete' ||
        cases.length === 0 ||
        cases.some(
          (c) =>
            c.status !== 'passed' ||
            ['unstable', 'incomparable', 'baseline_unavailable'].includes(c.comparison),
        )
      ? 1
      : 0;
  return {
    taskId: task.id,
    status: run.status,
    reason: run.reason,
    stale,
    historical,
    exitCode,
    kind: task.recipe?.kind,
    assertionDigest: task.assertionDigest,
    baseline: version(baseline),
    previous: version(previous),
    current: version(run)!,
    runs: task.runs.length,
    budget: task.budget,
    manualInput: task.manual,
    initialState: 'Fresh browser context, empty storage, no signed-in user, UTC.',
    steps: run.steps,
    planner: task.planner,
    planning: task.planning,
    planningNote: plannerNote(task),
    reviewer: 'not_run' as const,
    fullGatePass: false as const,
    cases,
    uncovered: [...gaps],
  };
}

export type ExplorationReport = ReturnType<typeof report>;

export function markdown(r: ExplorationReport): string {
  const lines = [
    '## Wukong browser observations · ' + r.taskId,
    '',
    'Run ' + r.current.run + ' · ' + r.status + (r.stale ? ' · STALE' : '') + ' · ' + r.current.started,
    'Browser ' +
      r.current.browser +
      ' · ' +
      r.steps +
      '/' +
      r.budget.steps +
      ' steps · ' +
      r.budget.seconds +
      's limit',
    'Build ' + (r.current.build ?? 'unknown') + ' · source ' + (r.current.sourceRevision ?? 'unconfirmed'),
    'Assertions ' + (r.assertionDigest ?? 'not frozen'),
    r.initialState,
    r.planningNote,
    'Independent reviewer: not_run · No Gate verdict.',
  ];
  if (r.baseline)
    lines.push(
      'Baseline build ' +
        (r.baseline.build ?? 'unknown') +
        ' · source ' +
        (r.baseline.sourceRevision ?? 'unconfirmed'),
    );
  if (r.reason) lines.push('Stopped: ' + r.reason);
  for (const c of r.cases) {
    lines.push(
      '',
      '### ' + c.variant + ' · ' + c.status + ' · ' + c.comparison,
      c.viewport.width +
        ' × ' +
        c.viewport.height +
        ' · ' +
        c.locale +
        ' · ' +
        c.activation +
        (c.clipboard ? ' · clipboard ' + c.clipboard : '') +
        ' · attempts ' +
        c.attempts.length,
      'Source ' + c.source + ' · executor ' + c.executor,
      '- Expected: ' + c.expected,
      '- Observed: ' + c.actual,
    );
    if (c.original) lines.push('- Baseline: ' + c.original);
    if (c.firstFailure?.after)
      lines.push('- First failure after ' + c.firstFailure.after + ' (' + c.firstFailure.observation + ')');
    if (c.sincePrevious) lines.push('- Since previous run: ' + c.sincePrevious);
    if (c.steps.length > 0) lines.push('- Steps: ' + c.steps.join(' → '));
  }
  lines.push('', '### Limits', ...r.uncovered.map((s) => '- ' + s));
  if (r.assertionDigest) lines.push('', 'Repeat locally with `wukong explore --replay ' + r.taskId + '`.');
  return lines.join('\n') + '\n';
}
