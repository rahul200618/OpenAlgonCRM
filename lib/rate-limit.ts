import { NextResponse } from "next/server";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

export interface RateLimitOptions {
  limit: number;
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
}

interface MemoryBucket {
  count: number;
  resetAt: number;
}

const MEMORY_STORE = new Map<string, MemoryBucket>();
const MAX_MEMORY_ENTRIES = 10_000;

let cachedRedis: Redis | null | undefined;
const upstashLimiters = new Map<string, Ratelimit>();

function getRedisClient(): Redis | null {
  if (cachedRedis !== undefined) return cachedRedis;
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) {
    cachedRedis = new Redis({ url, token });
  } else {
    cachedRedis = null;
  }
  return cachedRedis;
}

function getUpstashLimiter(limit: number, windowMs: number): Ratelimit | null {
  const redis = getRedisClient();
  if (!redis) return null;

  const cacheKey = `${limit}:${windowMs}`;
  let limiter = upstashLimiters.get(cacheKey);
  if (!limiter) {
    const windowSec = Math.max(1, Math.ceil(windowMs / 1000));
    limiter = new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(limit, `${windowSec} s`),
      prefix: "openalgoncrm:ratelimit",
    });
    upstashLimiters.set(cacheKey, limiter);
  }
  return limiter;
}

function pruneMemoryStore(now: number): void {
  if (MEMORY_STORE.size < MAX_MEMORY_ENTRIES) return;
  MEMORY_STORE.forEach((bucket, k) => {
    if (bucket.resetAt <= now) {
      MEMORY_STORE.delete(k);
    }
  });
  // Evict oldest keys if still above cap
  if (MEMORY_STORE.size >= MAX_MEMORY_ENTRIES) {
    const toDelete = Math.floor(MAX_MEMORY_ENTRIES / 4);
    const keys = Array.from(MEMORY_STORE.keys()).slice(0, toDelete);
    for (const k of keys) {
      MEMORY_STORE.delete(k);
    }
  }
}

function checkMemoryRateLimit(
  key: string,
  { limit, windowMs }: RateLimitOptions
): RateLimitResult {
  const now = Date.now();
  pruneMemoryStore(now);

  const existing = MEMORY_STORE.get(key);
  if (!existing || existing.resetAt <= now) {
    const resetAt = now + windowMs;
    MEMORY_STORE.set(key, { count: 1, resetAt });
    return {
      allowed: true,
      limit,
      remaining: Math.max(0, limit - 1),
      resetAt,
    };
  }

  existing.count += 1;
  const allowed = existing.count <= limit;
  const remaining = Math.max(0, limit - existing.count);

  return {
    allowed,
    limit,
    remaining,
    resetAt: existing.resetAt,
  };
}

/**
 * Checks and consumes a rate-limit token for a given key.
 * Uses Upstash Redis when configured, falling back to a bounded in-memory window.
 */
export async function checkRateLimit(
  key: string,
  options: RateLimitOptions
): Promise<RateLimitResult> {
  const upstash = getUpstashLimiter(options.limit, options.windowMs);
  if (upstash) {
    try {
      const res = await upstash.limit(key);
      return {
        allowed: res.success,
        limit: res.limit,
        remaining: res.remaining,
        resetAt: res.reset,
      };
    } catch (err) {
      console.warn("[RATE_LIMIT_REDIS_FALLBACK]", err);
    }
  }

  return checkMemoryRateLimit(key, options);
}

/**
 * Extracts a normalized client identifier from standard proxy headers.
 */
export function getClientIp(req: { headers: { get(name: string): string | null } }): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const cfIp = req.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  return "unknown";
}

export function rateLimitHeaders(result: RateLimitResult): Record<string, string> {
  const retryAfterSec = Math.max(1, Math.ceil((result.resetAt - Date.now()) / 1000));
  return {
    "Retry-After": String(retryAfterSec),
    "X-RateLimit-Limit": String(result.limit),
    "X-RateLimit-Remaining": String(result.remaining),
    "X-RateLimit-Reset": String(Math.ceil(result.resetAt / 1000)),
  };
}

export function rateLimitResponse(result: RateLimitResult): NextResponse {
  return NextResponse.json(
    { error: "Too many requests. Please try again later." },
    { status: 429, headers: rateLimitHeaders(result) }
  );
}

/** Clears in-memory rate limit buckets (intended for unit tests). */
export function resetInMemoryRateLimits(): void {
  MEMORY_STORE.clear();
}
