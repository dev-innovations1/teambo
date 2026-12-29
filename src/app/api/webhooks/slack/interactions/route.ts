import { slackInteractionsReader } from '../../../../../webhooks/webhook-providers';
import { createWebhookRoute } from '../../create-webhook-route';

export const POST = createWebhookRoute(slackInteractionsReader);
