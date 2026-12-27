import type { ChangedFiles } from '@goblet/api/insight';
import { nameOfSetting } from '@goblet/api/plan-settings';
import type { TrialAnswer } from '@goblet/api/trial';
import { counted, plainWords } from '../ui/words';

type File = ChangedFiles['files'][number];

/** Which setting left the files of a trial out, or nothing when they were kept. */
export function filesLeftOut({ leftOut }: Pick<TrialAnswer, 'leftOut'>): string | undefined {
  const item = leftOut.find(({ what }) => what === 'changed_files');
  return item && `Files left out by ${nameOfSetting(item.setting)} (${plainWords(item.value)})`;
}

/** Why the content of a file is not kept, with its size: "Not text, 1,204 bytes". */
export function omissionWords({ omitted, sizeAfter }: File): string {
  const why = omitted === 'too_large' ? 'Too large to show' : 'Not text';
  return sizeAfter === null ? why : `${why}, ${counted(sizeAfter, 'byte')}`;
}
