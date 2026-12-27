import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

import { explore, type Request } from './engine';
import {
  ExplorationError,
  goalSchema,
  idSchema,
  localeSchema,
  secondsSchema,
  stepsSchema,
  targetSchema,
} from './model';
import { markdown } from './report';

export function registerExplorationTools(
  server: McpServer,
  cwd: string,
  homeDir?: string,
  stop?: AbortSignal,
) {
  // The MCP host pins cwd. Clients cannot select executables, opt in to
  // paid providers, read private attachments or write regression tests.
  async function run(request: Request, signal: AbortSignal): Promise<CallToolResult> {
    try {
      const result = await explore(request, {
        cwd,
        homeDir,
        signal: stop ? AbortSignal.any([signal, stop]) : signal,
      });
      return {
        content: [{ type: 'text', text: markdown(result) }],
        structuredContent: { ...result },
        isError: result.exitCode === 2,
      };
    } catch (error) {
      const text =
        error instanceof ExplorationError
          ? error.message
          : 'Cannot run this task. Check local inputs and workspace access.';
      return { isError: true, content: [{ type: 'text', text }] };
    }
  }

  const annotations = {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  };
  server.registerTool(
    'wukong_explore',
    {
      title: 'Start local browser QA',
      description:
        'Only after an explicit request for QA, try a user goal on a disposable loopback test page before coding. Supply no credentials or conversation transcript. Returns a local task ID and sanitized observations, never a Gate verdict.',
      annotations,
      inputSchema: {
        url: z.string().min(1).max(600),
        goal: goalSchema,
        target: targetSchema.optional().describe('Exact accessible name, only when needed.'),
        expected: targetSchema.optional().describe('Required visible feedback.'),
        fixture: z
          .boolean()
          .optional()
          .describe(
            'Only for a disposable form with synthetic inputs and simulated POSTs or a local event counter.',
          ),
        locale: localeSchema.optional(),
        seconds: secondsSchema.optional(),
        steps: stepsSchema.optional(),
      },
    },
    async (options, extra) => run({ action: 'start', options }, extra.signal),
  );

  server.registerTool(
    'wukong_explore_report',
    {
      title: 'Read local QA findings',
      description:
        'Retrieve one task in this workspace by ID. Omits page content, private labels and screenshots.',
      annotations: { ...annotations, readOnlyHint: true, idempotentHint: true },
      inputSchema: { taskId: idSchema },
    },
    async ({ taskId }, extra) => run({ action: 'report', id: taskId }, extra.signal),
  );

  server.registerTool(
    'wukong_explore_replay',
    {
      title: 'Repeat the same browser case',
      description:
        'After the developer or coding client fixes the application, retest the frozen case on the local page. Set resume only for an interrupted run on unchanged inputs.',
      annotations,
      inputSchema: { taskId: idSchema, resume: z.boolean().optional() },
    },
    async ({ taskId, resume }, extra) =>
      run({ action: resume ? 'resume' : 'replay', id: taskId }, extra.signal),
  );
}
