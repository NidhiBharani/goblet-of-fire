import { BadRequestException, NotFoundException } from '@nestjs/common';
import { parse } from 'yaml';
import { z } from 'zod';
import { typedText } from '../typed-text.js';
import type { Prisma, Skill, SkillVersion } from '../generated/prisma/client.js';
import { filesSchema, type SkillUpload, type SkillAnswer } from './profile.schema.js';
import { describe, inProject, newest, versionFields } from './versions.js';

export function describeSkill(item: Skill, version: SkillVersion): SkillAnswer {
  return {
    ...describe(item, version),
    description: version.description,
    files: filesSchema.parse(version.files),
  };
}

function readFolder(files: SkillUpload['files']) {
  const paths = new Set<string>();
  for (const { path, content } of files) {
    if (!path.isWellFormed() || /[\\\0]|^[a-z]:/i.test(path))
      throw new BadRequestException('Keep every path inside the skill folder.');
    if (!content.isWellFormed() || content.includes('\0'))
      throw new BadRequestException('Only text files are allowed.');
    if (paths.has(path))
      throw new BadRequestException('A skill folder has two files with the same path.');
    paths.add(path);
  }
  const content = files.find((file) => file.path === 'SKILL.md')?.content;
  const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content ?? '')?.[1];
  if (!header)
    throw new BadRequestException(
      'Include SKILL.md with front matter at the root of the skill folder.',
    );
  let data: unknown;
  try {
    data = parse(header, { maxAliasCount: 0, logLevel: 'error' });
  } catch {
    throw new BadRequestException('SKILL.md has invalid YAML front matter.');
  }
  const fields = z.record(z.string(), z.unknown()).safeParse(data).data;
  const field = (key: string) => {
    const text = typedText.safeParse(fields?.[key]).data;
    if (!text) throw new BadRequestException('SKILL.md has no valid ' + key + '.');
    return text;
  };
  const name = field('name');
  if (/[\\/]|^\.\.?$/.test(name))
    throw new BadRequestException('SKILL.md needs a name without a path.');
  const description = field('description');
  return { name, description, files: files.map((file) => ({ ...file })) };
}

export async function saveSkill(
  database: Prisma.TransactionClient,
  projectId: string,
  savedById: string | null,
  { files, reason }: SkillUpload,
  id?: string,
  origin?: import('./versions.js').DraftOrigin,
) {
  const { name, ...content } = readFolder(files);
  if (!id) {
    const item = await database.skill.create({ data: { projectId, name } });
    const version = await database.skillVersion.create({
      data: { skillId: item.id, ...content, ...versionFields(content, reason, savedById) },
    });
    return describeSkill(item, version);
  }
  const where = inProject(projectId, id);
  await database.$executeRaw`SELECT 1 FROM "Skill" WHERE id=${id}::uuid AND "projectId"=${projectId}::uuid FOR UPDATE`;
  const item = await database.skill.findUnique({
    where: { ...where, archivedAt: null },
    include: { versions: newest },
  });
  if (!item) throw new NotFoundException();
  if (item.name !== name)
    throw new BadRequestException('Keep the skill name when saving another version.');
  const version = await database.skillVersion.create({
    data: {
      skillId: id,
      ...content,
      ...versionFields(content, reason, savedById, item.versions[0], origin),
    },
  });
  return describeSkill(item, version);
}
