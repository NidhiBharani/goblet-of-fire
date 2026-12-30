<script setup lang="ts">
import { familySchema, withOutputLimit } from '@goblet/api/capabilities';
import {
  editModelSchema,
  modelVersionSchema,
  type CapabilityResult,
  type ModelContent,
  type ModelVersion,
} from '@goblet/api/models';
import { computed, ref, useId, watch } from 'vue';
import { useAction } from '../api/use-action';
import { callApi, Refusal } from '../api/call-api';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import { inWords } from '../ui/words';
import { values } from './setting';
import TestOutcome from './TestOutcome.vue';

const props = defineProps<{
  version: ModelVersion;
  initial: ModelContent;
  editable: boolean;
  /** There is something to save, which makes saving the main action. */
  dirty: boolean;
  /** What a capability test of this version found, if there was one. */
  results?: CapabilityResult[] | undefined;
}>();
const emit = defineEmits<{ saved: []; dirty: [value: boolean] }>();
const labels = {
  family: 'Model family',
  realModel: 'Real model',
  contextWindow: 'Context window',
  maxOutputTokens: 'Max output tokens',
  inputPricePerMillion: 'Input price per million tokens, $',
  cachedInputPricePerMillion: 'Cached input price per million tokens, $',
  outputPricePerMillion: 'Output price per million tokens, $',
  priceDate: 'Price date',
};
const initial = props.initial;
const priceUnpricedPins = ref(initial.priceUnpricedPins ?? false);
const fields = ref<Record<string, string>>({});
for (const key of Object.keys(labels)) {
  const value: unknown = Reflect.get(initial, key);
  fields.value[key] = typeof value === 'number' || typeof value === 'string' ? String(value) : '';
}
const json = ref(JSON.stringify(initial.capabilities, null, 2));
const reason = ref('');
const jsonId = useId();
const errors = ref<Record<string, string>>({});
const { busy: pending, failure: error, run } = useAction();
watch(
  [fields, json, priceUnpricedPins],
  () => {
    emit('dirty', true);
  },
  { deep: true },
);
const settings = computed(() => {
  try {
    const result = familySchema.safeParse(JSON.parse(json.value));
    return result.success
      ? withOutputLimit(result.data, number('maxOutputTokens')).settings
      : undefined;
  } catch {
    return undefined;
  }
});
function number(key: string) {
  const text = fields.value[key]?.trim();
  return text ? Number(text) : null;
}
/** A long number is easier to check with its separators. */
function hint(key: string) {
  const value = key === 'contextWindow' || key === 'maxOutputTokens' ? number(key) : null;
  return value && value >= 10_000 ? value.toLocaleString('en') + ' tokens' : undefined;
}
/** The site a source is on, or nothing when it has no address to open. */
function site(source: string | undefined) {
  if (!source || !/^https?:\/\//i.test(source)) return undefined;
  return URL.canParse(source) ? new URL(source).hostname.split('.').slice(-2).join('.') : undefined;
}
/** One call that differs is enough to contradict the entry. */
function outcomeOf(setting: string): CapabilityResult['outcome'] {
  const outcomes = props.results?.filter((r) => r.setting === setting).map((r) => r.outcome) ?? [];
  if (outcomes.includes('differs')) return 'differs';
  return outcomes.includes('as_entry') ? 'as_entry' : 'untested';
}
function save() {
  errors.value = {};
  const content = {
    family: fields.value.family?.trim() || null,
    realModel: fields.value.realModel?.trim() || null,
    contextWindow: number('contextWindow'),
    maxOutputTokens: number('maxOutputTokens'),
    inputPricePerMillion: number('inputPricePerMillion'),
    cachedInputPricePerMillion: number('cachedInputPricePerMillion'),
    priceUnpricedPins: priceUnpricedPins.value,
    outputPricePerMillion: number('outputPricePerMillion'),
    priceDate: fields.value.priceDate || null,
    capabilities: json.value,
    origin: 'manual',
  };
  const parsed = editModelSchema.safeParse({
    content,
    reason: reason.value,
    baseVersionId: props.version.id,
  });
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = String(issue.path.at(-1));
      // What is wrong first is what to put right first.
      errors.value[key] ??=
        key === 'contextWindow' || key === 'maxOutputTokens'
          ? 'Enter a positive whole number or leave empty if unknown.'
          : issue.message;
    }
  }
  if (
    !content.priceDate &&
    (content.inputPricePerMillion !== null ||
      content.outputPricePerMillion !== null ||
      content.cachedInputPricePerMillion !== null)
  )
    errors.value.priceDate = 'Give a date for these prices.';
  if (!parsed.success || Object.keys(errors.value).length) return;
  return run(async () => {
    try {
      await callApi('POST', '/model-entries/' + props.version.modelEntryId + '/versions', {
        answer: modelVersionSchema,
        body: parsed.data,
      });
      emit('saved');
    } catch (e) {
      if (e instanceof Refusal && e.status === 400) errors.value.capabilities = e.message;
      else throw e;
    }
  });
}
</script>
<template>
  <form class="columns" @submit.prevent="save">
    <div class="column">
      <AppCard title="Supported settings">
        <DataTable v-if="settings" :min-width="520">
          <thead>
            <tr>
              <th scope="col">Setting</th>
              <th scope="col">Supported</th>
              <th scope="col">Allowed values</th>
              <th scope="col">Source</th>
              <th v-if="results" scope="col">Test result</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(setting, key) in settings" :key="key">
              <th scope="row">{{ inWords(String(key)) }}</th>
              <td>{{ inWords(setting.support) }}</td>
              <td>{{ setting.support === 'unknown' ? '' : values(setting, String(key)) }}</td>
              <td>
                <a
                  v-if="site(setting.source)"
                  class="link"
                  :href="setting.source"
                  target="_blank"
                  rel="noopener noreferrer"
                  >{{ site(setting.source) }}</a><span v-else class="muted">{{
                  setting.source === 'Model entry' ? 'Model entry' : 'No source'
                }}</span>
              </td>
              <td v-if="results"><TestOutcome :outcome="outcomeOf(String(key))" /></td>
            </tr>
          </tbody>
        </DataTable>
        <p v-else class="muted">Complete the capability JSON to see the settings.</p>
      </AppCard>
      <slot name="tests" />
      <AppCard title="Model details, limits and prices">
        <div class="fields">
          <FormField
            v-for="(title, key) in labels"
            :key="key"
            v-slot="{ field }"
            :label="title"
            :error="errors[key]"
            :hint="hint(key)"
          >
            <input
              v-bind="field"
              v-model="fields[key]"
              :type="key === 'priceDate' ? 'date' : 'text'"
              :inputmode="key === 'family' || key === 'realModel' ? undefined : 'decimal'"
              placeholder="Unknown"
              :disabled="!editable || pending"
            />
          </FormField>
        </div>
        <label
          ><input v-model="priceUnpricedPins" type="checkbox" :disabled="!editable || pending" />
          Apply these rates to new experiments using older unpriced versions of this same real model
        </label>
      </AppCard>
    </div>
    <div class="column">
      <AppCard>
        <template #title><label :for="jsonId">Capability JSON</label></template>
        <textarea
          :id="jsonId"
          v-model="json"
          class="mono"
          rows="19"
          spellcheck="false"
          :readonly="!editable || pending"
          :aria-invalid="errors.capabilities ? 'true' : undefined"
        />
        <ErrorNote v-if="errors.capabilities">{{ errors.capabilities }}</ErrorNote>
      </AppCard>
      <AppCard v-if="editable" title="New version">
        <FormField v-slot="{ field }" label="Reason" :error="errors.reason"
          ><input v-bind="field" v-model="reason" maxlength="500" :disabled="pending"
        /></FormField>
        <ErrorNote v-if="error">{{ error }}</ErrorNote>
        <button class="button" :class="{ primary: dirty }" :disabled="pending">Save version</button>
      </AppCard>
      <slot />
    </div>
  </form>
</template>
<style scoped>
@media (min-width: 861px) {
  .columns {
    grid-template-columns: minmax(0, 1.75fr) minmax(0, 1fr);
  }
}
.fields {
  --field-width: 230px;
}
textarea.mono {
  width: 100%;
  line-height: 1.55;
}
a {
  white-space: nowrap;
}
</style>
