import type { Redis } from 'ioredis';

import { parseWebEnv } from '../../../config/env';
import { createDatabase, type Database } from '../../../db/client';
import { DATABASE_TIMEOUT_MS } from '../../../db/db-constants';
import { checkDependencies } from '../../../health/check-dependencies';
import { createRedis } from '../../../redis/client';

let connections: { database: Database; redis: Redis } | undefined;

function getConnections() {
  if (!connections) {
    const env = parseWebEnv();
    connections = {
      database: createDatabase(env.DATABASE_URL, { queryTimeoutMs: DATABASE_TIMEOUT_MS }),
      redis: createRedis(env.REDIS_URL),
    };
  }

  return connections;
}

export async function GET() {
  try {
    const { database, redis } = getConnections();
    const { isDatabaseReady, isRedisReady } = await checkDependencies(database, redis);
    const isHealthy = isDatabaseReady && isRedisReady;

    return Response.json({ status: isHealthy ? 'ok' : 'unavailable' }, { status: isHealthy ? 200 : 503 });
  } catch (error) {
    console.error(`Health check failed: ${(error as Error).message}`);
    return Response.json({ status: 'unavailable' }, { status: 503 });
  }
}
