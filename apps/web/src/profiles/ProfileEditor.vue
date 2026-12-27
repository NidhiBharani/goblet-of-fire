<script setup lang="ts">
import ItemActions from '../project-settings/ItemActions.vue';
import { adapterListSchema } from '@goblet/api/adapters';
import {
  profileDetailSchema,
  profileSchema,
  seedMemorySchema,
  skillSchema,
  skillListSchema,
  starterNames,
  type ProfileAnswer,
  type SkillAnswer,
} from '@goblet/api/profile';
import { computed, ref } from 'vue';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import CopyToProject from '../project-settings/CopyToProject.vue';
import { showDayOf } from '../experiments/show-moment';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FileButton from '../ui/FileButton.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import StateBadge from '../ui/StateBadge.vue';
import StateLine from '../ui/StateLine.vue';
import { counted, harnessBuild } from '../ui/words';
const props = defineProps<{
  projectId: string;
  source: ProfileAnswer;
  profiles: ProfileAnswer[];
  creating: boolean;
}>();
const emit = defineEmits<{ saved: [id: string] }>();
const root = '/projects/' + props.projectId;
const session = useSession();
const editable = computed(() => holds(session.value, 'profile.edit', props.projectId));
const { data: detail, failure: noDetail } = useAnswer(
  () => root + '/profiles/' + props.source.id,
  profileDetailSchema,
);
const {
  data: adapters,
  failure: noAdapters,
  refused: mayNotSeeAdapters,
} = useAnswer(() => '/adapters', adapterListSchema);
const { data: available, readAgain } = useAnswer(() => root + '/skills', skillListSchema);
const installed = computed(
  () =>
    new Set(adapters.value?.flatMap((a) => a.builds.filter((b) => b.installed).map((b) => b.id))),
);
const support = computed(() =>
  detail.value?.harnessSupport.filter((b) => installed.value.has(b.harnessBuildId)),
);
const name = ref(props.creating ? '' : props.source.name);
const reason = ref('');
const instructions = ref('');
const seed = ref('');
const skills = ref<SkillAnswer[]>([]);
const origin = ref<ProfileAnswer>();
const characters = computed(() => Array.from(seed.value).length);
const parts = ['seedMemory', 'skills', 'instructions'] as const;
const history = computed(() =>
  (detail.value?.versions ?? []).toSorted((one, other) => other.number - one.number),
);
/** Each harness build that would cut this seed memory short. */
const overLimits = computed(() =>
  (support.value ?? []).flatMap((build) => {
    const { seedMemory, maxCharacters } = build;
    if (!seedMemory || maxCharacters === null || characters.value <= maxCharacters) return [];
    const most = maxCharacters.toLocaleString('en');
    return [`Over the ${most} character limit for ${harnessBuild(build)}.`];
  }),
);
const template = ref('');
const replacing = ref('');
const { busy, run, failure } = useAction();
const upload = useAction();
function load(p?: ProfileAnswer) {
  origin.value = p;
  instructions.value = p?.instructions ?? '';
  seed.value = p?.seedMemory?.text ?? '';
  skills.value = [...(p?.skills ?? [])];
}
if (!props.creating) load(props.source);
function start() {
  const p = props.profiles.find((p) => p.name === template.value);
  if (!p) {
    load();
    return;
  }
  return run(async () => {
    load(
      (
        await callApi('GET', root + '/profiles/' + p.id, { answer: profileDetailSchema })
      ).versions.at(-1),
    );
  });
}
function attach(skill: SkillAnswer) {
  skills.value = [...skills.value.filter((s) => s.name !== skill.name), skill];
}
function folder(selected: File[]) {
  return upload.run(async () => {
    const files = await Promise.all(
      selected.map(async (file) => ({
        path: file.webkitRelativePath.split('/').slice(1).join('/') || file.name,
        content: await file.text(),
      })),
    );
    const path = root + '/skills' + (replacing.value ? '/' + replacing.value + '/versions' : '');
    const skill = await callApi('POST', path, {
      body: { files, reason: reason.value },
      answer: skillSchema,
    });
    attach(skill);
    replacing.value = '';
    await readAgain();
  });
}
function save() {
  return run(async () => {
    const previous = origin.value?.seedMemory;
    let seedMemoryVersionId = previous?.versionId ?? null;
    if (!seed.value.trim()) seedMemoryVersionId = null;
    else if (seed.value !== previous?.text) {
      const id = props.creating ? undefined : previous?.id;
      const memory = await callApi(
        'POST',
        root + '/seed-memories' + (id ? '/' + id + '/versions' : ''),
        {
          body: { ...(!id ? { name: name.value } : {}), text: seed.value, reason: reason.value },
          answer: seedMemorySchema,
        },
      );
      seedMemoryVersionId = memory.versionId;
    }
    const profile = await callApi(
      'POST',
      root + '/profiles' + (props.creating ? '' : '/' + props.source.id + '/versions'),
      {
        body: {
          ...(props.creating ? { name: name.value } : {}),
          instructions: instructions.value,
          seedMemoryVersionId,
          skillVersionIds: skills.value.map((s) => s.versionId),
          reason: reason.value,
        },
        answer: profileSchema,
      },
    );
    emit('saved', profile.id);
  });
}
</script>
<template>
  <div class="page-head">
    <h2>{{ creating ? 'New profile' : source.name + ' · Version ' + source.number }}</h2>
    <div v-if="!creating" class="page-actions">
      <ItemActions
        :project-id
        kind="profile"
        :id="source.id"
        :name="source.name"
        :owner-id="source.ownerId"
        list
      />
      <CopyToProject :id="source.id" :project-id="projectId" kind="profiles" />
      <RouterLink
        v-if="holds(session, 'config.edit', projectId)"
        class="button"
        :to="{ path: root + '/configs/new', query: { profile: source.versionId } }"
        >Use in config</RouterLink
      >
    </div>
  </div>
  <ErrorNote v-if="noDetail">{{ noDetail }}</ErrorNote>
  <form class="columns" @submit.prevent="save">
    <div class="column">
      <AppCard title="Instructions">
        <FormField v-slot="{ field }" label="System instructions">
          <textarea v-bind="field" v-model="instructions" rows="4" :readonly="!editable" />
        </FormField>
      </AppCard>
      <AppCard title="Seed memory">
        <FormField
          v-slot="{ field }"
          label="Preloaded memory"
          :hint="counted(characters, 'character')"
        >
          <textarea v-bind="field" v-model="seed" rows="4" :readonly="!editable" />
        </FormField>
        <AppNote v-for="text in overLimits" :key="text" tone="warn">{{ text }}</AppNote>
        <AppNote>Used only when a config sets memory to “On, from seed”.</AppNote>
      </AppCard>
      <AppCard title="Skills">
        <p v-if="!skills.length" class="muted">No skills in this profile.</p>
        <DataTable v-else
          ><thead>
            <tr>
              <th scope="col">Skill</th>
              <th scope="col" class="number">Version</th>
              <th scope="col">Status</th>
              <th v-if="editable" scope="col"><span class="hidden-text">Action</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="s in skills" :key="s.versionId">
              <th scope="row">{{ s.name }}</th>
              <td class="number">{{ s.number }}</td>
              <td><StateBadge tone="good">Ready</StateBadge></td>
              <td v-if="editable" class="number">
                <button
                  type="button"
                  class="link"
                  :aria-label="'Remove ' + s.name"
                  @click="skills = skills.filter((item) => item.id !== s.id)"
                >
                  Remove
                </button>
              </td>
            </tr>
          </tbody></DataTable
        >
        <template v-if="editable">
          <div class="toolbar">
            <div class="field">
              <label for="skill">Skill</label>
              <select id="skill" v-model="replacing">
                <option value="">New skill</option>
                <option v-for="s in available" :key="s.id" :value="s.id">
                  {{ s.name }} v{{ s.number }}
                </option>
              </select>
            </div>
            <button
              v-if="replacing"
              type="button"
              class="button"
              @click="available?.filter((s) => s.id === replacing).forEach(attach)"
            >
              Attach existing
            </button>
            <FileButton
              label="Upload skill folder"
              webkitdirectory
              multiple
              :disabled="upload.busy.value || !reason"
              @choose="folder"
            />
          </div>
          <p class="muted">
            {{
              reason
                ? 'Uploading saves a skill version at once, with the change note as its reason.'
                : 'An upload saves a skill version, so it needs the change note first.'
            }}
          </p>
          <ErrorNote v-if="upload.failure.value">{{ upload.failure.value }}</ErrorNote></template
        >
      </AppCard>
    </div>
    <div class="column">
      <AppCard v-if="editable" :title="creating ? 'Profile' : 'New version'">
        <template v-if="creating">
          <FormField v-slot="{ field }" label="Profile name"
            ><input v-bind="field" v-model.trim="name" required
          /></FormField>
          <FormField v-slot="{ field }" label="Profile template">
            <select v-bind="field" v-model="template" :disabled="busy" @change="start">
              <option value="">Blank</option>
              <option v-for="t in starterNames" :key="t">{{ t }}</option>
            </select>
          </FormField>
        </template>
        <FormField v-slot="{ field }" label="Change note"
          ><input v-bind="field" v-model.trim="reason" required maxlength="500"
        /></FormField>
        <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
        <button class="button primary" :disabled="busy || upload.busy.value || !reason || !name">
          Save profile version
        </button>
      </AppCard>
      <AppCard v-if="!mayNotSeeAdapters" title="Harness support">
        <ErrorNote v-if="noAdapters">{{ noAdapters }}</ErrorNote>
        <LoadingState v-else-if="!support && !noDetail" />
        <DataTable v-else-if="support?.length"
          ><thead>
            <tr>
              <th scope="col">Harness</th>
              <th scope="col">Seed memory</th>
              <th scope="col">Skills</th>
              <th scope="col">Instructions</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="b in support" :key="b.harnessBuildId">
              <th scope="row">{{ harnessBuild(b) }}</th>
              <td v-for="part in parts" :key="part">
                <StateLine :tone="b[part] ? 'good' : 'locked'">{{
                  b[part] ? 'Yes' : 'No'
                }}</StateLine>
              </td>
            </tr>
          </tbody></DataTable
        >
        <p v-else-if="support" class="muted">No harness is installed.</p>
      </AppCard>
      <AppCard v-if="!creating" title="Version history">
        <dl class="values">
          <template v-for="v in history" :key="v.versionId">
            <dt>Version {{ v.number }}</dt>
            <dd>
              {{ v.note }}
              <p class="muted">{{ v.author ?? 'Platform' }}, {{ showDayOf(v.createdAt) }}</p>
              <p class="muted">
                Used by {{ v.configCount ? counted(v.configCount, 'config') : 'no config' }}
              </p>
            </dd>
          </template>
        </dl>
      </AppCard>
    </div>
  </form>
</template>
<style scoped>
.values {
  --label-width: 80px;
}
</style>
