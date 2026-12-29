import { demoId } from './demo-id.js';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import type { Database } from '../database/database.js';
import { isId } from '../is-id.js';

// Run after the permission check so an inaccessible item never reveals its state.
export async function checkWrite(db: Database, request: Request<Record<string, string>>) {
  const { projectId } = request.params;
  const body: unknown = request.body;
  if (
    request.method !== 'GET' &&
    body &&
    typeof body === 'object' &&
    'projectId' in body &&
    typeof body.projectId === 'string' &&
    body.projectId.toLowerCase() === demoId
  )
    throw new ForbiddenException('The canned-model demo is read-only.');
  if (!isId(projectId) || ['GET', 'HEAD'].includes(request.method)) return;
  const path = request.path.split('/').filter(Boolean);
  const projectAction = path.length === 4 && ['archive', 'restore'].includes(path[3] ?? '');
  if (projectAction && request.method === 'POST') return;
  const project = await db.project.findUnique({
    where: { id: projectId },
    select: { demo: true, archivedAt: true },
  });
  if (project?.demo) throw new ForbiddenException('The canned-model demo is read-only.');
  if (path.length === 3 && request.method === 'DELETE') return;
  if (project?.archivedAt) throw new ConflictException('Restore the archived project first.');
  if (path[3] === 'items') return;
  const { deploymentId, setupId } = request.params;
  if (
    isId(deploymentId) &&
    (await db.deployment.findFirst({
      where: { id: deploymentId, projectId, archivedAt: { not: null } },
    }))
  )
    throw new ConflictException('Restore the archived deployment first.');
  if (
    isId(setupId) &&
    (await db.savedSetup.findFirst({
      where: { id: setupId, projectId, archivedAt: { not: null } },
    }))
  )
    throw new ConflictException('Restore the archived setup first.');
  const ids = Object.values(request.params).filter(isId);
  const archived = await db.$queryRaw<
    unknown[]
  >`SELECT 1 FROM platform_item i WHERE "projectId"=${projectId}::uuid AND "archivedAt" IS NOT NULL AND (
 id=ANY(${ids}::uuid[]) OR
 id IN (SELECT "taskId" FROM "TaskVersion" WHERE id=ANY(${ids}::uuid[])) OR
 id IN (SELECT "configId" FROM "ConfigVersion" WHERE id=ANY(${ids}::uuid[])) OR
 id IN (SELECT r."experimentId" FROM "Trial" t JOIN "Run" r ON t."runId"=r.id WHERE t.id=ANY(${ids}::uuid[])) OR
 id IN (SELECT "taskId" FROM "TaskReview" WHERE id=ANY(${ids}::uuid[]))
 ) LIMIT 1`;
  if (archived.length) throw new ConflictException('Restore the archived item first.');
}
