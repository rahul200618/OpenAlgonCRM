import {
  checkRateLimit,
  getClientIp,
  rateLimitResponse,
  resetInMemoryRateLimits,
} from "@/lib/rate-limit";

describe("rate-limit helper", () => {
  beforeEach(() => {
    resetInMemoryRateLimits();
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
  });

  it("allows requests within window and blocks once limit is exceeded", async () => {
    const opts = { limit: 3, windowMs: 60_000 };

    const r1 = await checkRateLimit("test:user1", opts);
    const r2 = await checkRateLimit("test:user1", opts);
    const r3 = await checkRateLimit("test:user1", opts);
    const r4 = await checkRateLimit("test:user1", opts);

    expect(r1.allowed).toBe(true);
    expect(r1.remaining).toBe(2);
    expect(r2.allowed).toBe(true);
    expect(r3.allowed).toBe(true);
    expect(r3.remaining).toBe(0);
    expect(r4.allowed).toBe(false);
    expect(r4.remaining).toBe(0);

    const res = rateLimitResponse(r4);
    expect(res.status).toBe(429);
    expect(res.headers.get("X-RateLimit-Limit")).toBe("3");
    expect(res.headers.get("Retry-After")).toBeTruthy();
  });

  it("extracts client IP safely from proxy headers", () => {
    const req = {
      headers: new Headers({
        "x-forwarded-for": "203.0.113.10, 10.0.0.1",
      }),
    };
    expect(getClientIp(req)).toBe("203.0.113.10");
  });
});
