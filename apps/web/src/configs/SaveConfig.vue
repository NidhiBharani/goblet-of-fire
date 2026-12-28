<script setup lang="ts">
import type { ModelSettings, HarnessSettings } from '@goblet/api/config';
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { callApi, Refusal } from '../api/call-api';
import { queryClient } from '../api/query-client';
import { useAction } from '../api/use-action';
import ActionNote from '../ui/ActionNote.vue';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import FormField from '../ui/FormField.vue';
import SettingChanges from './SettingChanges.vue';
import { detailSchema, versionSchema, type Version, type Errors } from './library';

const props = defineProps<{
  root: string;
  projectId?:string;
  pin:string;
  source: Version | undefined;
  latest: Version | undefined;
  content:
    | { modelEntryVersionId: string; settings: ModelSettings }
    | { harnessBuildId: string; settings: HarnessSettings };
  errors: Errors;
  disabled: boolean;
}>();
const name = ref(props.source?.name ?? '');
const reason = ref('');
const router = useRouter();
const { busy, failure, run } = useAction();
const refused = ref<Errors>({});
const path = props.source ? props.root + '/' + props.source.configId : props.root;
const newer = ref(props.latest?.versionId !== props.source?.versionId ? props.latest : undefined);
const canSave = computed(
  () => !props.disabled && name.value && reason.value && !Object.values(props.errors).some(Boolean),
);
watch(
  () => props.content,
  () => {
    refused.value = {};
    failure.value = undefined;
  },
  { deep: true },
);
function save() {
  if (!canSave.value) return;
  return run(async () => {
    const base = newer.value ?? props.source;
    const body = {
      ...props.content,
      reason: reason.value,
      ...(base ? { baseVersionId: base.versionId } : { name: name.value }),
    };
    try {
      const saved = await callApi('POST', base ? path + '/versions' : path, {
        answer: versionSchema,
        body,
      });
      await queryClient.invalidateQueries({ queryKey: ['answer', path] });
      await router.push(props.root + '/' + saved.configId + '/' + saved.versionId);
    } catch (error) {
      if (error instanceof Refusal) {
        if (error.status === 409 && base) {
          const current = await callApi('GET', path, { answer: detailSchema });
          if (current.versionId !== base.versionId) {
            newer.value = current;
            return;
          }
        }
        for (const r of error.refusals) refused.value[r.setting] = r.reason + ' ' + r.instead;
      }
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
      <AppCard v-if="source" :title="'Changes from version '+(newer??source).number">
        <SettingChanges :project-id :from="newer??source" :to="{settings:content.settings,pin}"/>
      </AppCard>
    </div>
    <div class="column">
      <AppCard :title="source ? 'New version' : 'Version 1'">
        <AppNote v-if="newer" tone="warn" announce>
          A newer version exists. Review
          <RouterLink :to="path + '/' + newer.versionId" target="_blank"
            >version {{ newer.number }}</RouterLink
          >
          before saving.
        </AppNote>
        <p v-if="source" class="muted">
          Starting from version {{ source.number }}. Existing experiments and deployments keep their
          saved versions.
        </p>
        <FormField v-slot="{ field }" label="Change note"
          ><input v-bind="field" v-model.trim="reason" required maxlength="500"
        /></FormField>
        <ActionNote :failure />
        <div class="page-actions">
          <button class="button primary" :disabled="busy || !canSave">
            {{ newer ? 'Confirm new version' : 'Save version' }}
          </button>
          <RouterLink class="button" :to="source ? path + '/' + source.versionId : root"
            >Cancel</RouterLink
          >
        </div>
      </AppCard>
    </div>
  </form>
</template>
