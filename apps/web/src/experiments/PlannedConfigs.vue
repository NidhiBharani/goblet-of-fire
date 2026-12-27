<script setup lang="ts">
import DataTable from '../ui/DataTable.vue';

/** The table of the configs of a plan: a row for each, with its composition and its `difference`. */
defineProps<{
  /** Each row ends with a button in a cell of class `action`. */ actions?: boolean;
}>();
</script>

<template>
  <DataTable class="configs" fixed>
    <thead>
      <tr>
        <th scope="col" class="which">Config</th>
        <th scope="col">Composition</th>
        <th scope="col">Changed from baseline</th>
        <th v-if="actions" scope="col" class="action"><span class="hidden-text">Action</span></th>
      </tr>
    </thead>
    <tbody>
      <slot />
    </tbody>
  </DataTable>
</template>

<style scoped>
.configs :deep(table) {
  min-width: 560px;
}

.which {
  width: 40%;
}

.action,
.configs :deep(.action) {
  width: 44px;
  text-align: right;
}

/* On a phone the parts of a config stand under each other, and nothing is out of view. */
@media (max-width: 860px) {
  .configs :deep(:is(table, tbody)) {
    display: block;
    min-width: 0;
  }

  thead {
    display: none;
  }

  .configs :deep(tbody > tr) {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    padding: 8px 0;
  }

  .configs :deep(tbody > tr > *) {
    grid-column: 1;
    padding: 2px 0;
  }

  .configs :deep(tbody > tr > .action) {
    grid-area: 1 / 2;
    width: auto;
    padding-left: 8px;
  }

  .configs :deep(.difference::before) {
    content: 'Changed from baseline: ';
    color: var(--muted);
  }
}
</style>
