import { Redis as IORedis } from "ioredis";

export interface RedisConnectionConfig {
  url?: string;
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  tls?: boolean;
}

export function createRedis(config: RedisConnectionConfig): IORedis {
  const baseOptions = {
    maxRetriesPerRequest: null,
  };

  if (config.url) {
    const useTls = config.tls || config.url.startsWith("rediss://");

    return new IORedis(config.url, {
      ...baseOptions,
      ...(useTls ? { tls: { rejectUnauthorized: false } } : {}),
    });
  }

  return new IORedis({
    ...baseOptions,
    ...(config.host ? { host: config.host } : {}),
    ...(config.port ? { port: config.port } : {}),
    ...(config.username ? { username: config.username } : {}),
    ...(config.password ? { password: config.password } : {}),
    ...(config.tls ? { tls: { rejectUnauthorized: false } } : {}),
  });
}

export type Redis = IORedis;
