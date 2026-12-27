/** Until when calls wait on a rate limit, by the name of the model. A restart forgets it. */
export class RateLimits {
  private readonly until = new Map<string, number>();

  /** Notes that a call to the model waits this long from now. */
  waits(model: string, ms: number): void {
    const until = Math.max(this.until.get(model) ?? 0, performance.now() + ms);
    this.until.set(model, until);
  }

  /** The models with a wait that has not passed yet. */
  current(): string[] {
    const now = performance.now();
    return [...this.until].flatMap(([model, until]) => (until > now ? [model] : []));
  }
}
