import { stripVTControlCharacters } from 'node:util';

import { hasPipeline, runShellCommand, supportsPipefail, type CapturedProcess } from './process';
import type { VerificationCommand, VerificationCommandResult } from './types';

const DEFAULT_TIMEOUT_MS = 180_000;

export async function runVerificationCommands(
  commands: readonly VerificationCommand[],
  options: { readonly cwd: string; readonly timeoutMs?: number; readonly signal?: AbortSignal },
): Promise<VerificationCommandResult[]> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const results: VerificationCommandResult[] = [];
  for (const command of commands) {
    options.signal?.throwIfAborted();
    const started = Date.now();
    const result = await runShellCommand(command.command, {
      cwd: options.cwd,
      timeoutMs,
      signal: options.signal,
    });
    const durationMs = Date.now() - started;
    const gaps = commandEvidenceGaps(command, result);
    results.push({
      command: command.command,
      status: commandStatus(result),
      exitCode: result.exitCode,
      durationMs,
      stdout: result.stdout,
      stderr: result.stderr,
      evidenceGaps: gaps.length > 0 ? gaps : undefined,
    });
  }
  return results;
}

function commandEvidenceGaps(command: VerificationCommand, result: CapturedProcess): string[] {
  const output = stripVTControlCharacters(result.stdout + '\n' + result.stderr);
  const gaps: string[] = [];
  if (output.includes('[output truncated;')) gaps.push('truncated');
  if (/(?:^|\n)\s*(?:[#ℹ]\s*)?(?:tests?[: ]+\s*0\s*(?:total\b|$)|no test(?:s| files)? (?:found|ran|collected)|ran 0 tests?\b|collected 0 items\b|1\.\.0\b)/imu.test(output)) {
    gaps.push('no_tests');
  }
  if (/(?:^|\n)\s*(?:[#ℹ]\s*)?(?:skipped|todo)[: ]+\s*[1-9]\d*\b|(?:^|\s)[1-9]\d*\s+(?:skipped|pending|todo)\b|^WUKONG_EVIDENCE \S+ SKIP$/imu.test(output)) {
    gaps.push('skipped');
    if (/^\s*(?:[#ℹ]\s*)?pass(?:ed)?[: ]+\s*0\s*$/imu.test(output)
      || /^\s*tests?[: ]+\s*([1-9]\d*)\s+(?:skipped|pending|todo)\s*(?:\(\1\)|,\s*\1\s+total|$)/imu.test(output)) {
      gaps.push('all_skipped');
    }
  }
  if (result.exitCode === 0 && /(?:^|\n)\s*(?:[#ℹ]\s*)?(?:fail(?:ed|ures?)?)[: ]+\s*[1-9]\d*\b|(?:^|\s)[1-9]\d*\s+failed\b|^not ok \d+\b/imu.test(output)) {
    gaps.push('masked_failure');
  }
  if ((!supportsPipefail() && hasPipeline(command.command))
    || (command.definition && command.definition !== command.command && hasPipeline(command.definition))) {
    gaps.push('unverified_pipeline');
  }
  return gaps;
}

function commandStatus(result: {
  readonly timedOut: boolean;
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
}): VerificationCommandResult['status'] {
  if (result.timedOut) return 'timed_out';
  if (result.exitCode === 0) return 'passed';
  const output = `${result.stderr}\n${result.stdout}`;
  if (
    result.exitCode === 127 ||
    /(?:command not found|not recognized as an internal or external command|no module named)\b/iu.test(
      output,
    )
  ) {
    return 'unavailable';
  }
  return 'failed';
}
