<script setup lang="ts">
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
</script>
<template>
  <section class="card stack">
    <h2>Graders</h2>
    <div v-for="(c, i) in draft.checks" :key="i" class="stack">
      <div class="page-head">
        <strong>{{ i + 1 }}. {{ checkTypeNames[c.type] }}</strong
        ><button class="button" @click="remove(i)">Remove check</button>
      </div>
      <label class="field">Check name<input v-model="c.name" /></label>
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
        <label class="field">JSON Pointer<input v-model="c.pointer" /></label>
        <label class="field"
          >Expected JSON value<textarea
            :value="JSON.stringify(c.expected)"
            @change="json($event, i)"
          />
        </label>
        <p v-if="invalid.has(i)" role="alert">Enter valid JSON.</p>
      </template>
      <label v-else-if="typeof c.expected === 'string'" class="field"
        >Expected value<textarea v-model="c.expected" />
      </label>
      <template v-if="c.test_files">
        <label class="field">Command<input v-model="c.command" /></label>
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
    <h2>Pass condition</h2>
    <div class="page-actions">
      <button
        class="button"
        :aria-pressed="draft.scoring.rule === 'all_must_pass'"
        @click="draft.scoring = { rule: 'all_must_pass' }"
      >
        All graders pass
      </button>
      <button
        class="button"
        :aria-pressed="draft.scoring.rule === 'weighted'"
        @click="
          draft.scoring = {
            rule: 'weighted',
            passMark: 80,
            rubricWeight: draft.criteria.length ? 1 : 0,
          }
        "
      >
        Weighted score
      </button>
    </div>
    <template v-if="draft.scoring.rule === 'weighted'">
      <label class="field"
        >Task pass mark (%)<input v-model.number="draft.scoring.passMark" type="number"
      /></label>
      <label class="field"
        >Rubric weight<input v-model.number="draft.scoring.rubricWeight" type="number" step="any"
      /></label>
      <p>
        Passed check weights plus the rubric weight times its score fraction, divided by total
        weight. Every required check and criterion must pass.
      </p>
    </template>
  </section>
</template>
<style scoped>
button[aria-pressed='true'] {
  background: var(--accent-bg);
  color: var(--accent);
}
</style>
