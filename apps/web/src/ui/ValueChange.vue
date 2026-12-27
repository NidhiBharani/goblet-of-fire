<script setup lang="ts">
/** An old value and the new one. Without an old one it is a first value. */
defineProps<{ before: string | null | undefined; after: string | null | undefined }>();
</script>

<template>
  <span class="change">
    <template v-if="before != null"
      ><span class="hidden-text">Before: </span><del>{{ before }}</del>
      <span aria-hidden="true"> → </span></template
    ><span class="hidden-text">After: </span><ins v-if="after != null">{{ after }}</ins
    ><span v-else class="muted">Removed</span>
  </span>
</template>

<style scoped>
.change {
  overflow-wrap: anywhere;
  white-space: pre-line;
}

del {
  color: var(--muted);
  text-decoration-color: var(--bad-solid);
}

ins {
  padding: 0 4px;
  border-radius: 3px;
  background: var(--good-bg);
  font-weight: 500;
  text-decoration: none;
  box-decoration-break: clone;
}
</style>
