<script setup lang="ts">
import type { ModelSettings, HarnessSettings } from '@goblet/api/config';
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { callApi, Refusal } from '../api/call-api';
import { queryClient } from '../api/query-client';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import { openDraft, SavedFirst } from '../profiles/version-drafts';
import ErrorNote from '../ui/ErrorNote.vue';
import ActionNote from '../ui/ActionNote.vue';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import FormField from '../ui/FormField.vue';
import SettingChanges from './SettingChanges.vue';
import {
  draftsSchema,
  type PrivateDraft,
  detailSchema,
  versionSchema,
  type Version,
  type Errors,
} from './library';

const props = defineProps<{
  root: string;
  projectId: string;
  pin: string;
  source: Version | undefined;
  latest: Version | undefined;
  content:
    | { modelEntryVersionId: string; settings: ModelSettings }
    | { harnessBuildId: string; settings: HarnessSettings };
  errors: Errors;
  disabled: boolean;
}>();
const emit = defineEmits<{ resume: [draft: PrivateDraft] }>();
const project = '/projects/' + props.projectId;
const kind = 'modelEntryVersionId' in props.content ? 'model_config' : 'harness_config';
const {
  data: drafts,
  failure: noDrafts,
  retry,
} = useAnswer(() => (props.source ? project + '/drafts' : undefined), draftsSchema);
const draft = computed(() =>
  drafts.value?.find((d) => d.kind === kind && d.itemId === props.source?.configId),
);
const settled = ref(false);
const origin = ref(props.source?.versionId);
const pending = computed(() => !!draft.value && !settled.value);
function resume() {
  if (!draft.value) return;
  origin.value = draft.value.basedOnVersionId ?? props.source?.versionId;
  if (origin.value !== props.latest?.versionId) newer.value = props.latest;
  emit('resume', draft.value);
  settled.value = true;
}
const name = ref(props.source?.name ?? '');
const reason = ref('');
const router = useRouter();
const { busy, failure, run, notice } = useAction();
const refused = ref<Errors>({});
const path = props.source ? props.root + '/' + props.source.configId : props.root;
const newer = ref(props.latest?.versionId !== props.source?.versionId ? props.latest : undefined);
const canSave = computed(
  () =>
    (!props.source || !!drafts.value) &&
    !props.disabled &&
    !pending.value &&
    name.value &&
    reason.value &&
    !Object.values(props.errors).some(Boolean),
);
watch(
  () => props.content,
  () => {
    refused.value = {};
    failure.value = undefined;
    notice.value = undefined;
  },
  { deep: true },
);
function keepDraft() {
  return run(async () => {
    if (!props.source) return;
    const saved = await openDraft(
      project,
      kind,
      origin.value ?? props.source.versionId,
      props.content,
    );
    settled.value = true;
    await saved.readAgain();
    return 'Private draft saved';
  });
}

async function publish() {
  if (!props.source)
    return callApi('POST', path, {
      answer: versionSchema,
      body: { ...props.content, reason: reason.value, name: name.value },
    });
  const opened = await openDraft(
    project,
    kind,
    origin.value ?? props.source.versionId,
    props.content,
  );
  settled.value = true;
  return opened.save(reason.value, newer.value?.versionId ?? props.source.versionId, versionSchema);
}

function save() {
  if (!canSave.value) return;
  return run(async () => {
    try {
      const saved = await publish();
      await queryClient.invalidateQueries({ queryKey: ['answer', path] });
      await router.push(props.root + '/' + saved.configId + '/' + saved.versionId);
    } catch (error) {
      if (error instanceof SavedFirst) {
        const queryKey = ['answer', path];
        await queryClient.refetchQueries({ queryKey, exact: true }, { throwOnError: true });
        newer.value = detailSchema.parse(queryClient.getQueryData(queryKey));
        return;
      }
      if (error instanceof Refusal)
        for (const r of error.refusals) refused.value[r.setting] = r.reason + ' ' + r.instead;
      throw error;
    }
  });
}
</script>
<template>
  <form class="columns" novalidate @submit.prevent="save">
    <div class="column">
      <AppCard :title="'modelEntryVersionId' in content ? 'Model config' : 'Harness config'">
        <FormField
          v-if="!source"
          v-slot="{ field }"
          :label="'modelEntryVersionId' in content ? 'Model config name' : 'Harness config name'"
        >
          <input v-bind="field" v-model.trim="name" required />
        </FormField>
        <slot name="pin" />
      </AppCard>
      <slot :errors="{ ...errors, ...refused }" />
      <AppCard v-if="source" :title="'Changes from version ' + (newer ?? source).number">
        <SettingChanges
          :project-id
          :from="newer ?? source"
          :to="{ settings: content.settings, pin }"
        />
      </AppCard>
    </div>
    <div class="column">
      <AppCard :title="source ? 'New version' : 'Version 1'">
        <ErrorNote v-if="noDrafts" :retry>{{ noDrafts }}</ErrorNote>
        <AppNote v-if="pending" tone="warn">
          A private draft exists.
          <template #actions>
            <button class="button" type="button" @click="resume">Resume draft</button>
            <button class="link" type="button" @click="settled = true">
              Replace draft on save
            </button>
          </template>
        </AppNote>
        <AppNote v-if="newer" tone="warn" announce>
          A newer version exists. Review
          <RouterLink :to="path + '/' + newer.versionId" target="_blank"
            >version {{ newer.number }}</RouterLink
          >
          before saving.
        </AppNote>
        <p v-if="source" class="muted">
          Existing experiments and deployments keep their saved versions.
        </p>
        <FormField v-slot="{ field }" label="Change note"
          ><input v-bind="field" v-model.trim="reason" required maxlength="500"
        /></FormField>
        <ActionNote :failure :notice />
        <div class="page-actions">
          <button class="button primary" :disabled="busy || !canSave">
            {{ newer ? 'Confirm new version' : 'Save version' }}
          </button>
          <button
            v-if="source"
            class="button"
            type="button"
            :disabled="
              busy || !drafts || pending || disabled || Object.values(errors).some(Boolean)
            "
            @click="keepDraft"
          >
            Save draft
          </button>
          <RouterLink class="button" :to="source ? path + '/' + source.versionId : root"
            >Cancel</RouterLink
          >
        </div>
      </AppCard>
    </div>
  </form>
</template>
