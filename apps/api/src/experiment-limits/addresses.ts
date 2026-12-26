import { BlockList, isIP } from 'node:net';
import { z } from 'zod';

const privateNetworks = new BlockList();
for (const [network, prefix] of [
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
] as const) {
  privateNetworks.addSubnet(network, prefix, 'ipv4');
}
privateNetworks.addAddress('::1', 'ipv6');
privateNetworks.addSubnet('fc00::', 7, 'ipv6');
privateNetworks.addSubnet('fe80::', 10, 'ipv6');

/**
 * Endings that only ever name something on a private network: those set aside for it (RFC 6761,
 * RFC 6762 with its appendix G, RFC 8375) and `internal`, which ICANN keeps out of public use.
 */
const LOCAL_ENDING =
  /\.(?:localhost|local|internal|intranet|private|corp|home|lan|home\.arpa)$/;

/** Written as the egress proxy compares it: the names of a request are lower case, without a last dot. */
export function tidyAddress(address: string): string {
  return address.trim().toLowerCase().replace(/\.$/, '');
}

/**
 * Why an address cannot be on the admin's list, or undefined when it can. It judges the name only.
 * Where a name leads is for the egress proxy, which refuses private addresses on every request.
 */
export function reasonToRefuseAddress(address: string): string | undefined {
  const tidy = tidyAddress(address);
  if (isPrivateIp(tidy)) return `"${address}" is a private or local address.`;
  if (isIP(tidy) !== 0 || !z.hostname().safeParse(tidy).success) return notDomain(address);
  const [ending = ''] = tidy.split('.').slice(-1);
  // A name that ends in a number is another way to write an IP address.
  if (/^\d/.test(ending)) return notDomain(address);
  // Without a dot it can only be a name on the machine's own network, such as a container's.
  if (!tidy.includes('.') || LOCAL_ENDING.test(tidy)) {
    return `"${address}" is a private or local address.`;
  }
  return undefined;
}

function isPrivateIp(address: string): boolean {
  const version = isIP(address);
  return version !== 0 && privateNetworks.check(address, version === 6 ? 'ipv6' : 'ipv4');
}

function notDomain(address: string): string {
  return `"${address}" is not a domain.`;
}
