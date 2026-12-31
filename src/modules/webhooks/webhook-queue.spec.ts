import { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Database } from '../../core/db/client';
import { webhookEvents } from '../../core/db/schema';
import { recoverWebhookEvents, type WebhookQueue } from './webhook-queue';

const client = new PGlite();
const testDatabase = drizzle({ client });
const database = testDatabase as unknown as Database;

function createQueue(jobState: 'failed' | 'waiting') {
  return {
    getJobState: async () => jobState,
    getJob: async () => ({ failedReason: 'Handler failed' }),
  } as unknown as WebhookQueue;
}

async function recoverStaleQueuedEvent(deliveryId: string, jobState: 'failed' | 'waiting') {
  const [{ id }] = await testDatabase
    .insert(webhookEvents)
    .values({
      provider: 'github',
      deliveryId,
      eventType: 'pull_request',
      payload: {},
      status: 'QUEUED',
      queuedAt: new Date(Date.now() - 60 * 60 * 1000),
    })
    .returning({ id: webhookEvents.id });

  await recoverWebhookEvents(database, createQueue(jobState));
  const [recoveredEvent] = await testDatabase.select().from(webhookEvents).where(eq(webhookEvents.id, id));

  return recoveredEvent;
}

describe('recoverWebhookEvents', () => {
  beforeAll(async () => {
    await migrate(testDatabase, { migrationsFolder: 'drizzle' });
  }, 30_000);

  afterAll(async () => {
    await client.close();
  });

  it('marks a stale event with a failed job as failed', async () => {
    const recoveredEvent = await recoverStaleQueuedEvent('delivery-1', 'failed');

    expect(recoveredEvent).toMatchObject({ status: 'FAILED', failureReason: 'Handler failed' });
  });

  it('leaves a stale event with a waiting job queued', async () => {
    const recoveredEvent = await recoverStaleQueuedEvent('delivery-2', 'waiting');

    expect(recoveredEvent).toMatchObject({ status: 'QUEUED', failureReason: null });
  });
});
