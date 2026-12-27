<script setup lang="ts">
import ShareBar from './charts/ShareBar.vue';
import SparkLine from './charts/SparkLine.vue';

/** The few figures a page is about, side by side in one card. The slot is what stands below them. */
defineProps<{
  figures: {
    name: string;
    value: string;
    unit?: string;
    note?: string;
    /** Marks the figure with its colour in the chart below. */
    colour?: string;
    /** Its values so far, the oldest first and this one last. */
    trend?: { values: number[]; colour: string } | undefined;
    /** How much of a limit is used, from 0 to 1, with a line at `mark`. */
    share?: { value: number; mark?: number | undefined } | undefined;
  }[];
}>();
</script>

<template>
  <section class="card">
    <dl>
      <div v-for="{ name, value, unit, note, colour, share, trend } in figures" :key="name">
        <dt class="muted">
          <i v-if="colour" :style="{ background: colour }" aria-hidden="true"></i>{{ name }}
        </dt>
        <dd class="value">
          <span
            ><b>{{ value }}</b> <span v-if="unit" class="muted">{{ unit }}</span></span
          >
          <SparkLine
            v-if="trend && trend.values.length > 1"
            class="trend"
            :values="trend.values"
            :colour="trend.colour"
          />
        </dd>
        <dd v-if="share" class="share">
          <ShareBar :share="share.value" :mark="share.mark" thin />
        </dd>
        <dd v-if="note" class="muted">{{ note }}</dd>
      </div>
    </dl>
    <footer v-if="$slots.default"><slot /></footer>
  </section>
</template>

<style scoped>
.card {
  padding: 0;
  overflow: hidden;
}

dl {
  display: flex;
  flex-wrap: wrap;
  gap: 1px;
  margin: 0;
  background: var(--border);
}

footer {
  padding: 12px 14px;
  border-top: 1px solid var(--border);
}

dt {
  display: flex;
  align-items: center;
  gap: 6px;
}

i {
  flex: none;
  width: 9px;
  height: 9px;
  border-radius: 50%;
}

/* The figures of a last row that is not full share its width, so that no cell is left empty. */
div {
  flex: 1 1 150px;
  min-width: 0;
  padding: 11px 14px 12px;
  background: var(--surface);
}

dd {
  margin: 0;
}

.value {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.trend {
  flex: 0 1 88px;
  min-width: 40px;
  margin-right: 4px;
}

.share {
  padding: 4px 0 3px;
}

b {
  font-size: 22px;
  line-height: 1.25;
  letter-spacing: -0.02em;
}
</style>
