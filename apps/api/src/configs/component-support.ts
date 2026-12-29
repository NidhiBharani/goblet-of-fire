import { z } from 'zod';
import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { requireBuild } from '../adapters/builds.js';
import { allowedOptions, defaultOutputTokens, refusals } from '../capabilities/allowed-options.js';
import { adapterEntry, refuseInvalid } from '../capabilities/check-config.js';
import {
  familySchema,
  adapterSchema,
  withOutputLimit,
} from '../capabilities/capabilities.schema.js';
import type { ModelSettings, HarnessSettings } from './config.schema.js';

/** Lock the resource owners, not their immutable files, against concurrent archival. */
export async function checkResources(
  tx: Prisma.TransactionClient,
  projectId: string,
  settings: Pick<HarnessSettings, 'skillVersionIds' | 'seedMemoryVersionId'>,
) {
  const { skillVersionIds, seedMemoryVersionId } = settings;
  if (skillVersionIds.length) {
    const skills = z.array(z.object({ name: z.string() })).parse(
      await tx.$queryRaw`
      SELECT s.name FROM "Skill" s JOIN "SkillVersion" v ON v."skillId"=s.id
      WHERE v.id=ANY(${skillVersionIds}::uuid[]) AND s."projectId"=${projectId}::uuid
      AND s."archivedAt" IS NULL AND NOT s.disabled ORDER BY s.id FOR SHARE OF s`,
    );
    if (
      skills.length !== skillVersionIds.length ||
      new Set(skills.map((s) => s.name)).size !== skills.length
    )
      throw new BadRequestException('Choose one available version of each skill in this project.');
  }
  if (seedMemoryVersionId) {
    const [seed] = z.array(z.object({ characters: z.int().nonnegative() })).parse(
      await tx.$queryRaw`
      SELECT char_length(v.text) AS characters FROM "SeedMemory" s JOIN "SeedMemoryVersion" v ON v."seedMemoryId"=s.id
      WHERE v.id=${seedMemoryVersionId}::uuid AND s."projectId"=${projectId}::uuid
      AND s."archivedAt" IS NULL AND NOT s.disabled FOR SHARE OF s`,
    );
    if (!seed)
      throw new BadRequestException('Choose an available seed memory version in this project.');
    return seed.characters;
  }
  return null;
}

/** Validate the generation settings before a harness is chosen. */
export async function checkModel(
  tx: Prisma.TransactionClient,
  id: string,
  settings: ModelSettings,
  useDefaultOutput: boolean,
) {
  const version = await tx.modelEntryVersion.findUnique({
    where: { id },
    include: { modelEntry: true },
  });
  if (!version || version.modelEntry.state !== 'approved')
    throw new BadRequestException('Choose a version of an approved model entry.');
  const model = withOutputLimit(familySchema.parse(version.capabilities), version.maxOutputTokens);
  const options = allowedOptions({ model });
  if (options.maxOutputTokens && version.maxOutputTokens !== null)
    options.maxOutputTokens.max = Math.min(
      options.maxOutputTokens.max ?? Infinity,
      version.maxOutputTokens,
    );
  if (useDefaultOutput) settings.maxOutputTokens = defaultOutputTokens(options);
  for (const [name, value] of Object.entries(settings))
    if (value !== null && !options[name])
      throw new BadRequestException(
        'This model does not specify support for ' + name + '. Leave it unset.',
      );
  refuseInvalid(refusals(options, settings));
}

/** The same resource and budget checks apply to a library edit and to a private override. */
export async function checkHarness(
  tx: Prisma.TransactionClient,
  projectId: string,
  harnessBuildId: string,
  settings: HarnessSettings,
) {
  const build = await requireBuild(tx, harnessBuildId);
  const entry = await adapterEntry(tx, build);
  if (!entry)
    throw new BadRequestException(
      'This build has no adapter entry. Choose another installed build.',
    );
  const adapter = adapterSchema.parse(entry.entry);
  const options = allowedOptions({ adapter });
  const seed = await checkResources(tx, projectId, settings);
  const { instructions, memoryMode, skills, skillVersionIds, tokenBudget } = settings;
  if (instructions && adapter.settings.instructions && !options.instructions?.allowed)
    throw new BadRequestException(
      'This build cannot load instructions. Choose another build or remove the instructions.',
    );
  if (skills !== 'off' && skillVersionIds.length && !options.skills?.allowed)
    throw new BadRequestException(
      'This build cannot load skills. Choose another build or switch skills off.',
    );
  if (memoryMode === 'on_from_seed' && seed === null)
    throw new BadRequestException('Choose a seed memory version for this memory mode.');
  if (seed !== null && ['on_from_seed', 'shared'].includes(memoryMode)) {
    const limit = options.memoryMode?.maxCharacters;
    if (limit != null && seed > limit)
      throw new BadRequestException(
        'This build limits seed memory to ' + String(limit) + ' characters. Choose a shorter seed.',
      );
  }
  if (settings.tools !== null && !options.tools)
    throw new BadRequestException('This build does not specify tools. Use the harness defaults.');
  if (memoryMode !== 'off' && !options.memoryMode)
    throw new BadRequestException('This build does not specify memory support. Switch memory off.');
  refuseInvalid(
    refusals(options, {
      stepBudget: settings.stepBudget,
      tokenBudget,
      skills,
      memoryMode,
      tools: settings.tools,
    }),
  );
  const limits = await tx.experimentLimitsVersion.findFirstOrThrow({
    orderBy: { number: 'desc' },
    select: { tokensPerTrial: true },
  });
  if (tokenBudget > limits.tokensPerTrial)
    throw new BadRequestException(
      'Token budget must be at most ' +
        limits.tokensPerTrial.toLocaleString('en') +
        ' tokens per trial.',
    );
}
