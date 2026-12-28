import { Redis } from 'ioredis';

import { REDIS_TIMEOUT_MS } from './redis-constants';

function logRedisErrors(redis: Redis) {
  redis.on('error', (error) => {
    console.error(`Redis error: ${error.message}`);
  });

  return redis;
}

export function createRedis(url: string) {
  return logRedisErrors(
    new Redis(url, {
      connectTimeout: REDIS_TIMEOUT_MS,
      commandTimeout: REDIS_TIMEOUT_MS,
      maxRetriesPerRequest: 1,
    }),
  );
}

export function createWorkerRedis(url: string) {
  return logRedisErrors(
    new Redis(url, {
      connectTimeout: REDIS_TIMEOUT_MS,
      maxRetriesPerRequest: null,
    }),
  );
}
