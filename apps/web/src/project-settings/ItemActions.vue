<script setup lang="ts">
import { canDisable, renamePermissions, itemAnswer, type ItemAnswer } from '@goblet/api/platform';
import { computed, ref } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { z } from 'zod';
import { holds, useSession } from '../access/session';
import { callApi, Refusal } from '../api/call-api';
import { changeArchive, refreshProject } from '../configs/library-actions';
import FormField from '../ui/FormField.vue';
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
  ownerId?: string | null | undefined;
  disabled?: boolean | undefined;
  afterDelete?: string;
  archivedAt?: string | null | undefined;
  /** In a list the page stays open after the item is deleted. */
  list?: boolean;
  running?: boolean;
}>();
const emit = defineEmits<{ removed: []; changed: [] }>();
const router = useRouter();
const session = useSession();
const canArchive = computed(
  () =>
    !props.running &&
    holds(session.value, 'item.archive', props.projectId, props.ownerId ?? undefined),
);
const canRename = computed(() => {
  const permission = renamePermissions[props.kind];
  return (
    !props.archivedAt &&
    permission &&
    holds(session.value, permission, props.projectId, props.ownerId ?? undefined) &&
    (props.kind !== 'saved_setup' ||
      session.value?.account.id === props.ownerId ||
      holds(session.value, 'item.delete'))
  );
});
const canToggle = computed(() => canArchive.value && !props.archivedAt && canDisable(props.kind));
const ownSetup = computed(
  () =>
    props.kind === 'saved_setup' &&
    props.ownerId === session.value?.account.id &&
    holds(session.value, 'experiment.run', props.projectId) &&
    holds(session.value, 'experiment.view', props.projectId) &&
    holds(session.value, 'config.view', props.projectId),
);
const canDelete = computed(
  () =>
    !props.running &&
    (holds(session.value, 'item.delete', props.projectId) || (ownSetup.value && !props.archivedAt)),
);
const { busy, failure, run } = useAction();
type Dialog = 'archive' | 'delete' | 'disable' | 'rename';
const dialog = ref<Dialog>();
const newName = ref('');
const dependents = ref<Refusal['dependents']>();
const root = computed(() => '/projects/' + props.projectId);
const path = computed(() => `${root.value}/items/${props.kind}/${props.id}`);

function ask(mode?: Dialog) {
  dialog.value = mode;
  newName.value = props.name;
  failure.value = undefined;
  dependents.value = undefined;
}
function update(action: 'name' | 'availability') {
  return run(async () => {
    const body = action === 'name' ? { name: newName.value } : { disabled: !props.disabled };
    await callApi('PUT', path.value + '/' + action, { body, answer: itemAnswer });
    dialog.value = undefined;
    await refreshProject(props.projectId);
    emit('changed');
  });
}
function archive() {
  return run(async () => {
    const action = props.archivedAt ? 'restore' : 'archive';
    await changeArchive(props.projectId, props.kind, props.id, action);
    dialog.value = undefined;
    emit('removed');
    await refreshProject(props.projectId);
  });
}
function remove() {
  return run(async () => {
    try {
      const target =
        ownSetup.value && !holds(session.value, 'item.delete')
          ? root.value + '/saved-setups/' + props.id
          : path.value;
      await callApi('DELETE', target, { answer: z.undefined() });
    } catch (error) {
      if (error instanceof Refusal) dependents.value = error.dependents;
      throw error;
    }
    dialog.value = undefined;
    if (!props.list) await router.push(props.afterDelete ?? `${root.value}/${props.kind}s`);
    emit('removed');
    await refreshProject(props.projectId);
  });
}
</script>

<template>
  <div v-if="canRename || canToggle || canArchive || canDelete" class="page-actions">
    <button v-if="canRename" type="button" class="link" :disabled="busy" @click="ask('rename')">
      Rename
    </button>
    <button
      v-if="canToggle"
      type="button"
      class="link"
      :disabled="busy"
      @click="disabled ? update('availability') : ask('disable')"
    >
      {{ disabled ? 'Enable' : 'Disable' }}
    </button>
    <button
      v-if="canArchive"
      type="button"
      class="link"
      :disabled="busy"
      @click="archivedAt ? archive() : ask('archive')"
    >
      {{ archivedAt ? 'Restore' : 'Archive' }}
    </button>
    <button
      v-if="canDelete"
      type="button"
      class="link destructive"
      :disabled="busy"
      @click="ask('delete')"
    >
      Delete
    </button>
    <ErrorNote v-if="failure && !dialog">{{ failure }}</ErrorNote>
    <ModalDialog v-if="dialog === 'rename'" :title="'Rename ' + plainWords(kind)" @close="ask()">
      <form class="stack" @submit.prevent="update('name')">
        <FormField v-slot="{ field }" label="Name">
          <input v-bind="field" v-model.trim="newName" maxlength="120" required autofocus />
        </FormField>
        <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
        <div class="page-actions">
          <button type="button" class="button" :disabled="busy" @click="ask()">Cancel</button>
          <button class="button primary" :disabled="busy || !newName || newName === name">
            Save name
          </button>
        </div>
      </form>
    </ModalDialog>
    <ModalDialog v-if="dialog === 'disable'" :title="'Disable ' + plainWords(kind)" @close="ask()">
      <p>
        <b>{{ name }}</b> will be unavailable for new work until enabled. Existing results stay
        available.
      </p>
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      <template #actions="{ close }">
        <button type="button" class="button" :disabled="busy" @click="close">Cancel</button>
        <button
          type="button"
          class="button primary"
          :disabled="busy"
          @click="update('availability')"
        >
          Confirm disable
        </button>
      </template>
    </ModalDialog>
    <ModalDialog v-if="dialog === 'archive'" :title="'Archive ' + plainWords(kind)" @close="ask()">
      <p>
        <b>{{ name }}</b> will be hidden from lists and new work until restored. Existing results
        stay available.
      </p>
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      <template #actions="{ close }">
        <button type="button" class="button" :disabled="busy" @click="close">
          {{ failure ? 'Close' : 'Cancel' }}
        </button>
        <button type="button" class="button primary" :disabled="busy" @click="archive">
          Confirm archive
        </button>
      </template>
    </ModalDialog>
    <ModalDialog v-if="dialog === 'delete'" :title="'Delete ' + plainWords(kind)" @close="ask()">
      <template v-if="dependents?.length">
        <ErrorNote>{{ failure }}</ErrorNote>
        <ul class="rows dependents" tabindex="0" aria-label="Depends on this item">
          <li v-for="row in dependents" :key="row.kind + row.id + row.name">
            <span class="muted">{{ inWords(row.kind) }}</span>
            <RouterLink v-if="row.openAt" class="link" :to="row.openAt" @click="ask()">{{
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
          <template v-else-if="kind === 'deployment'"
            >This removes its deployment history.</template
          >
          <template
            v-else-if="
              ['model_config', 'harness_config', 'skill', 'seed_memory', 'task'].includes(kind)
            "
            >This removes all versions.</template
          >
          This cannot be undone.
        </p>
        <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      </template>
      <template #actions="{ close }">
        <button
          v-if="!dependents?.length"
          type="button"
          class="button destructive"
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
