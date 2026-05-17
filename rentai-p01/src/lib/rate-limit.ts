// In-process token bucket. Single-instance only — production behind a real
// LB would swap this for Redis (per CWE-307 / CWE-770 controls). The point
// today is to refuse the cheap-and-loud abuse paths:
//   - credential brute force on /api/auth/login   (CWE-307)
//   - AI-provider cost drain on /api/uploads/validate (CWE-770)
//
// Each bucket is keyed by an opaque string (caller decides: IP, user id,
// route+IP). Tokens refill linearly at `refillPerSec`. `take(n)` returns
// false if the bucket can't cover the cost.
//
// HMR / dev: cached on globalThis so hot reloads don't reset every limit
// (same pattern as db.ts and event-bus.ts).
import type { NextRequest } from 'next/server';

interface Bucket {
  tokens: number;
  updatedAt: number;
}

export interface LimitSpec {
  /** Bucket size (max burst). */
  capacity: number;
  /** Tokens added per second. capacity / refillPerSec = window to refill from empty. */
  refillPerSec: number;
}

class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  take(key: string, spec: LimitSpec, cost = 1): boolean {
    const now = Date.now();
    let b = this.buckets.get(key);
    if (!b) {
      b = { tokens: spec.capacity, updatedAt: now };
      this.buckets.set(key, b);
    }
    const elapsedSec = (now - b.updatedAt) / 1000;
    b.tokens = Math.min(spec.capacity, b.tokens + elapsedSec * spec.refillPerSec);
    b.updatedAt = now;
    if (b.tokens < cost) return false;
    b.tokens -= cost;
    return true;
  }

  // Test helper.
  reset(): void {
    this.buckets.clear();
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __rentai_rate_limiter: RateLimiter | undefined;
}

export const rateLimiter: RateLimiter =
  globalThis.__rentai_rate_limiter ?? new RateLimiter();
if (process.env.NODE_ENV !== 'production') globalThis.__rentai_rate_limiter = rateLimiter;

/**
 * Best-effort client identifier. In production behind a reverse proxy this
 * should read a trusted X-Forwarded-For; for now we use any IP-ish header
 * Vercel/standard proxies set, with a fallback to a constant so misconfig
 * still throttles (everyone shares one bucket — strict floor, not silent
 * bypass to "unlimited").
 */
export function clientKey(req: NextRequest): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0]!.trim();
  const real = req.headers.get('x-real-ip');
  if (real) return real.trim();
  // ip used to live on NextRequest; in newer runtimes it can be undefined.
  // Falling back to a constant is the fail-CLOSED default for rate limiting
  // (everyone shares one bucket → conservative throttle) per the
  // bug-bounty persona's "fail-safe defaults" principle.
  return 'unknown';
}

// Pre-tuned specs. Numbers are conservative; raise after real telemetry.
export const LIMITS = {
  // Auth: 5 burst, refill 1 token / 12s → ~5 attempts / minute steady.
  // Mitigates CWE-307 (no throttle on credential check).
  login:          { capacity: 5,  refillPerSec: 1 / 12 } satisfies LimitSpec,
  // Public register: 3 burst, refill 1 / 60s → 3 / minute steady.
  register:       { capacity: 3,  refillPerSec: 1 / 60 } satisfies LimitSpec,
  // AI validate: 10 burst, refill 1 / 6s → ~10/min steady. Caps provider cost
  // drain (CWE-770). Per-USER, not per-IP, so a NAT'd clinic isn't punished.
  aiValidate:     { capacity: 10, refillPerSec: 1 / 6 }  satisfies LimitSpec,
} as const;
