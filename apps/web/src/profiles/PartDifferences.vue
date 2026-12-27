<script setup lang="ts">
import { computed } from 'vue';
import DataTable from '../ui/DataTable.vue';
import type { Part } from './version-drafts';

/** Two versions of one thing beside each other, with only the parts that differ. */
const props = defineProps<{ before: Part[]; after: Part[]; left: string; right: string }>();
const rows = computed(() => {
  const textOf = (parts: Part[], name: string) => parts.find((part) => part.name === name)?.text;
  return [...new Set([...props.before, ...props.after].map(({ name }) => name))]
    .map((name) => ({
      name,
      old: textOf(props.before, name),
      now: textOf(props.after, name),
    }))
    .filter(({ old, now }) => old !== now);
});
</script>
<template>
  <p v-if="!rows.length" class="muted">No differences.</p>
  <DataTable v-else fixed>
    <thead>
      <tr>
        <th scope="col" class="part">Part</th>
        <th scope="col">{{ left }}</th>
        <th scope="col">{{ right }}</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="{ name, old, now } in rows" :key="name">
        <th scope="row">{{ name }}</th>
        <td>
          <div v-if="old" class="quoted">{{ old }}</div>
          <span v-else class="muted">None</span>
        </td>
        <td>
          <div v-if="now" class="quoted new">{{ now }}</div>
          <span v-else class="muted">None</span>
        </td>
      </tr>
    </tbody>
  </DataTable>
</template>
<style scoped>
.part {
  width: 104px;
}

td,
tbody th {
  vertical-align: top;
  overflow-wrap: anywhere;
}

/* Both sides stay in view on a phone. */
@media (max-width: 860px) {
  .part {
    width: 84px;
  }

  .quoted {
    padding: 6px 8px;
  }
}
</style>
