import { PGlite } from '@electric-sql/pglite';
import { asc, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { Database } from '../core/db/client';
import { calls, identityDirectories, runs } from '../core/db/schema';
import type { AgentTool } from './agent.types';
import { createClaudeGateway } from './claude-gateway';
import { runAgent } from './run-agent';

const customerEmail = 'customer@example.com';
const teammateName = 'Grace Hopper';
const client = new PGlite();
const testDatabase = drizzle({ client });
const database = testDatabase as unknown as Database;
const outputSchema = z.object({ summary: z.string() });

const findTicket: AgentTool<{ ticketId: string }> = {
  name: 'find_ticket',
  description: 'Find a support ticket by its ID',
  inputSchema: z.object({ ticketId: z.string() }),
  execute: async () => ({ reporter: customerEmail }),
};

function reply(model: string, stopReason: string, content: unknown[]) {
  return { model, stop_reason: stopReason, content, usage: { input_tokens: 1000, output_tokens: 100 } };
}

function textReply(model: string, summary: string, stopReason = 'end_turn') {
  return reply(model, stopReason, [{ type: 'text', text: JSON.stringify({ summary }) }]);
}

function createFakeClaude(...replies: ReturnType<typeof reply>[]) {
  const requestBodies: string[] = [];
  const fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
    requestBodies.push(String(init?.body));
    const message = { id: 'msg_test', type: 'message', role: 'assistant', ...replies[requestBodies.length - 1] };

    return Response.json(message, { headers: { 'request-id': `req_${requestBodies.length}` } });
  });

  return { claude: createClaudeGateway({ apiKey: 'test-key', fetch }), requestBodies };
}

function startTestRun(claude: ReturnType<typeof createClaudeGateway>) {
  return runAgent({
    database,
    claude,
    workflow: 'ticket-summary',
    model: 'claude-sonnet-5-6',
    instructions: 'Summarize the ticket.',
    task: `Summarize ticket T-1 reported by ${customerEmail} for ${teammateName}`,
    tools: [findTicket],
    outputSchema,
    knownIdentities: [],
  });
}

async function findLastRun() {
  const journaledRuns = await testDatabase.select().from(runs).orderBy(asc(runs.id));
  const lastRun = journaledRuns[journaledRuns.length - 1];
  const journaledCalls = await testDatabase.select().from(calls).where(eq(calls.runId, lastRun.id)).orderBy(calls.id);

  return { lastRun, journaledCalls };
}

describe('runAgent', () => {
  beforeAll(async () => {
    await migrate(testDatabase, { migrationsFolder: 'drizzle' });
  }, 30_000);

  beforeEach(async () => {
    await testDatabase
      .insert(identityDirectories)
      .values({ source: 'slack', identities: [{ displayName: teammateName }] })
      .onConflictDoNothing();
  });

  afterAll(async () => {
    await client.close();
  });

  it('runs a tool without sending personal data and journals every call', async () => {
    const { claude, requestBodies } = createFakeClaude(
      reply('claude-sonnet-5-6', 'tool_use', [
        { type: 'tool_use', id: 'toolu_1', name: 'find_ticket', input: { ticketId: 'T-1' } },
      ]),
      textReply('claude-sonnet-5-6', 'Reply to [EMAIL_1]'),
    );

    const { output, restoreText } = await startTestRun(claude);
    const { lastRun, journaledCalls } = await findLastRun();

    expect(restoreText(output.summary)).toBe(`Reply to ${customerEmail}`);
    expect(requestBodies).toHaveLength(2);
    expect(requestBodies.join()).not.toContain(customerEmail);
    expect(requestBodies.join()).not.toContain(teammateName);
    expect(lastRun).toMatchObject({ status: 'SUCCEEDED', inputTokens: 2000, outputTokens: 200, costUsd: 0.006 });
    expect(journaledCalls).toMatchObject([
      { kind: 'MODEL', name: 'claude-sonnet-5-6', stopReason: 'tool_use', requestId: 'req_1' },
      { kind: 'TOOL', name: 'find_ticket', status: 'SUCCEEDED', arguments: { ticketId: 'T-1' } },
      { kind: 'MODEL', stopReason: 'end_turn', costUsd: 0.003 },
    ]);
  });

  it('rejects a truncated response and marks the run failed', async () => {
    const { claude } = createFakeClaude(textReply('claude-sonnet-5-6', 'Reply to', 'max_tokens'));

    await expect(startTestRun(claude)).rejects.toMatchObject({ name: 'AgentRunError', isRetryable: false });
    const { lastRun } = await findLastRun();

    expect(lastRun).toMatchObject({ status: 'FAILED', failureReason: 'Model stopped with max_tokens' });
  });

  it('retries a refusal on Haiku and prices both models', async () => {
    const { claude, requestBodies } = createFakeClaude(
      reply('claude-sonnet-5-6', 'refusal', []),
      textReply('claude-haiku-5-5', 'Done'),
    );

    const { output } = await startTestRun(claude);
    const { lastRun, journaledCalls } = await findLastRun();
    const [firstRequest, secondRequest] = requestBodies.map((requestBody) => JSON.parse(requestBody));

    expect(output).toEqual({ summary: 'Done' });
    expect(secondRequest.model).toBe('claude-haiku-5-5');
    expect(secondRequest.messages).toEqual(firstRequest.messages);
    expect(lastRun).toMatchObject({ status: 'SUCCEEDED', costUsd: 0.00315 });
    expect(journaledCalls).toMatchObject([
      { name: 'claude-sonnet-5-6', status: 'FAILED', costUsd: 0.003 },
      { name: 'claude-haiku-5-5', status: 'SUCCEEDED', costUsd: 0.00015 },
    ]);
  });

  it('marks the run failed when both models refuse', async () => {
    const { claude } = createFakeClaude(
      reply('claude-sonnet-5-6', 'refusal', []),
      reply('claude-haiku-5-5', 'refusal', []),
    );

    await expect(startTestRun(claude)).rejects.toMatchObject({ isRetryable: false });
    const { lastRun, journaledCalls } = await findLastRun();

    expect(lastRun).toMatchObject({ status: 'FAILED', failureReason: 'Model stopped with refusal' });
    expect(journaledCalls).toHaveLength(2);
  });

  it('calls no model and asks for a retry without a stored identity list', async () => {
    const { claude, requestBodies } = createFakeClaude();
    await testDatabase.delete(identityDirectories);

    await expect(startTestRun(claude)).rejects.toMatchObject({ name: 'AgentRunError', isRetryable: true });
    expect(requestBodies).toHaveLength(0);
  });
});
