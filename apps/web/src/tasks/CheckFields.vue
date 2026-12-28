<script setup lang="ts">
import { X } from '@lucide/vue';
import { ref } from 'vue';
import { z } from 'zod';
import type { CheckType } from '@goblet/api/task';
import AppCard from '../ui/AppCard.vue';
import CheckField from '../ui/CheckField.vue';
import ChoiceButtons from '../ui/ChoiceButtons.vue';
import FormField from '../ui/FormField.vue';
import { blankCheck, lines, type Assessment } from './draft';
import FileFields from './FileFields.vue';
import { checkTypeNames } from './check-types';
const draft = defineModel<Assessment>({ required: true });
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
function chooseRule(rule: Assessment['scoring']['rule']) {
  if (rule === draft.value.scoring.rule) return;
  draft.value.scoring =
    rule === 'weighted'
      ? { rule, passMark: 80, rubricWeight: draft.value.criteria.length ? 1 : 0 }
      : { rule };
}
</script>
<template>
  <AppCard title="Graders">
    <p v-if="!draft.checks.length" class="muted">
      {{ draft.criteria.length ? 'The rubric is the only grader.' : 'No graders yet.' }}
    </p>
    <ol v-else class="rows">
      <li v-for="(c, i) in draft.checks" :key="i" class="stack">
        <div class="split">
          <h3>{{ i + 1 }}. {{ checkTypeNames[c.type] }}</h3>
          <button
            class="button remove"
            :aria-label="'Remove check ' + (i + 1)"
            title="Remove check"
            @click="remove(i)"
          >
            <X :size="14" aria-hidden="true" />
          </button>
        </div>
        <FormField v-slot="{ field }" label="Check name"
          ><input v-bind="field" v-model="c.name"
        /></FormField>
        <FormField v-if="c.path !== undefined" v-slot="{ field }" label="File path"
          ><input v-bind="field" v-model="c.path" class="mono"
        /></FormField>
        <FormField v-if="c.paths" v-slot="{ field }" label="Allowed paths, one per line">
          <textarea
            v-bind="field"
            class="mono"
            :value="c.paths.join('\n')"
            @change="c.paths = lines($event)"
          />
        </FormField>
        <FormField v-if="c.pattern !== undefined" v-slot="{ field }" label="Pattern"
          ><input v-bind="field" v-model="c.pattern" class="mono"
        /></FormField>
        <template v-if="c.type === 'file_json_equals'">
          <FormField v-slot="{ field }" label="JSON Pointer"
            ><input v-bind="field" v-model="c.pointer" class="mono"
          /></FormField>
          <FormField
            v-slot="{ field }"
            label="Expected JSON value"
            :error="invalid.has(i) ? 'Enter valid JSON.' : undefined"
          >
            <textarea
              v-bind="field"
              class="mono"
              :value="JSON.stringify(c.expected)"
              @change="json($event, i)"
            />
          </FormField>
        </template>
        <FormField
          v-else-if="typeof c.expected === 'string'"
          v-slot="{ field }"
          label="Expected value"
        >
          <textarea v-bind="field" v-model="c.expected" class="mono" />
        </FormField>
        <template v-if="c.test_files">
          <FormField v-slot="{ field }" label="Command"
            ><input v-bind="field" v-model="c.command" class="mono"
          /></FormField>
          <FileFields v-model="c.test_files" label="Hidden tests" />
          <p class="muted">Added after the agent finishes.</p>
        </template>
        <div class="weight">
          <FormField v-slot="{ field }" label="Weight"
            ><input v-bind="field" v-model.number="c.weight" type="number" min="0" step="any"
          /></FormField>
          <CheckField v-model="c.required" label="Required" />
        </div>
      </li>
    </ol>
    <div class="add">
      <select v-model="type" aria-label="Check type">
        <option v-for="(label, id) in checkTypeNames" :key="id" :value="id">
          {{ label }}
        </option></select
      ><button class="button" @click="draft.checks.push(blankCheck(type))">Add check</button>
    </div>
    <h3>Pass condition</h3>
    <ChoiceButtons
      label="Pass condition"
      :choices="rules"
      :chosen="draft.scoring.rule"
      @choose="chooseRule"
    />
    <template v-if="draft.scoring.rule === 'weighted'">
      <div class="fields">
        <FormField v-slot="{ field }" label="Task pass mark (%)"
          ><input v-bind="field" v-model.number="draft.scoring.passMark" type="number"
        /></FormField>
        <FormField v-slot="{ field }" label="Rubric weight"
          ><input
            v-bind="field"
            v-model.number="draft.scoring.rubricWeight"
            type="number"
            step="any"
        /></FormField>
      </div>
      <p class="muted">
        The weight of the checks that pass, plus the rubric’s weight times its score, as a share of
        all weight. Every required check and criterion must pass.
      </p>
    </template>
  </AppCard>
</template>

<style scoped>
.rows > li:first-child {
  padding-top: 0;
}

.remove {
  padding: 0 8px;
}

.fields {
  --field-width: 110px;
}

.weight {
  display: grid;
  grid-template-columns: 110px minmax(0, 1fr);
  align-items: end;
  gap: 14px;
}

/* In line with the middle of the field beside it. */
.weight > :last-child {
  padding-bottom: 5px;
}

.add {
  display: flex;
  gap: 8px;
}

.add select {
  flex: 1;
  min-width: 0;
}
</style>
