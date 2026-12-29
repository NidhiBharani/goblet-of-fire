import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

export type Verb = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type Call = (
  method: Verb,
  path: string,
  body?: unknown,
  revision?: string,
) => Promise<unknown>;
export const originSchema = z
  .url()
  .transform((value) => new URL(value))
  .refine(
    (url) =>
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === '/' &&
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))),
    'Use the HTTPS origin of Goblet or a loopback HTTP origin.',
  );

export function httpClient(origin: URL, token: string): Call {
  if (!/^[A-Za-z0-9_-]{20,128}$/.test(token))
    throw new Error('Set GOBLET_SESSION to the session token only.');
  return async (method, path, body, revision) => {
    const url = new URL('/api' + path, origin);
    if (!path.startsWith('/') || url.origin !== origin.origin || !url.pathname.startsWith('/api/'))
      throw new Error('Invalid API path.');
    const res = await fetch(url, {
      method,
      redirect: 'error',
      headers: {
        cookie: 'goblet_session=' + token,
        'content-type': 'application/json',
        ...(revision === '*'
          ? { 'If-None-Match': '*' }
          : revision !== undefined && { 'If-Match': '"' + revision + '"' }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(300000),
    });
    const type = res.headers.get('content-type') ?? '';
    if (type.includes('text/event-stream')) {
      await res.body?.cancel();
      throw new Error('Open live streams in the app.');
    }
    if (res.status === 204) return { status: 204 };
    if (res.ok && type.includes('spreadsheetml.sheet'))
      return { mimeType: type, base64: Buffer.from(await res.arrayBuffer()).toString('base64') };
    const data = await res.text();
    const value: unknown = data && type.includes('application/json') ? JSON.parse(data) : data;
    if (!res.ok) {
      const error = z
        .object({
          message: z.union([z.string(), z.string().array()]).optional(),
          permission: z.string().optional(),
          problems: z.array(z.object({ field: z.string(), message: z.string() })).optional(),
        })
        .safeParse(value);
      const problems = error.data?.problems ?? [];
      const detail = [
        error.data?.message,
        error.data?.permission,
        ...problems.slice(0, 8).map(({ field, message }) => field + ' — ' + message),
        problems.length > 8 && String(problems.length - 8) + ' more problems.',
      ]
        .filter(Boolean)
        .join(' ')
        .slice(0, 4096)
        .toWellFormed();
      throw new Error('Goblet HTTP ' + String(res.status) + ' ' + (detail || res.statusText));
    }
    return value;
  };
}

export async function tool(operation: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    const data = await operation();
    return { content: [{ type: 'text', text: JSON.stringify(data ?? null) }] };
  } catch (error) {
    return {
      isError: true,
      content: [
        { type: 'text', text: error instanceof Error ? error.message : 'Goblet request failed.' },
      ],
    };
  }
}
