import { getServerEnv } from "./env";
import { logger } from "./logger";

export interface RateLimitConfig {
  /** Logical namespace, e.g. "auth:login" or "profile:upload" */
  namespace: string;
  /** Maximum number of allowed requests inside the window */
  limit: number;
  /** Sliding window length in seconds */
  windowSeconds: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
  retryAfterSeconds: number;
}

/**
 * In-memory sliding-window store used ONLY as a single-process fallback for
 * local development and automated tests.
 *
 * WARNING (Production Requirement):
 * This in-memory Map is NOT shared across serverless/edge instances and resets
 * on cold starts. Production deployments MUST configure a distributed Redis
 * rate limiter (`UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`) to
 * enforce rate limits reliably across concurrent instances.
 */
const memoryStore = new Map<string, number[]>();

function checkMemoryRateLimit(
  key: string,
  config: RateLimitConfig
): RateLimitResult {
  const now = Date.now();
  const windowMs = config.windowSeconds * 1000;
  const cutoff = now - windowMs;

  const timestamps = (memoryStore.get(key) ?? []).filter((ts) => ts > cutoff);
  if (timestamps.length >= config.limit) {
    const oldest = timestamps[0] ?? now;
    const resetAt = oldest + windowMs;
    const retryAfterSeconds = Math.max(1, Math.ceil((resetAt - now) / 1000));
    memoryStore.set(key, timestamps);
    return {
      allowed: false,
      remaining: 0,
      resetAt,
      retryAfterSeconds,
    };
  }

  timestamps.push(now);
  memoryStore.set(key, timestamps);

  // Prevent unbounded memory growth in long-lived local dev servers
  if (memoryStore.size > 5000) {
    const firstKey = memoryStore.keys().next().value;
    if (firstKey) memoryStore.delete(firstKey);
  }

  return {
    allowed: true,
    remaining: Math.max(0, config.limit - timestamps.length),
    resetAt: now + windowMs,
    retryAfterSeconds: 0,
  };
}

async function checkUpstashRateLimit(
  key: string,
  config: RateLimitConfig,
  restUrl: string,
  restToken: string
): Promise<RateLimitResult> {
  const now = Date.now();
  const windowMs = config.windowSeconds * 1000;
  const member = `${now}-${crypto.randomUUID()}`;
  const cutoff = now - windowMs;

  const pipeline = [
    ["ZREMRANGEBYSCORE", key, "0", String(cutoff)],
    ["ZCARD", key],
    ["ZADD", key, String(now), member],
    ["EXPIRE", key, String(config.windowSeconds + 5)],
  ];

  const response = await fetch(`${restUrl.replace(/\/$/, "")}/pipeline`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${restToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(pipeline),
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`Upstash rate-limit HTTP ${response.status}`);
  }

  const results = (await response.json()) as Array<{ result?: number }>;
  const currentCount = Number(results[1]?.result ?? 0);
  const allowed = currentCount < config.limit;

  return {
    allowed,
    remaining: allowed ? Math.max(0, config.limit - currentCount - 1) : 0,
    resetAt: now + windowMs,
    retryAfterSeconds: allowed ? 0 : config.windowSeconds,
  };
}

export async function rateLimit(
  identifier: string,
  config: RateLimitConfig
): Promise<RateLimitResult> {
  const key = `rl:${config.namespace}:${identifier}`;
  const env = getServerEnv();

  if (env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) {
    try {
      return await checkUpstashRateLimit(
        key,
        config,
        env.UPSTASH_REDIS_REST_URL,
        env.UPSTASH_REDIS_REST_TOKEN
      );
    } catch (error) {
      logger.warn("rate_limit.upstash_fallback", {
        namespace: config.namespace,
        reason: error instanceof Error ? error.message : "unknown",
      });
    }
  }

  return checkMemoryRateLimit(key, config);
}

export function resetMemoryRateLimits(): void {
  memoryStore.clear();
}
