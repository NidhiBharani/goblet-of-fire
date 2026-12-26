import type { LookupAddress } from 'node:dns';
import {
  createServer,
  request as sendRequest,
  STATUS_CODES,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { connect, Socket } from 'node:net';
import type { Destinations } from './destinations.js';
import type { Rules } from './rules.js';

const CONNECT_LIMIT_MS = 30_000;
/** The longest a domain name can be. */
const LONGEST_NAME = 253;

interface Site {
  /** In lower case, without the brackets of an IPv6 address. */
  host: string;
  port: number;
}

/** Why a request goes no further, for whoever made it to read. */
class Refusal extends Error {
  constructor(
    readonly status: 400 | 403 | 502,
    reason: string,
  ) {
    super(`Egress proxy: ${reason}`);
  }
}

/**
 * An HTTP proxy, the only way out of a trial's network. Each request falls under the rule of the
 * network it came on. One from anywhere else is refused.
 */
export function createProxy(rules: Rules, destinations: Destinations): Server {
  /** Opens a connection to a site for a client, or throws the `Refusal`. */
  async function openFor(client: Socket, site: Site | undefined): Promise<Socket> {
    const rule = rules.findFor(client);
    if (!rule) throw new Refusal(403, 'no trial has this network.');
    rule.hold(client);
    if (!site) throw new Refusal(400, 'the request names no site it can pass on to.');

    const { host, port } = site;
    const address = `${host.includes(':') ? `[${host}]` : host}:${String(port)}`;
    const time = new Date().toISOString();
    if (!rule.allows(host)) {
      // Not looked up either: a question for a name can itself carry something out.
      rule.record({ time, address, allowed: false });
      throw new Refusal(403, `${host} is not one of the domains this trial may reach.`);
    }
    let addresses: LookupAddress[];
    try {
      addresses = await destinations.find(host);
    } catch {
      rule.record({ time, address, allowed: true });
      throw new Refusal(502, `${host} was not found.`);
    }
    const allowed = addresses.length > 0;
    rule.record({ time, address, allowed });
    if (!allowed) throw new Refusal(403, `${host} is not a public address.`);
    return openConnection(client, site, addresses);
  }

  /** Passes on one request for an http address. */
  async function passOn(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = URL.parse(request.url ?? '');
    const connection = await openFor(request.socket, url ? siteOf(url) : undefined);
    const chunked = request.headers['transfer-encoding'] !== undefined;
    const onward = sendRequest({
      createConnection: () => connection,
      method: request.method,
      path: `${url?.pathname ?? ''}${url?.search ?? ''}`,
      headers: {
        ...withoutConnectionHeaders(request.headers),
        // The site that was allowed, whatever the client wrote here.
        host: url?.host,
        connection: 'close',
        ...(chunked && { 'transfer-encoding': 'chunked' }),
      },
    });
    onward.on('response', (reply) => {
      response.writeHead(reply.statusCode ?? 502, withoutConnectionHeaders(reply.headers));
      reply.on('error', () => response.destroy());
      reply.pipe(response);
    });
    onward.on('error', () => {
      if (response.headersSent) response.destroy();
      else refuse(response, new Refusal(502, 'the site did not give a whole answer.'));
    });
    request.pipe(onward);
  }

  /** Joins the client to a site, for https and anything else. */
  async function tunnel(client: Socket, target: string, first: Buffer): Promise<void> {
    const connection = await openFor(client, parseTarget(target));
    client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    connection.write(first);
    client.pipe(connection).pipe(client);
    connection.once('close', () => {
      client.destroySoon();
    });
  }

  const server = createServer((request, response) => {
    passOn(request, response).catch((error: unknown) => {
      refuse(response, asRefusal(error));
    });
  });
  server.on('connect', (request, client, first) => {
    if (!(client instanceof Socket)) return client.destroy();
    client.on('error', () => client.destroy());
    tunnel(client, request.url ?? '', first).catch((error: unknown) => {
      const { status, message } = asRefusal(error);
      client.end(
        `HTTP/1.1 ${String(status)} ${STATUS_CODES[status] ?? ''}\r\n` +
          `content-type: text/plain\r\nconnection: close\r\n\r\n${message}\n`,
      );
    });
    return undefined;
  });
  return server;
}

function refuse(response: ServerResponse, { status, message }: Refusal): void {
  // What is left of the request is not read, so the connection cannot be used again.
  response.writeHead(status, { 'content-type': 'text/plain', connection: 'close' });
  response.end(`${message}\n`);
}

function asRefusal(error: unknown): Refusal {
  if (error instanceof Refusal) return error;
  console.error(error);
  return new Refusal(502, 'the request could not be passed on.');
}

/** Connects to the first of these addresses that answers. The two connections end together. */
async function openConnection(
  client: Socket,
  { host, port }: Site,
  addresses: LookupAddress[],
): Promise<Socket> {
  const { promise, resolve, reject } = Promise.withResolvers<undefined>();
  const connection = connect({
    host,
    port,
    autoSelectFamily: true,
    lookup: (_host, _options, done) => {
      done(null, addresses);
    },
  });
  connection.setTimeout(CONNECT_LIMIT_MS, () => connection.destroy());
  connection.once('connect', () => {
    connection.setTimeout(0);
    resolve(undefined);
  });
  connection.on('error', () => connection.destroy());
  connection.once('close', () => {
    reject(new Refusal(502, `${host} did not answer on port ${String(port)}.`));
  });
  const end = () => connection.destroy();
  client.once('close', end);
  connection.once('close', () => client.off('close', end));
  // It may have left while the name was looked up.
  if (client.destroyed) end();
  await promise;
  return connection;
}

function siteOf({ protocol, hostname, port }: URL): Site | undefined {
  if (protocol !== 'http:') return undefined;
  return readSite(hostname.replace(/^\[|\]$/g, ''), port || '80');
}

/** Reads the HOST:PORT of a CONNECT request. */
function parseTarget(target: string): Site | undefined {
  const parts = /^(?:\[([\da-f:.]+)\]|([^\s:[\]/@?#%]+)):(\d{1,5})$/i.exec(target);
  return parts ? readSite(parts[1] ?? parts[2] ?? '', parts[3] ?? '') : undefined;
}

function readSite(name: string, digits: string): Site | undefined {
  // A name may end in a dot, which changes nothing.
  const host = name.toLowerCase().replace(/\.$/, '');
  const port = Number(digits);
  const valid = host !== '' && host.length <= LONGEST_NAME && port > 0 && port < 65_536;
  return valid ? { host, port } : undefined;
}

/** Leaves out the headers that are about one connection, and not about the message. */
function withoutConnectionHeaders(headers: IncomingHttpHeaders): IncomingHttpHeaders {
  const named = headers.connection?.toLowerCase().split(/\s*,\s*/) ?? [];
  const dropped = new Set([
    'connection',
    'keep-alive',
    'proxy-authenticate',
    'proxy-authorization',
    'proxy-connection',
    'te',
    'trailer',
    'transfer-encoding',
    'upgrade',
    'expect',
    ...named,
  ]);
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !dropped.has(name)));
}
