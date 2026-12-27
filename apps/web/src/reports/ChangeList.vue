<script setup lang="ts">
import { computed } from 'vue';
import type { z } from 'zod';
import ValueChange from '../ui/ValueChange.vue';
import { counted } from '../ui/words';
import { sayChanges, type differences } from './trail';

/** What changed between two versions: the name of each part, its old value and the new one. */
const props = defineProps<{ changes: z.infer<typeof differences> }>();
const MOST = 6;
const rows = computed(() => sayChanges(props.changes));
</script>

<template>
  <dl>
    <template v-for="(row, i) in rows.slice(0, MOST)" :key="i">
      <dt class="muted">{{ row.name }}</dt>
      <dd>
        <template v-if="row.words">{{ row.words }}</template>
        <ValueChange v-else :before="row.before" :after="row.after" />
      </dd>
    </template>
  </dl>
  <details v-if="rows.length > MOST">
    <summary>{{ counted(rows.length - MOST, 'more change') }}</summary>
    <dl>
      <template v-for="(row, i) in rows.slice(MOST)" :key="i">
        <dt class="muted">{{ row.name }}</dt>
        <dd>
          <template v-if="row.words">{{ row.words }}</template>
          <ValueChange v-else :before="row.before" :after="row.after" />
        </dd>
      </template>
    </dl>
  </details>
</template>

<style scoped>
dl {
  display: grid;
  grid-template-columns: 120px minmax(0, 1fr);
  gap: 3px 10px;
  margin: 0;
}

dt,
dd {
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
}

summary + dl {
  margin-top: 4px;
}

@media (max-width: 860px) {
  dl {
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
  }

  dd + dt {
    margin-top: 6px;
  }
}
</style>
