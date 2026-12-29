import { and, asc, eq, gt, inArray, lt, sql } from 'drizzle-orm';

import type { Database } from '../db/client';
import { webhookEvents } from '../db/schema';
import {
  FAILURE_REASON_MAX_LENGTH,
  RECEIVED_STALE_AFTER_MINUTES,
  QUEUED_STALE_AFTER_MINUTES,
} from './webhook-constants';
import type { NewWebhookEvent } from './webhook.types';

export async function saveWebhookEvent(database: Database, newWebhookEvent: NewWebhookEvent) {
  const [savedEvent] = await database
    .insert(webhookEvents)
    .values(newWebhookEvent)
    .onConflictDoUpdate({
      target: [webhookEvents.provider, webhookEvents.deliveryId],
      set: { status: 'RECEIVED', receivedAt: sql`now()`, failureReason: null, queuedAt: null, finishedAt: null },
      setWhere: eq(webhookEvents.status, 'FAILED'),
    })
    .returning({ id: webhookEvents.id });

  return savedEvent?.id;
}

export async function findWebhookEvent(database: Database, eventId: number) {
  const [webhookEvent] = await database.select().from(webhookEvents).where(eq(webhookEvents.id, eventId));

  return webhookEvent;
}

export async function findStaleReceivedWebhookEventIds(database: Database, limit: number) {
  const staleEvents = await database
    .select({ id: webhookEvents.id })
    .from(webhookEvents)
    .where(
      and(
        eq(webhookEvents.status, 'RECEIVED'),
        lt(webhookEvents.receivedAt, sql`now() - make_interval(mins => ${RECEIVED_STALE_AFTER_MINUTES})`),
      ),
    )
    .orderBy(asc(webhookEvents.id))
    .limit(limit);

  return staleEvents.map(({ id }) => id);
}

export async function findStaleQueuedWebhookEventIds(database: Database, afterEventId: number, limit: number) {
  const staleEvents = await database
    .select({ id: webhookEvents.id })
    .from(webhookEvents)
    .where(
      and(
        eq(webhookEvents.status, 'QUEUED'),
        lt(webhookEvents.queuedAt, sql`now() - make_interval(mins => ${QUEUED_STALE_AFTER_MINUTES})`),
        gt(webhookEvents.id, afterEventId),
      ),
    )
    .orderBy(asc(webhookEvents.id))
    .limit(limit);

  return staleEvents.map(({ id }) => id);
}

export async function refreshWebhookEventQueuedAt(database: Database, eventId: number) {
  await database
    .update(webhookEvents)
    .set({ queuedAt: sql`now()` })
    .where(and(eq(webhookEvents.id, eventId), eq(webhookEvents.status, 'QUEUED')));
}

export async function markWebhookEventQueued(database: Database, eventId: number) {
  await database
    .update(webhookEvents)
    .set({ status: 'QUEUED', queuedAt: sql`now()` })
    .where(and(eq(webhookEvents.id, eventId), eq(webhookEvents.status, 'RECEIVED')));
}

export async function markWebhookEventProcessed(database: Database, eventId: number) {
  await database
    .update(webhookEvents)
    .set({ status: 'PROCESSED', finishedAt: sql`now()` })
    .where(and(eq(webhookEvents.id, eventId), inArray(webhookEvents.status, ['RECEIVED', 'QUEUED'])));
}

export async function markWebhookEventFailed(database: Database, eventId: number, failureReason: string) {
  await database
    .update(webhookEvents)
    .set({
      status: 'FAILED',
      failureReason: failureReason.replaceAll('\u0000', '').slice(0, FAILURE_REASON_MAX_LENGTH),
      finishedAt: sql`now()`,
    })
    .where(and(eq(webhookEvents.id, eventId), inArray(webhookEvents.status, ['RECEIVED', 'QUEUED'])));
}
