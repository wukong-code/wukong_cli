import { readFile, realpath } from 'node:fs/promises';
import { relative, resolve } from 'node:path';

import {
  canonicalDigest,
  sanitizeProofText,
  type AcceptanceReport,
  type VerificationResult,
} from '@wukong/verification';
import { createWukongHarness } from '@wukong/wukong-sdk';
import { z } from 'zod';

import { createWukongCodeHostIdentity } from '#/cli/version';

const id = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,39}$/u);
const label = z.string().trim().min(1).max(180).regex(/^[^\r\n]+$/u);
const item = z.object({ id, requirement: label });
const checklist = z.object({
  version: z.literal(1),
  task: label,
  required: z.array(z.union([
    item.extend({ command: z.string().trim().min(1) }).strict(),
    item.extend({ manual: z.literal(true) }).strict(),
  ])).min(1).max(100),
}).strict();

export interface AcceptanceOptions {
  readonly checklist?: string;
  readonly confirm?: readonly string[];
}

export class ChecklistError extends Error {}

export function collectConfirmation(value: string, previous: string[]): string[] {
  return [...previous, value];
}

export async function readChecklist(cwd: string, options: AcceptanceOptions, homeDir?: string) {
  const confirmations = options.confirm ?? [];
  if (options.checklist === undefined) {
    if (confirmations.length > 0) throw new ChecklistError('--confirm requires --checklist.');
    return undefined;
  }
  const harness = createWukongHarness({ homeDir, identity: createWukongCodeHostIdentity() });
  try {
    const features = await harness.getExperimentalFeatures();
    if (!features.some((flag) => flag.id === 'acceptance' && flag.enabled)) {
      throw new ChecklistError('Enable WUKONG_CODE_EXPERIMENTAL_ACCEPTANCE=1 for --checklist.');
    }
  } finally {
    await harness.close();
  }
  const path = relative(cwd, resolve(cwd, options.checklist)).replaceAll('\\', '/');
  if (!/^[a-zA-Z0-9_./-]+\.json$/u.test(path) || path.startsWith('../')) {
    throw new ChecklistError('Use a workspace-relative checklist JSON path.');
  }
  const text = await readWorkspaceFile(cwd, path);
  if (!text || text.length > 128_000) throw new ChecklistError('Missing or oversized checklist.');
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new ChecklistError('Invalid checklist JSON.'); }
  const parsed = checklist.safeParse(data);
  if (!parsed.success) throw new ChecklistError('Expected a v1 checklist with a task and required items.');
  const { required, task } = parsed.data;
  if (new Set(required.map((row) => row.id)).size !== required.length) {
    throw new ChecklistError('Duplicate requirement ID.');
  }
  if (confirmations.some((key) => !required.some((row) => row.id === key && 'manual' in row))) {
    throw new ChecklistError('Only manual requirements can be confirmed.');
  }
  const digest = canonicalDigest('checklist/v1', text);
  return {
    path, digest, task,
    async assertCurrent() {
      if (!await checklistMatches(cwd, path, digest)) throw new ChecklistError('Checklist changed during verification.');
    },
    evaluate(result: VerificationResult): AcceptanceReport {
      const rows = required.map((row): AcceptanceReport['rows'][number] => {
        const base = { id: row.id, requirement: sanitizeProofText(row.requirement) };
        if ('manual' in row) {
          return confirmations.includes(row.id)
            ? { ...base, status: 'passed', evidence: 'Human confirmation for this run' }
            : { ...base, status: 'unverified', evidence: 'Awaiting human confirmation' };
        }
        const matches = result.commandResults.flatMap((cmd, index) =>
          cmd.command === row.command ? [{ cmd, index }] : []);
        if (matches.length !== 1) {
          return { ...base, status: 'unverified', evidence: 'Expected one matching check' };
        }
        const { cmd, index } = matches[0]!;
        const ref = 'Check #' + String(index + 1) + ' · ' + row.id;
        const markers = cmd.stdout.split(/\r?\n/u).filter((line) => line.startsWith('WUKONG_EVIDENCE ' + row.id + ' '));
        const marker = markers.length === 1 ? markers[0]?.split(' ').slice(2).join(' ') : undefined;
        if (cmd.status === 'unavailable' || cmd.status === 'timed_out' || cmd.exitCode === null || cmd.exitCode === 2) {
          return { ...base, status: 'unverified', evidence: ref + ' unavailable' };
        }
        if (marker === 'FAIL') return { ...base, status: 'failed', evidence: ref + ' failed' };
        // A multi-item runner can exit 1 for a different failing assertion.
        const knownFailure = cmd.exitCode === 1 && required.some((other) =>
          'command' in other && other.command === row.command && other.id !== row.id &&
          cmd.stdout.split(/\r?\n/u).includes('WUKONG_EVIDENCE ' + other.id + ' FAIL'));
        if (marker === 'PASS' && (cmd.status === 'passed' || knownFailure)
          && !cmd.evidenceGaps?.some((gap) => gap !== 'skipped')
          && !cmd.stdout.includes('[output truncated;') && !cmd.stderr.includes('[output truncated;')) {
          return { ...base, status: 'passed', evidence: ref + ' passed' };
        }
        return { ...base, status: 'unverified', evidence: ref + (marker === 'SKIP' ? ' skipped' : ' missing or ambiguous result') };
      });
      const executionError = result.commandResults.some((cmd) =>
        cmd.status === 'unavailable' || cmd.status === 'timed_out' || cmd.exitCode === null || cmd.exitCode === 2);
      const changed = result.changedFiles.map((file) => file.path);
      return {
        task: sanitizeProofText(task), path, digest, rows, executionError,
        testsChanged: changed.some((name) => /(^|[./_-])(__tests__|tests?|spec|e2e)([./_-]|$)/iu.test(name)),
        rulesChanged: changed.some((name) => name === path || /^\.wukong\/(checks.json|review-policy.md)$/u.test(name)),
      };
    },
  };
}

export async function checklistMatches(cwd: string, path: string, digest: string): Promise<boolean> {
  if (path.startsWith('../') || relative(cwd, resolve(cwd, path)).replaceAll('\\', '/') !== path) return false;
  const text = await readWorkspaceFile(cwd, path);
  return text !== undefined && canonicalDigest('checklist/v1', text) === digest;
}

async function readWorkspaceFile(cwd: string, path: string): Promise<string | undefined> {
  const root = await realpath(cwd);
  const file = await realpath(resolve(cwd, path)).catch(() => undefined);
  if (!file || file !== resolve(root, path)) return undefined;
  return readFile(file, 'utf8').catch(() => undefined);
}
