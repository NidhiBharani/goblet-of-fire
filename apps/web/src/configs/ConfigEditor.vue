<script setup lang="ts">
import {
  configSettingsSchema,
  configVersionSchema,
  settingNames,
  type ConfigSettings,
  type CoverageVersion,
  type HarnessBuildSummary,
} from '@goblet/api/config';
import type { Options } from '@goblet/api/allowed-options';
import type { ModelAnswer } from '@goblet/api/models';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { z } from 'zod';
import { callApi, Refusal } from '../api/call-api';
import { queryClient } from '../api/query-client';
import { useAction } from '../api/use-action';
import ErrorNote from '../ui/ErrorNote.vue';
import FormRow from '../ui/FormRow.vue';
import PageHead from '../ui/PageHead.vue';
import StateBadge from '../ui/StateBadge.vue';
import Differences from './ConfigDifferences.vue';
import PairSupport from './PairSupport.vue';
import SettingControl from './SettingControl.vue';
import type { ProfileName } from './coverage';
import { compatible, defaultMemory, fields, type Pair } from './options';

const props = defineProps<{
  projectId: string;
  source: CoverageVersion | undefined;
  versions: CoverageVersion[];
  profiles: ProfileName[];
  models: ModelAnswer[];
  builds: HarnessBuildSummary[];
  limit: number;
  defaultModel: string | undefined;
  profile: string | undefined;
  ownSeed: boolean;
  draft: { id: string; basedOnVersionId: string | null } | undefined;
  saved: (Pair & { settings: ConfigSettings }) | undefined;
}>();
const router = useRouter();
const root = '/projects/' + props.projectId;
const { busy, failure, run, notice } = useAction();
const approved = computed(() => props.models.filter((m) => m.state === 'approved'));
const first = props.builds[0];
const newest = (name: string) => props.builds.filter((b) => b.name === name).at(-1)?.id ?? '';
const name = ref(props.source?.name ?? '');
const reason = ref('');
const buildId = ref(props.source?.harnessBuildId ?? newest(first?.name ?? ''));
const harness = computed(
  () => props.builds.find((b) => b.id === buildId.value)?.name ?? props.source?.harness.name,
);
const modelId = ref(
  props.source?.modelEntryId ??
    approved.value.find((m) => m.id === props.defaultModel)?.id ??
    approved.value[0]?.id ??
    '',
);
const model = computed(() => props.models.find((m) => m.id === modelId.value));
const baselineId = ref(props.source?.versionId ?? props.versions[0]?.versionId ?? '');
const baseline = computed(() => props.versions.find((v) => v.versionId === baselineId.value));
const settings = ref<ConfigSettings>(
  props.source?.settings ??
    configSettingsSchema.parse({
      temperature: null,
      thinkingEffort: null,
      maxOutputTokens: null,
      stepBudget: 30,
      tokenBudget: Math.min(200000, props.limit),
      profiles: props.profile ? { mode: 'named', profileVersionId: props.profile } : undefined,
    }),
);
const content = computed(() => ({
  settings: settings.value,
  harnessBuildId: buildId.value,
  modelEntryId: modelId.value,
}));
const preview = computed(() => ({
  ...content.value,
  harness: props.builds.find((b) => b.id === buildId.value) ??
    props.source?.harness ?? { name: '', version: '' },
  model: model.value?.name ?? '',
}));
const options = ref<Options>();
let autoMemory = !props.source;
const errors = ref<Record<string, string>>({});
function applyDefaults(next: ConfigSettings, allowed: Options): ConfigSettings {
  const profile = next.profiles;
  const seeded =
    profile.mode === 'named'
      ? props.profiles.some((p) => p.id === profile.profileVersionId && p.seeded)
      : props.ownSeed;
  return autoMemory ? { ...next, memoryMode: defaultMemory(allowed, seeded) } : next;
}
function support(allowed: Options | undefined) {
  options.value = allowed;
  if (allowed) settings.value = applyDefaults(compatible(allowed, settings.value), allowed);
}
function update(next: ConfigSettings) {
  errors.value = {};
  if (next.memoryMode !== settings.value.memoryMode) autoMemory = false;
  settings.value = options.value ? applyDefaults(next, options.value) : next;
}
function selectHarness(event: Event) {
  if (event.target instanceof HTMLSelectElement) buildId.value = newest(event.target.value);
}
const pending = ref(!!props.draft);
let draftId: string | undefined;
function resume() {
  if (!props.saved || !props.draft) return;
  pending.value = false;
  draftId = props.draft.id;
  buildId.value = props.saved.harnessBuildId;
  modelId.value = props.saved.modelEntryId;
  settings.value = props.saved.settings;
}
const reviewSchema = z.object({
  newer: z
    .object({
      version: z.object({ versionId: z.string(), number: z.number() }),
      differences: z.array(
        z.object({ name: z.string(), before: z.string().nullable(), after: z.string().nullable() }),
      ),
    })
    .nullable(),
});
const newer = ref<z.infer<typeof reviewSchema>['newer']>(null);
const draftSchema = z.object({ id: z.string() });
async function saveDraft(publish: boolean) {
  const source = props.source;
  if (!source) return;
  const drafts = root + '/drafts';
  draftId ??= (
    await callApi('POST', drafts, {
      answer: draftSchema,
      body: { kind: 'config', fromVersionId: source.versionId },
    })
  ).id;
  const path = drafts + '/' + draftId;
  await callApi('PUT', path, { answer: draftSchema, body: content.value });

  if (!publish) {
    await queryClient.invalidateQueries({ queryKey: ['answer', drafts] });
    return 'Private draft saved';
  }
  const review = await callApi('GET', path + '/review', { answer: reviewSchema });
  if (review.newer && newer.value?.version.versionId !== review.newer.version.versionId) {
    newer.value = review.newer;
    return;
  }
  const seenVersionId = review.newer?.version.versionId ?? source.versionId;
  try {
    const version = await callApi('POST', path + '/save', {
      answer: z.object({ versionId: z.string() }),
      body: { reason: reason.value, seenVersionId },
    });
    await queryClient.invalidateQueries({ queryKey: ['answer', root + '/drafts'] });
    await router.push(root + '/configs/' + version.versionId);
  } catch (error) {
    if (error instanceof Refusal && error.status === 409)
      newer.value = (await callApi('GET', path + '/review', { answer: reviewSchema })).newer;
    throw error;
  }
}
function save(publish: boolean) {
  errors.value = {};
  return run(async () => {
    try {
      if (props.source) return await saveDraft(publish);
      const version = await callApi('POST', root + '/configs', {
        answer: configVersionSchema,
        body: { ...content.value, name: name.value, reason: reason.value },
      });
      await router.push(root + '/configs/' + version.versionId);
    } catch (error) {
      if (error instanceof Refusal) {
        for (const r of error.refusals) errors.value[r.setting] = r.reason + ' ' + r.instead;
        if (/tokens per trial|token budget/i.test(error.message))
          errors.value.tokenBudget = error.message;
      }
      throw error;
    }
  });
}
</script>
<template>
  <PageHead :title="source?.name ?? 'New config'">
    <template #breadcrumb
      ><RouterLink :to="root + '/configs'">Configs</RouterLink> / Settings</template
    >
    <StateBadge tone="neutral">Private draft</StateBadge
    ><span v-if="source">Based on version {{ source.number }}</span>
    <template #actions
      ><div class="page-actions">
        <button
          v-if="source"
          class="button"
          :disabled="busy || pending || !options"
          @click="save(false)"
        >
          Save draft
        </button>
        <button
          class="button primary"
          type="submit"
          form="config-editor"
          :disabled="
            busy ||
            pending ||
            !name ||
            !reason ||
            !options?.toolCalls?.allowed ||
            model?.state !== 'approved'
          "
        >
          {{ newer ? 'Confirm new version' : 'Save version' }}
        </button>
      </div></template
    >
  </PageHead>
  <div v-if="pending" class="card page-actions">
    A private draft already exists.
    <button
      v-if="draft?.basedOnVersionId === source?.versionId && saved"
      class="button"
      @click="resume"
    >
      Resume draft
    </button>
    <RouterLink v-else class="link" :to="root + '/configs/' + draft?.basedOnVersionId + '/edit'"
      >Open draft</RouterLink
    >
    <button class="button" @click="pending = false">Replace draft on save</button>
  </div>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote><span v-if="notice" role="status">{{
    notice
  }}</span>
  <form id="config-editor" class="columns" @submit.prevent="save(true)">
    <section class="card">
      <h2>Settings</h2>
      <FormRow v-if="!source" v-slot="{ labelledBy }" label="Config name"
        ><input v-model.trim="name" class="input" required :aria-labelledby="labelledBy"
      /></FormRow>
      <FormRow v-slot="{ labelledBy }" label="Harness"
        ><select :value="harness" :aria-labelledby="labelledBy" @change="selectHarness">
          <option v-for="h in new Set(builds.map((b) => b.name))" :key="h">{{ h }}</option>
        </select></FormRow
      >
      <FormRow v-slot="{ labelledBy }" label="Harness version" :error="errors.harnessBuildId"
        ><select v-model="buildId" :aria-labelledby="labelledBy" required>
          <option
            v-for="build in builds.filter((b) => b.name === harness)"
            :key="build.id"
            :value="build.id"
          >
            {{ build.version }}
          </option>
        </select></FormRow
      >
      <FormRow
        v-slot="{ labelledBy }"
        label="Model"
        :error="errors.modelEntryId || errors.toolCalls"
        ><select v-model="modelId" :aria-labelledby="labelledBy" required>
          <option v-for="m in models" :key="m.id" :value="m.id" :disabled="m.state !== 'approved'">
            {{ m.name }}{{ m.state === 'approved' ? '' : ' · ' + m.state }}
          </option>
        </select></FormRow
      >
      <PairSupport :pair="content" @loaded="support" />
      <template v-if="options">
        <FormRow
          v-for="field in fields"
          :key="field"
          :label="settingNames[field]"
          :error="errors[field]"
          ><div class="control">
            <SettingControl
              :field="field"
              :settings="settings"
              :options="options"
              :profiles="profiles"
              :limit="limit"
              @change="update"
            /></div
        ></FormRow>
      </template>
    </section>
    <div class="column">
      <section class="card stack">
        <h2>Changes from baseline</h2>
        <select v-if="versions.length" v-model="baselineId" aria-label="Baseline">
          <option v-for="v in versions" :key="v.versionId" :value="v.versionId">
            {{ v.name }} v{{ v.number }}
          </option>
        </select>
        <Differences
          v-if="baseline && options"
          :from="baseline"
          :to="preview"
          :options="options"
          :profiles="profiles"
          left="Baseline"
          right="This config"
        />
        <span v-if="!baseline">No baseline yet</span>
      </section>
      <section class="card stack">
        <label class="field"
          >Change note<input
            v-model.trim="reason"
            required
            maxlength="500"
            placeholder="Why this version?"
        /></label>
        <p>This version needs its own runs. Earlier results stay unchanged.</p>
        <template v-if="newer"
          ><StateBadge tone="warn"
            >Version {{ newer.version.number }} was saved since this base</StateBadge
          >
          <p v-for="d in newer.differences" :key="d.name">
            {{ d.name }} · {{ d.before ?? 'Default' }} → {{ d.after ?? 'Default' }}
          </p>
          <p>Confirm to save from version {{ source?.number }}.</p></template
        >
      </section>
    </div>
  </form>
</template>
<style scoped>
.control,
.setting > select,
.setting > .input {
  width: min(100%, 320px);
}
</style>
