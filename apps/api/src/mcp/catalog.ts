import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { tool, type Call } from './client.js';

const entry = z.looseObject({
  operation: z.string().regex(/^(GET|PUT|POST|PATCH|DELETE) \/[A-Za-z0-9_:./-]+$/),
  permissions: z.array(z.string()),
});
const operation = z
  .string()
  .describe('Use the exact METHOD /path/:parameter string returned by search_api.');
const query = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional();
const request = z.strictObject({
  operation,
  params: z.record(z.string(), z.string()).optional(),
  query,
});
const write = request.extend({
  body: z.unknown().optional().describe('JSON request body as described by describe_api.'),
  revision: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional()
    .describe(
      'Required for replacing, discarding or saving a task draft. Copy revision from get_task.',
    ),
});
const method = z.enum(['GET', 'PUT', 'POST', 'PATCH', 'DELETE']);

const draft = '/projects/:projectId/tasks/:taskId/draft';
const createDraft = 'POST ' + draft;
const needsRevision = new Set([
  'PUT ' + draft,
  'DELETE ' + draft,
  'POST /projects/:projectId/tasks/:taskId/versions',
]);
const revisionHelp = 'Supply the current revision from get_task as a top-level write_api argument.';
const drafts = '/projects/:projectId/drafts';
const draftWrites = new Set([
  'PUT ' + drafts + '/:draftId',
  'DELETE ' + drafts + '/:draftId',
  'POST ' + drafts + '/:draftId/save',
]);
const kind = z.object({ kind: z.string() });

export function registerCatalog(
  server: McpServer,
  api: Call,
  activeProject: () => string | undefined,
) {
  let cache: z.infer<typeof entry>[] | undefined;
  async function catalog() {
    cache ??= entry.array().parse(await api('GET', '/mcp/operations'));
    return cache;
  }
  async function lookup(id: string) {
    const spec = (await catalog()).find((s) => s.operation === id);
    if (!spec) throw new Error('Unknown operation. Use search_api first.');
    return spec;
  }
  async function invoke(input: z.infer<typeof write>, read: boolean) {
    const projectId = activeProject();
    const info = await lookup(input.operation);
    const separator = info.operation.indexOf(' ');
    const verb = method.parse(info.operation.slice(0, separator));
    if ((verb === 'GET') !== read)
      throw new Error('Use read_api for GET and write_api for mutations.');
    if (needsRevision.has(info.operation)) {
      if (!input.revision) throw new Error(revisionHelp);
    } else if (input.revision !== undefined) {
      throw new Error('This operation does not take a revision.');
    }
    const parameters = new Map(Object.entries(input.params ?? {}));
    const path = info.operation
      .slice(separator + 1)
      .replace(/:([A-Za-z0-9_]+)/g, (_, name: string) => {
        const provided = parameters.get(name);
        if (name === 'projectId' && provided && projectId && provided !== projectId)
          throw new Error('Use the configured project.');
        const value = provided ?? (name === 'projectId' ? projectId : undefined);
        if (!value || /[\\/?#%\p{Cc}]/u.test(value) || value === '.' || value === '..')
          throw new Error('Missing or invalid path parameter ' + name);
        parameters.delete(name);
        return encodeURIComponent(value);
      });
    if (parameters.size)
      throw new Error('Unexpected path parameters: ' + [...parameters.keys()].join(', '));
    // The shared draft endpoints also accept tasks, but cannot enforce task revisions.
    if (info.operation === 'POST ' + drafts && kind.safeParse(input.body).data?.kind === 'task')
      throw new Error('Use start_task_draft to start a task draft.');
    if (draftWrites.has(info.operation)) {
      const row = kind.parse(await api('GET', path.replace(/\/save$/, '')));
      if (row.kind === 'task')
        throw new Error('Use get_task and the revision-checked task draft operations.');
    }
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(input.query ?? {})) qs.set(k, String(v));
    const revision = info.operation === createDraft ? '*' : input.revision;
    return api(verb, path + (qs.size ? '?' + qs.toString() : ''), input.body, revision);
  }
  server.registerTool(
    'search_api',
    {
      description:
        'Discover Goblet API operations by words in route or permission. Access is enforced on each call. Use describe_api next.',
      annotations: { readOnlyHint: true },
      inputSchema: z.strictObject({
        search: z.string().default(''),
        offset: z.int().min(0).default(0),
        limit: z.int().min(1).max(100).default(40),
      }),
    },
    ({ search, offset, limit }) =>
      tool(async () => {
        const words = search.toLowerCase().split(/\s+/);
        const results = (await catalog()).filter((o) =>
          words.every((w) => [o.operation, ...o.permissions].join(' ').toLowerCase().includes(w)),
        );
        return {
          projectId: activeProject(),
          total: results.length,
          operations: results
            .slice(offset, offset + limit)
            .map(({ operation, permissions }) => ({ operation, permissions })),
        };
      }),
  );
  server.registerTool(
    'describe_api',
    {
      description:
        'Get route permissions, parameters and JSON input schemas where declared. Empty schemas mean a custom server-side validator.',
      annotations: { readOnlyHint: true },
      inputSchema: z.strictObject({ operation }),
    },
    ({ operation: id }) =>
      tool(async () => ({
        ...(await lookup(id)),
        params: [...id.matchAll(/:(\w+)/g)].map((m) => m[1]),
        ...(needsRevision.has(id) && { revision: revisionHelp }),
        ...(id === createDraft && { precondition: 'The private draft must not already exist.' }),
      })),
  );
  server.registerTool(
    'read_api',
    {
      description:
        'Read an advertised GET operation. Supply path params by name and optional query fields.',
      annotations: { readOnlyHint: true },
      inputSchema: request,
    },
    (input) => tool(() => invoke(input, true)),
  );
  server.registerTool(
    'write_api',
    {
      description:
        'Execute an advertised POST, PUT, PATCH or DELETE as the signed-in user. Check describe_api first. Confirm destructive, chargeable or externally visible actions with the user.',
      annotations: { destructiveHint: true },
      inputSchema: write,
    },
    (input) => tool(() => invoke(input, false)),
  );
}
