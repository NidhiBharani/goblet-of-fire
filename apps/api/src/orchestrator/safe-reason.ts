import { HttpException } from '@nestjs/common';
import { z } from 'zod';
import { Prisma } from '../generated/prisma/client.js';
import { PlatformFault } from './internal-call.js';

/**
 * Why platform work failed, for a log. Only messages the platform wrote itself are repeated. Those of
 * a library, and what a fault adds after its colon, can quote a request, an answer or a credential.
 */
export function safeReason(error: unknown): string {
  if (error instanceof Prisma.PrismaClientKnownRequestError && /^P[0-9]{4}$/.test(error.code))
    return `database error ${error.code}`;
  if (error instanceof PlatformFault) return error.message.split(':', 1).join();
  if (error instanceof HttpException) return error.message;
  if (error instanceof z.ZodError) return 'invalid data';
  if (!(error instanceof Error)) return 'unexpected error';
  // Where it was thrown says enough to find it.
  const place = /^ +at .+:\d+:\d+\)?$/m.exec(error.stack ?? '')?.[0].trim() ?? '';
  return `unexpected ${error.name} ${place}`.trim();
}
