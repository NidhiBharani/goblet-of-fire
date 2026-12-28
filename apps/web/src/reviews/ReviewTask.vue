<script setup lang="ts">
import { reviewTargets, type ReviewDetail } from '@goblet/api/reviews';
import { validationSchema } from '@goblet/api/task';
import { taskParts } from '@goblet/api/trail';
import { computed, ref } from 'vue';
import { useAnswer } from '../api/use-answer';
import { checkTypeNames } from '../tasks/check-types';
import { editorSchema } from '../tasks/draft';
import FileList from '../tasks/FileList.vue';
import CheckTarget from '../tasks/CheckTarget.vue';
import { validationName, validationResult } from '../tasks/validation';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import MarkedText from '../ui/MarkedText.vue';
import StateLine from '../ui/StateLine.vue';
import { inWords } from '../ui/words';
import PartChanges from './PartChanges.vue';
import { asText } from './review';

/** What is reviewed: what changed since the version reviewed before, or the whole task. */
const props = defineProps<{ review: ReviewDetail; base: string }>();
const full = ref(false);
const {
  data: validation,
  failure,
  retry,
} = useAnswer(
  () => props.base + '/task-versions/' + props.review.versionId + '/validation',
  validationSchema.nullable(),
);
const unchanged = computed(() =>
  taskParts.filter((part) => !props.review.changes.some((c) => c.part === part)),
);
/** The words the open findings are about, to mark them where they stand. */
const disputed = computed(() =>
  props.review.findings.flatMap(({ decision, suggestion }) =>
    suggestion && (!decision || decision === 'change') ? [suggestion.old] : [],
  ),
);
/** The AI has not finished, so nobody has looked for what each grader rests on. */
const unread = computed(() => ['ai_running', 'ai_failed'].includes(props.review.state));
const groups = computed(() => {
  const task = props.review.task;
  if (!task) return [];
  const targets = reviewTargets(task);
  const parsed = editorSchema.parse(task);
  return [...parsed.steps, parsed]
    .map((item, index) => {
      const labels = targets.filter((t) => t.index === index);
      return {
        ...item,
        name: index === parsed.steps.length ? 'Task' : 'Step ' + String(index + 1),
        criteria: item.criteria.map((c, i) => ({
          ...c,
          id: labels.filter((t) => t.kind === 'criterion')[i]?.id ?? c.id,
        })),
        checks: item.checks.map((c, i) => ({
          ...c,
          name: labels.filter((t) => t.kind === 'check')[i]?.id ?? c.name,
        })),
      };
    })
    .filter((item) => item.criteria.length || item.checks.length || item.reasoning);
});
function sourceOf(kind: 'criterion' | 'check', id: string): string {
  const sessions = props.review.task?.steps ?? [];
  return props.review.links
    .filter((l) => l.kind === kind && l.id === id)
    .map(({ words, file }) => {
      const session = sessions.findIndex((s) => s.prompt.includes(words)) + 1;
      return `${file ?? (sessions.length > 1 ? `Step ${String(session)}` : 'Prompt')}: “${words}”`;
    })
    .join(', ');
}
</script>
<template>
  <template v-if="review.previousId">
    <AppCard v-if="!full" title="Changes">
      <PartChanges :review="review" />
      <p v-if="!review.changes.length" class="muted">Nothing changed in the task.</p>
    </AppCard>
    <AppCard :title="full ? 'Full task' : 'Unchanged'"
      ><template #aside
        ><button class="link" @click="full = !full">
          {{ full ? 'View changes' : 'View full task' }}
        </button></template
      >
      <p v-if="full" class="muted">Version {{ review.number }} as it was sent.</p>
      <template v-else>
        <StateLine v-for="part in unchanged" :key="part" tone="good">{{ inWords(part) }}</StateLine>
        <p v-if="!unchanged.length" class="muted">Every part changed.</p>
      </template>
    </AppCard>
  </template>
  <template v-if="review.task && (full || !review.previousId)">
    <AppCard title="Prompt">
      <template v-for="(s, i) in review.task.steps" :key="i">
        <h3>Step {{ i + 1 }} · Session {{ s.session }}</h3>
        <p class="muted">
          Weight {{ s.weight }}{{ s.required ? ' · Required' : ''
          }}{{ s.stopOnFailure ? ' · Stop on failure' : ''
          }}{{ i ? (s.resetWorkspace ? ' · Reset workspace' : ' · Keep workspace') : '' }}
        </p>
        <FileList v-if="s.files.length" :files="s.files" />
        <p class="quoted"><MarkedText :text="s.prompt" :words="disputed" /></p>
      </template>
      <template v-if="review.task.startingFiles.length">
        <h3>Starting files</h3>
        <FileList :files="review.task.startingFiles" />
      </template>
      <p v-else class="muted">No starting files.</p>
    </AppCard>
    <template v-for="group in groups" :key="group.name">
      <AppCard v-if="group.criteria.length" title="Rubric">
        <template #aside>{{ group.name }} · Pass mark {{ group.passMark }}%</template>
        <DataTable>
          <thead>
            <tr>
              <th scope="col">Criterion</th>
              <th scope="col" class="number">Weight</th>
              <th scope="col" class="source">Source</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(c, i) in group.criteria" :key="c.id">
              <th scope="row">
                {{ i + 1 }}. <MarkedText :text="c.text" :words="disputed" />
                <span v-if="c.required" class="muted"> Required</span>
                <details>
                  <summary class="muted">Examples</summary>
                  <p>Pass: {{ c.passExample || 'none' }}</p>
                  <p>Fail: {{ c.failExample || 'none' }}</p>
                </details>
                <StateLine
                  v-if="
                    review.findings.some((f) => f.reason.startsWith(c.id + ' was marked both ways'))
                  "
                  tone="warn"
                  >Marked both ways</StateLine
                >
              </th>
              <td class="number">{{ c.weight }}</td>
              <td>
                <template v-if="sourceOf('criterion', c.id)">{{
                  sourceOf('criterion', c.id)
                }}</template>
                <span v-else-if="unread" class="muted">Not checked</span>
                <StateLine v-else tone="warn">Unlinked criterion</StateLine>
              </td>
            </tr>
          </tbody>
        </DataTable>
      </AppCard>
      <AppCard v-if="group.checks.length" title="Graders"
        ><template #aside>{{ group.name }}</template>
        <DataTable>
          <thead>
            <tr>
              <th scope="col">Grader</th>
              <th scope="col">Target</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="c in group.checks" :key="c.name">
              <th scope="row">
                {{ c.name }}
                <div class="muted">{{ checkTypeNames[c.type] }}</div>
              </th>
              <td>
                <CheckTarget :check="c" />
                <span v-if="sourceOf('check', c.name)" class="muted">{{
                  sourceOf('check', c.name)
                }}</span>
                <span v-else-if="unread" class="muted">Not checked</span>
                <StateLine v-else tone="warn">Unlinked grader</StateLine>
              </td>
            </tr>
          </tbody>
        </DataTable>
      </AppCard>
      <AppCard title="Reference solution">
        <template #aside>{{ group.name }}</template>
        <p v-if="group.answer.finalAnswer" class="quoted">{{ group.answer.finalAnswer }}</p>
        <FileList :files="group.answer.files" />
        <p v-if="group.answer.removedFiles.length">
          Removes {{ group.answer.removedFiles.join(', ') }}
        </p>
        <p v-for="(reply, i) in group.answer.goodReplies" :key="'good' + i">
          Good reply {{ i + 1 }} · {{ reply }}
        </p>
        <p v-for="(reply, i) in group.answer.badReplies" :key="'bad' + i">
          Bad reply {{ i + 1 }} · {{ reply }}
        </p>
      </AppCard>
    </template>
    <AppCard title="Purpose">
      <p v-for="group in groups" :key="group.name">
        <b>{{ group.name }}</b> · {{ group.reasoning || 'The author gave no reasoning.' }}
      </p>
      <p>
        Overall pass mark {{ review.task.overallPassMark }}%{{
          review.task.checks.length || review.task.criteria.length
            ? ' · Task weight ' + review.task.taskWeight
            : ''
        }}
      </p>
      <details>
        <summary>Network and limits</summary>
        <p class="as-is">
          {{
            asText(review, 'question', {
              startingFiles: [],
              networkPolicy: review.task.networkPolicy,
              allowedDomains: review.task.allowedDomains,
              limits: review.task.limits,
            })
          }}
        </p>
      </details>
    </AppCard>
    <AppCard
      v-if="!review.previousId && review.changes.length"
      :title="'Changes since version ' + review.previousNumber"
    >
      <PartChanges :review="review" />
    </AppCard>
    <AppCard title="Validation"
      ><ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
      <p v-else-if="validation === null" class="muted">Not run.</p>
      <StateLine
        v-for="v in validation?.checks"
        :key="String(v.step) + v.name"
        :tone="validationResult(v).tone"
        :state="v.outcome === 'passed' ? undefined : validationResult(v).text"
        >{{ v.step ? 'Step ' + v.step : 'Task' }} · {{ validationName(v.name)
        }}<span v-if="v.outcome !== 'passed'" class="muted">. {{ v.detail }}</span></StateLine
      >
    </AppCard>
  </template>
</template>

<style scoped>
.source {
  width: 34%;
}

th,
td {
  vertical-align: top;
  overflow-wrap: anywhere;
}

.as-is {
  margin-top: 4px;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

summary.muted {
  font-weight: 400;
}
</style>
