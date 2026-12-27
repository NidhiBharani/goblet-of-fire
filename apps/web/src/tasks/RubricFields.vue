<script setup lang="ts">
import FormField from '../ui/FormField.vue';
import AppCard from '../ui/AppCard.vue';
import type { Editor } from './draft';
import DataTable from '../ui/DataTable.vue';
const draft = defineModel<Editor>({ required: true });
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
    <p v-for="(s, i) in draft.sessions" :key="i" class="quoted">{{ s.prompt }}</p>
    <FormField v-slot="{ field }" label="Reasoning, why an answer is right">
      <textarea v-bind="field" v-model="draft.reasoning" />
    </FormField>
    <FormField v-slot="{ field }" label="Answer, an example that passes">
      <textarea v-bind="field" v-model="draft.answer.finalAnswer" />
    </FormField>
  </AppCard>
  <AppCard title="Criteria">
    <DataTable :min-width="570">
      <thead>
        <tr>
          <th>Criterion</th>
          <th>Weight</th>
          <th>Pass example</th>
          <th>Fail example</th>
          <th />
        </tr>
      </thead>
      <tbody>
        <tr v-for="(c, i) in draft.criteria" :key="c.id">
          <td>
            <label class="field"
              >{{ i + 1 }}<textarea v-model="c.text" aria-label="Criterion" />
            </label>
          </td>
          <td>
            <input
              v-model.number="c.weight"
              class="input"
              style="width: 74px"
              aria-label="Criterion weight"
              type="number"
              step="any"
            /><label><input v-model="c.required" type="checkbox" />Required</label>
          </td>
          <td v-for="field in ['passExample', 'failExample'] as const" :key="field">
            <FormField
              v-slot="{ field: control }"
              :label="field === 'passExample' ? 'Pass example' : 'Fail example'"
              :error="c[field].trim() ? undefined : 'Example missing'"
            >
              <textarea v-bind="control" v-model="c[field]" />
            </FormField>
          </td>
          <td><button class="button" @click="remove(i)">Remove</button></td>
        </tr>
      </tbody></DataTable
    >
    <div class="page-head">
      <button class="button" @click="add">Add criterion</button>
      <label
        >Pass mark (%)
        <input v-model.number="draft.passMark" type="number" min="1" max="100" class="input"
      /></label>
    </div>
  </AppCard>
  <AppCard title="Validation replies">
    <div v-for="key in ['goodReplies', 'badReplies'] as const" :key="key" class="stack">
      <div v-for="(_, i) in draft.answer[key]" :key="i" class="field">
        <label
          >{{ key === 'goodReplies' ? 'Good' : 'Bad' }} reply {{ i + 1
          }}<textarea v-model="draft.answer[key][i]" /></label
        ><button class="button" @click="draft.answer[key].splice(i, 1)">Remove reply</button>
      </div>
      <button class="button" @click="draft.answer[key].push('')">
        Add {{ key === 'goodReplies' ? 'good' : 'bad' }} reply
      </button>
    </div>
  </AppCard>
</template>
