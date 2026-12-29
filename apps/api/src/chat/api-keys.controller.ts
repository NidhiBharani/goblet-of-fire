import { randomBytes } from 'node:crypto';
import { Body, Controller, Delete, Get, Header, Inject, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { Needs } from '../access/needs.js';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { checkTarget } from '../access/access.guard.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { Database } from '../database/database.js';
import { typedText } from '../typed-text.js';
import { isId } from '../is-id.js';
import { missing } from './config.js';
import { digest } from './api-key-auth.js';

const keyFields = {
  deploymentId: true,
  id: true,
  name: true,
  details: true,
  createdAt: true,
  revokedAt: true,
  legacyArchivedAt: true,
} as const;
const keySchema = z.strictObject({
  name: typedText.pipe(z.string().min(1).max(150)),
  details: z.boolean(),
});

type Address = { projectId: string; deploymentId: string };
@Controller('projects/:projectId/deployments/:deploymentId/api-keys')
export class ApiKeysController {
  constructor(@Inject(Database) private readonly db: Database) {}

  private async ensureApi(projectId: string, id: string) {
    if (
      !isId(id) ||
      !(await this.db.deployment.findUnique({
        where: { id, projectId, channel: 'api', archivedAt: null },
        select: { id: true },
      }))
    )
      missing();
  }

  @Get()
  @Needs('api.manage', projectInAddress)
  async keys(@Param() { projectId, deploymentId }: Address) {
    await this.ensureApi(projectId, deploymentId);
    return this.db.apiKey.findMany({ where: { deploymentId }, select: keyFields });
  }
  @Post()
  @Header('Cache-Control', 'no-store')
  @Needs('api.manage', projectInAddress)
  async issue(
    @CurrentCaller() caller: Caller,
    @Param() { projectId, deploymentId }: Address,
    @Body({ schema: keySchema }) input: z.infer<typeof keySchema>,
  ) {
    await this.ensureApi(projectId, deploymentId);
    if (input.details) checkTarget(caller, 'chat.details', { projectId });
    const key = 'gof_' + randomBytes(32).toString('hex');
    const row = await this.db.apiKey.create({
      data: { ...input, deploymentId, hash: digest(key) },
      select: keyFields,
    });
    return { ...row, key };
  }
  @Delete(':keyId')
  @Needs('api.manage', projectInAddress)
  async revoke(@Param() { projectId, deploymentId, keyId }: Address & { keyId: string }) {
    await this.ensureApi(projectId, deploymentId);
    if (!isId(keyId)) missing();
    return this.db.$transaction(async (tx) => {
      const revokedAt = new Date();
      if (
        !(
          await tx.apiKey.updateMany({
            where: { id: keyId, deploymentId, revokedAt: null },
            data: { revokedAt },
          })
        ).count
      )
        missing();
      await tx.chat.updateMany({
        where: { projectId, deploymentId, keyId, state: { not: 'ended' } },
        data: { state: 'ended', reason: 'Key revoked' },
      });
      return { revokedAt };
    });
  }
}
