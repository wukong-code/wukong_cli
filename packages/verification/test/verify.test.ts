import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { runVerification } from '../src/verify';
import { gitAdd, gitCommit, makeTempRepo, writeJson, writeRepoFile } from './helpers';

describe('runVerification', () => {
  it('preserves positions in long staged, working-tree and new test files without joining truncated lines', async () => {
    const cwd = await makeTempRepo('wukong-verify-lines-');
    const names = ['src/working.test.ts', 'staged test.ts', 'nested/fresh.test.ts'];
    await writeRepoFile(cwd, names[0]!, 'export {};\n');
    await gitAdd(cwd);
    await gitCommit(cwd, 'baseline');
    const positions = [2, 1501, 3000];
    const source = Array.from({ length: 3000 }, (_, i) => positions.includes(i + 1)
      ? "test.skip('case', () => {});" : 'const value' + String(i) + ' = true;').join('\n');
    for (const name of names) await writeRepoFile(cwd, name, source);
    await gitAdd(cwd, names[1]);
    await writeRepoFile(cwd, 'TODO.md', 'test.skip("sample")\n');
    await writeRepoFile(cwd, 'src/input.tsx', '<input placeholder="Your name" />\n');
    await gitAdd(cwd, 'src/input.tsx');
    const result = await runVerification({ cwd, commands: ['node -v'], writeReport: false });
    expect(result.status).toBe('warning');
    expect(result.risks).toHaveLength(9);
    for (const file of names) {
      expect(result.risks.filter((risk) => risk.file === file).map((risk) => risk.line)).toEqual(positions);
    }
  });

  it('distinguishes a process exit from complete test evidence', async () => {
    const cwd = await makeTempRepo('wukong-check-evidence-');
    const result = await runVerification({ cwd, writeReport: false, commands: [
      'node -e "console.log(\'ℹ tests 0\')"',
      'node -e "console.log(\'ℹ skipped 1\')"',
      'node -e "console.log(\'a\'.repeat(28000))"',
      'node -e "console.log(\'Tests 1 failed\')"',
      'node -e "console.log(\'ℹ skipped 0\')"',
      'node -e "console.log(\'Tests: 0 failed, 3 passed, 3 total\')"',
      'node -e "console.log(\'Tests 3 skipped (3)\')"',
    ] });
    expect(result.commandResults.map((item) => item.evidenceGaps)).toEqual([
      ['no_tests'], ['skipped'], ['truncated'], ['masked_failure'], undefined, undefined, ['skipped', 'all_skipped'],
    ]);
    expect(result.status).toBe('failed');
  });

  it('does not accept a failed process piped to a successful formatter', async () => {
    const cwd = await makeTempRepo('wukong-check-pipe-');
    const result = await runVerification({ cwd, commands: ['node -e "process.exit(7)" | node -e "process.exit(0)"'], writeReport: false });
    expect(result.status).toBe('failed');
  });
  it('runs explicit commands and returns passed when no high risks are present', async () => {
    const cwd = await makeTempRepo('wukong-verify-pass-');
    const result = await runVerification({
      cwd,
      commands: ['node -e "process.exit(0)"'],
      writeReport: false,
    });

    expect(result.status).toBe('passed');
    expect(result.selectedCommands).toEqual(['node -e "process.exit(0)"']);
    expect(result.commandResults[0]?.status).toBe('passed');
  });

  it('detects package scripts when commands are not explicit', async () => {
    const cwd = await makeTempRepo('wukong-verify-scripts-');
    await writeJson(join(cwd, 'package.json'), {
      scripts: {
        typecheck: 'node -e "process.exit(0)"',
        test: 'node -e "process.exit(0)"',
      },
    });

    const result = await runVerification({ cwd, writeReport: false });

    expect(result.selectedCommands).toEqual(['npm run typecheck', 'npm run test']);
    expect(result.commandResults.map((command) => command.status)).toEqual(['passed', 'passed']);
  });

  it('fails when a verification command fails', async () => {
    const cwd = await makeTempRepo('wukong-verify-fail-');
    const result = await runVerification({
      cwd,
      commands: ['node -e "process.exit(7)"'],
      writeReport: false,
    });

    expect(result.status).toBe('failed');
    expect(result.commandResults[0]?.exitCode).toBe(7);
  });

  it('fails with a high risk when no verification commands are detected', async () => {
    const cwd = await makeTempRepo('wukong-verify-nocmd-');

    const result = await runVerification({ cwd, writeReport: false });

    expect(result.status).toBe('failed');
    expect(result.selectedCommands).toEqual([]);
    expect(result.risks).toContainEqual(
      expect.objectContaining({ id: 'commands.none_detected', severity: 'high' }),
    );
  });

  it('keeps diff risks visible without reporting passing project checks as failed', async () => {
    const cwd = await makeTempRepo('wukong-verify-risk-warning-');
    await writeRepoFile(cwd, 'src/feature.ts', '// TODO: replace before delivery\n');
    await gitAdd(cwd);

    const result = await runVerification({
      cwd,
      commands: ['node -e "process.exit(0)"'],
      writeReport: false,
    });

    expect(result.status).toBe('warning');
    expect(result.commandResults[0]?.status).toBe('passed');
    expect(result.risks).toContainEqual(expect.objectContaining({
      id: 'diff.placeholder_added',
      severity: 'high',
    }));
  });

  it('marks slow commands as timed_out and fails the run', async () => {
    const cwd = await makeTempRepo('wukong-verify-timeout-');

    const result = await runVerification({
      cwd,
      commands: ['node -e "setTimeout(() => {}, 10000)"'],
      timeoutMs: 300,
      writeReport: false,
    });

    expect(result.status).toBe('failed');
    expect(result.commandResults[0]?.status).toBe('timed_out');
  });

  it('distinguishes a missing project tool from a failed check', async () => {
    const cwd = await makeTempRepo('wukong-verify-unavailable-');

    const result = await runVerification({
      cwd,
      commands: ['wukong-tool-that-does-not-exist --check'],
      writeReport: false,
    });

    expect(result.status).toBe('failed');
    expect(result.commandResults[0]?.status).toBe('unavailable');
  });

  it('escalates warnings to failed in strict mode', async () => {
    const makeWarningRepo = async (): Promise<string> => {
      const cwd = await makeTempRepo(`wukong-verify-strict-${Math.random().toString(36).slice(2, 8)}-`);
      // Source change without test change is a medium risk => warning by default.
      await writeRepoFile(cwd, 'src/feature.ts', 'export const feature = () => 1;\n');
      await gitAdd(cwd);
      return cwd;
    };

    const relaxed = await runVerification({
      cwd: await makeWarningRepo(),
      commands: ['node -e "process.exit(0)"'],
      writeReport: false,
    });
    expect(relaxed.status).toBe('warning');

    const strict = await runVerification({
      cwd: await makeWarningRepo(),
      commands: ['node -e "process.exit(0)"'],
      strict: true,
      writeReport: false,
    });
    expect(strict.status).toBe('failed');
  });

  it('writes a markdown report by default', async () => {
    const cwd = await makeTempRepo('wukong-verify-report-');
    const result = await runVerification({
      cwd,
      commands: ['node -e "process.exit(0)"'],
    });

    expect(result.reportPath).toBe(join(cwd, 'wukong-verification-report.md'));
    expect(result.report).toContain('# Wukong Verification Report');
  });

  it('honors a custom nested report path', async () => {
    const cwd = await makeTempRepo('wukong-verify-report-path-');
    const result = await runVerification({
      cwd,
      commands: ['node -e "process.exit(0)"'],
      reportPath: 'reports/evidence.md',
    });

    expect(result.reportPath).toBe(join(cwd, 'reports', 'evidence.md'));
    expect(existsSync(join(cwd, 'reports', 'evidence.md'))).toBe(true);
  });
});
