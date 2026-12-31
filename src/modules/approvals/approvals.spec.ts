import { PGlite } from '@electric-sql/pglite';
import { desc, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { createHmac, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { Database } from '../../core/db/client';
import { approvals, webhookEvents } from '../../core/db/schema';
import { createSlackClient } from '../../services/slack/slack-client';
import { receiveWebhook } from '../webhooks/receive-webhook';
import { slackInteractionsReader } from '../webhooks/webhook-providers';
import type { ApprovalAction } from './approval.types';
import { createApprovals } from './approvals';

const secret = 'webhook-test-secret';
const approverUserId = 'UAPPROVER';
const client = new PGlite();
const testDatabase = drizzle({ client });
const database = testDatabase as unknown as Database;

function createTestApprovals() {
  const execute = vi.fn(async () => ({ resultUrl: 'https://example.com/comments/1' }));
  const action: ApprovalAction<{ comment: string }> = {
    name: 'add_test_comment',
    argumentsSchema: z.object({ comment: z.string() }),
    describe: ({ comment }) => ({ title: 'Comment', fields: [{ label: 'Text', value: comment }] }),
  };
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ ok: true, ts: '1.000100' }));
  const approvalModule = createApprovals({
    database,
    slack: createSlackClient({ botToken: 'test-token', fetch }),
    channelId: 'CAPPROVALS',
    approverUserIds: [approverUserId],
    actions: [action],
    executions: { [action.name]: execute },
  });

  function readButtonValue() {
    const { blocks } = JSON.parse(String(fetch.mock.lastCall?.[1]?.body));

    return String(blocks.at(-1).elements[0].value);
  }

  function request(webhookEventId?: number, comment = 'Looks good') {
    return approvalModule.requestApproval({ action: action.name, arguments: { comment }, webhookEventId });
  }

  async function deliver() {
    await approvalModule.checkDueApprovals();

    return readButtonValue();
  }

  async function sendRequest() {
    const requested = await request();

    return { requested, token: await deliver() };
  }

  async function receiveClick(value: string, userId: string, actionId = 'approval_approve') {
    const body = new URLSearchParams({
      payload: JSON.stringify({
        type: 'block_actions',
        trigger_id: randomUUID(),
        user: { id: userId },
        channel: { id: 'CAPPROVALS' },
        message: { ts: '1.000100' },
        actions: [{ action_id: actionId, value }],
        token: 'legacy-verification-token',
        response_url: 'https://hooks.slack.com/actions/test',
      }),
    }).toString();
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', secret).update(`v0:${timestamp}:${body}`).digest('hex');
    const incomingRequest = new Request('http://localhost/api/webhooks/slack/interactions', {
      method: 'POST',
      headers: { 'x-slack-request-timestamp': timestamp, 'x-slack-signature': `v0=${signature}` },
      body,
    });

    await receiveWebhook(incomingRequest, {
      database,
      reader: slackInteractionsReader,
      secret,
      scheduleEnqueue: vi.fn(),
    });
    const [webhookEvent] = await testDatabase.select().from(webhookEvents).orderBy(desc(webhookEvents.id)).limit(1);

    return webhookEvent;
  }

  async function click(value: string, userId: string, actionId?: string) {
    await approvalModule.handleApprovalClick(await receiveClick(value, userId, actionId));
  }

  return { approvalModule, execute, request, deliver, sendRequest, receiveClick, click };
}

async function findApproval(approvalId: number) {
  const [approval] = await testDatabase.select().from(approvals).where(eq(approvals.id, approvalId));

  return approval;
}

async function makeApprovalOverdue(approvalId: number) {
  await testDatabase
    .update(approvals)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(approvals.id, approvalId));
}

describe('createApprovals', () => {
  beforeAll(async () => {
    await migrate(testDatabase, { migrationsFolder: 'drizzle' });
  }, 30_000);

  beforeEach(async () => {
    await testDatabase.delete(approvals);
  });

  afterAll(async () => {
    await client.close();
  });

  it('executes the stored arguments once and never stores the token', async () => {
    const { execute, sendRequest, click } = createTestApprovals();
    const { requested, token } = await sendRequest();

    await click(token, approverUserId);
    await click(token, approverUserId);

    expect(Object.keys(requested)).toEqual(['approvalId']);
    expect(execute).toHaveBeenCalledExactlyOnceWith({ comment: 'Looks good' });
    expect(await findApproval(requested.approvalId)).toMatchObject({ status: 'SUCCEEDED', decidedBy: approverUserId });

    const storedRows = [
      await testDatabase.select().from(approvals),
      await testDatabase.select().from(webhookEvents),
    ];

    expect(JSON.stringify(storedRows)).not.toContain(token);
  });

  it('executes nothing for a stranger or after the expiry', async () => {
    const { execute, sendRequest, click } = createTestApprovals();
    const { requested, token } = await sendRequest();

    await click(token, 'USTRANGER');

    expect(await findApproval(requested.approvalId)).toMatchObject({ status: 'PENDING', decidedBy: null });

    await makeApprovalOverdue(requested.approvalId);
    await click(token, approverUserId);

    expect(await findApproval(requested.approvalId)).toMatchObject({ status: 'EXPIRED' });
    expect(execute).not.toHaveBeenCalled();
  });

  it('rejects a stored hash sent as a token and drops Slack credentials', async () => {
    const { execute, sendRequest, receiveClick, approvalModule } = createTestApprovals();
    const { requested } = await sendRequest();
    const { tokenHash } = await findApproval(requested.approvalId);
    const webhookEvent = await receiveClick(`aprh_${tokenHash}`, approverUserId);

    await approvalModule.handleApprovalClick(webhookEvent);

    expect(execute).not.toHaveBeenCalled();
    expect(await findApproval(requested.approvalId)).toMatchObject({ status: 'PENDING' });
    expect(webhookEvent.payload).not.toHaveProperty('token');
    expect(webhookEvent.payload).not.toHaveProperty('response_url');
  });

  it('keeps one approval for a repeated event', async () => {
    const { request, receiveClick } = createTestApprovals();
    const { id } = await receiveClick('unrelated', approverUserId);

    const first = await request(id);
    const repeated = await request(id, 'Different text');

    expect(repeated).toEqual(first);
    expect(await findApproval(first.approvalId)).toMatchObject({ arguments: { comment: 'Looks good' } });
  });

  it('accepts only the new token after a resend', async () => {
    const { approvalModule, execute, sendRequest, deliver, click } = createTestApprovals();
    const { requested, token } = await sendRequest();

    await makeApprovalOverdue(requested.approvalId);
    await approvalModule.checkDueApprovals();
    await click(String(requested.approvalId), approverUserId, 'approval_resend');
    const newToken = await deliver();

    await click(token, approverUserId);

    expect(execute).not.toHaveBeenCalled();

    await click(newToken, approverUserId);

    expect(execute).toHaveBeenCalledOnce();
  });

  it('accepts a timely click handled after the expiry was recorded', async () => {
    const { approvalModule, execute, sendRequest, receiveClick } = createTestApprovals();
    const { requested, token } = await sendRequest();
    const webhookEvent = await receiveClick(token, approverUserId);

    await testDatabase
      .update(webhookEvents)
      .set({ receivedAt: new Date(Date.now() - 60_000) })
      .where(eq(webhookEvents.id, webhookEvent.id));
    await makeApprovalOverdue(requested.approvalId);
    await approvalModule.checkDueApprovals();

    expect(await findApproval(requested.approvalId)).toMatchObject({ status: 'EXPIRED' });

    await approvalModule.handleApprovalClick(webhookEvent);

    expect(execute).toHaveBeenCalledOnce();
  });
});
