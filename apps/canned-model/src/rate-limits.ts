/** How long a session that never came back is remembered after its rate limit cleared. */
const FORGET_AFTER_MS = 60_000;

/**
 * The rate limits running now. A refused call leaves nothing in the conversation, so this is the
 * one thing the canned model has to remember. The session is known by its request, which a caller
 * repeats unchanged when it tries again.
 */
export class RateLimits {
  private readonly clearsAt = new Map<string, number>();

  /** The seconds this request must still wait. The first call starts the limit; 0 ends it. */
  secondsLeft(request: string, limitSeconds: number): number {
    const now = Date.now();
    for (const [key, time] of this.clearsAt) {
      if (time + FORGET_AFTER_MS < now) this.clearsAt.delete(key);
    }
    const clearsAt = this.clearsAt.get(request) ?? now + limitSeconds * 1000;
    if (clearsAt <= now) {
      this.clearsAt.delete(request);
      return 0;
    }
    this.clearsAt.set(request, clearsAt);
    return (clearsAt - now) / 1000;
  }
}
