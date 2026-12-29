<script setup lang="ts">
import ItemActions from '../project-settings/ItemActions.vue';
import { seedMemorySchema, skillSchema } from '@goblet/api/profile';
import { computed, ref } from 'vue';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import ActionNote from '../ui/ActionNote.vue';
import FormField from '../ui/FormField.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import { versionSchema } from './library';
import { changeArchive, isConfig, refreshProject, type LibraryKind } from './library-actions';
import LibraryUsage from './LibraryUsage.vue';
import type { Resource } from './resources';

const props = defineProps<{
  projectId: string;
  kind: LibraryKind;
  id: string;
  versionId: string;
  number: number;
  name: string;
  ownerId?: string | undefined;
  archivedAt?: string | null;
  disabled?: boolean | undefined;
  hasResources?: boolean;
}>();
const emit = defineEmits<{ select: [resource: Resource]; archived: [] }>();
const archived = computed(() => !!props.archivedAt);
const session = useSession();
const kinds = {
  'model-configs': 'model_config',
  'harness-configs': 'harness_config',
  skills: 'skill',
  'seed-memories': 'seed_memory',
} as const;
function removed() {
  mode.value = undefined;
  if (!config.value) emit('archived');
}
const config = computed(() => isConfig(props.kind));
const edit = (id: string) =>
  holds(session.value, config.value ? 'config.edit' : 'profile.edit', id);
const others = computed(
  () =>
    session.value?.projects.filter(
      (p) =>
        p.id !== props.projectId &&
        edit(p.id) &&
        (!props.hasResources || holds(session.value, 'profile.edit', p.id)),
    ) ?? [],
);
const canArchive = computed(() =>
  holds(session.value, 'item.archive', props.projectId, props.ownerId),
);
const { busy, failure, notice, run } = useAction();
const mode = ref<'usage' | 'archive' | 'duplicate' | 'copy' | 'done'>();
const destination = ref('');
const copyName = ref('');
const link = ref('');
const resource = ref<Resource>();

function show() {
  mode.value = 'usage';
  failure.value = undefined;
  notice.value = undefined;
  link.value = '';
  resource.value = undefined;
}
function prepare(action: 'copy' | 'duplicate') {
  mode.value = action;
  destination.value = action === 'copy' ? '' : props.projectId;
  copyName.value = action === 'copy' ? props.name : 'Copy of ' + props.name;
}
function saveCopy() {
  return run(async () => {
    const projectId = destination.value;
    const result = await callApi(
      'POST',
      '/projects/' + props.projectId + '/' + props.kind + '/' + props.id + '/copy',
      {
        body: {
          projectId,
          versionId: props.versionId,
          ...(config.value ? { name: copyName.value } : {}),
        },
        answer: versionSchema.or(skillSchema).or(seedMemorySchema),
      },
    );
    await refreshProject(projectId);
    if ('configId' in result && holds(session.value, 'config.view', projectId))
      link.value =
        '/projects/' +
        projectId +
        '/' +
        props.kind +
        '/' +
        result.configId +
        '/' +
        result.versionId;
    else if ('id' in result && projectId === props.projectId) resource.value = result;
    mode.value = 'done';
    return (
      'Copied to ' +
      (session.value?.projects.find((p) => p.id === projectId)?.name ?? 'project') +
      '.'
    );
  });
}
function archive() {
  return run(async () => {
    await changeArchive(
      props.projectId,
      props.kind,
      props.id,
      archived.value ? 'restore' : 'archive',
    );
    if (!archived.value) emit('archived');
    await refreshProject(props.projectId);
    mode.value = undefined;
  });
}
</script>
<template>
  <button
    type="button"
    :class="config ? 'button' : 'link'"
    :aria-label="config ? undefined : 'Usage and actions for ' + name"
    @click="show"
  >
    Usage and actions
  </button>
  <Teleport to="body">
    <ModalDialog v-if="mode" :title="name + ' · v' + number" @close="mode = undefined">
      <template v-if="mode === 'usage'">
        <LibraryUsage :project-id :kind :version-id />
        <div class="toolbar">
          <button
            v-if="!archived && edit(projectId)"
            class="button"
            type="button"
            @click="prepare('duplicate')"
          >
            Duplicate
          </button>
          <button
            v-if="!archived && others.length"
            class="button"
            type="button"
            @click="prepare('copy')"
          >
            Copy to project
          </button>
          <button
            v-if="canArchive"
            class="button"
            type="button"
            :disabled="busy"
            @click="archived ? archive() : (mode = 'archive')"
          >
            {{ archived ? 'Restore' : 'Archive' }}
          </button>
          <ItemActions
            :id
            :project-id
            :name
            :owner-id
            :kind="kinds[kind]"
            hide-archive
            :archived-at
            :disabled
            :list="!config"
            :after-delete="'/projects/' + projectId + '/' + kind"
            @removed="removed"
            @changed="mode = undefined"
          />
        </div>
      </template>
      <template v-else-if="mode === 'archive'">
        <p>Archiving hides all versions from new selections. Existing evidence stays available.</p>
        <button type="button" class="button" :disabled="busy" @click="archive">
          Confirm archive
        </button>
      </template>
      <template v-else-if="mode === 'done'">
        <RouterLink v-if="link" class="name" :to="link" @click="mode = undefined"
          >Open copy</RouterLink
        >
        <button
          v-if="resource"
          type="button"
          class="button"
          @click="
            emit('select', resource);
            mode = undefined;
          "
        >
          Use this copy
        </button>
      </template>
      <form v-else class="stack" @submit.prevent="saveCopy">
        <p>The selected version starts a new history at version 1.</p>
        <p v-if="hasResources" class="muted">
          {{
            mode === 'copy'
              ? 'Pinned skills and seed memory are copied into the destination project.'
              : 'The duplicate uses the same pinned resource versions.'
          }}
        </p>
        <FormField v-if="mode === 'copy'" v-slot="{ field }" label="Destination project">
          <select v-bind="field" v-model="destination" :disabled="busy" required>
            <option value="">Choose a project</option>
            <option v-for="p in others" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>
        </FormField>
        <FormField v-if="config" v-slot="{ field }" label="Copy name">
          <input v-bind="field" v-model.trim="copyName" :disabled="busy" required />
        </FormField>
        <button class="button primary" :disabled="busy || !destination || !copyName">
          Create copy
        </button>
      </form>
      <ActionNote :failure :notice />
      <template #actions="{ close }">
        <button
          v-if="mode !== 'usage' && mode !== 'done'"
          type="button"
          class="link"
          :disabled="busy"
          @click="show"
        >
          Back
        </button>
        <button type="button" class="button" @click="close">Close</button>
      </template>
    </ModalDialog>
  </Teleport>
</template>
