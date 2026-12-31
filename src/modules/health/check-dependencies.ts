import { sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';

import type { Database } from '../../core/db/client';

export async function checkDependencies(database: Database, redis: Redis) {
  const [databaseCheck, redisCheck] = await Promise.allSettled([database.execute(sql`select 1`), redis.ping()]);

  return {
    isDatabaseReady: databaseCheck.status === 'fulfilled',
    isRedisReady: redisCheck.status === 'fulfilled',
  };
}
