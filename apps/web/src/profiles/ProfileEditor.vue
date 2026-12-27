<script setup lang="ts">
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
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import StateBadge from '../ui/StateBadge.vue';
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
const { data: adapters, failure: noAdapters } = useAnswer(() => '/adapters', adapterListSchema);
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
function folder(event: Event) {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || !input.files?.length) return;
  const selected = Array.from(input.files);
  input.value = '';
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
    <template v-if="!creating">
      <CopyToProject :project-id="projectId" kind="profiles" :id="source.id" />
      <RouterLink
        v-if="holds(session, 'config.edit', projectId)"
        class="button"
        :to="{ path: root + '/configs/new', query: { profile: source.versionId } }"
        >Use in config</RouterLink
      >
    </template>
  </div>
  <ErrorNote v-if="noDetail || noAdapters">{{ noDetail || noAdapters }}</ErrorNote>
  <form class="columns" @submit.prevent="save">
    <div class="column">
      <section class="card field">
        <label for="instructions">System instructions</label
        ><textarea id="instructions" v-model="instructions" rows="4" :readonly="!editable" />
      </section>
      <section class="card field">
        <label for="seed">Seed memory</label
        ><textarea id="seed" v-model="seed" rows="4" :readonly="!editable" />
        <p class="muted">{{ characters }} characters · Used only with memory on from seed.</p>
        <template v-for="b in support" :key="b.harnessBuildId"
          ><StateBadge
            v-if="b.seedMemory && b.maxCharacters !== null && characters > b.maxCharacters"
            tone="warn"
            >Over the {{ b.maxCharacters }} character limit for {{ b.name }}
            {{ b.version }}</StateBadge
          ></template
        >
      </section>
      <section class="card stack">
        <h2>Skills</h2>
        <DataTable
          ><thead>
            <tr>
              <th>Skill</th>
              <th>Version</th>
              <th>Status</th>
              <th v-if="editable">Action</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="s in skills" :key="s.versionId">
              <th scope="row">{{ s.name }}</th>
              <td>{{ s.number }}</td>
              <td>Ready</td>
              <td v-if="editable">
                <button
                  type="button"
                  class="button"
                  @click="skills = skills.filter((item) => item.id !== s.id)"
                >
                  Remove
                </button>
              </td>
            </tr>
          </tbody></DataTable
        >
        <template v-if="editable">
          <div class="page-actions">
            <select v-model="replacing" aria-label="Skill to update">
              <option value="">New skill</option>
              <option v-for="s in available" :key="s.id" :value="s.id">
                {{ s.name }} · v{{ s.number }}
              </option>
            </select>
            <button
              v-if="replacing"
              type="button"
              class="button"
              @click="available?.filter((s) => s.id === replacing).forEach(attach)"
            >
              Attach existing
            </button>
          </div>
          <label
            >Upload skill folder
            <input
              type="file"
              webkitdirectory
              multiple
              :disabled="upload.busy.value || !reason"
              @change="folder"
          /></label>
          <span class="muted"
            >Enter a change note before uploading. Uploading saves a skill version.</span
          >
          <ErrorNote v-if="upload.failure.value">{{ upload.failure.value }}</ErrorNote></template
        >
      </section>
    </div>
    <div class="column">
      <section v-if="editable" class="card stack">
        <template v-if="creating"
          ><label class="field">Profile name<input v-model.trim="name" required /></label>
          <label
            >Profile template
            <select v-model="template" :disabled="busy" @change="start">
              <option value="">Blank</option>
              <option v-for="t in starterNames" :key="t">{{ t }}</option>
            </select></label
          ></template
        >
        <label class="field"
          >Change note<input v-model.trim="reason" required maxlength="500"
        /></label>
        <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
        <button class="button primary" :disabled="busy || upload.busy.value || !reason || !name">
          Save profile version
        </button>
      </section>
      <section class="card stack">
        <h2>Harness support</h2>
        <DataTable
          ><thead>
            <tr>
              <th>Component</th>
              <th v-for="b in support" :key="b.harnessBuildId">{{ b.name }} {{ b.version }}</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(label, key) in {
                seedMemory: 'Seed memory',
                skills: 'Skills',
                instructions: 'Instructions',
              }"
              :key="key"
            >
              <th scope="row">{{ label }}</th>
              <td v-for="b in support" :key="b.harnessBuildId">
                {{ b[key] ? 'Supported' : 'Not supported' }}
              </td>
            </tr>
          </tbody></DataTable
        >
      </section>
      <section v-if="!creating" class="card stack">
        <h2>Version history</h2>
        <div v-for="v in detail?.versions" :key="v.versionId">
          Version {{ v.number }} · {{ v.note }}
        </div>
      </section>
    </div>
  </form>
</template>
