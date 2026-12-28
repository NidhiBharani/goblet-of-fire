<script setup lang="ts">
import type { Person } from '@goblet/api/account';
import { computed, ref } from 'vue';
import { z } from 'zod';
import { owned } from '../access/answers';
import { useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import ActionNote from '../ui/ActionNote.vue';
import CheckField from '../ui/CheckField.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import ModalDialog from '../ui/ModalDialog.vue';
const props = defineProps<{ person: Person; accounts: Person[] }>();
const emit = defineEmits<{ close: []; changed: [] }>();
const session = useSession();
const base = '/accounts/' + props.person.id;
const { data, failure: loadError, readAgain, retry } = useAnswer(() => base + '/owned', owned);
const selected = ref<string[]>([]);
const receiver = ref('');
const { run, busy, failure, notice } = useAction();
const items = computed(
  () => data.value?.items.filter((item) => selected.value.includes(item.kind + item.id)) ?? [],
);
const eligible = computed(() =>
  props.accounts.filter(
    (p) =>
      p.id !== props.person.id &&
      p.state === 'active' &&
      (p.admin || items.value.every((item) => p.roles.some((r) => r.projectId === item.projectId))),
  ),
);
const kinds = {
  config: 'Config',
  model_config: 'Model config',
  harness_config: 'Harness config',
  task: 'Task',
  experiment: 'Experiment',
  profile: 'Agent profile',
};
function project(id: string) {
  return session.value?.projects.find((p) => p.id === id)?.name ?? id;
}
function transfer() {
  return run(async () => {
    await callApi('POST', base + '/hand-over', {
      body: {
        toAccountId: receiver.value,
        items: items.value.map(({ id, kind }) => ({ id, kind })),
      },
      answer: z.undefined(),
    });
    selected.value = [];
    receiver.value = '';
    await readAgain();
    return 'Hand-over complete.';
  });
}
function deactivate() {
  return run(async () => {
    await callApi('POST', base + '/deactivate', { answer: z.undefined() });
    emit('changed');
  });
}
</script>
<template>
  <ModalDialog :title="`Deactivate ${person.name}`" @close="emit('close')">
    <p class="muted">
      Deactivation ends all sessions and returns open reviews for reassignment. Work keeps its
      creator’s name.
    </p>
    <ErrorNote v-if="loadError" :retry>{{ loadError }}</ErrorNote>
    <LoadingState v-else-if="!data" />
    <template v-if="data">
      <h3>Owned work ({{ data.items.length }})</h3>
      <form v-if="data.items.length" class="stack" @submit.prevent="transfer">
        <ul class="rows owned">
          <li v-for="item in data.items" :key="item.kind + item.id">
            <CheckField
              v-model="selected"
              :value="item.kind + item.id"
              :label="item.name"
              :hint="`${kinds[item.kind]} in ${project(item.projectId)}`"
            />
          </li>
        </ul>
        <FormField
          v-slot="{ field }"
          label="Hand over to"
          :hint="eligible.length ? '' : 'No other active member has a role in that project.'"
        >
          <select v-bind="field" v-model="receiver" required>
            <option value="">Choose a member</option>
            <option v-for="p in eligible" :key="p.id" :value="p.id">
              {{ p.name }}, {{ p.email }}
            </option>
          </select>
        </FormField>
        <button class="button" :disabled="busy || !items.length">Hand over selected work</button>
      </form>
      <h3>Open reviews ({{ data.openReviews.length }})</h3>
      <ul v-if="data.openReviews.length" class="rows">
        <li v-for="review in data.openReviews" :key="review.id">
          {{ review.name }} <span class="muted">in {{ project(review.projectId) }}</span>
        </li>
      </ul>
    </template>
    <ActionNote :failure="failure" :notice="notice" />
    <template #actions="{ close }">
      <button
        class="button primary"
        :disabled="busy || !data || !!selected.length"
        @click="deactivate"
      >
        Confirm deactivation
      </button>
      <button class="button" type="button" @click="close">Cancel</button>
      <span v-if="selected.length" class="muted">Hand over or clear the selected work first.</span>
    </template>
  </ModalDialog>
</template>

<style scoped>
.owned {
  max-height: 240px;
  overflow-y: auto;
}
</style>
