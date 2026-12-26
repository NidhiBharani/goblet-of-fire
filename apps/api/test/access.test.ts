import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Controller, Get } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { Needs } from '../src/access/needs.js';
import { newPassword, Platform, usePasswordLink, Visitor } from './platform.js';

type Grant = 'yes' | 'own' | 'not-own' | undefined;

interface Row {
  permission: string;
  everywhere: boolean;
  admin: Grant;
  engineer: Grant;
}

/** The Permissions sheet, as the PRD holds it. */
const sheet = readSheet();

type Access =
  /** Open to anyone, signed in or not. */
  | 'open'
  /** Any account, even one with no role. */
  | 'any account'
  /** The row of the sheet the route follows, and the address to call where it is not the route's own. */
  | { permission: string; at?: (project: string) => string };

/** Every route the API has. A new route fails the test until it is listed here with its row. */
const routes: Record<string, Access> = {
  'GET /api/health': 'open',
  'POST /api/session': 'open',
  'POST /api/password-link/read': 'open',
  'POST /api/password-link/use': 'open',
  'DELETE /api/session': 'any account',
  'GET /api/session': { permission: 'project.view' },
  'GET /api/projects/:projectId': {
    permission: 'project.view',
    at: (project: string) => `/api/projects/${project}`,
  },
  'GET /api/status': { permission: 'status.view' },
};

/** Routes for rules that no real route uses yet. */
@Controller('probe')
class ProbeController {
  @Get('unnamed')
  unnamed(): object {
    return {};
  }

  @Get('own/:projectId/:ownerId')
  @Needs('item.archive', ({ projectId = '', ownerId = '' }) => ({ projectId, ownerId }))
  own(): object {
    return {};
  }

  @Get('not-own/:projectId/:ownerId')
  @Needs('task.review', ({ projectId = '', ownerId = '' }) => ({ projectId, ownerId }))
  notOwn(): object {
    return {};
  }
}

const sessionAnswer = z.object({
  account: z.object({ id: z.string(), name: z.string(), email: z.string() }),
  roles: z.array(z.string()),
  permissions: z.record(z.string(), z.string()),
  projects: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      permissions: z.record(z.string(), z.string()),
    }),
  ),
});

const testPassword = newPassword();
let platform: Platform;
let app: NestExpressApplication;
let origin: string;
let probe: { app: NestExpressApplication; origin: string };
let admin: Visitor;
let engineer: Visitor;
let noRole: Visitor;
let engineersProject: string;
let otherProject: string;

beforeAll(async () => {
  platform = await Platform.start({ TEST_ACCOUNTS_PASSWORD: testPassword });
  ({ app, origin } = await platform.startApi());
  probe = await platform.startApi({ controllers: [ProbeController] });

  admin = new Visitor(origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
  engineer = new Visitor(origin);
  await engineer.signIn('engineer@test.example', testPassword);
  noRole = new Visitor(origin);
  await noRole.signIn('no-role@test.example', testPassword);

  const engineers = (await sessionOf(engineer)).projects;
  expect(engineers).toHaveLength(1);
  engineersProject = engineers[0]?.id ?? '';
  const others = (await sessionOf(admin)).projects.filter(({ id }) => id !== engineersProject);
  otherProject = others[0]?.id ?? '';
  expect(otherProject).not.toBe('');
});

afterAll(async () => {
  await Promise.all([app.close(), probe.app.close()]);
  await platform.stop();
});

async function sessionOf(visitor: Visitor) {
  const { status, body } = await visitor.call('GET', '/api/session');
  expect(status).toBe(200);
  return sessionAnswer.parse(body);
}

/** The same person, calling the API that has the probe routes. */
function onProbe(visitor: Visitor): Visitor {
  const same = new Visitor(probe.origin);
  same.cookie = visitor.cookie;
  return same;
}

function granted(rows: Row[], role: 'admin' | 'engineer'): Record<string, string> {
  const held = rows.flatMap((row) => (row[role] ? [[row.permission, row[role]]] : []));
  return z.record(z.string(), z.string()).parse(Object.fromEntries(held));
}

test('an admin holds what every row of the sheet gives an Admin, on the whole platform', async () => {
  const session = await sessionOf(admin);

  expect(sheet).toHaveLength(46);
  expect(session.roles).toEqual(['admin']);
  expect(session.permissions).toEqual(granted(sheet, 'admin'));
});

test('an engineer holds what every row gives an Engineer, and project rows only in their project', async () => {
  const session = await sessionOf(engineer);
  const everywhere = sheet.filter((row) => row.everywhere);
  const theirProjects = sheet.filter((row) => !row.everywhere);

  expect(session.roles).toEqual(['engineer']);
  expect(session.permissions).toEqual(granted(everywhere, 'engineer'));
  expect(session.projects.map(({ permissions }) => permissions)).toEqual([
    granted(theirProjects, 'engineer'),
  ]);
});

test('every route is listed with its row of the sheet', () => {
  expect(routesOf(app).sort()).toEqual(Object.keys(routes).sort());
});

test('every route allows and refuses each role as its row says', async () => {
  for (const [route, access] of Object.entries(routes)) {
    const [method = '', pattern = ''] = route.split(' ');
    const signedOut = new Visitor(origin);

    if (access === 'open') {
      // These answer about what was sent, never about who sent it.
      const { status } = await signedOut.call(method, pattern, method === 'GET' ? undefined : {});
      expect([200, 400], route).toContain(status);
      continue;
    }
    const call = async (visitor: Visitor, project: string) => {
      const path = access === 'any account' ? pattern : (access.at?.(project) ?? pattern);
      return visitor.call(method, path);
    };
    expect((await call(signedOut, engineersProject)).status, route).toBe(401);
    if (access === 'any account') continue;

    const row = sheet.find(({ permission }) => permission === access.permission);
    if (!row) throw new Error(`${route} names ${access.permission}, which is not on the sheet`);
    const refused = { status: 403, body: { permission: access.permission } };

    expect(await call(noRole, engineersProject), route).toMatchObject(refused);
    for (const project of [engineersProject, otherProject]) {
      expect(row.admin, route).toBeDefined();
      expect((await call(admin, project)).status, route).toBeLessThan(400);
    }
    if (row.engineer) {
      expect((await call(engineer, engineersProject)).status, route).toBeLessThan(400);
      if (access.at) expect(await call(engineer, otherProject), route).toMatchObject(refused);
    } else {
      expect(await call(engineer, engineersProject), route).toMatchObject(refused);
    }
  }
});

test('an account with no role can only sign out', async () => {
  const visitor = new Visitor(origin);
  await visitor.signIn('no-role@test.example', testPassword);

  expect((await visitor.call('GET', '/api/session')).status).toBe(403);
  expect((await visitor.call('DELETE', '/api/session')).status).toBe(204);
  expect((await visitor.call('GET', '/api/session')).status).toBe(401);
});

test('a project shows its name to those with a role in it', async () => {
  const address = `/api/projects/${engineersProject}`;

  expect((await engineer.call('GET', address)).body).toEqual({
    id: engineersProject,
    name: 'Engineer project',
  });
});

test.each(['not-an-id', '00000000-0000-7000-8000-000000000000'])(
  'a project that does not exist (%s) is refused like any other, and missing only for an admin',
  async (id) => {
    expect((await engineer.call('GET', `/api/projects/${id}`)).status).toBe(403);
    expect((await admin.call('GET', `/api/projects/${id}`)).status).toBe(404);
  },
);

test('a route that names no permission is refused, even for an admin', async () => {
  expect((await onProbe(admin).call('GET', '/api/probe/unnamed')).status).toBe(403);
  expect((await onProbe(engineer).call('GET', '/api/probe/unnamed')).status).toBe(403);
});

test('Own opens only what the person created, in a project they have a role in', async () => {
  const me = (await sessionOf(engineer)).account.id;
  const someoneElse = (await sessionOf(admin)).account.id;
  const statusOf = async (visitor: Visitor, kind: string, project: string, owner: string) =>
    (await onProbe(visitor).call('GET', `/api/probe/${kind}/${project}/${owner}`)).status;

  expect(await statusOf(engineer, 'own', engineersProject, me)).toBe(200);
  expect(await statusOf(engineer, 'own', engineersProject, someoneElse)).toBe(403);
  expect(await statusOf(engineer, 'own', otherProject, me)).toBe(403);
  expect(await statusOf(admin, 'own', otherProject, me)).toBe(200);
  // An Admin may review a task, but not their own.
  expect(await statusOf(admin, 'not-own', otherProject, me)).toBe(200);
  expect(await statusOf(admin, 'not-own', otherProject, someoneElse)).toBe(403);
});

test('a default start makes no test account and no project', async () => {
  const plain = await Platform.start();
  const started = await plain.startApi();
  const log = await plain.setUp();
  const owner = new Visitor(started.origin);
  await usePasswordLink(owner, log, newPassword());

  expect(log).not.toContain('test.example');
  expect((await sessionOf(owner)).projects).toEqual([]);
  const other = await new Visitor(started.origin).signIn('engineer@test.example', testPassword);
  expect(other.status).toBe(401);
  await started.app.close();
  await plain.stop();
});

function readSheet(): Row[] {
  const file = resolve(import.meta.dirname, '../../../docs/prd/permissions.md');
  const [table = ''] = readFileSync(file, 'utf8').split('| Additional rules');
  const grants: Record<string, Grant> = { Yes: 'yes', Own: 'own', 'Not own': 'not-own' };
  return table.split('\n').flatMap((line) => {
    const [, , permission = '', , applies, admin = '', engineer = ''] = line
      .split('|')
      .map((cell) => cell.trim());
    if (!/^[a-z]+\.[a-z]+$/.test(permission)) return [];
    const everywhere = applies === 'Everywhere';
    return [{ permission, everywhere, admin: grants[admin], engineer: grants[engineer] }];
  });
}

const expressRouter = z.object({
  stack: z.array(
    z.object({
      route: z.object({ path: z.string(), methods: z.record(z.string(), z.boolean()) }).optional(),
    }),
  ),
});

/** What the running API really serves, asked of its router rather than of our own code. */
function routesOf(api: NestExpressApplication): string[] {
  // Express gives its router as a function that carries the stack.
  const { stack } = api.getHttpAdapter().getInstance().router;
  return expressRouter
    .parse({ stack })
    .stack.flatMap(({ route }) =>
      route
        ? Object.keys(route.methods).map((method) => `${method.toUpperCase()} ${route.path}`)
        : [],
    );
}
