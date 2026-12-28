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
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import OptionCards from '../ui/OptionCards.vue';
import PageHead from '../ui/PageHead.vue';
import StateBadge from '../ui/StateBadge.vue';
import StateLine from '../ui/StateLine.vue';
import ValueChange from '../ui/ValueChange.vue';
import { counted, harnessName, inWords } from '../ui/words';
import Differences from './ConfigDifferences.vue';
import PairSupport from './PairSupport.vue';
import SettingControl from './SettingControl.vue';
import { profileProblem, memoryNames, type ProfileName } from './coverage';
import { compatible, defaultMemory, fields, problemsWith, type Pair } from './options';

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
const linkedProfile = props.profiles.find((p) => p.id === props.profile);
const compatibleBuild =
  linkedProfile && props.builds.findLast((b) => !linkedProfile.incompatibleBuilds[b.id]);
const buildId = ref(
  props.source?.harnessBuildId ?? compatibleBuild?.id ?? newest(first?.name ?? ''),
);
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
const typed = computed(() => ({
  ...content.value,
  harness: props.builds.find((b) => b.id === buildId.value) ??
    props.source?.harness ?? { name: '', version: '' },
  model: model.value?.name ?? '',
}));
const profileError = computed(() =>
  profileProblem(props.profiles, settings.value.profiles, buildId.value),
);
const options = ref<Options>();
let autoMemory = !props.source;
const errors = ref<Record<string, string>>({});
const problems = computed(() =>
  options.value ? problemsWith(options.value, settings.value, props.limit) : {},
);
/** What keeps the version from being saved, for the line beside the button. */
const needed = computed(() =>
  [
    !name.value && 'a config name',
    profileError.value && 'a compatible profile or No profile',
    !reason.value && 'a change note',
    model.value?.state !== 'approved' && 'an approved model',
    options.value && !options.value.toolCalls?.allowed && 'a model with tool calls',
    Object.keys(problems.value).length > 0 && 'values within their limits',
  ].filter((one) => typeof one === 'string'),
);
function applyDefaults(next: ConfigSettings, allowed: Options): ConfigSettings {
  const profile = next.profiles;
  const seeded =
    profile.mode === 'named'
      ? props.profiles.some((p) => p.id === profile.profileVersionId && p.seeded)
      : false;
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
const nextNumber = computed(
  () =>
    1 +
    Math.max(
      0,
      ...props.versions
        .filter((v) => v.configId === props.source?.configId)
        .map(({ number }) => number),
    ),
);
const harnesses = computed(() =>
  [...new Set(props.builds.map((b) => b.name))].map((name) => {
    const { length } = props.builds.filter((b) => b.name === name);
    return { value: name, name: harnessName(name), text: counted(length, 'installed version') };
  }),
);
/** Newest first. */
const versionsOfHarness = computed(() =>
  props.builds
    .filter((b) => b.name === harness.value)
    .toReversed()
    .map(({ id, version }, index) => ({
      value: id,
      name: version,
      text: index === 0 ? 'Latest' : 'Previous',
    })),
);
const modelChoices = computed(() =>
  props.models.map(({ id, name, state }) => ({
    value: id,
    name,
    text: 'Approved',
    locked: state === 'approved' ? undefined : inWords(state),
  })),
);
/** What is not chosen from cards. The tools need a row of their own, so they come last. */
const singleSettings = [
  ...fields.filter((one) => one !== 'profiles' && one !== 'memoryMode' && one !== 'tools'),
  'tools' as const,
];
const memoryTexts: Record<ConfigSettings['memoryMode'], string> = {
  on: 'Kept within one trial',
  on_from_seed: 'Starts with the profile’s seed memory',
  shared: 'Carries over between trials',
  off: 'Nothing is stored',
};
const memoryChoices = computed(() => {
  const memory = options.value?.memoryMode;
  return configSettingsSchema.shape.memoryMode.unwrap().options.map((value) => ({
    value,
    name: memoryNames[value],
    text: memoryTexts[value],
    locked:
      value === 'off' || (memory?.allowed && (memory.values?.includes(value) ?? true))
        ? undefined
        : (memory?.reason ?? 'Support is unknown.'),
  }));
});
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
      ><RouterLink :to="root + '/configs'">Configs</RouterLink> /
      <RouterLink v-if="source" :to="root + '/configs/' + source.versionId">{{
        source.name
      }}</RouterLink><template v-else>New config</template></template
    >
    <template #state><StateBadge tone="neutral" sign="waiting">Private draft</StateBadge></template>
    <span v-if="source" class="muted"
      >Version {{ nextNumber }}, based on version {{ source.number }}</span
    >
    <template #actions
      ><div class="page-actions">
        <span v-if="notice" class="muted" role="status">{{ notice }}</span>
        <span v-if="needed.length" id="needed" class="muted"
          >Needs {{ new Intl.ListFormat('en').format(needed) }}</span
        >
        <button
          v-if="source"
          class="button"
          type="button"
          :disabled="busy || pending || !options"
          @click="save(false)"
        >
          Save draft
        </button>
        <button
          class="button primary"
          type="submit"
          form="config-editor"
          :disabled="busy || pending || !options || needed.length > 0"
          :aria-describedby="needed.length ? 'needed' : undefined"
        >
          {{ newer ? 'Confirm new version' : 'Save version' }}
        </button>
      </div></template
    >
  </PageHead>
  <AppNote v-if="pending" tone="warn">
    A private draft already exists.
    <template #actions>
      <button
        v-if="draft?.basedOnVersionId === source?.versionId && saved"
        class="button"
        type="button"
        @click="resume"
      >
        Resume draft
      </button>
      <RouterLink v-else class="button" :to="root + '/configs/' + draft?.basedOnVersionId + '/edit'"
        >Open draft</RouterLink
      >
      <button class="button" type="button" @click="pending = false">Replace draft on save</button>
    </template>
  </AppNote>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <form id="config-editor" class="columns" @submit.prevent="save(true)">
    <div class="column">
      <AppCard v-if="!source" title="Name">
        <FormField v-slot="{ field }" label="Config name"
          ><input v-bind="field" v-model.trim="name" required
        /></FormField>
      </AppCard>
      <section class="card choices" aria-label="Harness, model and memory">
        <div class="choice">
          <h2>Harness</h2>
          <OptionCards
            label="Harness"
            :options="harnesses"
            :chosen="harness"
            @choose="buildId = newest($event)"
          />
        </div>
        <div class="choice">
          <h2>Harness version</h2>
          <OptionCards
            label="Harness version"
            :options="versionsOfHarness"
            :chosen="buildId"
            @choose="buildId = $event"
          />
          <StateLine v-if="errors.harnessBuildId" class="refusal" tone="bad">{{
            errors.harnessBuildId
          }}</StateLine>
        </div>
        <div v-if="options" class="choice">
          <h2>Agent profile</h2>
          <FormField
            v-slot="{ field }"
            label="Profile version"
            :error="profileError ?? errors.profiles"
            :hint="
              settings.profiles.mode === 'none'
                ? 'Use the harness without added instructions, skills or seed memory.'
                : undefined
            "
          >
            <SettingControl
              :control="field"
              field="profiles"
              :settings="settings"
              :options="options"
              :profiles="profiles"
              :build-id="buildId"
              @change="update"
            />
          </FormField>
        </div>
        <div class="choice">
          <h2>Model</h2>
          <OptionCards
            label="Model"
            :options="modelChoices"
            :chosen="modelId"
            @choose="modelId = $event"
          />
          <div class="refusal">
            <StateLine v-if="errors.modelEntryId || errors.toolCalls" tone="bad">{{
              errors.modelEntryId || errors.toolCalls
            }}</StateLine>
            <PairSupport :pair="content" @loaded="support" />
          </div>
        </div>
        <div v-if="options" class="choice memory">
          <h2>Memory</h2>
          <OptionCards
            label="Memory"
            :options="memoryChoices"
            :chosen="settings.memoryMode"
            @choose="update({ ...settings, memoryMode: $event })"
          />
          <StateLine v-if="errors.memoryMode ?? problems.memoryMode" class="refusal" tone="bad">{{
            errors.memoryMode ?? problems.memoryMode
          }}</StateLine>
        </div>
      </section>
      <AppCard v-if="options" title="Settings">
        <div class="fields">
          <FormField
            v-for="setting in singleSettings"
            :key="setting"
            v-slot="{ field }"
            :class="{ whole: setting === 'tools' }"
            :label="settingNames[setting]"
            :error="errors[setting] ?? problems[setting]"
          >
            <SettingControl
              :control="field"
              :field="setting"
              :settings="settings"
              :options="options"
              :profiles="profiles"
              :limit="limit"
              @change="update"
            />
          </FormField>
        </div>
      </AppCard>
    </div>
    <div class="column">
      <AppCard title="Changes from baseline">
        <FormField v-if="versions.length" v-slot="{ field }" label="Baseline">
          <select v-bind="field" v-model="baselineId">
            <option v-for="v in versions" :key="v.versionId" :value="v.versionId">
              {{ v.name }} v{{ v.number }}
            </option>
          </select>
        </FormField>
        <Differences
          v-if="baseline && options"
          :from="baseline"
          :to="typed"
          :options="options"
          :profiles="profiles"
          left="Baseline"
          right="This config"
        />
        <AppNote v-if="settings.memoryMode === 'shared'" tone="warn"
          >Shared memory gets no verdict. Trials run one after another.</AppNote
        >
        <p v-if="!baseline" class="muted">No baseline yet</p>
      </AppCard>
      <AppCard title="Version">
        <FormField
          v-slot="{ field }"
          label="Change note"
          hint="This version needs its own runs. Earlier results stay unchanged."
          ><input v-bind="field" v-model.trim="reason" required maxlength="500"
        /></FormField>
        <AppNote v-if="newer" tone="warn">
          <p>
            <b>Version {{ newer.version.number }} was saved since this one began.</b> Confirm to
            save from version {{ source?.number }}.
          </p>
          <ul>
            <li v-for="d in newer.differences" :key="d.name">
              {{ d.name }}
              <ValueChange :before="d.before ?? 'Default'" :after="d.after ?? 'Default'" />
            </li>
          </ul>
        </AppNote>
      </AppCard>
    </div>
  </form>
</template>
<style scoped>
.choices {
  padding-block: 2px;
}

.choice {
  --option-width: 150px;

  display: grid;
  grid-template-columns: 112px minmax(0, 1fr);
  gap: 8px 14px;
  padding: 12px 0;
}

.memory {
  --option-width: 110px;
}

.choice + .choice {
  border-top: 1px solid var(--border);
}

.refusal {
  grid-column: 2;
}

.refusal:empty {
  display: none;
}

.fields {
  --field-width: 190px;
}

.whole {
  grid-column: 1 / -1;
}

ul {
  margin: 0;
  padding-left: 18px;
}

@media (max-width: 860px) {
  .choice {
    grid-template-columns: minmax(0, 1fr);
  }

  .refusal {
    grid-column: 1;
  }
}
</style>
