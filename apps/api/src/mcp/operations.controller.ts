import { Controller, Get, Inject, RequestMethod } from '@nestjs/common';
import {
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
  SSE_METADATA,
} from '@nestjs/common/constants.js';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum.js';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { z } from 'zod';
import { ACCESS, IN_ANY_PROJECT, Needs, type Access } from '../access/needs.js';

const paths = z.union([z.string().array(), z.string().transform((one) => [one])]);
const argMetadata = z.record(
  z.string(),
  z.object({ schema: z.unknown().optional(), data: z.unknown().optional() }),
);
const verbs = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

// Authentication, credentials, outbound email and long-lived streams stay on their own surfaces.
function exposed(path: string, verb: string) {
  if (
    path.includes('*') ||
    /(^|\/)(api-keys|password|password-reset|proxy-link|mail-server|emails|invitations|mcp)(\/|$)/.test(
      path,
    )
  )
    return false;
  if (
    path.includes('/task-imports') ||
    path.endsWith('/diagnoses') ||
    path.endsWith('/suggestions/:id/accept')
  )
    return false;
  if (path.startsWith('/account/') || (path === '/account' && verb !== 'GET')) return false;
  return path !== '/session' || verb === 'GET';
}

function describeArgs(type: object, key: string) {
  const args = argMetadata.parse(Reflect.getMetadata(ROUTE_ARGS_METADATA, type, key) ?? {});
  const schemas: Record<string, unknown> = {};
  for (const [id, arg] of Object.entries(args)) {
    const kind = id.split(':')[0];
    const name =
      kind === String(RouteParamtypes.BODY)
        ? 'body'
        : kind === String(RouteParamtypes.QUERY)
          ? 'query'
          : undefined;
    if (!name || !(arg.schema instanceof z.ZodType)) continue;
    const field = typeof arg.data === 'string' ? name + '.' + arg.data : name;
    schemas[field] = z.toJSONSchema(arg.schema, { io: 'input', unrepresentable: 'any' });
  }
  return schemas;
}

/** The same decorated controllers and input schemas the HTTP server actually serves. */
@Controller('mcp')
export class OperationsController {
  constructor(
    @Inject(DiscoveryService) private readonly discovery: DiscoveryService,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}
  @Get('operations')
  @Needs('project.view', IN_ANY_PROJECT)
  list() {
    const scanner = new MetadataScanner();
    const result = [];
    for (const { metatype } of this.discovery.getControllers()) {
      if (!metatype) continue;
      const prototype: unknown = metatype.prototype;
      if (!prototype || typeof prototype !== 'object') continue;
      for (const key of scanner.getAllMethodNames(prototype)) {
        const handler: unknown = Reflect.get(prototype, key);
        if (typeof handler !== 'function') continue;
        const method = this.reflector.get<number | undefined>(METHOD_METADATA, handler);
        const access = this.reflector.get<Access | undefined>(ACCESS, handler);
        if (
          !access ||
          access === 'no-sign-in' ||
          method === undefined ||
          this.reflector.get<boolean>(SSE_METADATA, handler)
        )
          continue;
        const verb = RequestMethod[method];
        if (!verb || !verbs.has(verb)) continue;
        for (const prefix of paths.parse(this.reflector.get(PATH_METADATA, metatype)))
          for (const suffix of paths.parse(this.reflector.get(PATH_METADATA, handler))) {
            const path = '/' + [prefix, suffix].join('/').split('/').filter(Boolean).join('/');
            if (!exposed(path, verb)) continue;
            result.push({
              operation: verb + ' ' + path,
              permissions: access === 'only-sign-in' ? [] : access.permissions,
              ...describeArgs(metatype, key),
            });
          }
      }
    }
    return result.sort((a, b) => a.operation.localeCompare(b.operation));
  }
}
