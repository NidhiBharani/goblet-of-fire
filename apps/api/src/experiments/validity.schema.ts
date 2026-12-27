import { z } from 'zod';

/** The settings that are checked against what a trial recorded, in the order they are shown. */
export const checkedSettingSchema = z.enum([
  'memory',
  'thinking_effort',
  'temperature',
  'max_output_tokens',
  'step_budget',
  'model',
]);
export type CheckedSetting = z.infer<typeof checkedSettingSchema>;

/** What the trace says of memory: none was loaded, or it was, without or with text at the start. */
export const memoryFoundSchema = z.enum(['none', 'empty', 'text']);
export type MemoryFound = z.infer<typeof memoryFoundSchema>;

/** Null is a setting left to the model, which is not sent. */
const valueSchema = z.union([z.string(), z.number()]).nullable();

const settingSchema = z.object({
  setting: checkedSettingSchema,
  /** Of the model: the real model behind its entry when the plan was locked, or else its name. */
  requested: valueSchema,
  /**
   * What the evidence shows, each value once with how many trials it was found in. Of memory a
   * `MemoryFound`. Of the step budget the step at which trials were stopped.
   */
  applied: z.array(
    z.object({
      value: valueSchema,
      trials: z.number(),
      /** Null when nothing was recorded to compare it with. */
      matches: z.boolean().nullable(),
    }),
  ),
});
export type SettingEvidence = z.infer<typeof settingSchema>;

/** What `GET /api/projects/:projectId/experiments/:experimentId/validity` answers. */
export const validitySchema = z.object({
  /** Null until every trial has ended: how far a config got is a part of its result. */
  settings: z
    .object({
      /** Trials with a score, of every config. */
      scored: z.number(),
      /** Those that called the model and in which no setting differs. */
      matching: z.number(),
      /** Those of `matching` whose served model could not be compared: the real one was unknown. */
      modelUnchecked: z.number(),
      /** Those that never called the model, so nothing shows their settings. */
      withoutEvidence: z.number(),
      /** The baseline first, then in the order of the plan. */
      configs: z.array(
        z.object({
          configVersionId: z.string(),
          settings: z.array(settingSchema),
          /** The most steps a trial took, or null when none called the model. */
          mostSteps: z.number().nullable(),
          /** Some of its tasks allow fewer steps than the config. */
          fewerStepsInTasks: z.boolean(),
          /** Every trial with a setting that differs. One whose sent settings differ has no score. */
          differing: z.array(
            z.object({
              trialId: z.string(),
              taskName: z.string(),
              index: z.number(),
              scored: z.boolean(),
              settings: z.array(checkedSettingSchema),
            }),
          ),
        }),
      ),
    })
    .nullable(),
  /** The judge the plan was locked with, or null when no task has a rubric. */
  judge: z
    .object({
      name: z.string(),
      realModel: z.string().nullable(),
      /** Of its last calibration before the lock. */
      agreement: z.object({ percent: z.number(), total: z.number() }).nullable(),
    })
    .nullable(),
  tasks: z.object({ reviewed: z.number(), total: z.number() }),
});
export type Validity = z.infer<typeof validitySchema>;
