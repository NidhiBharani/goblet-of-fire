<script setup lang="ts">
import ConfigName from '../ui/ConfigName.vue';
import DataTable from '../ui/DataTable.vue';

/** The configs of a plan side by side, the baseline first, with a row for each of their settings. */
defineProps<{ columns: { id: string; label: string; name: string }[] }>();
</script>

<template>
  <DataTable class="grid" fixed :style="{ '--configs': columns.length }">
    <thead>
      <tr>
        <td><span class="hidden-text">Setting</span></td>
        <th v-for="({ id, label, name }, place) in columns" :key="id" scope="col">
          <ConfigName :name="label" :place="place"
            ><span
              ><b>{{ label }}</b
              ><span v-if="name !== label" class="table-preview" :title="name">{{
                name
              }}</span></span
            ></ConfigName
          >
        </th>
      </tr>
    </thead>
    <tbody>
      <slot />
    </tbody>
  </DataTable>
</template>

<style scoped>
.grid :deep(table) {
  min-width: calc(160px + 200px * var(--configs));
}

thead td {
  width: 160px;
  border-bottom: 1px solid var(--border);
}

thead b {
  color: var(--text);
  font-weight: 600;
}

thead th {
  padding: 0 6px 6px;
}

thead .config {
  align-items: flex-start;
}

thead .config :deep(i) {
  margin-top: 5px;
}

.grid :deep(tbody > tr > *) {
  padding: 4px 6px;
  overflow-wrap: anywhere;
  vertical-align: top;
}

/* `--name-top` puts a name in line with the text of a control beside it. */
.grid :deep(tbody th) {
  padding-top: var(--name-top, 4px);
  padding-left: 0;
}

.grid :deep(tbody tr + tr:not(.outcome)) {
  border-top: 0;
}

/* On a phone the name of a setting stands above its values, so that two configs fit. */
@media (max-width: 860px) {
  .grid :deep(table) {
    display: block;
    min-width: calc(150px * var(--configs));
  }

  .grid :deep(:is(thead, tbody)) {
    display: block;
  }

  thead td {
    display: none;
  }

  .grid :deep(tr) {
    display: grid;
    grid-template-columns: repeat(var(--configs), minmax(0, 1fr));
    gap: 0 10px;
  }

  thead th,
  .grid :deep(tbody > tr > *) {
    min-width: 0;
    padding: 2px 0 6px;
  }

  .grid :deep(tbody th) {
    grid-column: 1 / -1;
    padding: 4px 0 0;
  }
}
</style>
