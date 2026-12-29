import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { httpClient, originSchema } from './client.js';
import { createGobletServer } from './server.js';

const origin = originSchema.safeParse(process.env['GOBLET_URL']);
if (!origin.success || !process.env['GOBLET_SESSION']) {
  console.error('Set GOBLET_URL to the Goblet origin and GOBLET_SESSION to your session token.');
  process.exitCode = 1;
} else {
  const server = createGobletServer(
    httpClient(origin.data, process.env['GOBLET_SESSION']),
    process.env['GOBLET_PROJECT_ID'],
  );
  await server.connect(new StdioServerTransport());
}
