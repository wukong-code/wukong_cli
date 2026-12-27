import { constants } from 'node:fs';
import { copyFile, lstat, realpath } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';

import type { Command } from 'commander';

import { explorationEnabled, explore, type Request } from '#/cli/lib/explore/engine';
import { exportCase } from '#/cli/lib/explore/export';
import { ExplorationError, plannerSchema, recipeSchema, type StartOptions } from '#/cli/lib/explore/model';
import { markdown } from '#/cli/lib/explore/report';
import { ExplorationStore } from '#/cli/lib/explore/store';

interface Options extends Omit<StartOptions, 'url' | 'planner' | 'recipe'> {
  planner?: string;
  consentModel?: boolean;
  caseJson?: string;
  report?: string;
  replay?: string;
  resume?: string;
  list?: boolean;
  delete?: string;
  yes?: boolean;
  evidence?: string;
  attachment?: string;
  out?: string;
  export?: string;
  framework?: string;
  approve?: string;
  json?: boolean;
  cwd?: string;
}

async function localEvidence(store: ExplorationStore, id: string, options: Options) {
  const task = await store.read(id);
  const files = task.runs.flatMap((run) =>
    run.results.flatMap((row) =>
      row.attempts.flatMap((attempt) =>
        attempt.screenshot ? [{ run: run.id, variant: row.variant, name: attempt.screenshot }] : [],
      ),
    ),
  );
  if (!options.attachment && !options.out) {
    return { directory: store.path(id), goal: task.goal, recipe: task.recipe, screenshots: files };
  }
  const name = options.attachment;
  const out = options.out;
  if (
    !name ||
    !out ||
    !/^q[a-f0-9]{16}\.png$/u.test(name) ||
    !files.some((item) => item.name === name) ||
    basename(out) !== out ||
    !/^[\w.-]+\.png$/iu.test(out)
  ) {
    throw new ExplorationError(
      'Select a recorded --attachment and a new --out filename.png in the workspace.',
    );
  }
  const source = join(store.path(id), name);
  if (!(await lstat(source)).isFile() || (await realpath(source)) !== source)
    throw new ExplorationError('Invalid attachment.');
  await copyFile(source, join(store.cwd, out), constants.COPYFILE_EXCL);
  return { exported: out, private: true };
}

function requestFor(url: string | undefined, options: Options): Request {
  if (options.report) return { action: 'report', id: options.report };
  if (options.resume) return { action: 'resume', id: options.resume };
  if (options.replay) return { action: 'replay', id: options.replay };
  if (!url) throw new ExplorationError('Supply a local test address or an existing task ID.');
  const recipe = options.caseJson ? recipeSchema.parse(JSON.parse(options.caseJson)) : undefined;
  if (recipe && (options.goal || options.planner || options.target || options.expected || options.locale)) {
    throw new ExplorationError('Do not override a frozen case. Start a new task to change the requirements.');
  }
  return {
    action: 'start',
    options: {
      url,
      goal: options.goal,
      target: options.target,
      expected: options.expected,
      locale: options.locale,
      planner: plannerSchema.optional().parse(options.planner),
      consent: options.consentModel,
      capture: options.capture,
      fixture: options.fixture,
      seconds: options.seconds,
      steps: options.steps,
      recipe,
    },
  };
}

async function handle(url: string | undefined, options: Options, signal: AbortSignal) {
  if (!(await explorationEnabled())) {
    throw new ExplorationError(
      'Browser exploration is experimental. Set WUKONG_CODE_EXPERIMENTAL_EXPLORE=1 to enable it.',
    );
  }
  const cwd = resolve(options.cwd ?? process.cwd());
  const modes = [
    url,
    options.report,
    options.replay,
    options.resume,
    options.list,
    options.delete,
    options.export,
    options.evidence,
  ].filter(Boolean);
  if (modes.length !== 1)
    throw new ExplorationError(
      'Choose one of URL, --report, --replay, --resume, --list, --delete, --export or --evidence.',
    );
  if (
    !url &&
    [
      options.goal,
      options.target,
      options.expected,
      options.planner,
      options.locale,
      options.fixture,
      options.capture,
      options.caseJson,
      options.steps,
      options.seconds,
      options.consentModel,
    ].some((v) => v !== undefined)
  ) {
    throw new ExplorationError(
      'The existing task is frozen. Supply new conditions only when starting a new baseline.',
    );
  }
  if (
    ((options.approve || options.framework) && !options.export) ||
    (options.yes && !options.delete) ||
    ((options.out || options.attachment) && !options.evidence)
  ) {
    throw new ExplorationError('Use approval and export options only with their matching operation.');
  }
  const print = (value: unknown) =>
    process.stdout.write(JSON.stringify(value, null, options.json ? 0 : 2) + '\n');
  if (options.list || options.delete || options.export || options.evidence) {
    const store = await ExplorationStore.forWorkspace(cwd);
    if (options.list) print({ tasks: await store.list() });
    if (options.delete) {
      if (!options.yes)
        throw new ExplorationError(
          'This removes all local runs and attachments for this task. Confirm with --yes.',
        );
      await store.remove(options.delete);
      print({ removed: options.delete });
    }
    if (options.evidence) print(await localEvidence(store, options.evidence, options));
    if (options.export) {
      const proposal = await exportCase(store, options.export, options.framework, options.approve);
      if (options.json) print(proposal);
      else if (proposal.written) process.stdout.write('Created ' + proposal.path + '\n');
      else
        process.stdout.write(
          'Proposed new file ' +
            proposal.path +
            '\n\n' +
            proposal.source +
            '\nReview the entire test. To create it, repeat this command with --approve ' +
            proposal.approve +
            '\n',
        );
    }
    return 0;
  }
  const result = await explore(requestFor(url, options), { cwd, signal });
  if (options.json) print(result);
  else process.stdout.write(markdown(result));
  return result.exitCode;
}

export function registerExploreCommand(program: Command) {
  program
    .command('explore [url]')
    .description('Explore a disposable local web page and replay a frozen case (experimental).')
    .option('--goal <requirement>', 'Original user goal. An address alone suggests a goal without clicking.')
    .option('--target <label>', 'Disambiguate a safe button by its exact accessible name.')
    .option('--expect <text>', 'Require visible feedback after the action.')
    .option('--locale <locale>', 'Try an additional browser locale such as fr-FR.')
    .option(
      '--fixture',
      'Allow synthetic input and simulated POSTs on a disposable form or local counter events.',
    )
    .option('--capture', 'Save masked failure screenshots locally. Treat them as private.')
    .option('--planner <source>', 'local (offline templates), codex, claude or gemini.')
    .option(
      '--consent-model',
      'Allow sending the goal and control types to the chosen CLI provider. Charges may apply.',
    )
    .option('--steps <count>', 'Maximum operations per invocation (1–250, default 80).', Number)
    .option('--seconds <seconds>', 'Time limit per invocation (1–180, default 60).', Number)
    .option('--report <id>', 'Read the sanitized report for a task.')
    .option('--replay <id>', 'Repeat the frozen case against the currently served build.')
    .option('--resume <id>', 'Continue an interrupted task on unchanged inputs.')
    .option('--list', 'List local task IDs for this workspace.')
    .option('--evidence <id>', 'Inspect private goal, recipe and screenshot names locally.')
    .option('--attachment <name>', 'Select one private screenshot for local copy.')
    .option('--out <filename>', 'Create a new local PNG for the selected attachment.')
    .option('--delete <id>', 'Remove one task and all its local evidence.')
    .option('--yes', 'Confirm deletion.')
    .option('--export <id>', 'Preview a regression test in an existing framework.')
    .option('--framework <type>', 'Select playwright, vitest or node for export.')
    .option('--approve <digest>', 'Approve the exact preview. Never overwrite an existing file.')
    .option('--case-json <recipe>', 'Run a reviewed, exported browser recipe.')
    .option('--json', 'Print machine-readable results.')
    .option('--cwd <dir>', 'Use this workspace for local evidence and test discovery.')
    .action(async (url: string | undefined, raw: Options & { expect?: string }) => {
      const controller = new AbortController();
      const stop = () => {
        controller.abort();
      };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
      try {
        const code = await handle(url, { ...raw, expected: raw.expect }, controller.signal);
        if (code) process.exitCode = code;
      } catch (error) {
        const message =
          error instanceof ExplorationError
            ? error.message
            : 'Invalid inputs, unavailable workspace or unsafe storage. Check explore --help.';
        if (raw.json)
          process.stdout.write(
            JSON.stringify({ status: 'error', message, reviewer: 'not_run', fullGatePass: false }) + '\n',
          );
        else process.stderr.write(message + '\n');
        process.exitCode = 2;
      } finally {
        process.off('SIGINT', stop);
        process.off('SIGTERM', stop);
      }
    });
}
