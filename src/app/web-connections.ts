import type { Redis } from 'ioredis';

import { parseWebEnv } from '../config/env';
import { createDatabase, type Database } from '../db/client';
import { DATABASE_TIMEOUT_MS } from '../db/db-constants';
import { createRedis } from '../redis/client';
import { createWebhookQueue, type WebhookQueue } from '../webhooks/webhook-queue';

let connections:
  | { env: ReturnType<typeof parseWebEnv>; database: Database; redis: Redis; webhookQueue: WebhookQueue }
  | undefined;

export function getWebConnections() {
  if (!connections) {
    const env = parseWebEnv();
    const redis = createRedis(env.REDIS_URL);
    connections = {
      env,
      database: createDatabase(env.DATABASE_URL, { queryTimeoutMs: DATABASE_TIMEOUT_MS }),
      redis,
      webhookQueue: createWebhookQueue(redis),
    };
  }

  return connections;
}
