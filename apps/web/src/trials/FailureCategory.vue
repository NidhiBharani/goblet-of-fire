<script setup lang="ts">
import { categorySchema, labelSchema, type Category } from '@goblet/api/failures';
import type { TrialAnswer } from '@goblet/api/trial';
import { ref } from 'vue';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import ErrorNote from '../ui/ErrorNote.vue';
import StateBadge from '../ui/StateBadge.vue';
import { categoryNames } from './categories';
const props = defineProps<{
  projectId: string;
  trialId: string;
  category: Category;
  suggestion: TrialAnswer['suggestion'];
}>();
const emit = defineEmits<{ saved: [] }>();
const session = useSession();
const editing = ref(false),
  chosen = ref<Category>(props.category),
  note = ref('');
const { busy, run, failure } = useAction();
function save(value: Category, reason?: string) {
  return run(async () => {
    await callApi(
      'PUT',
      '/projects/' + props.projectId + '/trials/' + props.trialId + '/category',
      { body: { category: value, note: reason || undefined }, answer: labelSchema },
    );
    editing.value = false;
    note.value = '';
    emit('saved');
  });
}
</script>
<template>
  <div class="stack">
    <div class="page-actions">
      <StateBadge tone="neutral">{{ categoryNames[category] }}</StateBadge>
      <span v-if="category === 'unknown' && !suggestion" class="muted">No suggestion</span>
    </div>
    <div v-if="suggestion">
      <b>AI suggestion · {{ categoryNames[suggestion.category] }}</b>
      <p v-for="item in suggestion.evidence" :key="item.position + item.quote">
        Event {{ item.position }} · <q>{{ item.quote }}</q>
      </p>
    </div>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    <template v-if="holds(session, 'trial.label', projectId)">
      <form v-if="editing" class="stack" @submit.prevent="save(chosen, note)">
        <label class="stack"
          >Category<select v-model="chosen">
            <option v-for="value in categorySchema.options" :key="value" :value="value">
              {{ categoryNames[value] }}
            </option>
          </select></label
        >
        <label class="stack"
          >Note (optional)<textarea v-model.trim="note" maxlength="5000" />
        </label>
        <div class="page-actions">
          <button class="button primary" :disabled="busy">Save category</button
          ><button type="button" class="button" @click="editing = false">Cancel</button>
        </div>
      </form>
      <div v-else class="page-actions">
        <button
          v-if="suggestion && category !== suggestion.category"
          class="button"
          :disabled="busy"
          @click="save(suggestion.category)"
        >
          Accept
        </button>
        <button
          class="button"
          :disabled="busy"
          @click="
            chosen = category;
            editing = true;
          "
        >
          Classify
        </button>
      </div>
    </template>
  </div>
</template>
<style scoped>
.stack {
  min-width: 0;
  overflow-wrap: anywhere;
}
select,
textarea {
  max-width: 100%;
}
</style>
