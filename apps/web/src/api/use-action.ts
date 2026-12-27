import { ref } from 'vue';
import { reasonOf } from './call-api';

/** Keep a form's submission, refusal and acknowledgement together. */
export function useAction() {
  const busy = ref(false);
  const failure = ref<string>();
  const notice = ref<string>();
  async function run(action: () => Promise<unknown>) {
    if (busy.value) return;
    busy.value = true;
    failure.value = undefined;
    notice.value = undefined;
    try {
      const result = await action();
      if (typeof result === 'string') notice.value = result;
    } catch (error) {
      failure.value = reasonOf(error);
    } finally {
      busy.value = false;
    }
  }
  return { busy, failure, notice, run };
}
