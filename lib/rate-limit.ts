// Lightweight in-memory sliding-window rate limiter for single-instance
// deployments (Cloud Run / local dev). Protects AI & upload endpoints from
// rapid burst abuse without external dependencies.

interface Bucket {
  timestamps: number[];
}

const buckets = new Map<string, Bucket>();
let lastPrune = Date.now();
const PRUNE_INTERVAL_MS = 5 * 60 * 1000;

function pruneExpired(now: number, maxWindowMs: number) {
  if (now - lastPrune < PRUNE_INTERVAL_MS) return;
  lastPrune = now;
  const cutoff = now - maxWindowMs;
  for (const [key, bucket] of buckets) {
    bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
    if (bucket.timestamps.length === 0) {
      buckets.delete(key);
    }
  }
}

export function checkRateLimit(
  key: string,
  { limit, windowMs }: { limit: number; windowMs: number },
): { ok: true; remaining: number } | { ok: false; retryAfterSec: number } {
  const now = Date.now();
  pruneExpired(now, Math.max(windowMs, 15 * 60 * 1000));

  const cutoff = now - windowMs;
  const bucket = buckets.get(key) ?? { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);

  if (bucket.timestamps.length >= limit) {
    const oldest = bucket.timestamps[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    buckets.set(key, bucket);
    return { ok: false, retryAfterSec };
  }

  bucket.timestamps.push(now);
  buckets.set(key, bucket);
  return { ok: true, remaining: limit - bucket.timestamps.length };
}
