import type { IncomingMessage } from 'node:http';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { cameByItsOwnNetwork } from './own-networks.js';

/** Admits only callers on the egress control network, the only one the control interface is on. */
export class ControlNetworkGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    return cameByItsOwnNetwork(context.switchToHttp().getRequest<IncomingMessage>().socket);
  }
}
