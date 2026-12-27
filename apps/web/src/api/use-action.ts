import { ref } from 'vue';
import { reasonOf } from './call-api';

/** Keep a form's submission, refusal and acknowledgement together. */
export function useAction() {
  const busy = ref(false);
  const failure = ref<string>();
  const notice = ref<string>();
  async function run(action: () => Promise<string | void>) {
    if (busy.value) return;
    busy.value = true;
    failure.value = undefined;
    notice.value = undefined;
    try {
      notice.value = (await action()) || undefined;
    } catch (error) {
      failure.value = reasonOf(error);
    } finally {
      busy.value = false;
    }
  }
  return { busy, failure, notice, run };
}
