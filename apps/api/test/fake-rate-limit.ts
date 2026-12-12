/**
 * The shared rate limiter's two statements (lib/rate-limit.ts), in memory, for tests whose
 * database is a fake. Returns null for any other query.
 */
export function fakeRateLimitBuckets() {
  const buckets = new Map<string, { count: number; end: number }>();
  return (
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): { count: number; windowEnd: Date }[] | null => {
    const sql = strings.join("?");
    if (!sql.includes('"RateLimitBucket"')) return null;
    const key = values[0] as string;
    const now = Date.now();
    const bucket = buckets.get(key);
    if (/^\s*INSERT/.test(sql)) {
      if (!bucket || bucket.end <= now)
        buckets.set(key, { count: 1, end: now + Number(values[1]) });
      else bucket.count++;
      const current = buckets.get(key)!;
      return [{ count: current.count, windowEnd: new Date(current.end) }];
    }
    return bucket && bucket.end > now
      ? [{ count: bucket.count, windowEnd: new Date(bucket.end) }]
      : [];
  };
}
