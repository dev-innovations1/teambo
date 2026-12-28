import { sql } from 'drizzle-orm';
import { bigint, index, json, pgEnum, pgTable, text, timestamp, unique } from 'drizzle-orm/pg-core';

export const webhookProvider = pgEnum('webhook_provider', ['slack', 'github', 'jira']);
export const webhookStatus = pgEnum('webhook_status', ['RECEIVED', 'QUEUED', 'PROCESSED', 'FAILED']);

export const webhookEvents = pgTable(
  'webhook_events',
  {
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    provider: webhookProvider().notNull(),
    deliveryId: text('delivery_id').notNull(),
    eventType: text('event_type').notNull(),
    payload: json().notNull(),
    status: webhookStatus()
      .notNull()
      .default('RECEIVED'),
    failureReason: text('failure_reason'),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    queuedAt: timestamp('queued_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [
    unique('webhook_events_provider_delivery_id_unique').on(table.provider, table.deliveryId),
    index('webhook_events_unfinished_index')
      .on(table.status, table.id)
      .where(sql`${table.status} in ('RECEIVED', 'QUEUED')`),
  ],
);
