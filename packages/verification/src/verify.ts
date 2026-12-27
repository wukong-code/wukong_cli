import { resolve } from 'node:path';

import { inspectGit } from './git';
import { renderVerificationReport, writeReport } from './report';
import { runVerificationCommands } from './runner';
import { scanRisks } from './risks';
import { selectVerificationCommands } from './scripts';
import type {
  VerificationCommandResult,
  VerificationOptions,
  VerificationResult,
  VerificationRisk,
  VerificationStatus,
} from './types';

export async function runVerification(options: VerificationOptions = {}): Promise<VerificationResult> {
  const cwd = resolve(options.cwd ?? process.cwd());
  const selected = options.selectedCommands ?? await selectVerificationCommands({
    cwd,
    commands: options.commands,
    includeBuild: options.includeBuild,
  });
  const git = options.snapshot?.git ?? await inspectGit(cwd);
  const commandResults = await runVerificationCommands(selected, {
    cwd,
    timeoutMs: options.timeoutMs,
    signal: options.signal,
  });
  const selectedCommands = selected.map((command) => command.command);
  const risks = scanRisks({
    git,
    selectedCommands,
    includeCommandRisks: true,
  });
  for (const [index, command] of commandResults.entries()) {
    for (const gap of command.evidenceGaps ?? []) {
      risks.push({
        id: 'commands.' + gap,
        severity: gap === 'skipped' ? 'medium' : 'high',
        message: 'Check #' + String(index + 1) + ' has incomplete evidence (' + gap.replaceAll('_', ' ') + ').',
      });
    }
  }
  const base = {
    status: verificationStatusFrom(risks, commandResults, options.strict === true),
    cwd,
    generatedAt: new Date().toISOString(),
    changedFiles: git.changedFiles,
    gitStatus: git.statusText,
    diffStat: git.diffStat,
    selectedCommands,
    commandResults,
    risks,
  } satisfies Omit<VerificationResult, 'report' | 'reportPath'>;

  if (options.writeReport === false) return base;

  const report = renderVerificationReport(base);
  const reportPath = await writeReport(options.reportPath ?? 'wukong-verification-report.md', report, cwd);
  return { ...base, reportPath, report };
}

/**
 * Verify answers whether project checks ran successfully. Diff risks remain
 * visible as warnings, while Scan owns risk-based blocking. Missing commands
 * still fail Verify because no project check was actually executed.
 */
function verificationStatusFrom(
  risks: readonly VerificationRisk[],
  commandResults: readonly VerificationCommandResult[],
  strict: boolean,
): VerificationStatus {
  if (commandResults.some((result) => result.status !== 'passed')) return 'failed';
  if (risks.some((risk) => risk.id.startsWith('commands.') && risk.severity === 'high')) return 'failed';
  if (risks.some((risk) => risk.id === 'commands.none_detected')) return 'failed';
  if (strict && risks.length > 0) return 'failed';
  if (risks.length > 0) return 'warning';
  return 'passed';
}
