import { createApprovals } from '../approvals/approvals';
import { parseWorkerEnv } from '../config/env';
import { createDatabase } from '../db/client';
import { DATABASE_TIMEOUT_MS } from '../db/db-constants';
import { checkDependencies } from '../health/check-dependencies';
import { markInterruptedRunsFailed } from '../journal/run-journal';
import { startIdentityRefresh } from '../masking/identity-directory';
import { createRedis, createWorkerRedis } from '../redis/client';
import { createSlackClient } from '../slack/slack-client';
import { createWebhookQueue, startWebhookRecovery } from '../webhooks/webhook-queue';
import { startWebhookWorker } from '../webhooks/webhook-worker';
import type { WebhookEvent } from '../webhooks/webhook.types';
import { SHUTDOWN_TIMEOUT_MS } from './worker-constants';

async function logWebhookEvent({ id, provider, eventType }: WebhookEvent) {
  console.log(`Processing webhook event ${id}: ${provider} ${eventType}`);
}

async function startWorker() {
  const env = parseWorkerEnv();
  const database = createDatabase(env.DATABASE_URL, { queryTimeoutMs: DATABASE_TIMEOUT_MS });
  const redis = createRedis(env.REDIS_URL);
  const slack = createSlackClient({ botToken: env.SLACK_BOT_TOKEN });
  const approvals = createApprovals({
    database,
    slack,
    channelId: env.SLACK_APPROVAL_CHANNEL_ID,
    approverUserIds: env.SLACK_APPROVER_USER_IDS,
    actions: [],
    executions: {},
  });

  async function handleWebhookEvent(webhookEvent: WebhookEvent) {
    if (webhookEvent.provider === 'slack' && webhookEvent.eventType === 'block_actions') {
      await approvals.handleApprovalClick(webhookEvent);
      return;
    }

    await logWebhookEvent(webhookEvent);
  }

  let stopWebhookProcessing = async () => {};

  async function closeConnections() {
    redis.disconnect();
    await database.$client.end();
  }

  async function handleShutdown(signal: NodeJS.Signals) {
    console.log(`Worker received ${signal}, shutting down`);
    setTimeout(() => {
      console.error('Worker shutdown timed out');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);

    try {
      await stopWebhookProcessing();
      await closeConnections();
      process.exit(0);
    } catch (error) {
      console.error(`Worker shutdown failed: ${(error as Error).message}`);
      process.exit(1);
    }
  }

  process.once('SIGTERM', handleShutdown);
  process.once('SIGINT', handleShutdown);

  const { isDatabaseReady, isRedisReady } = await checkDependencies(database, redis);

  if (!isDatabaseReady || !isRedisReady) {
    await closeConnections();
    throw new Error(`Dependencies unreachable: database ${isDatabaseReady}, redis ${isRedisReady}`);
  }

  await markInterruptedRunsFailed(database);
  await approvals.markInterruptedApprovalsUnknown();

  const stopIdentityRefresh = startIdentityRefresh(database, slack);
  const stopApprovalCheck = approvals.startApprovalCheck();
  const workerRedis = createWorkerRedis(env.REDIS_URL);
  const stopWebhookWorker = startWebhookWorker({ database, redis: workerRedis, handleEvent: handleWebhookEvent });
  const webhookQueue = createWebhookQueue(redis);
  const stopWebhookRecovery = startWebhookRecovery(database, webhookQueue);

  stopWebhookProcessing = async () => {
    await Promise.all([stopWebhookRecovery(), stopWebhookWorker(), stopIdentityRefresh(), stopApprovalCheck()]);
    await webhookQueue.close();
    workerRedis.disconnect();
  };

  console.log('Worker is ready: database and Redis are reachable');
}

startWorker().catch((error: Error) => {
  console.error(`Worker failed to start: ${error.message}`);
  process.exit(1);
});
