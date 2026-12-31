import { slackInteractionsReader } from '../../../../../modules/webhooks/webhook-providers';
import { createWebhookRoute } from '../../create-webhook-route';

export const POST = createWebhookRoute(slackInteractionsReader);
