<script setup lang="ts">
import { itemAnswer, type ItemAnswer } from '@goblet/api/platform';
import { computed, ref } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { z } from 'zod';
import { holds, useSession } from '../access/session';
import { callApi, Refusal } from '../api/call-api';
import { queryClient } from '../api/query-client';
import { useAction } from '../api/use-action';
import ErrorNote from '../ui/ErrorNote.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import { inWords, plainWords } from '../ui/words';

/** Archive, restore and delete, for whoever may, on the page of an item or in a list of them. */
const props = defineProps<{
  projectId: string;
  kind: ItemAnswer['kind'];
  id: string;
  name: string;
  ownerId?: string | undefined;
  archivedAt?: string | null | undefined;
  /** In a list the page stays open after the item is deleted. */
  list?: boolean;
  running?: boolean;
}>();
const emit = defineEmits<{ removed: [] }>();
const router = useRouter();
const session = useSession();
const canArchive = computed(
  () => !props.running && holds(session.value, 'item.archive', props.projectId, props.ownerId),
);
const canDelete = computed(() => holds(session.value, 'item.delete', props.projectId));
const { busy, failure, run } = useAction();
const confirming = ref(false);
const dependents = ref<Refusal['dependents']>();
const root = computed(() => '/projects/' + props.projectId);
const path = computed(() => `${root.value}/items/${props.kind}/${props.id}`);

function ask(open: boolean) {
  confirming.value = open;
  failure.value = undefined;
  dependents.value = undefined;
}
function readProjectAgain() {
  return queryClient.invalidateQueries({
    predicate: ({ queryKey: [kind, address] }) =>
      kind === 'answer' && typeof address === 'string' && address.startsWith(root.value + '/'),
  });
}
function archive() {
  return run(async () => {
    await callApi('POST', path.value + (props.archivedAt ? '/restore' : '/archive'), {
      answer: itemAnswer,
    });
    emit('removed');
    await readProjectAgain();
  });
}
function remove() {
  return run(async () => {
    try {
      await callApi('DELETE', path.value, { answer: z.undefined() });
    } catch (error) {
      if (error instanceof Refusal) dependents.value = error.dependents;
      throw error;
    }
    confirming.value = false;
    if (!props.list)
      await router.push(`${root.value}/${props.kind === 'agent' ? 'profile' : props.kind}s`);
    emit('removed');
    await readProjectAgain();
  });
}
</script>

<template>
  <div v-if="canArchive || canDelete" class="page-actions">
    <button v-if="canArchive" type="button" class="link" :disabled="busy" @click="archive">
      {{ archivedAt ? 'Restore' : 'Archive' }}
    </button>
    <button v-if="canDelete" type="button" class="link" :disabled="busy" @click="ask(true)">
      Delete
    </button>
    <ErrorNote v-if="failure && !confirming">{{ failure }}</ErrorNote>
    <ModalDialog v-if="confirming" :title="'Delete ' + plainWords(kind)" @close="ask(false)">
      <template v-if="dependents?.length">
        <ErrorNote>{{ failure }} It can only be archived.</ErrorNote>
        <ul class="rows dependents" tabindex="0" aria-label="Depends on this item">
          <li v-for="row in dependents" :key="row.kind + row.id + row.name">
            <span class="muted">{{ inWords(row.kind) }}</span>
            <RouterLink v-if="row.openAt" class="link" :to="row.openAt" @click="ask(false)">{{
              row.name
            }}</RouterLink>
            <template v-else>{{ row.name }}</template>
          </li>
        </ul>
      </template>
      <template v-else>
        <p>
          Delete <b>{{ name }}</b> permanently?
          <template v-if="kind === 'experiment'">This also removes its trials and files.</template>
          This cannot be undone.
        </p>
        <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      </template>
      <template #actions="{ close }">
        <button
          v-if="!dependents?.length"
          type="button"
          class="button primary"
          :disabled="busy"
          @click="remove"
        >
          Confirm deletion
        </button>
        <button type="button" class="button" :disabled="busy" @click="close">
          {{ dependents?.length ? 'Close' : 'Cancel' }}
        </button>
      </template>
    </ModalDialog>
  </div>
</template>

<style scoped>
.dependents {
  max-height: 40vh;
  padding: 0 12px;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 6px;
}

.dependents > li {
  display: grid;
  grid-template-columns: 130px minmax(0, 1fr);
  gap: 14px;
}
</style>
