<script setup lang="ts">
import { computed, watch } from 'vue';
import AppCard from '../ui/AppCard.vue';
import FormField from '../ui/FormField.vue';
import CheckField from '../ui/CheckField.vue';
import FileFields from './FileFields.vue';
import { editorStep, type Editor } from './draft';

const props = defineProps<{ memory: boolean; invalid: boolean }>();
const draft = defineModel<Editor>({ required: true });
const selected = defineModel<number>('selected', { required: true });
const steps = computed(() => draft.value.steps);
const current = computed(() => steps.value[selected.value]);
const limitNames = {
  steps: 'Step model call limit',
  minutes: 'Step time limit (minutes)',
  tokens: 'Step token limit',
};

// A session boundary travels with its instruction. Renumber only after the edit.
const starts = (i: number) => i > 0 && steps.value[i]?.session !== steps.value[i - 1]?.session;
function arrange(items: { step: Editor['steps'][number]; start: boolean }[], index: number) {
  let session = 1;
  draft.value.steps = items.map(({ step, start }, i) => {
    if (i && start) session++;
    step.session = session;
    if (props.memory && i && start) step.resetWorkspace = true;
    return step;
  });
  selected.value = index;
}
function entries() {
  return steps.value.map((step, i) => ({ step, start: starts(i) }));
}
const newSession = computed({
  get: () => starts(selected.value),
  set: (start: boolean) => {
    const items = entries();
    const item = items[selected.value];
    if (item) item.start = start;
    arrange(items, selected.value);
  },
});
watch(
  () => props.memory,
  () => {
    arrange(entries(), selected.value);
  },
);
function insert(duplicate: boolean) {
  const items = entries();
  const index = duplicate ? selected.value + 1 : items.length;
  items.splice(index, 0, { step: editorStep.parse(duplicate ? current.value : {}), start: false });
  arrange(items, index);
}
function move(offset: number) {
  const items = entries();
  const [item] = items.splice(selected.value, 1);
  if (item && offset) items.splice(selected.value + offset, 0, item);
  arrange(items, Math.min(items.length - 1, selected.value + offset));
}
</script>
<template>
  <AppCard title="Task steps">
    <template #aside>
      <button class="button" :disabled="invalid" @click="insert(false)">Add step</button>
      <button class="button" :disabled="invalid || !current" @click="insert(true)">
        Duplicate step
      </button>
    </template>
    <div class="toolbar">
      <button
        v-for="(_, i) in steps"
        :key="i"
        class="button"
        :class="{ primary: i === selected }"
        :aria-pressed="i === selected"
        :disabled="invalid"
        @click="selected = i"
      >
        Step {{ i + 1 }}
      </button>
      <button
        class="button"
        :class="{ primary: !current }"
        :aria-pressed="!current"
        :disabled="invalid"
        @click="selected = -1"
      >
        Task assessment
      </button>
    </div>
    <template v-if="current">
      <div class="split">
        <h3>Step {{ selected + 1 }} · Session {{ current.session }}</h3>
        <div class="toolbar">
          <button class="button" :disabled="invalid || !selected" @click="move(-1)">Move up</button>
          <button
            class="button"
            :disabled="invalid || selected === steps.length - 1"
            @click="move(1)"
          >
            Move down
          </button>
          <button class="link" :disabled="invalid || steps.length === 1" @click="move(0)">
            Remove step
          </button>
        </div>
      </div>
      <FormField v-slot="{ field }" label="Step prompt">
        <textarea v-bind="field" v-model="current.prompt" rows="4" />
      </FormField>
      <div v-if="selected" class="fields">
        <CheckField
          v-model="newSession"
          label="Start a new session"
          hint="Clear the conversation before this step."
        />
        <CheckField
          v-model="current.resetWorkspace"
          label="Reset workspace"
          :disabled="memory && newSession"
          :hint="
            memory && newSession
              ? 'Memory tasks always reset at a new session.'
              : 'Restore starting files before adding step files.'
          "
        />
      </div>
      <div class="fields">
        <FormField v-for="(label, key) in limitNames" :key="key" v-slot="{ field }" :label="label"
          ><input
            v-bind="field"
            v-model.number="current.limits[key]"
            min="1"
            type="number"
            placeholder="Shared limit"
        /></FormField>
        <FormField v-slot="{ field }" label="Step weight"
          ><input v-bind="field" v-model.number="current.weight" min="0" step="any" type="number"
        /></FormField>
      </div>
      <div class="fields">
        <CheckField v-model="current.required" label="Require this step to pass" />
        <CheckField v-model="current.stopOnFailure" label="Stop on failure" />
      </div>
      <FileFields v-model="current.files" label="Step files" />
    </template>
    <template v-else>
      <p class="muted">
        Add checks or a rubric to assess the entire task. Leave both empty to score only the steps.
      </p>
      <FormField v-slot="{ field }" label="Task assessment weight"
        ><input v-bind="field" v-model.number="draft.taskWeight" min="0" step="any" type="number"
      /></FormField>
    </template>
  </AppCard>
</template>
