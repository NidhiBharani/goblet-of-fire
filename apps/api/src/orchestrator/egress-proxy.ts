import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { NetworkUse } from '../trials/trial.schema.js';
import type { NetworkPolicy } from '../tasks/task.schema.js';
import { callInternal, PlatformFault } from './internal-call.js';
import { ORCHESTRATOR_SETTINGS, type OrchestratorSettings } from './orchestrator-settings.js';

/** What the egress proxy answers about an attempt (apps/egress-proxy/README.md). */
const requestsAnswer = z.object({
  requests: z.array(z.object({ time: z.string(), address: z.string(), allowed: z.boolean() })),
  left_out: z.number(),
});

/** What a trial's container may reach. */
export interface Reach {
  networkPolicy: NetworkPolicy;
  /** Empty unless the policy is limited. */
  allowedDomains: string[];
}

/** The egress proxy's control interface. Any call can throw a `PlatformFault`. */
@Injectable()
export class EgressProxy {
  constructor(@Inject(ORCHESTRATOR_SETTINGS) private readonly settings: OrchestratorSettings) {}

  /** Lets the attempt out of its own network as far as its policy goes. */
  async setRule(
    attemptId: string,
    network: string,
    { networkPolicy, allowedDomains }: Reach,
  ): Promise<void> {
    const limits = networkPolicy === 'limited' ? { allowed_domains: allowedDomains } : {};
    const rule = { attempt: attemptId, network, policy: networkPolicy, ...limits };
    const answer = await this.call('POST', '/rules', rule);
    if (!answer.ok) throw refused(answer);
  }

  /** What the attempt asked for so far. */
  async readUse(attemptId: string): Promise<NetworkUse> {
    const answer = await this.call('GET', `/rules/${attemptId}/requests`);
    if (answer.status === 404) {
      // It keeps rules in memory only, so from then on the trial was let out no more.
      throw new PlatformFault('The egress proxy started again while the trial ran.');
    }
    if (!answer.ok) throw refused(answer);
    const { requests, left_out } = requestsAnswer.parse(await answer.json());
    return { requests, leftOut: left_out };
  }

  /** Removes the rule with its record. One that is already gone is no error. */
  async removeRule(attemptId: string): Promise<void> {
    const answer = await this.call('DELETE', `/rules/${attemptId}`);
    if (!answer.ok) throw refused(answer);
  }

  private async call(method: string, path: string, body?: object): Promise<Response> {
    return callInternal('The egress proxy', `${this.settings.egressControlUrl}${path}`, {
      method,
      ...(body && {
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
  }
}

function refused({ status }: Response): PlatformFault {
  return new PlatformFault(`The egress proxy refused a call, with status ${String(status)}.`);
}
