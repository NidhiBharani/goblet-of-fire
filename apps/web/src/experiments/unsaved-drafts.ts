import { draftSchema, type Draft, type ExperimentAnswer } from '@goblet/api/experiment';
import { defineStore } from 'pinia';
import { ref } from 'vue';

interface Entry {
  /** The draft as it was saved when the changes began, as text to compare with. */
  saved: string;
  draft: Draft;
}

/** Name and plan as the person has them, saved or not, shared by the pages of an experiment. */
export const useUnsavedDrafts = defineStore('unsaved-drafts', () => {
  const entries = ref(new Map<string, Entry>());

  function isChanged(experimentId: string): boolean {
    const entry = entries.value.get(experimentId);
    return entry !== undefined && JSON.stringify(entry.draft) !== entry.saved;
  }

  /** Takes the draft as it is saved, unless the person has changes to an earlier reading of it. */
  function open(experiment: ExperimentAnswer): void {
    if (!isChanged(experiment.id)) take(experiment);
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
    entries.value.clear();
  }

  return { entries, isChanged, open, take, draftOf, clear };
});
