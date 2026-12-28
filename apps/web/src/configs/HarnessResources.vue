<script setup lang="ts">
import type { HarnessSettings } from '@goblet/api/config';
import type { SeedMemoryAnswer, SkillAnswer } from '@goblet/api/profile';
import { computed, ref, watch } from 'vue';
import { holds, useSession } from '../access/session';
import VersionsDialog from '../profiles/VersionsDialog.vue';
import { skillParts } from '../profiles/version-drafts';
import AppNote from '../ui/AppNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import { configVersionName, counted } from '../ui/words';
import LibraryActions from './LibraryActions.vue';
import LibraryArchive from './LibraryArchive.vue';
import ResourceDialog from './ResourceDialog.vue';
import { useResources, type Resource } from './resources';

const props = defineProps<{
  projectId: string;
  manage: boolean;
  maxCharacters?: number | null | undefined;
}>();
const emit = defineEmits<{ invalid: [invalid: boolean] }>();
const settings = defineModel<HarnessSettings>({ required: true });
const session = useSession();
const editable = computed(
  () => props.manage && holds(session.value, 'profile.edit', props.projectId),
);
const { skills, seeds, failure, retry, ready, resourceName } = useResources(props.projectId);
const selected = ref('');
const choice = computed(() => skills.value?.find((s) => s.versionId === selected.value));
const attached = computed(() =>
  settings.value.skillVersionIds.map((id) => ({
    id,
    skill: skills.value?.find((s) => s.versionId === id),
  })),
);
const seedId = computed({
  get: () => settings.value.seedMemoryVersionId,
  set: (seedMemoryVersionId) => (settings.value = { ...settings.value, seedMemoryVersionId }),
});
const seed = computed(() => seeds.value?.find((v) => v.versionId === seedId.value));
const usesSeed = computed(() => ['shared', 'on_from_seed'].includes(settings.value.memoryMode));
const characters = computed(() => Array.from(seed.value?.text ?? '').length);
const seedError = computed(() => {
  if (seedId.value && !seed.value && ready.value)
    return 'This version is unavailable. Choose another seed or clear it.';
  if (!seedId.value && settings.value.memoryMode === 'on_from_seed')
    return 'Choose a seed memory version for this mode.';
  if (usesSeed.value && props.maxCharacters && characters.value > props.maxCharacters)
    return (
      'This build allows at most ' +
      counted(props.maxCharacters, 'character') +
      '. Choose a shorter seed.'
    );
  return undefined;
});
watch(
  () => !!seedError.value || attached.value.some((s) => !s.skill),
  (value) => {
    emit('invalid', value);
  },
  { immediate: true },
);
const edit = ref<{ kind: 'skill' | 'seed memory'; source?: Resource }>();
const inspect = ref<Resource>();
function owner(versions: Resource[], id: string) {
  return versions.find((v) => v.id === id && v.number === 1)?.savedById ?? undefined;
}
function remove(id: string) {
  settings.value = {
    ...settings.value,
    skillVersionIds: settings.value.skillVersionIds.filter((v) => v !== id),
  };
}
function select(version: Resource) {
  if ('files' in version) {
    const ids = [...settings.value.skillVersionIds];
    const index = attached.value.findIndex(({ skill }) => skill?.name === version.name);
    if (index === -1) ids.push(version.versionId);
    else ids[index] = version.versionId;
    settings.value = { ...settings.value, skillVersionIds: ids };
    selected.value = '';
  } else seedId.value = version.versionId;
  edit.value = undefined;
  inspect.value = undefined;
}
</script>
<template>
  <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!skills || !seeds" />
  <template v-else>
    <FormField label="Skill version">
      <template #default="{ field }">
        <select v-bind="field" v-model="selected">
          <option value="">Choose a skill</option>
          <option
            v-for="s in skills"
            :key="s.versionId"
            :value="s.versionId"
            :disabled="settings.skillVersionIds.includes(s.versionId)"
          >
            {{ configVersionName(s) }}
          </option>
        </select>
      </template>
      <template #action>
        <button type="button" class="button" :disabled="!choice" @click="choice && select(choice)">
          Add skill
        </button>
        <button v-if="editable" type="button" class="link" @click="edit = { kind: 'skill' }">
          New skill
        </button>
      </template>
    </FormField>
    <AppNote v-if="settings.skills === 'off' && attached.length" tone="warn"
      >Skills are off. These selections will have no effect.</AppNote
    >
    <ul v-if="attached.length" class="rows">
      <li v-for="{ id, skill } in attached" :key="id" class="split">
        <template v-if="skill">
          <button
            type="button"
            class="link"
            :aria-label="'Versions of ' + skill.name"
            @click="inspect = skill"
          >
            {{ resourceName(id) }}
          </button>
          <button
            v-if="editable"
            type="button"
            class="link"
            :aria-label="'New version of ' + skill.name"
            @click="edit = { kind: 'skill', source: skill }"
          >
            New version
          </button>
          <LibraryActions
            v-if="editable"
            :id="skill.id"
            :project-id
            kind="skills"
            :name="skill.name"
            :version-id="skill.versionId"
            :number="skill.number"
            :owner-id="owner(skills, skill.id)"
            @select="select"
            @archived="remove(id)"
          />
        </template>
        <span v-else>Unavailable skill version</span>
        <button
          type="button"
          class="link"
          :aria-label="'Remove ' + (skill?.name ?? 'unavailable skill')"
          @click="remove(id)"
        >
          Remove
        </button>
      </li>
    </ul>
    <FormField
      label="Seed memory"
      :error="seedError"
      :hint="
        seed && !usesSeed
          ? 'This seed is only used with shared memory or memory from seed.'
          : undefined
      "
    >
      <template #default="{ field }">
        <select v-bind="field" v-model="seedId">
          <option :value="null">None</option>
          <option v-if="seedId && !seed" :value="seedId" disabled>Unavailable seed memory</option>
          <option v-for="s in seeds" :key="s.versionId" :value="s.versionId">
            {{ configVersionName(s) }}
          </option>
        </select>
      </template>
      <template v-if="editable" #action>
        <button type="button" class="link" @click="edit = { kind: 'seed memory' }">
          New seed memory
        </button>
      </template>
    </FormField>
    <div v-if="seed" class="toolbar">
      <button type="button" class="link" @click="inspect = seed">View seed versions</button>
      <span class="muted">{{ counted(characters, 'character') }}</span>
      <button
        v-if="editable"
        type="button"
        class="link"
        @click="edit = { kind: 'seed memory', source: seed }"
      >
        New seed memory version
      </button>
      <LibraryActions
        v-if="editable"
        :id="seed.id"
        :key="seed.versionId"
        :project-id
        kind="seed-memories"
        :name="seed.name"
        :version-id="seed.versionId"
        :number="seed.number"
        :owner-id="owner(seeds, seed.id)"
        @select="select"
        @archived="seedId = null"
      />
    </div>
    <div v-if="editable" class="toolbar">
      <LibraryArchive :project-id kind="skills" />
      <LibraryArchive :project-id kind="seed-memories" />
    </div>
    <ResourceDialog
      v-if="editable && edit"
      :project-id
      :kind="edit.kind"
      :source="edit.source"
      @close="edit = undefined"
      @saved="select"
    />
    <VersionsDialog
      v-if="inspect && 'files' in inspect"
      :title="inspect.name + ' versions'"
      :versions="skills.filter((s) => s.id === inspect?.id)"
      :current="inspect.versionId"
      :parts="(s: SkillAnswer) => skillParts(s)"
      editable
      @choose="select"
      @close="inspect = undefined"
    />
    <VersionsDialog
      v-else-if="inspect"
      :title="inspect.name + ' versions'"
      :versions="seeds.filter((s) => s.id === inspect?.id)"
      :current="inspect.versionId"
      :parts="(s: SeedMemoryAnswer) => [{ name: 'Seed memory', text: s.text }]"
      editable
      @choose="select"
      @close="inspect = undefined"
    />
  </template>
</template>
