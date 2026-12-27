<script setup lang="ts">
import { ref } from 'vue';
import type { ReviewDetail } from '@goblet/api/reviews';
import { validationSchema } from '@goblet/api/task';
import { taskParts } from '@goblet/api/trail';
import { useAnswer } from '../api/use-answer';
import DataTable from '../ui/DataTable.vue';
import AppCard from '../ui/AppCard.vue';
import StateBadge from '../ui/StateBadge.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import { checkTypeNames } from '../tasks/check-types';
const props = defineProps<{ review: ReviewDetail; base: string }>();
const full = ref(false);
const { data: validation, failure } = useAnswer(
  () => props.base + '/task-versions/' + props.review.versionId + '/validation',
  validationSchema.nullable(),
);
function describe(value: unknown): string {
  if (Array.isArray(value)) return value.map(describe).join('\n') || 'None';
  if (value && typeof value === 'object')
    return Object.entries(value)
      .map(([key, item]) => key + ' · ' + describe(item))
      .join('\n');
  return typeof value === 'string'
    ? value || 'None'
    : typeof value === 'number' || typeof value === 'boolean'
      ? String(value)
      : 'None';
}
function links(kind: string, id: string) {
  return props.review.links
    .filter((l) => l.kind === kind && l.id === id)
    .map(
      (l) =>
        '“' +
        l.words +
        '” · ' +
        (l.file ??
          'Prompt ' +
            String(
              (props.review.task?.sessions.findIndex((s) => s.prompt.includes(l.words)) ?? 0) + 1,
            )),
    )
    .join(', ');
}
</script>
<template>
  <template v-if="review.previousId">
    <AppCard title="Changes"
      ><template #aside
        ><button class="link" @click="full = !full">
          {{ full ? 'View changes' : 'View full task' }}
        </button></template
      >
      <template v-if="!full">
        <div v-for="change in review.changes" :key="change.part" class="stack">
          <b>{{ change.part }}</b>
          <div class="columns even">
            <div>
              Version {{ review.previousNumber }}
              <p class="quoted">{{ describe(change.old) }}</p>
            </div>
            <div>
              Version {{ review.number }}
              <p class="quoted">{{ describe(change.new) }}</p>
            </div>
          </div>
        </div>
        <p>
          Unchanged ·
          {{
            taskParts.filter((part) => !review.changes.some((c) => c.part === part)).join(', ') ||
            'None'
          }}
        </p>
      </template></AppCard
    >
  </template>
  <template v-if="review.task && (full || !review.previousId)">
    <AppCard title="Prompt">
      <p v-for="(s, i) in review.task.sessions" :key="i" class="quoted">{{ s.prompt }}</p>
      <b>Purpose</b>
      <p>{{ review.task.reasoning || 'No reasoning supplied' }}</p>
      <details>
        <summary>Network, limits and scoring</summary>
        <p class="quoted">
          {{
            describe({
              network: review.task.networkPolicy,
              domains: review.task.allowedDomains,
              limits: review.task.limits,
              scoring: review.task.scoring,
            })
          }}
        </p>
      </details>
      <b>Starting files</b>
      <p v-if="!review.task.startingFiles.length" class="muted">None</p>
      <details v-for="f in review.task.startingFiles" :key="f.path">
        <summary class="mono">{{ f.path }}</summary>
        <p class="quoted mono">{{ f.content }}</p>
      </details>
    </AppCard>
    <AppCard v-if="review.task.criteria.length" title="Rubric">
      <template #aside>Pass mark {{ review.task.passMark }}%</template>
      <DataTable>
        <thead>
          <tr>
            <th>Criterion</th>
            <th class="number">Weight</th>
            <th>Source</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(c, i) in review.task.criteria" :key="c.id">
            <th scope="row">
              <details>
                <summary>{{ i + 1 }}. {{ c.text }}{{ c.required ? ' · Required' : '' }}</summary>
                <p>Pass · {{ c.passExample || 'None' }}</p>
                <p>Fail · {{ c.failExample || 'None' }}</p>
              </details>
              <StateBadge
                v-if="
                  review.findings.some((f) => f.reason.startsWith(c.id + ' was marked both ways'))
                "
                tone="warn"
                >Marked both ways</StateBadge
              >
            </th>
            <td class="number">{{ c.weight }}</td>
            <td>
              <template v-if="links('criterion', c.id)">{{ links('criterion', c.id) }}</template>
              <StateBadge v-else tone="warn">Unlinked criterion</StateBadge>
            </td>
          </tr>
        </tbody>
      </DataTable>
    </AppCard>
    <AppCard v-if="review.task.checks.length" title="Graders">
      <DataTable>
        <thead>
          <tr>
            <th>Grader</th>
            <th>Target</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="c in review.task.checks" :key="c.name">
            <th scope="row">
              <details>
                <summary>{{ checkTypeNames[c.type] }}</summary>
                <p class="quoted">{{ describe(c) }}</p>
              </details>
            </th>
            <td>
              {{ c.name }}
              <span v-if="links('check', c.name)" class="muted">{{
                links('check', c.name)
              }}</span><StateBadge v-else tone="warn">Unlinked grader</StateBadge>
            </td>
          </tr>
        </tbody>
      </DataTable>
    </AppCard>
    <AppCard title="Reference solution">
      <p v-if="review.task.answer.finalAnswer" class="quoted">
        {{ review.task.answer.finalAnswer }}
      </p>
      <details v-for="f in review.task.answer.files" :key="f.path">
        <summary class="mono">{{ f.path }}</summary>
        <p class="quoted mono">{{ f.content }}</p>
      </details>
      <p v-if="review.task.answer.removedFiles.length">
        Removed · {{ review.task.answer.removedFiles.join(', ') }}
      </p>
    </AppCard>
    <AppCard title="Validation"
      ><ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      <div v-for="v in validation?.checks" :key="v.name">
        <StateBadge :tone="v.outcome === 'passed' ? 'good' : 'warn'"
          >{{ v.name.replaceAll('_', ' ') }} · {{ v.outcome.replaceAll('_', ' ') }}</StateBadge
        >
        {{ v.detail }}
      </div>
    </AppCard>
  </template>
</template>
