import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { runFile } from './process';
import { isSourcePath, scanUntrackedSource } from './risks';
import type { ChangedFile, GitInspection, VerificationRisk } from './types';

const exec = promisify(execFile);
const MAX_BYTES = 8 * 1024 * 1024;

export async function inspectGit(cwd = process.cwd()): Promise<GitInspection> {
  const resolvedCwd = resolve(cwd);
  const rootResult = await runFile('git', ['rev-parse', '--show-toplevel'], { cwd: resolvedCwd });
  if (rootResult.exitCode !== 0) {
    return { cwd: resolvedCwd, isRepo: false, statusText: '', diffText: '', diffStat: '', changedFiles: [] };
  }

  const root = rootResult.stdout.trimEnd();
  const gaps: VerificationRisk[] = [];
  // A display excerpt is not a patch. Never join the beginning and end of a
  // truncated hunk or let that change a finding's file or line number.
  async function readGit(section: string, args: string[]): Promise<string> {
    try {
      const result = await exec('git', ['-c', 'core.quotePath=false', ...args], {
        cwd: root, maxBuffer: MAX_BYTES, timeout: 30_000, encoding: 'utf8',
      });
      if (!result.stdout.includes('\uFFFD')) return result.stdout;
    } catch {
      // Continue to inspect unaffected sections. An incomplete scan blocks Gate.
    }
    gaps.push(incomplete(section));
    return '';
  }

  const diff = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--src-prefix=a/', '--dst-prefix=b/'];
  const [status, unstaged, staged, stat, cachedStat] = await Promise.all([
    readGit('file list', ['status', '--porcelain=v1', '-z', '--untracked-files=all']),
    readGit('working tree', [...diff, '--unified=0', '--']),
    readGit('index', [...diff, '--cached', '--unified=0', '--']),
    readGit('file statistics', [...diff, '--stat', '--']),
    readGit('index statistics', [...diff, '--cached', '--stat', '--']),
  ]);

  const { changedFiles, statusText } = parseStatus(status);
  const diffText = joinSections(unstaged, staged);
  if (/^Binary files .+ differ$/mu.test(diffText)) gaps.push(incomplete('binary changes'));
  if (/^\+\+\+ "b\//mu.test(diffText)) gaps.push(incomplete('quoted filenames'));
  const untracked = await inspectUntracked(root, changedFiles);
  return {
    cwd: resolvedCwd, isRepo: true, root,
    statusText,
    diffText,
    diffStat: joinSections(stat, cachedStat).trimEnd(),
    changedFiles,
    localRisks: [...gaps, ...untracked],
  };
}

function incomplete(section: string, file?: string): VerificationRisk {
  return {
    id: 'diff.incomplete', severity: 'high', file,
    message: 'Incomplete scan of ' + section + '. Check access, encoding and the 8 MiB inspection limit.',
  };
}

// Scan newly created source files locally without adding their bodies to the
// diff passed to a reviewer. Ignore symlinks and never follow a redirected parent.
async function inspectUntracked(root: string, files: readonly ChangedFile[]): Promise<VerificationRisk[]> {
  const issues: VerificationRisk[] = [];
  let bytes = MAX_BYTES;
  for (const file of files) {
    if (file.status !== '??' || !isSourcePath(file.path)) continue;
    const path = join(root, file.path);
    try {
      const info = await lstat(path);
      if (!info.isFile() || await realpath(path) !== path || info.size > bytes) {
        issues.push(incomplete('untracked source', file.path));
        continue;
      }
      const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        const buffer = Buffer.alloc(info.size + 1);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
        bytes -= bytesRead;
        const text = buffer.toString('utf8', 0, bytesRead);
        if (bytesRead !== info.size || /[\0\uFFFD]/u.test(text)) {
          issues.push(incomplete('untracked source', file.path));
        } else {
          issues.push(...scanUntrackedSource(file.path, text));
        }
      } finally {
        await handle.close();
      }
    } catch {
      issues.push(incomplete('untracked source', file.path));
    }
  }
  return issues;
}

function joinSections(...values: readonly string[]): string {
  return values.filter((value) => value.trim().length > 0).join('\n');
}

function parseStatus(statusText: string) {
  const fields = statusText.split('\0');
  const files: ChangedFile[] = [];
  const lines: string[] = [];
  const display = (name: string) => /[\s"\\\p{Cc}]/u.test(name) ? JSON.stringify(name) : name;
  for (let i = 0; i < fields.length - 1; i += 1) {
    const entry = fields[i]!;
    const status = entry.slice(0, 2).trim();
    const path = entry.slice(3);
    files.push({ status, path });
    // In -z porcelain output the destination precedes the original name.
    const from = /[RC]/u.test(status) ? display(fields[++i]!) + ' -> ' : '';
    lines.push(entry.slice(0, 3) + from + display(path));
  }
  return { changedFiles: files, statusText: lines.join('\n') };
}
