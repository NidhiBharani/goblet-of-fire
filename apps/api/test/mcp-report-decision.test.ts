import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { expect, onTestFinished, test } from 'vitest';
import { createGobletServer } from '../src/mcp/server.js';

const project = '00000000-0000-4000-8000-000000000001';
const target = { experimentId: '00000000-0000-4000-8000-000000000002', version: 2 };
const choice = { decision: 'keep', reason: 'Prioritize accuracy.' };
async function connect(number = target.version) {
  const writes: unknown[] = [];
  const server = createGobletServer((method, path, body) => {
    if (method === 'POST') writes.push({ path, body });
    const decisions = writes.length
      ? [{ ...choice, number, accountId: project, name: 'Reviewer', at: '2026-01-01T00:00:00Z' }]
      : [];
    if (method === 'POST') return Promise.resolve(decisions);
    return Promise.resolve({
      experimentId: target.experimentId,
      state: 'published',
      number,
      name: 'Published test',
      hypothesis: 'Does it work?',
      conclusion: 'Small sample.',
      recommendation: 'Keep',
      limitations: [],
      findings: [],
      decisions,
      chosenTrials: [],
    });
  }, project);
  const client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  await client.connect(a);
  onTestFinished(async () => {
    await client.close();
    await server.close();
  });
  return {
    client,
    writes,
    save: () =>
      client.callTool({ name: 'record_oracle_decision', arguments: { ...target, ...choice } }),
  };
}

test('Oracle reads a full report, records the selected version once and rejects a repeat', async () => {
  const { client, writes, save } = await connect();
  expect((await client.getPrompt({ name: 'oracle-report-decision' })).messages).toHaveLength(1);
  const report = await client.callTool({ name: 'get_oracle_report', arguments: target });
  expect(report.isError).toBeFalsy();
  expect(writes).toEqual([]);
  expect((await save()).isError).toBeFalsy();
  expect((await save()).isError).toBe(true);
  expect(writes).toEqual([
    {
      path:
        '/projects/' +
        project +
        '/experiments/' +
        target.experimentId +
        '/report/versions/2/decisions',
      body: choice,
    },
  ]);
});

test('Oracle refuses a different report version', async () => {
  const { save, writes } = await connect(1);
  expect((await save()).isError).toBe(true);
  expect(writes).toEqual([]);
});
