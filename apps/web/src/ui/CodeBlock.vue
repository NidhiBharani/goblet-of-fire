<script setup lang="ts">
/**
 * Code, a command or a file as it is. Long lines scroll, or wrap when `wrap` is set. `marked` are the
 * lines something here is about, by number from 0.
 */
defineProps<{ text: string; label?: string; wrap?: boolean; marked?: Set<number> | undefined }>();
</script>

<template>
  <pre class="mono" :class="{ wrap }" tabindex="0" :aria-label="label"><template v-if="marked?.size"
      ><template v-for="(line, i) in text.split('\n')" :key="i"
        ><mark v-if="marked.has(i)">{{ line + '\n' }}</mark
        ><template v-else>{{ line + '\n' }}</template></template
      ></template
    ><template v-else>{{ text }}</template></pre>
</template>

<style scoped>
pre {
  max-height: var(--code-height, 420px);
  margin: 0;
  padding: 10px 12px;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
  line-height: 1.55;
}

mark {
  color: inherit;
  background: var(--warn-bg);
  font-weight: 600;
}

.wrap {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
</style>
