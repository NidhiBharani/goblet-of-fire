/**
 * The rate limits each session has met. A refused call leaves nothing in the conversation, so this
 * is the one thing the canned model has to remember. It forgets none while it runs: a session that
 * comes back late must not be limited twice.
 */
export class RateLimits {
  /** When each limit clears, by session, script and place in the script. */
  private readonly clearsAt = new Map<string, number>();

  /** The seconds this call must still wait. The session's first call for a reply starts the time. */
  secondsLeft(session: string, script: string, position: number, limitSeconds: number): number {
    const now = Date.now();
    const key = JSON.stringify([session, script, position]);
    const clearsAt = this.clearsAt.get(key) ?? now + limitSeconds * 1000;
    this.clearsAt.set(key, clearsAt);
    return Math.max(0, clearsAt - now) / 1000;
  }
}
