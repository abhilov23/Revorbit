import { createRedis, type Redis } from "@revorbit/queue";

import { redisConfig } from "@/config/env";

const globalForRedis = globalThis as unknown as { revorbitRedis?: Redis };

/**
 * Shared Redis client cached across warm serverless invocations.
 *
 * Opening one connection per module (sessions, rate-limiting, idempotency,
 * OAuth state, queue producers) would multiply connection usage per instance.
 */
export function getRedis(): Redis {
  if (!globalForRedis.revorbitRedis) {
    globalForRedis.revorbitRedis = createRedis(redisConfig);
  }

  return globalForRedis.revorbitRedis;
}
