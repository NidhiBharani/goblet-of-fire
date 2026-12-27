<script setup lang="ts">
/** The few figures a page is about, side by side in one card. */
defineProps<{ figures: { name: string; value: string; unit?: string; note?: string }[] }>();
</script>

<template>
  <dl class="card">
    <div v-for="{ name, value, unit, note } in figures" :key="name">
      <dt class="muted">{{ name }}</dt>
      <dd>
        <b>{{ value }}</b> <span v-if="unit" class="muted">{{ unit }}</span>
      </dd>
      <dd v-if="note" class="muted">{{ note }}</dd>
    </div>
  </dl>
</template>

<style scoped>
dl {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
  gap: 1px;
  margin: 0;
  padding: 0;
  overflow: hidden;
  background: var(--border);
}

div {
  padding: 11px 14px 12px;
  background: var(--surface);
}

dd {
  margin: 0;
}

b {
  font-size: 22px;
  line-height: 1.25;
  letter-spacing: -0.02em;
}
</style>
