import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { lstat, readFile, readdir, readlink } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';

import { inspectGit } from './git';
import { assertPrCheckout, PrRangeError } from './pr-range';
import { runFile } from './process';
import type { GitInspection, VerificationCommand, WorkspaceSnapshot } from './types';

const CONFIG_PATHS = [
  'package.json',
  'pnpm-workspace.yaml',
  'pnpm-lock.yaml',
  'package-lock.json',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  '.wukong/checks.json',
  '.wukong/review-policy.md',
] as const;

const NON_GIT_SOURCE_PATTERN = /(?:^|\/)(?:Dockerfile|Makefile)$|\.(?:[cm]?[jt]sx?|html?|css|scss|less|py|go|rs|java|kt|kts|swift|rb|php|cs|c|cc|cpp|cxx|h|hh|hpp|hxx|vue|svelte|sql|sh|toml|ya?ml|json)$/iu;
const NON_GIT_SKIPPED_DIRECTORIES = new Set([
  '.git', '.next', '.turbo', '.wukong', 'build', 'coverage', 'dist', 'node_modules', 'out', 'target',
]);
const MAX_NON_GIT_SOURCE_FILES = 5_000;

export async function createWorkspaceSnapshot(options: {
  readonly cwd?: string;
  readonly commands?: readonly VerificationCommand[];
  readonly git?: GitInspection;
} = {}): Promise<WorkspaceSnapshot> {
  const cwd = resolve(options.cwd ?? process.cwd());
  const git = options.git ?? await inspectGit(cwd);
  if (git.range !== undefined) await assertPrCheckout(cwd, git.range.headSha);
  const [headSha, dirtyContent, configContent, nonGitContent] = await Promise.all([
    readHeadSha(cwd, git),
    readDirtyContent(cwd, git),
    readConfigContent(cwd),
    git.isRepo ? Promise.resolve([]) : readNonGitWorkspaceContent(cwd),
  ]);
  if (git.range !== undefined && headSha !== git.range.headSha) {
    throw new PrRangeError('checkout_mismatch', 'HEAD moved while recording the PR snapshot.');
  }
  const inputDigest = digest([
    ...(git.range === undefined ? [] : [git.range.baseSha, git.range.mergeBaseSha, git.range.headSha]),
    git.statusText,
    git.diffText,
    dirtyContent,
    nonGitContent,
  ]);
  const configDigest = digest(configContent);
  const planDigest = digest((options.commands ?? []).map((command) => `${command.source}:${command.command}`));
  const id = digest([cwd, headSha ?? '', inputDigest, configDigest, planDigest]);
  return { id, cwd, headSha, inputDigest, configDigest, planDigest, git };
}

export function workspaceSnapshotMatches(left: WorkspaceSnapshot, right: WorkspaceSnapshot): boolean {
  return left.id === right.id;
}

async function readHeadSha(cwd: string, git: GitInspection): Promise<string | undefined> {
  if (!git.isRepo) return undefined;
  const result = await runFile('git', ['rev-parse', 'HEAD'], { cwd });
  return result.exitCode === 0 ? result.stdout.trim() || undefined : undefined;
}

const exec = promisify(execFile);

// Display diffs are bounded and status may collapse an entire untracked directory.
// Fingerprint actual bytes, including nested untracked files, without following links.
async function readDirtyContent(cwd: string, git: GitInspection): Promise<string[]> {
  if (!git.isRepo || git.range || !git.root || git.changedFiles.length === 0) return [];
  const options = { cwd: git.root, maxBuffer: 8 * 1024 * 1024, timeout: 30_000 };
  const [files, staged] = await Promise.all([
    exec('git', ['ls-files', '--others', '--modified', '--exclude-standard', '-z'], options),
    exec('git', ['diff', '--cached', '--raw', '--no-abbrev', '-z'], options),
  ]);
  const parts = [staged.stdout];
  for (const path of new Set(files.stdout.split('\0').filter(Boolean))) {
    const file = join(git.root, path);
    parts.push(path);
    try {
      const stat = await lstat(file);
      if (stat.isSymbolicLink()) {
        parts.push('link', await readlink(file));
      } else if (stat.isFile()) {
        const hash = createHash('sha256');
        for await (const chunk of createReadStream(file)) hash.update(chunk);
        parts.push('file', hash.digest('hex'));
      } else {
        parts.push('other');
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      parts.push('missing');
    }
  }
  return parts;
}

async function readConfigContent(cwd: string): Promise<string[]> {
  const existing = CONFIG_PATHS.filter((path) => existsSync(join(cwd, path)));
  return Promise.all(existing.map(async (path) => `${path}\0${await readFile(join(cwd, path), 'utf8')}`));
}

async function readNonGitWorkspaceContent(cwd: string): Promise<string[]> {
  const paths: string[] = [];
  const walk = async (directory: string): Promise<void> => {
    if (paths.length >= MAX_NON_GIT_SOURCE_FILES) return;
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.toSorted((left, right) => left.name.localeCompare(right.name))) {
      if (paths.length >= MAX_NON_GIT_SOURCE_FILES) break;
      const absolutePath = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!NON_GIT_SKIPPED_DIRECTORIES.has(entry.name)) await walk(absolutePath);
        continue;
      }
      if (!entry.isFile()) continue;
      const relativePath = relative(cwd, absolutePath).replaceAll('\\', '/');
      if (NON_GIT_SOURCE_PATTERN.test(relativePath)) paths.push(relativePath);
    }
  };
  await walk(cwd);
  const content = await Promise.all(paths.map(async (path) => {
    try {
      return `${path}\0${await readFile(join(cwd, path), 'utf8')}`;
    } catch {
      return `${path}\0<unreadable>`;
    }
  }));
  if (paths.length >= MAX_NON_GIT_SOURCE_FILES) content.push('<source-file-limit-reached>');
  return content;
}

function digest(parts: readonly (string | readonly string[])[]): string {
  const hash = createHash('sha256');
  for (const part of parts) {
    if (typeof part === 'string') {
      hash.update(part).update('\0');
    } else {
      for (const value of part) hash.update(value).update('\0');
    }
  }
  return hash.digest('hex');
}
