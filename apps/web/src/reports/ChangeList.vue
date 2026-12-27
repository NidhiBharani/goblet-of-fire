<script setup lang="ts">
import { computed } from 'vue';
import type { z } from 'zod';
import ValueChange from '../ui/ValueChange.vue';
import { counted } from '../ui/words';
import ProfileChange from './ProfileChange.vue';
import { sayChanges, type differences } from './trail';

/** What changed between two versions: the name of each part, its old value and the new one. */
const props = defineProps<{
  changes: z.infer<typeof differences>;
  projectId: string;
  /** These are the values of a first version, which has nothing to differ from. */
  first?: boolean;
}>();
const MOST = 6;
const rows = computed(() => sayChanges(props.changes, props.first));
</script>

<template>
  <component
    :is="part.more ? 'details' : 'div'"
    v-for="part in [
      { rows: rows.slice(0, MOST), more: false },
      { rows: rows.slice(MOST), more: true },
    ].filter((one) => one.rows.length)"
    :key="String(part.more)"
  >
    <summary v-if="part.more">{{ counted(part.rows.length, 'more change') }}</summary>
    <dl>
      <template v-for="(row, i) in part.rows" :key="i">
        <dt class="muted">{{ row.name }}</dt>
        <dd>
          <template v-if="row.words">{{ row.words }}</template>
          <ProfileChange v-else-if="row.profiles" :project-id v-bind="row.profiles" />
          <ValueChange v-else :before="row.before" :after="row.after" />
        </dd>
      </template>
    </dl>
  </component>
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
