import { parseWorkerEnv } from '../config/env';
import { createDatabase } from '../db/client';
import { DATABASE_TIMEOUT_MS } from '../db/db-constants';
import { checkDependencies } from '../health/check-dependencies';
import { createRedis } from '../redis/client';

async function startWorker() {
  const env = parseWorkerEnv();
  const database = createDatabase(env.DATABASE_URL, { queryTimeoutMs: DATABASE_TIMEOUT_MS });
  const redis = createRedis(env.REDIS_URL);

  async function closeConnections() {
    redis.disconnect();
    await database.$client.end();
  }

  async function handleShutdown(signal: NodeJS.Signals) {
    console.log(`Worker received ${signal}, shutting down`);
    await closeConnections();
    process.exit(0);
  }

  process.once('SIGTERM', handleShutdown);
  process.once('SIGINT', handleShutdown);

  const { isDatabaseReady, isRedisReady } = await checkDependencies(database, redis);

  if (!isDatabaseReady || !isRedisReady) {
    await closeConnections();
    throw new Error(`Dependencies unreachable: database ${isDatabaseReady}, redis ${isRedisReady}`);
  }

  console.log('Worker is ready: database and Redis are reachable');
}

startWorker().catch((error: Error) => {
  console.error(`Worker failed to start: ${error.message}`);
  process.exit(1);
});
