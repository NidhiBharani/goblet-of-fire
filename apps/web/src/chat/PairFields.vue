<script setup lang="ts">
import type { ConfigPair } from '@goblet/api/config';
import FormField from '../ui/FormField.vue';
type Choice = { versionId: string; name: string; number: number };
defineProps<{ models: Choice[]; harnesses: Choice[] }>();
const pair = defineModel<ConfigPair>({ required: true });
function choose(key: keyof ConfigPair, event: Event) {
  if (event.target instanceof HTMLSelectElement)
    pair.value = { ...pair.value, [key]: event.target.value };
}
</script>
<template>
  <div class="fields">
    <FormField
      v-for="side in [
        { label: 'Model config version', key: 'modelConfigVersionId', items: models },
        { label: 'Harness config version', key: 'harnessConfigVersionId', items: harnesses },
      ] as const"
      :key="side.key"
      v-slot="{ field }"
      :label="side.label"
    >
      <select v-bind="field" :value="pair[side.key]" required @change="choose(side.key, $event)">
        <option disabled value="">Choose a saved version</option>
        <option
          v-if="pair[side.key] && !side.items.some((item) => item.versionId === pair[side.key])"
          disabled
          :value="pair[side.key]"
        >
          Unavailable version
        </option>
        <option v-for="v in side.items" :key="v.versionId" :value="v.versionId">
          {{ v.name }} · v{{ v.number }}
        </option>
      </select>
    </FormField>
  </div>
  <p v-if="!models.length || !harnesses.length" class="muted">
    Save a model config and a harness config in this project first.
  </p>
</template>
