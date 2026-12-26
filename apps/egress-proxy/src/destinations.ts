import type { LookupAddress } from 'node:dns';
import { lookup } from 'node:dns/promises';
import { BlockList } from 'node:net';
import { isOwnAddress, ownNetworks } from './own-networks.js';
import { parseRange, type Range, type Settings } from './settings.js';

/**
 * IPv4 that is not public, from the IANA special-purpose address registry: private, shared,
 * link-local, loopback, kept for documents and tests, multicast and reserved.
 */
const NOT_PUBLIC_IPV4 = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/4',
  '240.0.0.0/4',
];
/** The only part of IPv6 that is given out as public addresses. */
const PUBLIC_IPV6 = '2000::/3';
/** What is not public in it. Some of these carry an IPv4 address, which could be any. */
const NOT_PUBLIC_IPV6 = ['2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20'];
/** Kept for tests (RFC 2544), so it is no part of the internet and of no private network. */
const FOR_TESTS = '198.18.0.0/15';

const notPublic = listRanges([...NOT_PUBLIC_IPV4, ...NOT_PUBLIC_IPV6]);
const publicIpv6 = listRanges([PUBLIC_IPV6]);
const forTests = listRanges([FOR_TESTS]);

/** Where a trial may be connected to at all, whatever its rule. */
export class Destinations {
  private readonly named = new BlockList();

  constructor(private readonly settings: Settings) {
    for (const { address, prefix, family } of settings.refusedRanges) {
      this.named.addSubnet(address, prefix, family);
    }
  }

  /**
   * The public addresses behind a name or an address. None when it leads only to where no trial may
   * go. Connect to these and never look the name up again: it may then lead somewhere else. Throws
   * when nothing has the name.
   */
  async find(host: string): Promise<LookupAddress[]> {
    const [found, platform] = await Promise.all([
      lookup(host, { all: true }),
      lookup(this.settings.platformHost, { all: true }).catch(() => []),
    ]);
    const networks = ownNetworks();
    return found.filter(({ address, family: version }) => {
      const family = version === 6 ? 'ipv6' : 'ipv4';
      const isPlatform =
        isOwnAddress(address) ||
        this.named.check(address, family) ||
        platform.some((own) => own.address === address);
      if (isPlatform) return false;
      if (this.settings.standInSites && forTests.check(address, family)) return true;
      return isPublic(address, family) && !networks.check(address, family);
    });
  }
}

function isPublic(address: string, family: Range['family']): boolean {
  if (family === 'ipv6' && !publicIpv6.check(address, family)) return false;
  return !notPublic.check(address, family);
}

function listRanges(ranges: string[]): BlockList {
  const list = new BlockList();
  for (const { address, prefix, family } of ranges.map(parseRange)) {
    list.addSubnet(address, prefix, family);
  }
  return list;
}
