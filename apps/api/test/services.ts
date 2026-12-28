import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type Socket } from 'node:net';
import { resolve } from 'node:path';
import { GenericContainer, Wait } from 'testcontainers';

/** A dependency running for a test, at the address the API is given for it. */
export interface RunningService {
  url: string;
  stop: () => Promise<void>;
}

const repo = resolve(import.meta.dirname, '../../..');

/** The image compose.yaml pins for a service, so tests run on what the platform runs on. */
function composeImage(service: string): string {
  const args = ['compose', 'config', '--images', service];
  // Compose reads the whole file, so it needs the required settings even though nothing uses them here.
  const env = { ...process.env, POSTGRES_PASSWORD: 'unused', ADMIN_EMAIL: 'unused' };
  return execFileSync('docker', args, { cwd: repo, encoding: 'utf8', env }).trim();
}

export async function startPostgres(): Promise<RunningService> {
  const container = await new GenericContainer(composeImage('postgres'))
    .withEnvironment({ POSTGRES_PASSWORD: 'test', POSTGRES_DB: 'goblet' })
    .withExposedPorts(5432)
    // PostgreSQL starts once to create the database, stops, then starts for good.
    .withWaitStrategy(Wait.forLogMessage(/ready to accept connections/, 2))
    .start();
  const address = `${container.getHost()}:${String(container.getMappedPort(5432))}`;
  return {
    url: `postgresql://postgres:test@${address}/goblet`,
    stop: async () => {
      await container.stop();
    },
  };
}

export async function startRedis(): Promise<RunningService> {
  const container = await new GenericContainer(composeImage('redis'))
    .withExposedPorts(6379)
    .withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/))
    .start();
  return {
    url: `redis://${container.getHost()}:${String(container.getMappedPort(6379))}`,
    stop: async () => {
      await container.stop();
    },
  };
}

/** Starts the real grading service from this repo, in its own image. */
export async function startGradingService(): Promise<RunningService> {
  // Runs on one machine never share an image, so each can remove its own.
  const image = `gof-test-grading-${randomBytes(4).toString('hex')}`;
  const build = [
    'build',
    '--quiet',
    '--target',
    'grading',
    '--tag',
    image,
    resolve(repo, 'python/'),
  ];
  execFileSync('docker', build, { stdio: 'pipe' });
  const container = await new GenericContainer(image)
    .withExposedPorts(8000)
    .withWaitStrategy(Wait.forHttp('/health', 8000))
    .start();
  return {
    url: `http://${container.getHost()}:${String(container.getMappedPort(8000))}`,
    stop: async () => {
      await container.stop();
      execFileSync('docker', ['image', 'rm', image], { stdio: 'pipe' });
    },
  };
}

/** A local port with nothing listening on it. */
export async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  server.close();
  await once(server, 'close');
  if (address === null || typeof address === 'string') throw new Error('No port was assigned');
  return address.port;
}

/** A server that accepts connections and never says anything. */
export async function startSilentServer(): Promise<{ port: number; stop: () => Promise<void> }> {
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => sockets.delete(socket));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('No port was assigned');
  return {
    port: address.port,
    stop: async () => {
      for (const socket of sockets) socket.destroy();
      server.close();
      await once(server, 'close');
    },
  };
}

export async function startInbox() {
  const container = await new GenericContainer(composeImage('mailpit'))
    .withExposedPorts(8025, 1025)
    .withWaitStrategy(Wait.forHttp('/api/v1/messages', 8025))
    .start();
  return {
    url: `http://${container.getHost()}:${String(container.getMappedPort(8025))}`,
    host: container.getHost(),
    port: container.getMappedPort(1025),
    stop: async () => {
      await container.stop();
    },
  };
}
