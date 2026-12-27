import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

import type { ChangedFile, GitInspection } from './types';

const exec = promisify(execFile);
const objectId = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/iu;

export class PrRangeError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

async function git(cwd: string, ...args: string[]): Promise<string> {
  try {
    const { stdout } = await exec('git', ['--no-replace-objects', ...args], {
      cwd, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 30_000,
    });
    return stdout;
  } catch {
    throw new PrRangeError('range_unavailable', 'Cannot read the full PR range. Fetch both commits and their history.');
  }
}

export async function assertPrCheckout(cwd: string, head: string): Promise<void> {
  const [current, status] = await Promise.all([
    git(cwd, 'rev-parse', '--verify', 'HEAD'),
    git(cwd, 'status', '--porcelain=v1', '-z', '--untracked-files=normal', '--ignore-submodules=none'),
  ]);
  if (current.trim() !== head || status !== '') {
    throw new PrRangeError('checkout_mismatch', 'CI requires a clean checkout of the exact PR head SHA.');
  }
}

export async function inspectPrRange(cwd: string, base?: string, head?: string): Promise<GitInspection> {
  if (!base || !head || !objectId.test(base) || !objectId.test(head) || base.length !== head.length) {
    throw new PrRangeError('invalid_range', 'Provide full commit SHAs with --ci --base <sha> --head <sha>.');
  }
  const baseSha = base.toLowerCase();
  const headSha = head.toLowerCase();
  const [root, baseType, ancestors, shallow] = await Promise.all([
    git(cwd, 'rev-parse', '--show-toplevel'),
    git(cwd, 'cat-file', '-t', baseSha),
    git(cwd, 'merge-base', '--all', baseSha, headSha),
    git(cwd, 'rev-parse', '--is-shallow-repository'),
    assertPrCheckout(cwd, headSha),
  ]);
  if (shallow.trim() !== 'false') {
    throw new PrRangeError('range_unavailable', 'Fetch full history before computing the PR merge base.');
  }
  const mergeBaseSha = ancestors.trim();
  if (baseType.trim() !== 'commit' || !objectId.test(mergeBaseSha)) {
    throw new PrRangeError('ambiguous_range', 'Expected two commits with a single merge base.');
  }

  // Keep both paths of a rename visible to the risk scanner. Never use local diff drivers.
  const diff = (...options: string[]) => git(cwd, 'diff', '--no-ext-diff', '--no-textconv',
    '--no-renames', '--ignore-submodules=none', ...options, mergeBaseSha, headSha, '--');
  const [names, diffText, diffStat] = await Promise.all([
    diff('--name-status', '-z'), diff('--unified=0', '--no-color', '--src-prefix=a/', '--dst-prefix=b/'), diff('--stat'),
  ]);
  if (!names || !diffText) {
    throw new PrRangeError('empty_range', 'No committed changes to review since the merge base.');
  }
  if (/^Binary files .+ differ$/mu.test(diffText) || diffText.includes('\uFFFD')) {
    throw new PrRangeError('incomplete_diff', 'The PR contains changes without a complete text diff.');
  }
  const fields = names.split('\0');
  const changedFiles: ChangedFile[] = [];
  for (let index = 0; index < fields.length - 1; index += 2) {
    changedFiles.push({ status: fields[index]!, path: fields[index + 1]! });
  }
  return {
    cwd: resolve(cwd), root: root.trim(), isRepo: true, changedFiles, diffText, diffStat: diffStat.trimEnd(),
    statusText: changedFiles.map((file) => `${file.status}  ${file.path}`).join('\n'),
    range: { baseSha, headSha, mergeBaseSha },
  };
}
