import { randomBytes } from 'node:crypto';
import {
  link,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { createWorkspaceSnapshot } from '@wukong/verification';
import { resolveWukongHome } from '@wukong/wukong-sdk';

import {
  assertionDigest,
  digest,
  ExplorationError,
  idSchema,
  localAddress,
  recipeSchema,
  type Task,
} from './model';

export async function sourceState(cwd: string) {
  const { id, headSha } = await createWorkspaceSnapshot({ cwd });
  return { workspace: id, revision: headSha };
}

export function newId(): string {
  return 'q' + randomBytes(8).toString('hex');
}

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

async function assertDirectory(path: string) {
  if (!(await lstat(path)).isDirectory() || (await realpath(path)) !== path) {
    throw new ExplorationError('Unsafe exploration storage directory.');
  }
}

async function under(parent: string, name: string) {
  const path = join(parent, name);
  await mkdir(path, { mode: 0o700, recursive: true });
  await assertDirectory(path);
  return path;
}

async function acquire(lock: string) {
  // Publish a complete PID atomically. A crash cannot leave an empty lock.
  const owner = lock + '.' + newId();
  await writeFile(owner, String(process.pid), { flag: 'wx', mode: 0o600 });
  try {
    try {
      await link(owner, lock);
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    // Serialize recovery. A live owner, unreadable PID or permission error
    // never grants another process permission to enter the critical section.
    const recovery = lock + '.recover';
    const guard = await open(recovery, 'wx', 0o600);
    try {
      const info = await lstat(lock);
      if (!info.isFile() || info.size > 10) throw new Error('Invalid lock');
      const pid = await readFile(lock, 'utf8');
      if (!/^[1-9]\d{0,9}$/u.test(pid)) throw new Error('Invalid owner');
      try {
        process.kill(Number(pid), 0);
        throw new Error('Task still running');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
      }
      await unlink(lock);
      await link(owner, lock);
    } finally {
      await guard.close();
      await unlink(recovery);
    }
  } finally {
    await unlink(owner);
  }
}

export class ExplorationStore {
  private constructor(readonly root: string, readonly cwd: string) {}

  static async forWorkspace(cwd: string, homeDir?: string) {
    const home = resolve(resolveWukongHome(homeDir));
    const workspace = await realpath(cwd);
    await mkdir(home, { mode: 0o700, recursive: true });
    const tasks = await under(await realpath(home), 'explorations');
    const root = await under(tasks, digest(workspace));
    return new ExplorationStore(root, workspace);
  }

  path(id: string): string {
    if (!idSchema.safeParse(id).success) throw new ExplorationError('Invalid exploration ID.');
    return join(this.root, id);
  }

  async list(): Promise<string[]> {
    return (await readdir(this.root)).filter((name) => idSchema.safeParse(name).success).toSorted();
  }

  async read(id: string): Promise<Task> {
    const dir = this.path(id);
    try {
      await assertDirectory(dir);
      const file = join(dir, 'task.json');
      const stats = await lstat(file);
      if (!stats.isFile() || stats.size > 8_000_000) throw new Error('Invalid local task record');
      const record = JSON.parse(await readFile(file, 'utf8')) as { task: Task; checksum: string };
      const task = record.task;
      if (
        task.id !== id ||
        task.schema !== 1 ||
        digest(task) !== record.checksum ||
        task.origin !== localAddress(task.url).origin ||
        !Array.isArray(task.runs) ||
        (task.recipe &&
          (!recipeSchema.safeParse(task.recipe).success || task.assertionDigest !== assertionDigest(task)))
      )
        throw new Error('Invalid local task record');
      return task;
    } catch (error) {
      if (missing(error)) throw new ExplorationError('Task not found in this workspace.');
      throw new ExplorationError('Task or assertions changed. Start a new baseline and rerun both builds.');
    }
  }

  async save(task: Task): Promise<void> {
    const dir = this.path(task.id);
    await assertDirectory(dir);
    const temp = join(dir, '.' + newId() + '.tmp');
    const bytes = JSON.stringify({ task, checksum: digest(task) });
    if (Buffer.byteLength(bytes) > 8_000_000)
      throw new ExplorationError('Task storage limit reached. Start a new baseline.');
    await writeFile(temp, bytes, { flag: 'wx', mode: 0o600 });
    await rename(temp, join(dir, 'task.json'));
  }

  // One writer per task, with atomically readable checkpoints for other sessions.
  async exclusive<T>(id: string, fresh: boolean, work: () => Promise<T>): Promise<T> {
    const dir = this.path(id);
    const lock = dir + '.lock';
    try {
      await acquire(lock);
    } catch {
      throw new ExplorationError('Task in use. Stop its running browser before retrying.');
    }
    try {
      if (fresh) await mkdir(dir, { mode: 0o700 });
      else await assertDirectory(dir);
      return await work();
    } finally {
      await unlink(lock);
    }
  }

  async remove(id: string) {
    await this.exclusive(id, false, async () => {
      await rm(this.path(id), { recursive: true });
    });
  }

  async screenshot(id: string, bytes: Buffer): Promise<string> {
    const dir = this.path(id);
    await assertDirectory(dir);
    const name = newId() + '.png';
    await writeFile(join(dir, name), bytes, { mode: 0o600, flag: 'wx' });
    return name;
  }
}
