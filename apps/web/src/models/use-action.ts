import { ref } from 'vue';
import { reasonOf, Refusal } from '../api/call-api';

export function useAction() {
  const pending = ref(false);
  const error = ref('');
  async function run(action: () => Promise<void>) {
    if (pending.value) return;
    pending.value = true;
    error.value = '';
    try {
      await action();
    } catch (e) {
      error.value =
        e instanceof Refusal && e.status === 502
          ? 'Could not read the proxy link. The previous list is unchanged.'
          : reasonOf(e);
    } finally {
      pending.value = false;
    }
  }
  return { pending, error, run };
}
