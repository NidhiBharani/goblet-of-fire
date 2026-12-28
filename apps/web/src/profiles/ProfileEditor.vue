<script setup lang="ts">
import ItemActions from '../project-settings/ItemActions.vue';
import { adapterListSchema } from '@goblet/api/adapters';
import {
  profileDetailSchema,
  profileSchema,
  seedMemoryDetailSchema,
  seedMemoryListSchema,
  seedMemorySchema,
  skillDetailSchema,
  skillSchema,
  skillListSchema,
  starterNames,
  type ProfileAnswer,
  type SeedMemoryAnswer,
  type SkillAnswer,
} from '@goblet/api/profile';
import { computed, onMounted, ref, useTemplateRef, watch } from 'vue';
import { z } from 'zod';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import CopyToProject from '../project-settings/CopyToProject.vue';
import { showDayOf } from '../experiments/show-moment';
import ActionNote from '../ui/ActionNote.vue';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FileButton from '../ui/FileButton.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import StateBadge from '../ui/StateBadge.vue';
import StateLine from '../ui/StateLine.vue';
import { counted, harnessBuild, harnessName } from '../ui/words';
import PartDifferences from './PartDifferences.vue';
import {
  openDraft,
  profileParts,
  SavedFirst,
  saveVersion,
  skillParts,
  type Part,
} from './version-drafts';
import VersionsDialog from './VersionsDialog.vue';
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
const {
  data: detail,
  failure: noDetail,
  retry,
} = useAnswer(() => root + '/profiles/' + props.source.id, profileDetailSchema);
const maySeeAdapters = computed(() => holds(session.value, 'adapter.view'));
const {
  data: adapters,
  failure: noAdapters,
  retry: retryAdapters,
} = useAnswer(() => (maySeeAdapters.value ? '/adapters' : undefined), adapterListSchema);
const { data: available, readAgain } = useAnswer(() => root + '/skills', skillListSchema);
const installed = computed(
  () =>
    new Set(adapters.value?.flatMap((a) => a.builds.filter((b) => b.installed).map((b) => b.id))),
);
const harness = ref(props.creating ? '' : props.source.harnessName);
const harnesses = computed(() => [
  ...new Set(
    detail.value?.harnessSupport
      .filter((b) => installed.value.has(b.harnessBuildId))
      .map((b) => b.name),
  ),
]);
const support = computed(() =>
  detail.value?.harnessSupport.filter(
    (b) => b.name === harness.value && installed.value.has(b.harnessBuildId),
  ),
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
const { busy, run, failure, notice } = useAction();
const upload = useAction();
/** The newest profile version the person has seen. Another one is shown before a save. */
let seen = props.source.versionId;
/** The seed memory version taken back, in place of the one the profile holds. */
const memoryFrom = ref<SeedMemoryAnswer>();
let seenMemory: string | undefined;
function load(p?: ProfileAnswer) {
  origin.value = p;
  instructions.value = p?.instructions ?? '';
  seed.value = p?.seedMemory?.text ?? '';
  skills.value = [...(p?.skills ?? [])];
  memoryFrom.value = undefined;
  seenMemory = undefined;
}
if (!props.creating) load(props.source);
const skillIds = (list: SkillAnswer[]) => list.map((s) => s.versionId);
const untouched = computed(
  () =>
    origin.value !== undefined &&
    !memoryFrom.value &&
    instructions.value === origin.value.instructions &&
    seed.value === (origin.value.seedMemory?.text ?? '') &&
    skillIds(skills.value).join() === skillIds(origin.value.skills).join(),
);
// A version that someone saves meanwhile replaces what was only read, never what was typed.
watch(
  () => props.source,
  (source) => {
    if (props.creating || !untouched.value || origin.value?.versionId !== seen) return;
    seen = source.versionId;
    load(source);
  },
);

const {
  data: drafts,
  failure: noDrafts,
  retry: retryDrafts,
} = useAnswer(
  () => root + '/drafts',
  z.array(
    z.object({
      id: z.string(),
      itemId: z.string(),
      kind: z.string(),
      basedOnVersionId: z.string().nullable(),
      content: z.record(z.string(), z.unknown()),
    }),
  ),
);
const draft = computed(() =>
  props.creating
    ? undefined
    : drafts.value?.find((d) => d.kind === 'profile' && d.itemId === props.source.id),
);
/** The person has resumed or put aside the draft there was. */
const settled = ref(false);
const pending = computed(() => editable.value && !!draft.value && !settled.value);
const draftContent = z.object({
  instructions: z.string(),
  seedMemoryVersionId: z.string().nullable(),
  skillVersionIds: z.string().array(),
  /** Only while the draft is private: a version names its seed memory. */
  seedMemoryText: z.string().optional(),
});
function resume() {
  return run(async () => {
    const saved = draft.value;
    const base = detail.value?.versions.find((v) => v.versionId === saved?.basedOnVersionId);
    if (!saved || !base) return;
    const content = draftContent.parse(saved.content);
    const [allSkills, memories] = await Promise.all([
      everyVersion('/skills', skillListSchema, skillDetailSchema),
      everyVersion('/seed-memories', seedMemoryListSchema, seedMemoryDetailSchema),
    ]);
    const memory = memories.find((m) => m.versionId === content.seedMemoryVersionId) ?? null;
    load({ ...base, seedMemory: memory, seedMemoryVersionId: memory?.versionId ?? null });
    seen = base.versionId;
    instructions.value = content.instructions;
    seed.value = content.seedMemoryText ?? memory?.text ?? '';
    skills.value = content.skillVersionIds.flatMap(
      (id) => allSkills.find((s) => s.versionId === id) ?? [],
    );
    settled.value = true;
  });
}
/** A draft can hold a skill or a seed memory at a version that is no longer the newest. */
async function everyVersion<Item extends { id: string }>(
  path: string,
  list: z.ZodType<Item[]>,
  one: z.ZodType<{ versions: Item[] }>,
): Promise<Item[]> {
  const items = await callApi('GET', root + path, { answer: list });
  const details = await Promise.all(
    items.map(({ id }) => callApi('GET', root + path + '/' + id, { answer: one })),
  );
  return details.flatMap(({ versions }) => versions);
}

/** What someone else saved first, beside what the person is about to save. */
interface Conflict {
  name: string;
  number: number;
  newer: Part[];
  mine: Part[];
  /** The skill files that wait for the person's word. The rest is saved with the form. */
  skill?: { from: SkillAnswer; files: SkillAnswer['files'] };
}
const conflict = ref<Conflict>();
/** Shows the version that someone saved first. It counts as seen from then on. */
async function showConflict(show: () => Promise<void>, save: () => Promise<unknown>) {
  try {
    await save();
  } catch (error) {
    if (!(error instanceof SavedFirst)) throw error;
    await show();
  }
}
const heading = useTemplateRef<HTMLElement>('heading');
// The empty form stands under the list, out of view of the button that opens it.
onMounted(() => {
  if (!props.creating) return;
  heading.value?.scrollIntoView();
  heading.value?.focus({ preventScroll: true });
});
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
    const from = available.value?.find((s) => s.id === replacing.value);
    if (from) return saveSkill(from, files);
    attach(
      await callApi('POST', root + '/skills', {
        body: { files, reason: reason.value },
        answer: skillSchema,
      }),
    );
    await readAgain();
  });
}
/** Saves the next version of a skill, unless someone saved one that the person has not seen. */
async function saveSkill(from: SkillAnswer, files: SkillAnswer['files'], seenId = from.versionId) {
  conflict.value = undefined;
  await showConflict(
    async () => {
      const { versions } = await callApi('GET', root + '/skills/' + from.id, {
        answer: skillDetailSchema,
      });
      const [newer] = versions;
      if (!newer) return;
      seenSkill = newer.versionId;
      conflict.value = {
        name: from.name,
        number: newer.number,
        newer: skillParts(newer),
        mine: skillParts({ files }),
        skill: { from, files },
      };
    },
    async () => {
      const base = { versionId: from.versionId, seen: seenId };
      attach(await saveVersion(root, 'skill', base, { files }, reason.value, skillSchema));
      replacing.value = '';
      await readAgain();
    },
  );
}
let seenSkill = '';
function confirmSkill() {
  const waiting = conflict.value?.skill;
  if (waiting) return upload.run(() => saveSkill(waiting.from, waiting.files, seenSkill));
}

/** The versions open in the dialog. */
type Opened =
  | { kind: 'profile' }
  | { kind: 'skill'; name: string; versions: SkillAnswer[] }
  | { kind: 'seed'; versions: SeedMemoryAnswer[] };
const opened = ref<Opened>();
function openSkill({ id, name }: SkillAnswer) {
  return upload.run(async () => {
    const answer = skillDetailSchema;
    const { versions } = await callApi('GET', root + '/skills/' + id, { answer });
    opened.value = { kind: 'skill', name, versions };
  });
}
function openSeed(id: string) {
  return run(async () => {
    const answer = seedMemoryDetailSchema;
    const { versions } = await callApi('GET', root + '/seed-memories/' + id, { answer });
    opened.value = { kind: 'seed', versions };
  });
}
const heldVersion = (skill: string) => skills.value.find((s) => s.name === skill)?.versionId;
function restoreProfile(version: ProfileAnswer) {
  load(version);
  seen = history.value[0]?.versionId ?? seen;
  settled.value = true;
  opened.value = undefined;
}
function restoreSkill(version: SkillAnswer, versions: SkillAnswer[]) {
  opened.value = undefined;
  const newest = versions[0]?.versionId;
  if (version.versionId === newest) {
    attach(version);
    return;
  }
  return upload.run(() => saveSkill(version, version.files, newest));
}
function restoreSeed(version: SeedMemoryAnswer, versions: SeedMemoryAnswer[]) {
  memoryFrom.value = version;
  seenMemory = versions[0]?.versionId;
  seed.value = version.text;
  opened.value = undefined;
}

/** The seed memory version the profile will hold. A changed text is saved as one first. */
async function saveMemory(): Promise<string | null> {
  const text = seed.value;
  const held = origin.value?.seedMemory;
  if (!text.trim()) return null;
  if (held && text === held.text && !memoryFrom.value) return held.versionId;
  const from = memoryFrom.value ?? held;
  let memory: SeedMemoryAnswer;
  if (props.creating || !from)
    memory = await callApi('POST', root + '/seed-memories', {
      body: { name: name.value, text, reason: reason.value },
      answer: seedMemorySchema,
    });
  else if (text === from.text && from.versionId === seenMemory) memory = from;
  else {
    const base = { versionId: from.versionId, seen: seenMemory ?? from.versionId };
    const { value } = reason;
    memory = await saveVersion(root, 'seed_memory', base, { text }, value, seedMemorySchema);
  }
  // Should the profile be refused after this, the next try takes the same version.
  if (origin.value) origin.value.seedMemory = memory;
  memoryFrom.value = undefined;
  seenMemory = undefined;
  return memory.versionId;
}
async function showNewerMemory() {
  const id = (memoryFrom.value ?? origin.value?.seedMemory)?.id;
  if (!id) return;
  const newer = await callApi('GET', root + '/seed-memories/' + id, {
    answer: seedMemoryDetailSchema,
  });
  seenMemory = newer.versionId;
  conflict.value = {
    name: 'Seed memory',
    number: newer.number,
    newer: [{ name: 'Seed memory', text: newer.text }],
    mine: [{ name: 'Seed memory', text: seed.value }],
  };
}
async function showNewerProfile() {
  const newer = await callApi('GET', root + '/profiles/' + props.source.id, {
    answer: profileDetailSchema,
  });
  seen = newer.versionId;
  conflict.value = {
    name: props.source.name,
    number: newer.number,
    newer: profileParts(newer),
    mine: profileParts({
      instructions: instructions.value,
      seedMemory: { text: seed.value },
      skills: skills.value,
    }),
  };
}
const held = () => ({
  instructions: instructions.value,
  skillVersionIds: skillIds(skills.value),
});
function openProfileDraft(from: ProfileAnswer) {
  return openDraft(root, 'profile', from.versionId, {
    ...held(),
    seedMemoryVersionId: (memoryFrom.value ?? from.seedMemory)?.versionId ?? null,
    seedMemoryText: seed.value,
  });
}
function saveDraft() {
  return run(async () => {
    const from = origin.value;
    if (!from) return;
    const draft = await openProfileDraft(from);
    settled.value = true;
    await draft.readAgain();
    return 'Private draft saved';
  });
}
function save() {
  return run(async () => {
    conflict.value = undefined;
    const from = origin.value;
    if (props.creating || !from) {
      const seedMemoryVersionId = await saveMemory();
      const profile = await callApi('POST', root + '/profiles', {
        body: {
          ...held(),
          name: name.value,
          harnessName: harness.value,
          seedMemoryVersionId,
          reason: reason.value,
        },
        answer: profileSchema,
      });
      emit('saved', profile.id);
      return;
    }
    await showConflict(showNewerProfile, async () => {
      const draft = await openProfileDraft(from);
      settled.value = true;
      // Before the seed memory is saved, so that a conflict leaves nothing half saved.
      await draft.newest(seen);
      await showConflict(showNewerMemory, async () => {
        const seedMemoryVersionId = await saveMemory();
        await draft.put({ ...held(), seedMemoryVersionId });
        await draft.save(reason.value, seen, profileSchema);
        emit('saved', props.source.id);
      });
    });
  });
}
</script>
<template>
  <div class="page-head">
    <h2 ref="heading" tabindex="-1">
      {{ creating ? 'New profile' : source.name + ' · Version ' + (origin ?? source).number }}
    </h2>
    <div v-if="!creating" class="page-actions">
      <ItemActions
        :id="source.id"
        :project-id
        kind="profile"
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
  <p v-if="!creating && harness" class="muted">
    For compatible builds of {{ harnessName(harness) }}
  </p>
  <AppNote v-else-if="!creating" tone="warn"
    >This older profile has no single harness. Create a profile for the harness before using it in a
    new config.</AppNote
  >
  <ErrorNote v-if="noDetail || noDrafts" :retry="[retry, retryDrafts]">{{
    noDetail || noDrafts
  }}</ErrorNote>
  <AppNote v-if="pending" tone="warn">
    A private draft already exists.
    <template #actions>
      <button class="button" type="button" :disabled="busy || !detail" @click="resume">
        Resume draft
      </button>
      <button class="button" type="button" @click="settled = true">Replace draft on save</button>
    </template>
  </AppNote>
  <AppCard v-if="conflict" title="Version differences">
    <AppNote tone="warn" announce
      ><b>{{ conflict.name }} version {{ conflict.number }} was saved since this one began.</b>
      Review the differences, then confirm.</AppNote
    >
    <PartDifferences
      :before="conflict.newer"
      :after="conflict.mine"
      :left="'Version ' + conflict.number"
      right="This version"
    />
    <button
      v-if="conflict.skill"
      type="button"
      class="button"
      :disabled="upload.busy.value"
      @click="confirmSkill"
    >
      Confirm skill version
    </button>
  </AppCard>
  <form class="columns" @submit.prevent="save">
    <div class="column">
      <AppCard title="Instructions">
        <FormField v-slot="{ field }" label="System instructions">
          <textarea v-bind="field" v-model="instructions" rows="4" :readonly="!editable" />
        </FormField>
      </AppCard>
      <AppCard title="Seed memory">
        <template v-if="!creating && origin?.seedMemory" #aside>
          <button
            type="button"
            class="link"
            aria-label="Versions of the seed memory"
            :disabled="busy"
            @click="openSeed(origin.seedMemory.id)"
          >
            Versions
          </button>
        </template>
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
              <th scope="col"><span class="hidden-text">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="s in skills" :key="s.versionId">
              <th scope="row">{{ s.name }}</th>
              <td class="number">{{ s.number }}</td>
              <td><StateBadge tone="good">Ready</StateBadge></td>
              <td class="number actions">
                <button
                  type="button"
                  class="link"
                  :aria-label="'Versions of ' + s.name"
                  :disabled="upload.busy.value"
                  @click="openSkill(s)"
                >
                  Versions
                </button>
                <button
                  v-if="editable"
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
        </template>
        <ErrorNote v-if="upload.failure.value">{{ upload.failure.value }}</ErrorNote>
      </AppCard>
    </div>
    <div class="column">
      <AppCard v-if="editable" :title="creating ? 'Profile' : 'New version'">
        <template v-if="creating">
          <FormField v-slot="{ field }" label="Profile name"
            ><input v-bind="field" v-model.trim="name" required
          /></FormField>
          <FormField
            v-slot="{ field }"
            label="Profile harness"
            hint="All versions of this profile use the same harness."
          >
            <select v-bind="field" v-model="harness" required>
              <option value="">Choose a harness</option>
              <option v-for="target in harnesses" :key="target" :value="target">
                {{ harnessName(target) }}
              </option>
            </select>
          </FormField>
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
        <ActionNote :failure :notice />
        <div class="page-actions">
          <button
            class="button primary"
            :disabled="busy || upload.busy.value || pending || !reason || !name || !harness"
          >
            {{ conflict && !conflict.skill ? 'Confirm new version' : 'Save profile version' }}
          </button>
          <button
            v-if="!creating"
            type="button"
            class="button"
            :disabled="busy || pending"
            @click="saveDraft"
          >
            Save draft
          </button>
        </div>
      </AppCard>
      <AppCard
        v-if="maySeeAdapters && (!creating || harness || noAdapters)"
        title="Harness support"
      >
        <ErrorNote v-if="noAdapters" :retry="retryAdapters">{{ noAdapters }}</ErrorNote>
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
        <template v-if="history.length" #aside>
          <button type="button" class="link" @click="opened = { kind: 'profile' }">
            Open and compare
          </button>
        </template>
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
  <VersionsDialog
    v-if="opened?.kind === 'profile'"
    :title="source.name + ' versions'"
    :versions="history"
    :current="origin?.versionId"
    :parts="profileParts"
    :editable
    @choose="restoreProfile"
    @close="opened = undefined"
  />
  <VersionsDialog
    v-else-if="opened?.kind === 'skill'"
    :title="opened.name + ' versions'"
    :versions="opened.versions"
    :current="heldVersion(opened.name)"
    :parts="skillParts"
    :editable
    :locked="
      reason ? undefined : 'Restoring saves a skill version, so it needs the change note first.'
    "
    @choose="restoreSkill($event, opened.versions)"
    @close="opened = undefined"
  />
  <VersionsDialog
    v-else-if="opened?.kind === 'seed'"
    title="Seed memory versions"
    :versions="opened.versions"
    :current="(memoryFrom ?? origin?.seedMemory)?.versionId"
    :parts="({ text }: SeedMemoryAnswer) => [{ name: 'Seed memory', text }]"
    :editable
    @choose="restoreSeed($event, opened.versions)"
    @close="opened = undefined"
  />
</template>
<style scoped>
/* Clear of the bar at the top of a small screen. */
h2 {
  scroll-margin-top: 120px;
}

.values {
  --label-width: 80px;
}

.actions > button + button {
  margin-left: 12px;
}

@media (max-width: 860px) {
  .actions > button {
    display: block;
    margin: 0 0 0 auto;
  }

  .actions > button + button {
    margin: 8px 0 0 auto;
  }
}
</style>
