import { sql } from 'drizzle-orm';
import {
  bigint,
  index,
  integer,
  json,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core';

import type { KnownIdentity } from '../../ai/masking/masking.types';

export const webhookProvider = pgEnum('webhook_provider', ['slack', 'github', 'jira']);
export const webhookStatus = pgEnum('webhook_status', ['RECEIVED', 'QUEUED', 'PROCESSED', 'FAILED']);

export const runStatus = pgEnum('run_status', ['RUNNING', 'SUCCEEDED', 'FAILED']);
export const callKind = pgEnum('call_kind', ['MODEL', 'TOOL']);
export const callStatus = pgEnum('call_status', ['SUCCEEDED', 'FAILED']);
export const approvalStatus = pgEnum('approval_status', [
  'CREATED',
  'PENDING',
  'EXECUTING',
  'SUCCEEDED',
  'FAILED',
  'UNKNOWN',
  'REJECTED',
  'EXPIRED',
  'CANCELLED',
]);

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

export const runs = pgTable(
  'runs',
  {
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    workflow: text().notNull(),
    webhookEventId: bigint('webhook_event_id', { mode: 'number' }).references(() => webhookEvents.id),
    model: text().notNull(),
    status: runStatus().notNull().default('RUNNING'),
    failureReason: text('failure_reason'),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    cacheCreationInputTokens: integer('cache_creation_input_tokens').notNull().default(0),
    cacheReadInputTokens: integer('cache_read_input_tokens').notNull().default(0),
    costUsd: numeric('cost_usd', { precision: 14, scale: 8, mode: 'number' }).notNull().default(0),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [index('runs_webhook_event_id_index').on(table.webhookEventId)],
);

export const calls = pgTable(
  'calls',
  {
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    runId: bigint('run_id', { mode: 'number' })
      .notNull()
      .references(() => runs.id),
    kind: callKind().notNull(),
    name: text().notNull(),
    status: callStatus().notNull(),
    arguments: jsonb(),
    stopReason: text('stop_reason'),
    requestId: text('request_id'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    cacheCreationInputTokens: integer('cache_creation_input_tokens'),
    cacheReadInputTokens: integer('cache_read_input_tokens'),
    costUsd: numeric('cost_usd', { precision: 14, scale: 8, mode: 'number' }),
    failureReason: text('failure_reason'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }).notNull(),
  },
  (table) => [index('calls_run_id_index').on(table.runId)],
);

export const approvals = pgTable(
  'approvals',
  {
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    runId: bigint('run_id', { mode: 'number' }).references(() => runs.id),
    webhookEventId: bigint('webhook_event_id', { mode: 'number' }).references(() => webhookEvents.id),
    action: text().notNull(),
    arguments: jsonb().notNull(),
    tokenHash: text('token_hash').unique('approvals_token_hash_unique'),
    status: approvalStatus().notNull().default('CREATED'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    deliveryAttempts: integer('delivery_attempts').notNull().default(0),
    nextDeliveryAt: timestamp('next_delivery_at', { withTimezone: true }).notNull().defaultNow(),
    slackMessageTs: text('slack_message_ts'),
    decidedBy: text('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionEventId: bigint('decision_event_id', { mode: 'number' }).references(() => webhookEvents.id),
    resultUrl: text('result_url'),
    failureReason: text('failure_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [
    index('approvals_run_id_index').on(table.runId),
    unique('approvals_webhook_event_id_action_unique').on(table.webhookEventId, table.action),
    index('approvals_unfinished_index')
      .on(table.status, table.id)
      .where(sql`${table.status} in ('CREATED', 'PENDING')`),
  ],
);

export const identityDirectories = pgTable('identity_directories', {
  source: webhookProvider().primaryKey(),
  identities: jsonb().$type<KnownIdentity[]>().notNull(),
  refreshedAt: timestamp('refreshed_at', { withTimezone: true }).notNull().defaultNow(),
});
