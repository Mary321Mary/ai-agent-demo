import { redis } from "./redis";

export type RateLimitResult = {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAfterSec: number;
};

export function getClientKey(req: Request, userId?: string): string {
  if (userId) return `user:${userId}`;

  // Берём первый IP из x-forwarded-for (на реальном проде — с учётом доверенного прокси/CDN)
  const forwarded = req.headers.get("x-forwarded-for");
  const ip =
    forwarded?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";

  return `ip:${ip}`;
}

export async function checkRateLimit(params: {
  scope: string;
  key: string;
  limit: number;
  windowSec: number;
}): Promise<RateLimitResult> {
  const { scope, key, limit, windowSec } = params;
  const redisKey = `rl:${scope}:${key}`;

  const tx = redis.multi();
  tx.incr(redisKey);
  tx.ttl(redisKey);
  const results = await tx.exec();

  const count = Number(results?.[0]?.[1] ?? 1);
  let ttl = Number(results?.[1]?.[1] ?? -1);

  if (ttl < 0) {
    await redis.expire(redisKey, windowSec);
    ttl = windowSec;
  }

  const allowed = count <= limit;
  const remaining = Math.max(0, limit - count);

  return {
    allowed,
    limit,
    remaining,
    resetAfterSec: Math.max(1, ttl),
  };
}
