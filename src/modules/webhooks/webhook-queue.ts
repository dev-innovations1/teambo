import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

import { describeError, type Database } from '../../core/db/client';
import {
  WEBHOOK_QUEUE_NAME,
  RECOVERY_INTERVAL_MS,
  RECOVERY_BATCH_SIZE,
  JOB_ATTEMPTS,
  JOB_BACKOFF_DELAY_MS,
} from './webhook-constants';
import {
  findStaleQueuedWebhookEventIds,
  findStaleReceivedWebhookEventIds,
  markWebhookEventFailed,
  markWebhookEventQueued,
  refreshWebhookEventQueuedAt,
} from './webhook-events';
import type { WebhookJobData } from './webhook.types';

export function createWebhookQueue(redis: Redis) {
  const queue = new Queue<WebhookJobData>(WEBHOOK_QUEUE_NAME, {
    connection: redis,
    skipVersionCheck: true,
    skipWaitingForReady: true,
  });

  queue.on('error', (error) => {
    console.error(`Webhook queue error: ${error.message}`);
  });

  return queue;
}

export type WebhookQueue = ReturnType<typeof createWebhookQueue>;

function createJobId(eventId: number) {
  return `webhook-event-${eventId}`;
}

async function addWebhookJob(queue: WebhookQueue, eventId: number) {
  await queue.add(
    'webhook-event',
    { eventId: String(eventId) },
    {
      jobId: createJobId(eventId),
      attempts: JOB_ATTEMPTS,
      backoff: { type: 'exponential', delay: JOB_BACKOFF_DELAY_MS },
      removeOnComplete: true,
    },
  );
}

async function removeFailedWebhookJob(queue: WebhookQueue, eventId: number) {
  const jobId = createJobId(eventId);

  if ((await queue.getJobState(jobId)) === 'failed') {
    await queue.remove(jobId);
  }
}

export async function enqueueWebhookEvent(database: Database, queue: WebhookQueue, eventId: number) {
  await removeFailedWebhookJob(queue, eventId);
  await addWebhookJob(queue, eventId);
  await markWebhookEventQueued(database, eventId);
}

async function recoverReceivedWebhookEvents(database: Database, queue: WebhookQueue) {
  for (const eventId of await findStaleReceivedWebhookEventIds(database, RECOVERY_BATCH_SIZE)) {
    await enqueueWebhookEvent(database, queue, eventId);
  }
}

async function recoverQueuedWebhookEvent(database: Database, queue: WebhookQueue, eventId: number) {
  const jobState = await queue.getJobState(createJobId(eventId));

  if (jobState === 'failed') {
    const failedJob = await queue.getJob(createJobId(eventId));
    await markWebhookEventFailed(database, eventId, failedJob?.failedReason || 'Webhook job failed');
  } else if (jobState === 'unknown') {
    await addWebhookJob(queue, eventId);
    await refreshWebhookEventQueuedAt(database, eventId);
  }
}

async function recoverQueuedWebhookEvents(database: Database, queue: WebhookQueue) {
  let lastEventId = 0;
  let eventIds: number[];

  do {
    eventIds = await findStaleQueuedWebhookEventIds(database, lastEventId, RECOVERY_BATCH_SIZE);

    for (const eventId of eventIds) {
      await recoverQueuedWebhookEvent(database, queue, eventId);
      lastEventId = eventId;
    }
  } while (eventIds.length === RECOVERY_BATCH_SIZE);
}

export async function recoverWebhookEvents(database: Database, queue: WebhookQueue) {
  for (const recoverEvents of [recoverReceivedWebhookEvents, recoverQueuedWebhookEvents]) {
    try {
      await recoverEvents(database, queue);
    } catch (error) {
      console.error(`Webhook recovery failed: ${describeError(error)}`);
    }
  }
}

export function startWebhookRecovery(database: Database, queue: WebhookQueue) {
  let activeRecovery: Promise<void> | undefined;

  function recover() {
    activeRecovery ??= recoverWebhookEvents(database, queue).finally(() => {
      activeRecovery = undefined;
    });
  }

  recover();
  const recoveryTimer = setInterval(recover, RECOVERY_INTERVAL_MS);

  return async function stopWebhookRecovery() {
    clearInterval(recoveryTimer);
    await activeRecovery;
  };
}
