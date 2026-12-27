<script setup lang="ts">
import type { ChangedFiles, TrialComparison } from '@goblet/api/insight';
import { computed } from 'vue';
import AppCard from '../ui/AppCard.vue';
import CodeBlock from '../ui/CodeBlock.vue';
import { changedLines } from './changed-lines';
import { filesLeftOut, omissionWords } from './file-words';

/** What two trials left behind, side by side: the final answers, then each file either one changed. */
const props = defineProps<{ pair: TrialComparison; names: [string, string] }>();

type File = ChangedFiles['files'][number];
/** The text of a side, or in words why there is none. */
interface Side {
  text?: string;
  none?: string;
}
function sideOf(file: File | undefined, trial: TrialComparison['left']): Side {
  const leftOut = filesLeftOut(trial);
  if (leftOut) return { none: leftOut };
  if (!file) return { none: 'Not changed' };
  if (file.change === 'deleted') return { none: 'Deleted' };
  if (file.after === null) return { none: omissionWords(file) };
  return { text: file.after };
}
const answerOf = (trial: TrialComparison['left']): Side => {
  const answer = trial.attempts.at(-1)?.output?.finalAnswer;
  return answer ? { text: answer } : { none: 'No final answer' };
};
const outputs = computed(() => {
  const { left, right, files } = props.pair;
  const paths = new Set([...files.left.files, ...files.right.files].map(({ path }) => path));
  const pairs: { name: string; sides: [Side, Side] }[] = [
    { name: 'final answer', sides: [answerOf(left), answerOf(right)] },
    ...[...paths].sort().map((path): { name: string; sides: [Side, Side] } => ({
      name: path,
      sides: [
        sideOf(
          files.left.files.find((f) => f.path === path),
          left,
        ),
        sideOf(
          files.right.files.find((f) => f.path === path),
          right,
        ),
      ],
    })),
  ];
  return pairs.map(({ name, sides: [a, b] }) => {
    const marks =
      a.text === undefined || b.text === undefined ? undefined : changedLines(a.text, b.text);
    return {
      name,
      same: a.text !== undefined && a.text === b.text,
      sides: [
        { ...a, marked: marks?.[0] },
        { ...b, marked: marks?.[1] },
      ],
    };
  });
});
</script>

<template>
  <AppCard v-for="{ name, same, sides } in outputs" :key="name" :title="'Output: ' + name">
    <template #aside>{{
      same
        ? 'Same in both'
        : sides[0]?.marked?.size || sides[1]?.marked?.size
          ? 'Different lines marked'
          : ''
    }}</template>
    <div class="columns even">
      <div v-for="(side, i) in sides" :key="i">
        <p class="muted">{{ names[i] }}</p>
        <CodeBlock
          v-if="side.text !== undefined"
          :text="side.text"
          :marked="side.marked"
          :label="`${name}, ${names[i] ?? ''}`"
          wrap
        />
        <p v-else>{{ side.none }}</p>
      </div>
    </div>
  </AppCard>
</template>

<style scoped>
.columns p.muted {
  margin-bottom: 4px;
}
</style>
