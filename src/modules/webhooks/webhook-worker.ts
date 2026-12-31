import { DelayedError, UnrecoverableError, Worker, type Job } from 'bullmq';
import { DrizzleQueryError } from 'drizzle-orm';

import { describeError, type Database } from '../../core/db/client';
import { DATABASE_OUTAGE_DELAY_MS, WEBHOOK_QUEUE_NAME } from './webhook-constants';
import { findWebhookEvent, markWebhookEventFailed, markWebhookEventProcessed } from './webhook-events';
import type { WebhookJobData, WebhookWorkerOptions } from './webhook.types';

export async function findWebhookEventOrDelayJob(database: Database, job: Job<WebhookJobData>, token?: string) {
  try {
    return await findWebhookEvent(database, Number(job.data.eventId));
  } catch (error) {
    console.error(`Webhook event ${job.data.eventId} was delayed: ${describeError(error)}`);
    await job.moveToDelayed(Date.now() + DATABASE_OUTAGE_DELAY_MS, token);
    throw new DelayedError();
  }
}

export function startWebhookWorker({ database, redis, handleEvent }: WebhookWorkerOptions) {
  const pendingFailureRecords = new Set<Promise<void>>();

  const worker = new Worker<WebhookJobData>(
    WEBHOOK_QUEUE_NAME,
    async (job, token) => {
      try {
        const webhookEvent = await findWebhookEventOrDelayJob(database, job, token);

        if (!webhookEvent) {
          throw new UnrecoverableError('Webhook event not found');
        }

        if (webhookEvent.status === 'PROCESSED' || webhookEvent.status === 'FAILED') {
          return;
        }

        await handleEvent(webhookEvent);
        await markWebhookEventProcessed(database, webhookEvent.id);
      } catch (error) {
        throw error instanceof DrizzleQueryError ? new Error(describeError(error)) : error;
      }
    },
    { connection: redis },
  );

  worker.on('error', (error) => {
    console.error(`Webhook worker error: ${error.message}`);
  });

  worker.on('failed', (job, error) => {
    if (!job?.finishedOn) {
      return;
    }

    const { eventId } = job.data;
    const failureReason = describeError(error);
    console.error(`Webhook event ${eventId} failed: ${failureReason}`);

    const failureRecord: Promise<void> = markWebhookEventFailed(database, Number(eventId), failureReason)
      .catch((recordError: unknown) => {
        console.error(`Webhook event ${eventId} failure was not recorded: ${describeError(recordError)}`);
      })
      .finally(() => pendingFailureRecords.delete(failureRecord));

    pendingFailureRecords.add(failureRecord);
  });

  return async function stopWebhookWorker() {
    await worker.close();
    await Promise.all(pendingFailureRecords);
  };
}
