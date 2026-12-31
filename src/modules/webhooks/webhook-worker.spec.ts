import { DelayedError, type Job } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';

import type { Database } from '../../core/db/client';
import { findWebhookEventOrDelayJob } from './webhook-worker';
import type { WebhookJobData } from './webhook.types';

function createDatabase(findEvents: () => Promise<unknown[]>) {
  return { select: () => ({ from: () => ({ where: findEvents }) }) } as unknown as Database;
}

function createJob() {
  const moveToDelayed = vi.fn();

  return { job: { data: { eventId: '1' }, moveToDelayed } as unknown as Job<WebhookJobData>, moveToDelayed };
}

describe('findWebhookEventOrDelayJob', () => {
  it('returns the event when the database is reachable', async () => {
    const { job, moveToDelayed } = createJob();

    expect(await findWebhookEventOrDelayJob(createDatabase(async () => [{ id: 1 }]), job, 'token')).toEqual({ id: 1 });
    expect(moveToDelayed).not.toHaveBeenCalled();
  });

  it('delays the job when the database is unreachable', async () => {
    const { job, moveToDelayed } = createJob();
    const database = createDatabase(async () => {
      throw new Error('Connection refused');
    });

    await expect(findWebhookEventOrDelayJob(database, job, 'token')).rejects.toBeInstanceOf(DelayedError);
    expect(moveToDelayed).toHaveBeenCalledExactlyOnceWith(expect.any(Number), 'token');
  });
});
