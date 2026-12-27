import { Redis } from 'ioredis';

import { REDIS_TIMEOUT_MS } from './redis-constants';

export function createRedis(url: string) {
  const redis = new Redis(url, {
    connectTimeout: REDIS_TIMEOUT_MS,
    commandTimeout: REDIS_TIMEOUT_MS,
    maxRetriesPerRequest: 1,
  });

  redis.on('error', (error) => {
    console.error(`Redis error: ${error.message}`);
  });

  return redis;
}
