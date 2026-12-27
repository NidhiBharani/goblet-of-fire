import { z } from 'zod';
import type { Prisma } from '../generated/prisma/client.js';

const jsonObject = z.record(z.string(), z.json());

/** A contract's value, for a column that holds JSON. */
export function toJson(value: object): Prisma.InputJsonObject {
  return jsonObject.parse(value);
}

/** The same for a column that holds a list. */
export function toJsonList(value: object[]): Prisma.InputJsonArray {
  return z.array(jsonObject).parse(value);
}
