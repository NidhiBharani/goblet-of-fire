import { BlockList, isIP, type Socket } from 'node:net';
import { cameByItsOwnNetwork } from './own-networks.js';
import type { RequestRecord, RequestsAnswer, RuleTerms } from './rules.schema.js';
import { parseRange } from './settings.js';

/** A trial can ask without end, and this is kept in memory. */
const MOST_REQUESTS_KEPT = 10_000;

/** What one attempt of a trial may reach, and what it asked for. */
export class Rule {
  private readonly network = new BlockList();
  private readonly domains: Set<string> | undefined;
  private readonly requests: RequestRecord[] = [];
  private leftOut = 0;
  private readonly open = new Set<Socket>();

  constructor(readonly terms: RuleTerms) {
    const { address, prefix, family } = parseRange(terms.network);
    this.network.addSubnet(address, prefix, family);
    if (terms.policy === 'limited') {
      this.domains = new Set(terms.allowed_domains.map((domain) => domain.toLowerCase()));
    }
  }

  isFor({ remoteAddress }: Socket): boolean {
    return remoteAddress !== undefined && this.network.check(remoteAddress);
  }

  /** Whether the policy lets a host through. An address by number is never an allowed domain. */
  allows(host: string): boolean {
    return this.domains === undefined || (isIP(host) === 0 && this.domains.has(host));
  }

  record(request: RequestRecord): void {
    if (this.requests.length < MOST_REQUESTS_KEPT) this.requests.push(request);
    else this.leftOut += 1;
  }

  read(): RequestsAnswer {
    return { requests: this.requests, left_out: this.leftOut };
  }

  /** Keeps a connection only as long as there is this rule. */
  hold(connection: Socket): void {
    if (this.open.has(connection)) return;
    this.open.add(connection);
    connection.once('close', () => this.open.delete(connection));
  }

  end(): void {
    for (const connection of this.open) connection.destroy();
  }
}

/** The rule of every attempt that has one. They are kept in memory: a restart forgets them all. */
export class Rules {
  private readonly byAttempt = new Map<string, Rule>();

  /** Returns false when the attempt, or its network, already has a rule. */
  set(terms: RuleTerms): boolean {
    const taken = [...this.byAttempt.values()].some(
      (rule) => rule.terms.attempt === terms.attempt || rule.terms.network === terms.network,
    );
    if (!taken) this.byAttempt.set(terms.attempt, new Rule(terms));
    return !taken;
  }

  find(attempt: string): Rule | undefined {
    return this.byAttempt.get(attempt);
  }

  /** The rule of the attempt on whose network a connection came. */
  findFor(connection: Socket): Rule | undefined {
    if (!cameByItsOwnNetwork(connection)) return undefined;
    return [...this.byAttempt.values()].find((rule) => rule.isFor(connection));
  }

  /** Removes a rule and ends what is still open under it. One already gone is no error. */
  remove(attempt: string): void {
    this.byAttempt.get(attempt)?.end();
    this.byAttempt.delete(attempt);
  }
}
