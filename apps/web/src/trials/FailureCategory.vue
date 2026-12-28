<script setup lang="ts">
import { categorySchema, labelSchema, type Category } from '@goblet/api/failures';
import type { TrialAnswer } from '@goblet/api/trial';
import { computed, ref } from 'vue';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import StateBadge from '../ui/StateBadge.vue';
import { categoryNames, descriptions } from './categories';
/** The failure category of a trial, and choosing another. The slot takes the place of its badge in a list. */
const props = defineProps<{
  projectId: string;
  trialId: string;
  category: Category;
  suggestion: TrialAnswer['suggestion'];
}>();
const emit = defineEmits<{ saved: [] }>();
const session = useSession();
const mayLabel = computed(() => holds(session.value, 'trial.label', props.projectId));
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
    <div class="split">
      <div class="what">
        <slot
          ><StateBadge tone="neutral">{{ categoryNames[category] }}</StateBadge>
          <span v-if="category === 'unknown' && !suggestion" class="muted"
            >No suggestion</span
          ></slot
        >
      </div>
      <div v-if="mayLabel && !editing" class="page-actions">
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
    </div>
    <div v-if="suggestion">
      <p><span class="muted">AI suggestion:</span> {{ categoryNames[suggestion.category] }}</p>
      <p v-for="item in suggestion.evidence" :key="item.position + item.quote" class="muted">
        Event {{ item.position }}: <q class="mono">{{ item.quote }}</q>
      </p>
    </div>
    <form v-if="mayLabel && editing" class="stack" @submit.prevent="save(chosen, note)">
      <FormField v-slot="{ field }" label="Category" :hint="descriptions[chosen]">
        <select v-bind="field" v-model="chosen">
          <option v-for="value in categorySchema.options" :key="value" :value="value">
            {{ categoryNames[value] }}
          </option>
        </select>
      </FormField>
      <FormField v-slot="{ field }" label="Note (optional)">
        <textarea v-bind="field" v-model.trim="note" rows="2" maxlength="5000" />
      </FormField>
      <div class="page-actions">
        <button class="button primary" :disabled="busy">Save category</button
        ><button type="button" class="button" @click="editing = false">Cancel</button>
      </div>
    </form>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  </div>
</template>

<style scoped>
.stack {
  min-width: 0;
  overflow-wrap: anywhere;
}

.split {
  flex-wrap: nowrap;
}

.what {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  min-width: 0;
}
</style>
