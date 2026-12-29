import { after } from 'next/server';

import { describeError } from '../../../db/client';
import { receiveWebhook } from '../../../webhooks/receive-webhook';
import { enqueueWebhookEvent } from '../../../webhooks/webhook-queue';
import type { WebhookReader } from '../../../webhooks/webhook.types';
import { getWebConnections } from '../../web-connections';

export function createWebhookRoute(reader: WebhookReader) {
  return async function handleWebhookRequest(request: Request) {
    const { env, database, webhookQueue } = getWebConnections();

    return receiveWebhook(request, {
      database,
      reader,
      secret: env[reader.secretName],
      scheduleEnqueue: (eventId) => {
        after(async () => {
          try {
            await enqueueWebhookEvent(database, webhookQueue, eventId);
          } catch (error) {
            console.error(`Webhook event ${eventId} was not queued: ${describeError(error)}`);
          }
        });
      },
    });
  };
}
