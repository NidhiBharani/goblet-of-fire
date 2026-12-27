<script setup lang="ts">
import FormField from '../ui/FormField.vue';
import ChoiceButtons from '../ui/ChoiceButtons.vue';
import AppCard from '../ui/AppCard.vue';
import { ref } from 'vue';
import { z } from 'zod';
import type { CheckType } from '@goblet/api/task';
import { blankCheck, lines, type Editor } from './draft';
import FileFields from './FileFields.vue';
import { checkTypeNames } from './check-types';
const draft = defineModel<Editor>({ required: true });
const type = ref<CheckType>('final_answer_equals');
const invalid = ref(new Set<number>());
const emit = defineEmits<{ invalid: [value: boolean] }>();
function json(event: Event, i: number) {
  const c = draft.value.checks[i];
  if (!c || !(event.target instanceof HTMLTextAreaElement)) return;
  try {
    c.expected = z.json().parse(JSON.parse(event.target.value));
    invalid.value.delete(i);
  } catch {
    invalid.value.add(i);
  }
  emit('invalid', !!invalid.value.size);
}
function remove(i: number) {
  draft.value.checks.splice(i, 1);
  invalid.value = new Set(
    [...invalid.value].filter((x) => x !== i).map((x) => (x > i ? x - 1 : x)),
  );
  emit('invalid', !!invalid.value.size);
}
const rules = [
  { value: 'all_must_pass' as const, name: 'All graders pass' },
  { value: 'weighted' as const, name: 'Weighted score' },
];
function chooseRule(rule: Editor['scoring']['rule']) {
  if (rule === draft.value.scoring.rule) return;
  draft.value.scoring =
    rule === 'weighted'
      ? { rule, passMark: 80, rubricWeight: draft.value.criteria.length ? 1 : 0 }
      : { rule };
}
</script>
<template>
  <AppCard title="Graders">
    <div v-for="(c, i) in draft.checks" :key="i" class="stack">
      <div class="page-head">
        <strong>{{ i + 1 }}. {{ checkTypeNames[c.type] }}</strong
        ><button class="button" @click="remove(i)">Remove check</button>
      </div>
      <FormField v-slot="{ field }" label="Check name"
        ><input v-bind="field" v-model="c.name"
      /></FormField>
      <label v-if="c.path !== undefined" class="field">File path<input v-model="c.path" /></label>
      <label v-if="c.paths" class="field"
        >Allowed paths, one per line<textarea
          :value="c.paths.join('\n')"
          @change="c.paths = lines($event)"
        />
      </label>
      <label v-if="c.pattern !== undefined" class="field"
        >Pattern<input v-model="c.pattern"
      /></label>
      <template v-if="c.type === 'file_json_equals'">
        <FormField v-slot="{ field }" label="JSON Pointer"
          ><input v-bind="field" v-model="c.pointer"
        /></FormField>
        <FormField v-slot="{ field }" label="Expected JSON value">
          <textarea v-bind="field" :value="JSON.stringify(c.expected)" @change="json($event, i)" />
        </FormField>
        <p v-if="invalid.has(i)" role="alert">Enter valid JSON.</p>
      </template>
      <label v-else-if="typeof c.expected === 'string'" class="field"
        >Expected value<textarea v-model="c.expected" />
      </label>
      <template v-if="c.test_files">
        <FormField v-slot="{ field }" label="Command"
          ><input v-bind="field" v-model="c.command"
        /></FormField>
        <FileFields v-model="c.test_files" label="Hidden tests" />
        <p class="muted">Added after the agent finishes.</p>
      </template>
      <div class="page-actions">
        <label
          >Weight <input v-model.number="c.weight" class="input" type="number" min="0" step="any"
        /></label>
        <label><input v-model="c.required" type="checkbox" />Required</label>
      </div>
    </div>
    <div class="page-actions">
      <select v-model="type" class="input" aria-label="Check type">
        <option v-for="(label, id) in checkTypeNames" :key="id" :value="id">
          {{ label }}{{ id === 'final_answer_equals' ? ' (exact match)' : '' }}
        </option></select
      ><button class="button" @click="draft.checks.push(blankCheck(type))">Add check</button>
    </div>
    <div role="group" aria-label="Pass condition" class="stack">
      <h2>Pass condition</h2>
      <ChoiceButtons :choices="rules" :chosen="draft.scoring.rule" @choose="chooseRule" />
    </div>
    <template v-if="draft.scoring.rule === 'weighted'">
      <FormField v-slot="{ field }" label="Task pass mark (%)"
        ><input v-bind="field" v-model.number="draft.scoring.passMark" type="number"
      /></FormField>
      <FormField v-slot="{ field }" label="Rubric weight"
        ><input v-bind="field" v-model.number="draft.scoring.rubricWeight" type="number" step="any"
      /></FormField>
      <p>
        Passed check weights plus the rubric weight times its score fraction, divided by total
        weight. Every required check and criterion must pass.
      </p>
    </template>
  </AppCard>
</template>
