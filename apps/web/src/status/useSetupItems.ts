import { adapterListSchema } from '@goblet/api/adapters';
import { assignmentsSchema } from '@goblet/api/models';
import { computed, type ComputedRef } from 'vue';
import { inWords, people } from '../access/answers';
import { useAnswer } from '../api/use-answer';
import { mailServer } from './answers';

export interface SetupItem {
  name: 'Model assignments' | 'Harness adapters' | 'Email' | 'People';
  state: 'checking' | 'ready' | 'needed' | 'unknown';
  detail: string;
}

const jobs = { judge: 'judge', ai_reviewer: 'AI reviewer', default_model: 'default model' };

type Finding = { ready: string } | { needed: string };

/** What an admin still has to set up, apart from the proxy link, which the status reports. */
export function useSetupItems(): ComputedRef<SetupItem[]> {
  const assignments = useAnswer(() => '/model-assignments', assignmentsSchema);
  const adapters = useAnswer(() => '/adapters', adapterListSchema);
  const mail = useAnswer(() => '/mail-server', mailServer);
  const accounts = useAnswer(() => '/accounts', people);

  return computed(() => [
    item('Model assignments', assignments, (chosen) => {
      const open = (['judge', 'ai_reviewer', 'default_model'] as const).filter(
        (job) => chosen[job]?.state !== 'approved',
      );
      return open.length
        ? { needed: `No approved model for the ${inWords(open.map((job) => jobs[job]))}` }
        : { ready: 'Judge, AI reviewer and default model approved' };
    }),
    item('Harness adapters', adapters, (list) => {
      const installed = list.flatMap(({ label, builds }) =>
        builds
          .filter((build) => build.installed)
          .map(({ version, kit }) => ({
            label,
            name: `${label} ${version}`,
            passed: kit.total > 0 && kit.passed === kit.total,
          })),
      );
      const failed = installed.filter(({ passed }) => !passed);
      if (!installed.length) return { needed: 'No harness build is installed' };
      if (failed.length)
        return { needed: `Test kit not passed: ${inWords(failed.map(({ name }) => name))}` };
      return {
        ready: `Test kit passed: ${inWords([...new Set(installed.map(({ label }) => label))])}`,
      };
    }),
    item('Email', mail, ({ testInbox, host }) =>
      testInbox ? { needed: 'Test inbox in use' } : { ready: `Sent through ${host}` },
    ),
    item('People', accounts, (list) => {
      const active = list.filter(({ state }) => state === 'active').length;
      return active > 1 ? { ready: `${String(active)} accounts` } : { needed: '1 account' };
    }),
  ]);
}

function item<Data>(
  name: SetupItem['name'],
  answer: { data: { value: Data | undefined }; failure: { value: string | undefined } },
  find: (data: Data) => Finding,
): SetupItem {
  if (answer.failure.value) return { name, state: 'unknown', detail: answer.failure.value };
  if (answer.data.value === undefined) return { name, state: 'checking', detail: '' };
  const found = find(answer.data.value);
  return 'ready' in found
    ? { name, state: 'ready', detail: found.ready }
    : { name, state: 'needed', detail: found.needed };
}
