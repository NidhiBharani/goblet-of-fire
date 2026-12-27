import type { FindTarget } from '../access/needs.js';
import { isId } from '../is-id.js';
import { projectInAddress } from '../projects/projects.controller.js';

export const trialTarget: FindTarget = async (params, db) => {
  const project = await projectInAddress(params, db);
  if (!project) return;
  const { projectId } = project;
  const id = params.trialId;
  const trial = isId(id)
    ? await db.trial.findUnique({
        where: { id, projectId },
        select: {
          createdById: true,
          run: { select: { experiment: { select: { ownerId: true } } } },
        },
      })
    : null;
  return trial
    ? { projectId, ownerId: trial.run?.experiment.ownerId ?? trial.createdById }
    : { projectId };
};
