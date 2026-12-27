<script setup lang="ts">
import { itemAnswer, type ItemAnswer } from '@goblet/api/platform';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { z } from 'zod';
import { holds, useSession } from '../access/session';
import { callApi, Refusal } from '../api/call-api';
import { queryClient } from '../api/query-client';
import { useAction } from '../api/use-action';
import ErrorNote from '../ui/ErrorNote.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import StateBadge from '../ui/StateBadge.vue';
import { inWords } from '../ui/words';

const props = defineProps<{
  projectId: string;
  kind: ItemAnswer['kind'];
  id: string;
  name: string;
  ownerId?: string | undefined;
  archivedAt?: string | null | undefined;
  list?: boolean;
  running?: boolean;
}>();
const router = useRouter();
const session = useSession();
const canArchive = computed(() =>
  holds(session.value, 'item.archive', props.projectId, props.ownerId),
);
const canDelete = computed(() => holds(session.value, 'item.delete', props.projectId));
const { busy, failure, run } = useAction();
const confirming = ref(false);
const dependents = ref<Refusal['dependents']>();
function close() {
  confirming.value = false;
  failure.value = undefined;
  dependents.value = undefined;
}
function change(remove = false) {
  return run(async () => {
    const root = '/projects/' + props.projectId;
    const path = root + '/items/' + props.kind + '/' + props.id;
    if (remove) {
      try {
        await callApi('DELETE', path, { answer: z.undefined() });
      } catch (e) {
        if (e instanceof Refusal) dependents.value = e.dependents;
        throw e;
      }
      close();
      if (!props.list)
        await router.push(root + '/' + (props.kind === 'agent' ? 'profiles' : props.kind + 's'));
    } else {
      await callApi('POST', path + (props.archivedAt ? '/restore' : '/archive'), {
        answer: itemAnswer,
      });
    }
    await queryClient.invalidateQueries({
      predicate: ({ queryKey }) =>
        queryKey[0] === 'answer' &&
        typeof queryKey[1] === 'string' &&
        queryKey[1].startsWith(root + '/'),
    });
  });
}
</script>
<template>
  <div v-if="archivedAt || canArchive || canDelete" class="page-actions">
    <StateBadge v-if="archivedAt" tone="neutral" sign="over">Archived</StateBadge>
    <button
      v-if="canArchive && !running"
      type="button"
      class="button"
      :disabled="busy"
      @click="change()"
    >
      {{ archivedAt ? 'Restore' : 'Archive' }}
    </button>
    <button
      v-if="canDelete"
      type="button"
      class="button"
      :disabled="busy"
      @click="
        close();
        confirming = true;
      "
    >
      Delete
    </button>
    <ErrorNote v-if="failure && !confirming">{{ failure }}</ErrorNote>
    <ModalDialog v-if="confirming" :title="'Delete ' + kind" @close="close">
      <p>
        Delete <b>{{ name }}</b> permanently?
        <template v-if="kind === 'experiment'">This also removes its trials and files.</template>
        This cannot be undone.
      </p>
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      <ul v-if="dependents?.length">
        <li v-for="row in dependents" :key="row.kind + row.id + row.name">
          <RouterLink class="link" :to="row.openAt" @click="close"
            >{{ inWords(row.kind) }} · {{ row.name }}</RouterLink
          >
        </li>
      </ul>
      <template #actions>
        <button
          v-if="!dependents?.length"
          class="button primary"
          :disabled="busy"
          @click="change(true)"
        >
          Confirm deletion
        </button>
        <button class="button" :disabled="busy" @click="close">Cancel</button>
      </template>
    </ModalDialog>
  </div>
</template>
