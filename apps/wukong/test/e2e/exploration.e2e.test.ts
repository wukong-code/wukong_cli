import { execFile, type ChildProcess } from 'node:child_process';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { download } from '../fixtures/explore.mjs';

const executable = process.env['WUKONG_EXPLORATION_BIN'] ?? '';
const enabled = process.env['WUKONG_EXPLORATION_E2E'] === '1' && isAbsolute(executable);
const command = executable.endsWith('.mjs') ? process.execPath : executable;
const prefix = executable.endsWith('.mjs') ? [executable] : [];

describe.runIf(enabled)('built browser CLI and MCP handoff', () => {
  let root: string;
  let cwd: string;
  let env: Record<string, string>;
  let url: string;
  let broken: boolean;
  let server: ReturnType<typeof createServer>;
  let onRead: ((n: number) => void) | undefined;
  let cli: ChildProcess | undefined;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'wukong-explore-built-'));
    cwd = join(root, 'project');
    await mkdir(cwd);
    env = {
      ...(Object.fromEntries(
        Object.entries(process.env).filter(([k]) =>
          [
            'HOME',
            'PATH',
            'TMPDIR',
            'SystemRoot',
            'TEMP',
            'USERPROFILE',
            'PLAYWRIGHT_BROWSERS_PATH',
            'WUKONG_CHROMIUM_EXECUTABLE',
            'WUKONG_PLAYWRIGHT_ROOT',
          ].includes(k),
        ),
      ) as Record<string, string>),
      WUKONG_CODE_HOME: join(root, 'home'),
      WUKONG_CODE_EXPERIMENTAL_EXPLORE: '1',
      WUKONG_DISABLE_TELEMETRY: '1',
      WUKONG_CODE_NO_AUTO_UPDATE: '1',
    };
    let reads = 0;
    broken = true;
    onRead = undefined;
    server = createServer((req, res) => {
      if (req.method !== 'GET' || req.url !== '/download') {
        res.writeHead(404).end();
        return;
      }
      onRead?.(++reads);
      res.writeHead(200, { 'content-type': 'text/html' }).end(download(broken));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Missing loopback server');
    url = 'http://127.0.0.1:' + addr.port + '/download';
  });
  afterEach(async () => {
    if (cli && cli.exitCode === null && cli.signalCode === null) cli.kill();
    await new Promise<void>((resolve) =>
      server.close(() => {
        resolve();
      }),
    );
    await rm(root, { recursive: true, force: true });
  });

  function run(args: string[], expectedCode: number, extra: Record<string, string> = {}) {
    return new Promise<{ taskId: string; reason?: string; status: string; planning: string }>(
      (resolve, reject) => {
        cli = execFile(
          command,
          [...prefix, 'explore', ...args, '--json'],
          { cwd, env: { ...env, ...extra }, timeout: 45000 },
          (processError, stdout) => {
            try {
              expect(processError?.code ?? 0, stdout.slice(0, 500)).toBe(expectedCode);
              resolve(JSON.parse(stdout));
            } catch (error) {
              reject(error);
            }
          },
        );
      },
    );
  }

  it.skipIf(process.platform === 'win32')(
    'persists an in-flight SIGINT checkpoint and resumes it in a new process',
    async () => {
      onRead = (n) => {
        if (n === 2) cli?.kill('SIGINT');
      };
      const stopped = await run([url, '--goal', 'Copy the command'], 1);
      expect(stopped).toMatchObject({ reason: 'cancelled', status: 'stopped' });
      expect((await run(['--report', stopped.taskId], 1)).reason).toBe('cancelled');
      expect((await run(['--resume', stopped.taskId], 1)).status).toBe('complete');
    },
    60000,
  );

  it('starts via stdio, reads via CLI and replays the same task after a fix', async () => {
    const client = new Client({ name: 'exploration-test', version: '1.0' });
    const transport = new StdioClientTransport({
      command,
      args: [...prefix, 'mcp', '--cwd', cwd],
      env,
      cwd,
      stderr: 'pipe',
    });
    try {
      await client.connect(transport);
      const start = await client.callTool({
        name: 'wukong_explore',
        arguments: { url, goal: 'Copy the command' },
      });
      expect(start.isError).toBe(false);
      const { taskId } = z.object({ taskId: z.string() }).parse(start.structuredContent);
      expect(taskId).toMatch(/^q[0-9a-f]{16}$/u);
      const report = await run(['--report', taskId], 1);
      expect(report.taskId).toBe(taskId);
      const saved = await client.callTool({ name: 'wukong_explore_report', arguments: { taskId } });
      expect(JSON.stringify(saved)).not.toContain(url);
      expect(saved.structuredContent).toMatchObject({ historical: true });
      broken = false;
      const fixed = await client.callTool({ name: 'wukong_explore_replay', arguments: { taskId } });
      expect(fixed.structuredContent).toMatchObject({
        taskId,
        exitCode: 0,
        fullGatePass: false,
        reviewer: 'not_run',
      });
      expect(z.object({ cases: z.array(z.unknown()) }).parse(fixed.structuredContent).cases).toContainEqual(
        expect.objectContaining({ variant: 'denied', comparison: 'verified_fix' }),
      );
    } finally {
      await client.close();
    }
  }, 65000);
});
