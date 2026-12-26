import { z } from 'zod';
import type { Prisma } from '../generated/prisma/client.js';

const jsonObject = z.record(z.string(), z.json());

/** A contract's value, for a column that holds JSON. */
export function toJson(value: object): Prisma.InputJsonObject {
  return jsonObject.parse(value);
}
