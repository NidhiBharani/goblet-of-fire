import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { validationInput } from '../tasks/oracle-validation.js';
import { tool, type Call } from './client.js';

const path = (id: string) => '/task-versions/' + id + '/oracle-validation';
const version = z.strictObject({ versionId: z.guid() });

export function registerValidation(server: McpServer, call: Call) {
  server.registerTool(
    'get_oracle_validation',
    {
      description:
        'Read a saved version’s reference solution and examples for each Rubric, or poll validation state and checks. These contain private answers.',
      inputSchema: version,
      annotations: { readOnlyHint: true },
    },
    ({ versionId }) => tool(() => call('GET', path(versionId))),
  );
  server.registerTool(
    'submit_oracle_validation',
    {
      description:
        'Validate a saved Task version without a model call. Supply each assessment ID from get_oracle_validation once, with a decision, reason and exact output quote per Criterion. For empty output supply []. Goblet tests the untouched workspace and runs deterministic Checks. Poll get_oracle_validation until passed or failed.',
      inputSchema: validationInput.extend(version.shape),
    },
    ({ versionId, assessments }) => tool(() => call('POST', path(versionId), { assessments })),
  );
}
