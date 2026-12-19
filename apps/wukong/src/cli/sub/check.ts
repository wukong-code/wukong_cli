import {
  createWorkspaceSnapshot,
  renderAcceptance,
  sanitizeProofText,
  selectVerificationCommands,
  writeReport,
  type AcceptanceReport,
  runVerification,
  type VerificationOptions,
  type VerificationResult,
} from '@wukong/verification';
import type { Command } from 'commander';

import { ChecklistError, collectConfirmation, readChecklist, type AcceptanceOptions } from '#/cli/lib/acceptance';

interface WritableLike {
  write(chunk: string): boolean;
}

export interface CheckCliOptions extends AcceptanceOptions {
  readonly cwd?: string;
  readonly commands?: readonly string[];
  readonly includeBuild?: boolean;
  readonly report?: string | boolean;
  readonly timeoutSeconds?: number;
  readonly json?: boolean;
  readonly strict?: boolean;
}

export interface CheckDeps {
  readonly cwd: () => string;
  readonly stdout: WritableLike;
  readonly stderr: WritableLike;
  readonly runVerification: (options: VerificationOptions) => Promise<VerificationResult>;
  readonly onResult?: (result: CheckResult) => void;
}

export interface CheckResult {
  readonly acceptance?: AcceptanceReport;
  readonly verdict?: 'NEEDS_WORK' | 'ERROR';
  readonly snapshotId?: string;
  readonly configDigest?: string;
  readonly headSha?: string;
  readonly generatedAt?: string;
  readonly status: 'passed' | 'warning' | 'failed';
  readonly reviewer: 'not_run';
  readonly fullGatePass: false;
  readonly changedFiles: VerificationResult['changedFiles'];
  readonly commandResults: VerificationResult['commandResults'];
  readonly risks: VerificationResult['risks'];
  readonly reportPath?: string;
  readonly nextStep: string;
}

export async function handleCheck(deps: CheckDeps, options: CheckCliOptions): Promise<number> {
  try {
    const cwd = options.cwd ?? deps.cwd();
    const checklist = await readChecklist(cwd, options);
    const selectedCommands = checklist && await selectVerificationCommands({
      cwd, commands: options.commands, includeBuild: options.includeBuild,
    });
    const snapshot = checklist && await createWorkspaceSnapshot({ cwd, commands: selectedCommands });
    const verification = await deps.runVerification({
      cwd,
      selectedCommands,
      snapshot,
      commands: options.commands,
      includeBuild: options.includeBuild,
      strict: options.strict,
      timeoutMs: options.timeoutSeconds === undefined ? undefined : options.timeoutSeconds * 1000,
      writeReport: !checklist && options.report !== undefined && options.report !== false,
      reportPath: typeof options.report === 'string'
        ? options.report
        : options.report === true
          ? 'wukong-check-report.md'
          : undefined,
    });

    await checklist?.assertCurrent();
    if (snapshot && snapshot.id !== (await createWorkspaceSnapshot({ cwd, commands: selectedCommands })).id) {
      throw new ChecklistError('Workspace changed during verification. Run again on a stable snapshot.');
    }
    const acceptance = checklist?.evaluate(verification);
    const hasCommandFailure = verification.commandResults.some((command) => command.status !== 'passed');
    const hasNoChecks = verification.commandResults.length === 0;
    const hasHighRisk = verification.risks.some((risk) => risk.severity === 'high');
    const hasAnyRisk = verification.risks.length > 0;

    const status: CheckResult['status'] =
      acceptance?.executionError
      || acceptance?.rows.some((row) => row.status !== 'passed')
      || hasCommandFailure
      || hasNoChecks
      || hasHighRisk
      || (options.strict === true && hasAnyRisk)
        ? 'failed'
        : hasAnyRisk
          ? 'warning'
          : 'passed';

    const result: CheckResult = {
      status,
      acceptance,
      verdict: acceptance && status === 'failed' ? (acceptance.executionError ? 'ERROR' : 'NEEDS_WORK') : undefined,
      generatedAt: verification.generatedAt,
      snapshotId: snapshot?.id,
      configDigest: snapshot?.configDigest,
      headSha: snapshot?.headSha,
      reviewer: 'not_run',
      fullGatePass: false,
      changedFiles: verification.changedFiles,
      commandResults: acceptance ? verification.commandResults.map((cmd) => ({
        ...cmd, command: sanitizeProofText(cmd.command), stdout: '', stderr: '',
      })) : verification.commandResults,
      risks: acceptance ? verification.risks.map((risk) => ({
        ...risk, message: sanitizeProofText(risk.message), evidence: undefined,
      })) : verification.risks,
      reportPath: verification.reportPath,
      nextStep: status === 'failed'
        ? acceptance
          ? 'Review failed or unverified requirements and rerun the same checklist.'
          : 'Fix the failing checks or risks, then re-run `wukong check`.'
        : acceptance
          ? 'Run Gate with the same checklist for independent review.'
          : 'Run `wukong gate` for independent AI review and delivery verdict.',
    };

    const reportPath = acceptance && options.report
      ? await writeReport(typeof options.report === 'string' ? options.report : 'wukong-check-report.md',
          formatCheck(result), cwd)
      : verification.reportPath;
    const output = { ...result, reportPath };
    deps.onResult?.(output);
    deps.stdout.write(options.json ? JSON.stringify(output, null, 2) + '\n' : formatCheck(output));
    return acceptance?.executionError ? 2 : status === 'failed' ? 1 : 0;
  } catch (error) {
    if (options.json && (options.checklist || error instanceof ChecklistError)) {
      deps.stdout.write(JSON.stringify({ status: 'failed', verdict: 'ERROR', reviewer: 'not_run', fullGatePass: false,
        reason: error instanceof ChecklistError ? error.message : 'Unable to complete checks.' }) + '\n');
      return 2;
    }
    deps.stderr.write(`wukong check failed: ${errorMessage(error)}\n`);
    return 2;
  }
}

export function registerCheckCommand(parent: Command, deps?: Partial<CheckDeps>): void {
  parent
    .command('check')
    .description('Run deterministic project checks and risk scan offline (no AI review).')
    .option('--build', 'Include the package build script when auto-detecting commands.')
    .option('--checklist <path>', 'Require per-item evidence from a reviewed JSON checklist (experimental).')
    .option('--confirm <id>', 'Confirm one manual requirement for this run. Repeat for each item.', collectConfirmation, [])
    .option('--command <command>', 'Run an explicit check command. Can be repeated.', collect, [])
    .option('--report [path]', 'Write a markdown verification report. Defaults to wukong-check-report.md when no path is given.')
    .option('--timeout <seconds>', 'Per-command timeout in seconds.')
    .option('--json', 'Print the structured check result as JSON.')
    .option('--strict', 'Treat any risk as a failed check.')
    .action(async (raw: RawCheckOptions) => {
      const resolved = resolveCheckDeps(deps);
      let timeoutSeconds: number | undefined;
      if (raw.timeout !== undefined) {
        timeoutSeconds = parsePositiveInteger(raw.timeout);
        if (timeoutSeconds === undefined) {
          resolved.stderr.write('error: --timeout must be a positive integer.\n');
          process.exitCode = 1;
          return;
        }
      }

      const code = await handleCheck(resolved, {
        checklist: raw.checklist,
        confirm: raw.confirm,
        commands: raw.command,
        includeBuild: raw.build === true,
        report: raw.report === true ? 'wukong-check-report.md' : raw.report,
        timeoutSeconds,
        json: raw.json === true,
        strict: raw.strict === true,
      });
      if (code !== 0) process.exitCode = code;
    });
}

interface RawCheckOptions extends AcceptanceOptions {
  readonly build?: boolean;
  readonly command?: string[];
  readonly report?: string | boolean;
  readonly timeout?: string;
  readonly json?: boolean;
  readonly strict?: boolean;
}

export function resolveCheckDeps(deps?: Partial<CheckDeps>): CheckDeps {
  return {
    cwd: deps?.cwd ?? (() => process.cwd()),
    stdout: deps?.stdout ?? process.stdout,
    stderr: deps?.stderr ?? process.stderr,
    runVerification: deps?.runVerification ?? runVerification,
    onResult: deps?.onResult,
  };
}

function collect(value: string, previous: string[]): string[] {
  return [...previous, value];
}

function parsePositiveInteger(value: string): number | undefined {
  if (!/^[1-9]\d*$/u.test(value.trim())) {
    return undefined;
  }
  const parsed = Number.parseInt(value.trim(), 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function formatCheck(result: CheckResult): string {
  const lines = [
    'Wukong check',
    '',
    `Status: ${result.status}`,
    `Reviewer: ${result.reviewer}`,
    `Changed files: ${String(result.changedFiles.length)}`,
    'Commands:',
    ...formatCommands(result),
    'Risks:',
    ...formatRisks(result.risks),
  ];

  if (result.acceptance) {
    if (result.verdict) lines.push('Verdict: ' + result.verdict);
    lines.push('Run: ' + result.generatedAt, 'Snapshot: ' + result.snapshotId, 'Configuration: ' + result.configDigest,
      renderAcceptance(result.acceptance));
  }
  if (result.reportPath !== undefined) {
    lines.push(`Report: ${result.reportPath}`);
  }
  if (result.status !== 'failed') {
    lines.push('Note: Deterministic checks only — not a full Gate PASS. ' + result.nextStep);
  } else {
    lines.push(`Next: ${result.nextStep}`);
  }
  lines.push('');
  return result.acceptance ? sanitizeProofText(lines.join('\n')) : lines.join('\n');
}

function formatCommands(result: CheckResult): string[] {
  if (result.commandResults.length === 0) return ['  none'];
  return result.commandResults.map((cmd, index) => result.acceptance
    ? `#${String(index + 1)} ${cmd.status} · ${cmd.command} · ${String(cmd.durationMs)}ms`
    : `  ${cmd.status.padEnd(11)} ${cmd.command}`);
}

function formatRisks(risks: CheckResult['risks']): string[] {
  if (risks.length === 0) return ['  none'];
  return risks.map((risk) => {
    const location = risk.file === undefined
      ? ''
      : ` (${risk.file}${risk.line === undefined ? '' : `:${String(risk.line)}`})`;
    return `  ${risk.severity.padEnd(7)} ${risk.message}${location}`;
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
