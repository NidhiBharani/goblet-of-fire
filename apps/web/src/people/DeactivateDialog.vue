<script setup lang="ts">
import type { Person } from '@goblet/api/account';
import { computed, ref } from 'vue';
import { z } from 'zod';
import { owned } from '../access/answers';
import { useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import ModalDialog from '../ui/ModalDialog.vue';
import ErrorNote from '../ui/ErrorNote.vue';
const props = defineProps<{ person: Person; accounts: Person[] }>();
const emit = defineEmits<{ close: []; changed: [] }>();
const session = useSession();
const base = '/accounts/' + props.person.id;
const { data, failure: loadError, readAgain } = useAnswer(() => base + '/owned', owned);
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
  <ModalDialog labelled-by="deactivation" @close="emit('close')">
    <div class="stack">
      <h2 id="deactivation">Deactivate {{ person.name }}</h2>
      <ErrorNote v-if="failure || loadError">{{ failure || loadError }}</ErrorNote>
      <template v-if="data">
        <h2>Owned work ({{ data.items.length }})</h2>
        <form v-if="data.items.length" class="stack" @submit.prevent="transfer">
          <label v-for="item in data.items" :key="item.kind + item.id"
            ><input v-model="selected" type="checkbox" :value="item.kind + item.id" />
            {{ project(item.projectId) }} · {{ item.kind }} · {{ item.name }}</label
          >
          <label
            >Hand over to
            <select v-model="receiver" class="input" required>
              <option value="">Choose a member</option>
              <option v-for="p in eligible" :key="p.id" :value="p.id">
                {{ p.name }} · {{ p.email }}
              </option>
            </select></label
          >
          <button class="button" :disabled="busy || !items.length">Hand over selected work</button>
        </form>
        <p v-if="notice" role="status">{{ notice }}</p>
        <h2>Open reviews ({{ data.openReviews.length }})</h2>
        <p v-for="review in data.openReviews" :key="review.id">
          {{ project(review.projectId) }} · {{ review.name }}
        </p>
        <p>
          Deactivation ends all sessions and returns open reviews for reassignment. Work keeps its
          creator’s name.
        </p>
        <button class="button primary" :disabled="busy || !!selected.length" @click="deactivate">
          Confirm deactivation
        </button>
      </template>
      <button class="button" @click="emit('close')">Cancel</button>
    </div>
  </ModalDialog>
</template>
