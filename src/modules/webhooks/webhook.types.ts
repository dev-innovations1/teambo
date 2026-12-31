import type { Redis } from 'ioredis';

import type { Database } from '../../core/db/client';
import type { webhookEvents } from '../../core/db/schema';

export interface WebhookDependencies {
  database: Database;
  reader: WebhookReader;
  secret: string;
  scheduleEnqueue: (eventId: number) => void;
}

export type WebhookEvent = typeof webhookEvents.$inferSelect;

export type WebhookProvider = WebhookEvent['provider'];

export type NewWebhookEvent = Pick<WebhookEvent, 'provider' | 'deliveryId' | 'eventType' | 'payload'>;

export type WebhookMessage =
  | { kind: 'challenge'; challenge: string }
  | { kind: 'event'; deliveryId: string; eventType: string; payload: Record<string, unknown> }
  | { kind: 'invalid' };

export type WebhookSecretName = 'SLACK_SIGNING_SECRET' | 'GITHUB_WEBHOOK_SECRET' | 'JIRA_WEBHOOK_SECRET';

export interface WebhookReader {
  provider: WebhookProvider;
  secretName: WebhookSecretName;
  isSignatureValid(headers: Headers, rawBody: Buffer, secret: string): boolean;
  readMessage(headers: Headers, rawBody: Buffer): WebhookMessage;
}

export interface WebhookJobData {
  eventId: string;
}

export interface WebhookWorkerOptions {
  database: Database;
  redis: Redis;
  handleEvent: (webhookEvent: WebhookEvent) => Promise<void>;
}
