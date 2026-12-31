import { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { Database } from '../../core/db/client';
import { webhookEvents } from '../../core/db/schema';
import { receiveWebhook } from './receive-webhook';
import { githubReader } from './webhook-providers';

const secret = 'webhook-test-secret';
const body = '{"action":"opened"}';
const client = new PGlite();
const testDatabase = drizzle({ client });
const database = testDatabase as unknown as Database;

function createRequest(deliveryId: string, signingSecret: string) {
  return new Request('http://localhost/api/webhooks/github', {
    method: 'POST',
    headers: {
      'x-github-delivery': deliveryId,
      'x-github-event': 'pull_request',
      'x-hub-signature-256': `sha256=${createHmac('sha256', signingSecret).update(body).digest('hex')}`,
    },
    body,
  });
}

describe('receiveWebhook', () => {
  beforeAll(async () => {
    await migrate(testDatabase, { migrationsFolder: 'drizzle' });
  }, 30_000);

  afterAll(async () => {
    await client.close();
  });

  it('stores and schedules a repeated delivery once', async () => {
    const scheduleEnqueue = vi.fn();
    const dependencies = { database, reader: githubReader, secret, scheduleEnqueue };

    const firstResponse = await receiveWebhook(createRequest('delivery-1', secret), dependencies);
    const secondResponse = await receiveWebhook(createRequest('delivery-1', secret), dependencies);

    expect([firstResponse.status, secondResponse.status]).toEqual([200, 200]);
    expect(await testDatabase.select().from(webhookEvents)).toHaveLength(1);
    expect(scheduleEnqueue).toHaveBeenCalledOnce();
  });

  it('schedules a redelivered failed event again', async () => {
    const scheduleEnqueue = vi.fn();
    const failedEvent = eq(webhookEvents.deliveryId, 'delivery-1');
    await testDatabase
      .update(webhookEvents)
      .set({ status: 'FAILED', failureReason: 'Handler failed', finishedAt: new Date() })
      .where(failedEvent);

    await receiveWebhook(createRequest('delivery-1', secret), {
      database,
      reader: githubReader,
      secret,
      scheduleEnqueue,
    });

    const [redeliveredEvent] = await testDatabase.select().from(webhookEvents).where(failedEvent);
    expect(redeliveredEvent).toMatchObject({ status: 'RECEIVED', failureReason: null, finishedAt: null });
    expect(scheduleEnqueue).toHaveBeenCalledExactlyOnceWith(redeliveredEvent.id);
  });

  it('stores and schedules nothing for a wrong signature', async () => {
    const scheduleEnqueue = vi.fn();

    const response = await receiveWebhook(createRequest('delivery-2', 'another-test-secret'), {
      database,
      reader: githubReader,
      secret,
      scheduleEnqueue,
    });

    expect(response.status).toBe(401);
    expect(await testDatabase.select().from(webhookEvents)).toHaveLength(1);
    expect(scheduleEnqueue).not.toHaveBeenCalled();
  });
});
