import { lookup } from 'node:dns/promises';
import { get } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { BadRequestException } from '@nestjs/common';

// The same special-purpose ranges the egress proxy excludes. No exceptions for test networks.
const reserved = new BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const)
  reserved.addSubnet(address, bits, isIP(address) === 6 ? 'ipv6' : 'ipv4');
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

export async function publicPage(source: string) {
  const url = new URL(source);
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const found = await lookup(hostname, { all: true }).catch(() => []);
  if (
    url.username ||
    url.password ||
    url.protocol !== 'https:' ||
    found.some(({ address, family }) =>
      family === 6
        ? !globalV6.check(address, 'ipv6') || reserved.check(address, 'ipv6')
        : reserved.check(address, 'ipv4'),
    )
  ) {
    throw new BadRequestException('pages must be public HTTPS documentation addresses.');
  }
  const [target] = found;
  if (!target) return '';
  // Connect to that exact IP once. Keep the original hostname for TLS and never follow redirects.
  return new Promise<string>((resolve) => {
    const request = get(
      url,
      {
        agent: false,
        family: target.family,
        lookup: (_name, _options, callback) => {
          callback(null, target.address, target.family);
        },
        signal: AbortSignal.timeout(7000),
      },
      (response) => {
        if (response.statusCode !== 200) {
          response.destroy();
          resolve('');
          return;
        }
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (part: string) => {
          text += part;
          if (text.length > 500000) {
            response.destroy();
            resolve('');
          }
        });
        response.on('error', () => {
          resolve('');
        });
        response.on('end', () => {
          resolve(
            text
              .replace(/<[^>]*>/g, ' ')
              .replace(/\s+/g, ' ')
              .slice(0, 50000),
          );
        });
      },
    );
    request.on('error', () => {
      resolve('');
    });
  });
}
