import { describeError } from '../../core/db/client';
import { MAX_BODY_BYTES } from './webhook-constants';
import { saveWebhookEvent } from './webhook-events';
import type { WebhookDependencies } from './webhook.types';

async function readRawBody(request: Request) {
  const chunks: Uint8Array[] = [];
  let byteLength = 0;

  for await (const chunk of request.body ?? []) {
    byteLength += chunk.byteLength;

    if (byteLength > MAX_BODY_BYTES) {
      return undefined;
    }

    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
}

export async function receiveWebhook(
  request: Request,
  { database, reader, secret, scheduleEnqueue }: WebhookDependencies,
) {
  const rawBody = await readRawBody(request);

  if (!rawBody) {
    return new Response(null, { status: 413 });
  }

  if (!reader.isSignatureValid(request.headers, rawBody, secret)) {
    return new Response(null, { status: 401 });
  }

  const message = reader.readMessage(request.headers, rawBody);

  if (message.kind === 'invalid') {
    return new Response(null, { status: 400 });
  }

  if (message.kind === 'challenge') {
    return Response.json({ challenge: message.challenge });
  }

  const { deliveryId, eventType, payload } = message;

  try {
    const eventId = await saveWebhookEvent(database, {
      provider: reader.provider,
      deliveryId,
      eventType,
      payload,
    });

    if (eventId !== undefined) {
      scheduleEnqueue(eventId);
    }
  } catch (error) {
    console.error(`Webhook event from ${reader.provider} was not saved: ${describeError(error)}`);
    return new Response(null, { status: 500 });
  }

  return new Response(null, { status: 200 });
}
