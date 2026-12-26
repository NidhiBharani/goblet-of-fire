/** How long a session that never came back is remembered after its rate limit cleared. */
const FORGET_AFTER_MS = 60_000;

/**
 * The rate limits running now. A refused call leaves nothing in the conversation, so this is the
 * one thing the canned model has to remember. Sessions can send the very same request. One that
 * names itself has a limit of its own. Without a name, a call that tries again cannot be told from
 * a new session's first, so each refused call starts a limit and each that clears lets one through.
 */
export class RateLimits {
  /** When each limit clears, soonest first, by session name and request. */
  private readonly clearsAt = new Map<string, number[]>();

  /** The seconds this call must still wait. 0 lets it through and ends the limit it waited out. */
  secondsLeft(request: string, limitSeconds: number, session?: string): number {
    const now = Date.now();
    this.forgetAbandoned(now);
    const key = JSON.stringify([session, request]);
    const [soonest, ...later] = this.clearsAt.get(key) ?? [];
    if (soonest !== undefined && soonest <= now) {
      this.clearsAt.set(key, later);
      return 0;
    }
    if (soonest !== undefined && session !== undefined) return (soonest - now) / 1000;
    const limits = soonest === undefined ? [] : [soonest, ...later];
    this.clearsAt.set(key, [...limits, now + limitSeconds * 1000]);
    return limitSeconds;
  }

  private forgetAbandoned(now: number): void {
    for (const [key, times] of this.clearsAt) {
      const kept = times.filter((time) => time + FORGET_AFTER_MS >= now);
      if (kept.length > 0) this.clearsAt.set(key, kept);
      else this.clearsAt.delete(key);
    }
  }
}
