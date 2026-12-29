import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

import { replaceApprovalTokens } from '../approvals/approval-token';
import { SLACK_TIMESTAMP_TOLERANCE_SECONDS } from './webhook-constants';
import type { WebhookMessage, WebhookReader } from './webhook.types';

const identifierSchema = z
  .string()
  .min(1)
  .max(500)
  .refine((identifier) => !identifier.includes('\u0000'));
const jsonObjectSchema = z.record(z.string(), z.unknown());
const slackUrlVerificationSchema = z.object({ type: z.literal('url_verification'), challenge: z.string() });
const slackEventSchema = z.object({ event_id: identifierSchema, event: z.object({ type: identifierSchema }) });
const slackInteractionSchema = z.object({ trigger_id: identifierSchema, type: identifierSchema });
const jiraEventSchema = z.object({ webhookEvent: identifierSchema });

function isHmacValid(
  signature: string | null,
  secret: string,
  prefix: string,
  signedParts: (string | Buffer)[],
) {
  if (!signature) {
    return false;
  }

  const hmac = createHmac('sha256', secret);
  signedParts.forEach((signedPart) => hmac.update(signedPart));

  const expectedSignature = Buffer.from(`${prefix}${hmac.digest('hex')}`);
  const receivedSignature = Buffer.from(signature);

  return (
    receivedSignature.length === expectedSignature.length && timingSafeEqual(receivedSignature, expectedSignature)
  );
}

function isSlackSignatureValid(headers: Headers, rawBody: Buffer, secret: string) {
  const timestamp = headers.get('x-slack-request-timestamp');

  if (!timestamp || !/^\d+$/.test(timestamp)) {
    return false;
  }

  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > SLACK_TIMESTAMP_TOLERANCE_SECONDS) {
    return false;
  }

  return isHmacValid(headers.get('x-slack-signature'), secret, 'v0=', [`v0:${timestamp}:`, rawBody]);
}

function parseJsonObject(text: string, reviver?: (key: string, value: unknown) => unknown) {
  try {
    return jsonObjectSchema.safeParse(JSON.parse(text, reviver)).data;
  } catch {
    return undefined;
  }
}

function sanitizeSlackValue(key: string, value: unknown) {
  if (key === 'response_url') {
    return undefined;
  }

  return typeof value === 'string' ? replaceApprovalTokens(value) : value;
}

function parseSlackPayload(text: string) {
  const payload = parseJsonObject(text, sanitizeSlackValue);
  delete payload?.token;

  return payload;
}

function createEventMessage(
  deliveryId: string | null,
  eventType: string | null,
  payload: Record<string, unknown> | undefined,
): WebhookMessage {
  const parsedDeliveryId = identifierSchema.safeParse(deliveryId);
  const parsedEventType = identifierSchema.safeParse(eventType);

  if (!payload || !parsedDeliveryId.success || !parsedEventType.success) {
    return { kind: 'invalid' };
  }

  return { kind: 'event', deliveryId: parsedDeliveryId.data, eventType: parsedEventType.data, payload };
}

export const slackEventsReader: WebhookReader = {
  provider: 'slack',
  secretName: 'SLACK_SIGNING_SECRET',
  isSignatureValid: isSlackSignatureValid,
  readMessage(_headers, rawBody) {
    const payload = parseSlackPayload(rawBody.toString('utf8'));
    const urlVerification = slackUrlVerificationSchema.safeParse(payload);

    if (urlVerification.success) {
      return { kind: 'challenge', challenge: urlVerification.data.challenge };
    }

    const slackEvent = slackEventSchema.safeParse(payload);

    return slackEvent.success
      ? createEventMessage(slackEvent.data.event_id, slackEvent.data.event.type, payload)
      : { kind: 'invalid' };
  },
};

export const slackInteractionsReader: WebhookReader = {
  provider: 'slack',
  secretName: 'SLACK_SIGNING_SECRET',
  isSignatureValid: isSlackSignatureValid,
  readMessage(_headers, rawBody) {
    const formPayload = new URLSearchParams(rawBody.toString('utf8')).get('payload');
    const payload = formPayload === null ? undefined : parseSlackPayload(formPayload);
    const interaction = slackInteractionSchema.safeParse(payload);

    return interaction.success
      ? createEventMessage(interaction.data.trigger_id, interaction.data.type, payload)
      : { kind: 'invalid' };
  },
};

export const githubReader: WebhookReader = {
  provider: 'github',
  secretName: 'GITHUB_WEBHOOK_SECRET',
  isSignatureValid: (headers, rawBody, secret) =>
    isHmacValid(headers.get('x-hub-signature-256'), secret, 'sha256=', [rawBody]),
  readMessage: (headers, rawBody) =>
    createEventMessage(
      headers.get('x-github-delivery'),
      headers.get('x-github-event'),
      parseJsonObject(rawBody.toString('utf8')),
    ),
};

export const jiraReader: WebhookReader = {
  provider: 'jira',
  secretName: 'JIRA_WEBHOOK_SECRET',
  isSignatureValid: (headers, rawBody, secret) =>
    isHmacValid(headers.get('x-hub-signature'), secret, 'sha256=', [rawBody]),
  readMessage(headers, rawBody) {
    const payload = parseJsonObject(rawBody.toString('utf8'));
    const jiraEvent = jiraEventSchema.safeParse(payload);

    return jiraEvent.success
      ? createEventMessage(headers.get('x-atlassian-webhook-identifier'), jiraEvent.data.webhookEvent, payload)
      : { kind: 'invalid' };
  },
};
