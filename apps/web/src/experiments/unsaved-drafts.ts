import {
  draftSchema,
  type Draft,
  type ExperimentAnswer,
  type MadeExperiment,
} from '@goblet/api/experiment';
import { defineStore } from 'pinia';
import { ref } from 'vue';

interface Entry {
  /** The draft as it was saved when the changes began, as text to compare with. */
  saved: string;
  draft: Draft;
}

/** Name, plan and changes to its configs as the person has them, saved or not, shared by the pages of an experiment. */
export const useUnsavedDrafts = defineStore('unsaved-drafts', () => {
  const unmatched = ref(new Map<string, NonNullable<MadeExperiment['notMatched']>>());
  const entries = ref(new Map<string, Entry>());

  function isChanged(experimentId: string): boolean {
    const entry = entries.value.get(experimentId);
    return entry !== undefined && JSON.stringify(sendable(entry.draft)) !== entry.saved;
  }

  /** The draft as saving it takes it. */
  function toSave(experimentId: string): Draft | undefined {
    const draft = draftOf(experimentId);
    return draft && sendable(draft);
  }

  /**
   * Takes the draft as it is saved, unless the person has changes to an earlier reading of it. A
   * locked plan takes no more changes, so it is always shown as it was locked.
   */
  function open(experiment: ExperimentAnswer): void {
    if (experiment.lock !== null || !isChanged(experiment.id)) take(experiment);
  }

  /** Takes the draft as it is saved in place of what the person had. */
  function take({ id, name, plan }: ExperimentAnswer): void {
    // Its own copies, as the answer also stays in the query cache.
    const draft = draftSchema.parse({ name, plan });
    entries.value.set(id, { saved: JSON.stringify(draft), draft });
  }

  function draftOf(experimentId: string): Draft | undefined {
    return entries.value.get(experimentId)?.draft;
  }

  function clear(): void {
    unmatched.value.clear();
    entries.value.clear();
  }

  return { unmatched, entries, isChanged, toSave, open, take, draftOf, clear };
});

/** Without the changes to configs the person has taken out of the plan since. */
function sendable(draft: Draft): Draft {
  const { baselineId, compared } = draft.plan;
  const planned = new Set([baselineId, ...compared.map(({ configVersionId }) => configVersionId)]);
  const configChanges = draft.configChanges.filter(({ configVersionId }) =>
    planned.has(configVersionId),
  );
  return { ...draft, configChanges };
}
