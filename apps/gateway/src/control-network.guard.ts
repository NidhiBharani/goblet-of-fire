import type { IncomingMessage } from 'node:http';
import { BlockList } from 'node:net';
import { networkInterfaces } from 'node:os';
import type { CanActivate, ExecutionContext } from '@nestjs/common';

/**
 * Admits only callers on the control network. The control interface listens only on this service's
 * address there, but Linux also takes a packet for that address when it arrives on another network.
 * So the caller's own address counts too.
 */
export class ControlNetworkGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const { socket } = context.switchToHttp().getRequest<IncomingMessage>();
    const { localAddress, remoteAddress, remoteFamily } = socket;
    const here = Object.values(networkInterfaces())
      .flatMap((addresses) => addresses ?? [])
      .find(({ address }) => address === localAddress);
    if (!here?.cidr || remoteAddress === undefined) return false;

    const network = new BlockList();
    const prefix = Number(here.cidr.split('/')[1]);
    network.addSubnet(here.address, prefix, here.family === 'IPv6' ? 'ipv6' : 'ipv4');
    return network.check(remoteAddress, remoteFamily === 'IPv6' ? 'ipv6' : 'ipv4');
  }
}
