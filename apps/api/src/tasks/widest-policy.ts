import { networkPolicies, networkPolicyNames, type NetworkPolicy } from './task.schema.js';

/** Why no trial of a task may run here, to follow its name, when its network policy is wider than the platform allows. */
export function reasonTooWide(policy: NetworkPolicy, widest: NetworkPolicy): string | undefined {
  if (networkPolicies.indexOf(policy) <= networkPolicies.indexOf(widest)) return undefined;
  return `needs the network policy ${networkPolicyNames[policy]}, and the widest this platform allows is ${networkPolicyNames[widest]}`;
}
