import { BlockList, type Socket } from 'node:net';
import { networkInterfaces } from 'node:os';

/** This service's address on each network it is joined to now. */
function ownAddresses() {
  return Object.values(networkInterfaces()).flatMap((addresses) => addresses ?? []);
}

export function isOwnAddress(address: string): boolean {
  return ownAddresses().some((own) => own.address === address);
}

/** The networks this service is joined to now: every one of them is the platform's own. */
export function ownNetworks(): BlockList {
  return listNetworks(ownAddresses());
}

/**
 * Whether the caller is on the network whose address of this service it called. Linux also takes a
 * packet for one of its addresses when it arrives on another network, so listening on one address
 * alone does not tell.
 */
export function cameByItsOwnNetwork({ localAddress, remoteAddress }: Socket): boolean {
  if (remoteAddress === undefined) return false;
  const network = listNetworks(ownAddresses().filter(({ address }) => address === localAddress));
  return network.check(remoteAddress);
}

function listNetworks(addresses: ReturnType<typeof ownAddresses>): BlockList {
  const networks = new BlockList();
  for (const { address, cidr, family } of addresses) {
    if (cidr === null) continue;
    networks.addSubnet(address, Number(cidr.split('/')[1]), family === 'IPv6' ? 'ipv6' : 'ipv4');
  }
  return networks;
}
