// Fixed-window rate limiter, in memory (one server process). Used on every sandbox write, keyed by IP
// and by wallet. The faucet's 24 h limits live in the database instead, so a restart cannot reset them.
export class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Counts one hit. Returns seconds to wait when over the limit, or 0 when allowed. */
  hit(key: string): number {
    const t = this.now();
    const cur = this.hits.get(key);
    if (!cur || cur.resetAt <= t) {
      this.hits.set(key, { count: 1, resetAt: t + this.windowMs });
      if (this.hits.size > 50_000) this.sweep(t);
      return 0;
    }
    cur.count += 1;
    return cur.count > this.limit ? Math.ceil((cur.resetAt - t) / 1000) : 0;
  }

  private sweep(t: number): void {
    for (const [k, v] of this.hits) if (v.resetAt <= t) this.hits.delete(k);
  }
}
