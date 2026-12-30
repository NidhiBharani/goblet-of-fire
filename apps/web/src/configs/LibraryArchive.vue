<script setup lang="ts">
import { libraryArchiveSchema } from '@goblet/api/project';
import { computed, ref } from 'vue';
import { holds, useSession } from '../access/session';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import { showMoment } from '../experiments/show-moment';
import ActionNote from '../ui/ActionNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import {
  changeArchive,
  isConfig,
  itemKinds,
  refreshProject,
  type LibraryKind,
} from './library-actions';

const props = defineProps<{ projectId: string; kind: LibraryKind }>();
const session = useSession();
const title = computed(() => 'Archived ' + props.kind.replace('-', ' '));
const open = ref(false);
const { busy, failure, notice, run } = useAction();
const project = computed(() => '/projects/' + props.projectId);
const {
  data,
  failure: loadError,
  retry,
} = useAnswer(
  () => (open.value ? project.value + '/library/' + props.kind + '/archived' : undefined),
  libraryArchiveSchema,
);
function restore(id: string, name: string) {
  return run(async () => {
    await changeArchive(props.projectId, itemKinds[props.kind], id, 'restore');
    await refreshProject(props.projectId);
    return name + ' restored.';
  });
}
function show() {
  notice.value = undefined;
  failure.value = undefined;
  open.value = true;
}
</script>
<template>
  <button type="button" class="link" @click="show">{{ title }}</button>
  <Teleport to="body">
    <ModalDialog v-if="open" :title @close="open = false">
      <ErrorNote v-if="loadError" :retry>{{ loadError }}</ErrorNote>
      <LoadingState v-else-if="!data" />
      <p v-else-if="!data.length" class="muted">No archived items.</p>
      <ul v-else class="rows">
        <li v-for="item in data" :key="item.id" class="split">
          <div>
            <RouterLink
              v-if="isConfig(kind)"
              class="name"
              :to="project + '/' + kind + '/' + item.id"
              >{{ item.name }}</RouterLink
            >
            <strong v-else>{{ item.name }}</strong>
            <p class="muted">{{ showMoment(item.archivedAt) }}</p>
          </div>
          <button
            v-if="holds(session, 'item.archive', projectId, item.ownerId)"
            class="button"
            type="button"
            :aria-label="'Restore ' + item.name"
            :disabled="busy"
            @click="restore(item.id, item.name)"
          >
            Restore
          </button>
        </li>
      </ul>
      <ActionNote :notice :failure />
      <template #actions="{ close }">
        <button type="button" class="button" @click="close">Close</button>
      </template>
    </ModalDialog>
  </Teleport>
</template>
