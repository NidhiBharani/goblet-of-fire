import type { ConfigPair, ConfigSelection } from '@goblet/api/config';
import { ref, shallowRef, watch } from 'vue';
import type { LocationQuery } from 'vue-router';
import type { z } from 'zod';
import { callApi, reasonOf } from '../api/call-api';

export function preselected(query: LocationQuery): ConfigPair {
  const pin = (name: string) => (typeof query[name] === 'string' ? query[name] : '');
  return {
    modelConfigVersionId: pin('modelConfigVersionId'),
    harnessConfigVersionId: pin('harnessConfigVersionId'),
  };
}

/** Keep the previous reply from authorising a different selection while a preview is pending. */
export function usePreview<T extends z.ZodType>(
  path: string,
  selection: () => ConfigSelection | undefined,
  answer: T,
) {
  const data = shallowRef<z.output<T>>();
  const failure = ref<string>();
  watch(
    selection,
    (input, _, onCleanup) => {
      data.value = undefined;
      failure.value = undefined;
      if (!input?.modelConfigVersionId || !input.harnessConfigVersionId) return;
      let current = true;
      const timer = setTimeout(() => {
        void callApi('POST', path, { body: input, answer }).then(
          (result) => {
            if (current) data.value = result;
          },
          (error: unknown) => {
            if (current) failure.value = reasonOf(error);
          },
        );
      }, 160);
      onCleanup(() => {
        current = false;
        clearTimeout(timer);
      });
    },
    { immediate: true, flush: 'sync' },
  );
  return { data, failure };
}
