<script setup lang="ts">
import { X } from '@lucide/vue';
import AppCard from '../ui/AppCard.vue';
import CheckField from '../ui/CheckField.vue';
import DataTable from '../ui/DataTable.vue';
import FormField from '../ui/FormField.vue';
import StateLine from '../ui/StateLine.vue';
import type { Assessment } from './draft';

/** What the judge is told, the criteria it marks, and the replies that prove the rubric works. */
defineProps<{ prompts: { prompt: string }[] }>();
const draft = defineModel<Assessment>({ required: true });
function add() {
  draft.value.criteria.push({
    id: crypto.randomUUID(),
    text: '',
    weight: 1,
    required: false,
    passExample: '',
    failExample: '',
  });
  if (draft.value.scoring.rule === 'weighted' && !draft.value.scoring.rubricWeight)
    draft.value.scoring.rubricWeight = 1;
}
function remove(index: number) {
  draft.value.criteria.splice(index, 1);
  if (!draft.value.criteria.length && draft.value.scoring.rule === 'weighted')
    draft.value.scoring.rubricWeight = 0;
}
</script>
<template>
  <AppCard title="Judge context">
    <div class="fields context">
      <div class="field">
        <span class="label">Question, from the task</span>
        <p v-for="(s, i) in prompts" :key="i" class="quoted">{{ s.prompt }}</p>
      </div>
      <FormField v-slot="{ field }" label="Reasoning, why an answer is right">
        <textarea v-bind="field" v-model="draft.reasoning" rows="4" />
      </FormField>
      <FormField v-slot="{ field }" label="Answer, an example that passes">
        <textarea v-bind="field" v-model="draft.answer.finalAnswer" rows="4" />
      </FormField>
    </div>
  </AppCard>
  <AppCard title="Criteria">
    <DataTable v-if="draft.criteria.length" fixed :min-width="760">
      <thead>
        <tr>
          <th scope="col">Criterion</th>
          <th scope="col" class="weight">Weight</th>
          <th scope="col">Pass example</th>
          <th scope="col">Fail example</th>
          <th scope="col" class="action"><span class="hidden-text">Remove</span></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(c, i) in draft.criteria" :key="c.id">
          <td>
            <div class="criterion">
              <b>{{ i + 1 }}.</b>
              <textarea v-model="c.text" aria-label="Criterion" rows="3" />
            </div>
          </td>
          <td>
            <div class="stack">
              <input
                v-model.number="c.weight"
                aria-label="Criterion weight"
                type="number"
                step="any"
              />
              <CheckField v-model="c.required" label="Required" />
            </div>
          </td>
          <td v-for="example in ['passExample', 'failExample'] as const" :key="example">
            <textarea
              v-model="c[example]"
              :aria-label="example === 'passExample' ? 'Pass example' : 'Fail example'"
              rows="3"
            />
            <StateLine v-if="!c[example].trim()" class="missing" tone="warn"
              >Example missing</StateLine
            >
          </td>
          <td class="action">
            <button
              class="button"
              :aria-label="'Remove criterion ' + (i + 1)"
              title="Remove criterion"
              @click="remove(i)"
            >
              <X :size="14" aria-hidden="true" />
            </button>
          </td>
        </tr></tbody
    ></DataTable>
    <p v-else class="muted">No criteria yet. A judge marks a reply against each one.</p>
    <div class="toolbar">
      <button class="button" @click="add">Add criterion</button>
      <FormField v-slot="{ field }" label="Pass mark (%)"
        ><input
          v-bind="field"
          v-model.number="draft.passMark"
          class="mark"
          type="number"
          min="1"
          max="100"
      /></FormField>
      <span class="muted">of the total weight</span>
    </div>
  </AppCard>
  <AppCard title="Validation replies">
    <p class="muted">Every good reply must pass the rubric, and every bad one must fail it.</p>
    <div class="columns even">
      <div v-for="key in ['goodReplies', 'badReplies'] as const" :key="key" class="stack">
        <div v-for="(_, i) in draft.answer[key]" :key="i">
          <FormField
            v-slot="{ field }"
            :label="(key === 'goodReplies' ? 'Good' : 'Bad') + ' reply ' + (i + 1)"
          >
            <textarea v-bind="field" v-model="draft.answer[key][i]" rows="3" />
          </FormField>
          <button class="link remove" @click="draft.answer[key].splice(i, 1)">Remove reply</button>
        </div>
        <button class="button" @click="draft.answer[key].push('')">
          Add {{ key === 'goodReplies' ? 'good' : 'bad' }} reply
        </button>
      </div>
    </div>
  </AppCard>
</template>

<style scoped>
.context {
  --field-width: 260px;
}

.quoted + .quoted {
  margin-top: 6px;
}

td {
  vertical-align: top;
}

td :is(textarea, input[type='number']) {
  width: 100%;
}

.weight {
  width: 116px;
}

.action {
  width: 44px;
  text-align: right;
}

.action .button {
  padding: 0 8px;
}

.criterion {
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr);
  align-items: start;
}

.criterion b {
  padding-top: 6px;
}

.remove,
.missing {
  margin-top: 4px;
}

.toolbar .mark {
  width: 74px;
}
</style>
