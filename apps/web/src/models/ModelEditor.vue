<script setup lang="ts">
import { familySchema } from '@goblet/api/capabilities';
import {
  editModelSchema,
  modelVersionSchema,
  type ModelContent,
  type ModelVersion,
} from '@goblet/api/models';
import { computed, ref, watch } from 'vue';
import { callApi, Refusal } from '../api/call-api';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormRow from '../ui/FormRow.vue';
import { label, values } from './setting';
import { useAction } from './use-action';

const props = defineProps<{ version: ModelVersion; initial: ModelContent; editable: boolean }>();
const emit = defineEmits<{ saved: []; dirty: [value: boolean] }>();
const labels = {
  family: 'Model family',
  realModel: 'Real model',
  contextWindow: 'Context window',
  maxOutputTokens: 'Max output tokens',
  inputPricePerMillion: 'Input price per million tokens, $',
  outputPricePerMillion: 'Output price per million tokens, $',
  priceDate: 'Price date',
};
const initial = props.initial;
const fields = ref<Record<string, string>>({});
for (const key of Object.keys(labels)) {
  const value: unknown = Reflect.get(initial, key);
  fields.value[key] = typeof value === 'number' || typeof value === 'string' ? String(value) : '';
}
const json = ref(JSON.stringify(initial.capabilities, null, 2));
const reason = ref('');
const errors = ref<Record<string, string>>({});
const { pending, error, run } = useAction();
watch(
  [fields, json],
  () => {
    emit('dirty', true);
  },
  { deep: true },
);
const settings = computed(() => {
  try {
    const result = familySchema.safeParse(JSON.parse(json.value));
    return result.data?.settings;
  } catch {
    return undefined;
  }
});
function number(key: string) {
  const text = fields.value[key]?.trim();
  return text ? Number(text) : null;
}
function save() {
  errors.value = {};
  const content = {
    family: fields.value.family?.trim() || null,
    realModel: fields.value.realModel?.trim() || null,
    contextWindow: number('contextWindow'),
    maxOutputTokens: number('maxOutputTokens'),
    inputPricePerMillion: number('inputPricePerMillion'),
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
      errors.value[key] =
        key === 'contextWindow' || key === 'maxOutputTokens'
          ? 'Enter a positive whole number or leave empty if unknown.'
          : issue.message;
    }
  }
  if (
    !content.priceDate &&
    (content.inputPricePerMillion !== null || content.outputPricePerMillion !== null)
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
      <section class="card stack">
        <h2>Supported settings</h2>
        <DataTable v-if="settings" :min-width="460">
          <thead>
            <tr>
              <th>Setting</th>
              <th>Supported</th>
              <th>Allowed values</th>
              <th>Source</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(setting, key) in settings" :key="key">
              <th>{{ label(key) }}</th>
              <td>{{ label(setting.support) }}</td>
              <td>{{ values(setting) }}</td>
              <td>
                <a
                  v-if="setting.source && /^https?:\/\//i.test(setting.source)"
                  class="link"
                  :href="setting.source"
                  target="_blank"
                  rel="noopener noreferrer"
                  >Source page</a
                ><span v-else class="muted">Unknown</span>
              </td>
            </tr>
          </tbody>
        </DataTable>
        <p v-else class="muted">Complete the capability JSON to see the settings.</p>
      </section>
      <section class="card">
        <h2>Model details, limits and prices</h2>
        <FormRow
          v-for="(title, key) in labels"
          :key="key"
          v-slot="{ labelledBy }"
          :label="title"
          :error="errors[key]"
        >
          <input
            v-model="fields[key]"
            class="input"
            :aria-labelledby="labelledBy"
            :type="key === 'priceDate' ? 'date' : 'text'"
            placeholder="Unknown"
            :disabled="!editable || pending"
          />
        </FormRow>
      </section>
    </div>
    <div class="column">
      <section class="card stack field">
        <h2><label for="json">Capability JSON</label></h2>
        <textarea
          id="json"
          v-model="json"
          class="mono"
          rows="19"
          spellcheck="false"
          :readonly="!editable || pending"
        />
        <ErrorNote v-if="errors.capabilities">{{ errors.capabilities }}</ErrorNote>
        <template v-if="editable">
          <div>
            <label for="reason">Reason</label
            ><input id="reason" v-model="reason" maxlength="500" :disabled="pending" />
          </div>
          <ErrorNote v-if="errors.reason || error">{{ errors.reason || error }}</ErrorNote>
          <button class="button primary" :disabled="pending">Save version</button>
        </template>
      </section>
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
textarea.mono {
  background: var(--quiet);
  line-height: 1.55;
}
h2 label {
  color: var(--text);
  margin: 0;
}
.input {
  max-width: 100%;
}
</style>
