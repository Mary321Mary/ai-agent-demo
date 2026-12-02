import { createHash } from "node:crypto";
import { redis } from "./redis";

type CacheEnvelope<T> = {
  data: T;
  cachedAt: string;
};

function buildNrCacheKey(
  metric: string,
  params: Record<string, unknown>,
): string {
  const normalized = JSON.stringify(params, Object.keys(params).sort());
  const hash = createHash("sha256")
    .update(normalized)
    .digest("hex")
    .slice(0, 16);
  return `nr:eu:${metric}:${hash}`;
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function getCachedNewRelicQuery<T>(params: {
  metric: string;
  queryParams: Record<string, unknown>;
  ttlSec?: number;
  fetcher: () => Promise<T>;
}): Promise<{ data: T; fromCache: boolean; cachedAt: string }> {
  const { metric, queryParams, ttlSec = 60, fetcher } = params;
  const cacheKey = buildNrCacheKey(metric, queryParams);
  const lockKey = `lock:${cacheKey}`;

  const cachedRaw = await redis.get(cacheKey);
  if (cachedRaw) {
    const parsed = JSON.parse(cachedRaw) as CacheEnvelope<T>;
    return { data: parsed.data, fromCache: true, cachedAt: parsed.cachedAt };
  }

  const gotLock = await redis.set(lockKey, "1", "PX", 5000, "NX");

  if (!gotLock) {
    for (let i = 0; i < 10; i++) {
      await sleep(200);
      const retryRaw = await redis.get(cacheKey);
      if (retryRaw) {
        const parsed = JSON.parse(retryRaw) as CacheEnvelope<T>;
        return {
          data: parsed.data,
          fromCache: true,
          cachedAt: parsed.cachedAt,
        };
      }
    }
  }

  try {
    const data = await fetcher();
    const envelope: CacheEnvelope<T> = {
      data,
      cachedAt: new Date().toISOString(),
    };
    await redis.set(cacheKey, JSON.stringify(envelope), "EX", ttlSec);
    return { data, fromCache: false, cachedAt: envelope.cachedAt };
  } finally {
    if (gotLock) {
      await redis.del(lockKey);
    }
  }
}
