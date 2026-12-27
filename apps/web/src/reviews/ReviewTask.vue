<script setup lang="ts">
import type { ReviewDetail } from '@goblet/api/reviews';
import { validationSchema } from '@goblet/api/task';
import { taskParts } from '@goblet/api/trail';
import { computed, ref } from 'vue';
import { useAnswer } from '../api/use-answer';
import { checkTypeNames } from '../tasks/check-types';
import { editorSchema } from '../tasks/draft';
import FileList from '../tasks/FileList.vue';
import { describe, type Part } from '../tasks/parts';
import CheckTarget from '../tasks/CheckTarget.vue';
import { validationName, validationResult } from '../tasks/validation';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import MarkedText from '../ui/MarkedText.vue';
import StateLine from '../ui/StateLine.vue';
import { inWords } from '../ui/words';

/** What is reviewed: what changed since the version reviewed before, or the whole task. */
const props = defineProps<{ review: ReviewDetail; base: string }>();
const full = ref(false);
const { data: validation, failure } = useAnswer(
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
const checks = computed(() => editorSchema.safeParse(props.review.task).data?.checks ?? []);
/** A part as it was or is. The task gives what the part alone does not say. */
function asText(part: Part, value: unknown): string {
  const whole = part === 'question' || part === 'criteria';
  const own = whole && value && typeof value === 'object' ? value : { [part]: value };
  const content = editorSchema.safeParse({ ...props.review.task, ...own });
  return content.success ? describe(content.data, part) : JSON.stringify(value);
}
function sourceOf(kind: 'criterion' | 'check', id: string): string {
  const sessions = props.review.task?.sessions ?? [];
  return props.review.links
    .filter((l) => l.kind === kind && l.id === id)
    .map(({ words, file }) => {
      const session = sessions.findIndex((s) => s.prompt.includes(words)) + 1;
      return `${file ?? (sessions.length > 1 ? `Session ${String(session)}` : 'Prompt')}: “${words}”`;
    })
    .join(', ');
}
</script>
<template>
  <template v-if="review.previousId">
    <AppCard v-if="!full" title="Changes">
      <div v-for="change in review.changes" :key="change.part" class="stack change">
        <h3>{{ inWords(change.part) }}</h3>
        <div class="columns even">
          <div class="quoted">
            <div class="muted">Version {{ review.previousNumber }}</div>
            <div>{{ asText(change.part, change.old) }}</div>
          </div>
          <div class="quoted new">
            <div class="muted">Version {{ review.number }}</div>
            <div>{{ asText(change.part, change.new) }}</div>
          </div>
        </div>
      </div>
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
      <template v-for="(s, i) in review.task.sessions" :key="i">
        <h3 v-if="review.task.sessions.length > 1">Session {{ i + 1 }}</h3>
        <p class="quoted"><MarkedText :text="s.prompt" :words="disputed" /></p>
      </template>
      <template v-if="review.task.startingFiles.length">
        <h3>Starting files</h3>
        <FileList :files="review.task.startingFiles" />
      </template>
      <p v-else class="muted">No starting files.</p>
    </AppCard>
    <AppCard v-if="review.task.criteria.length" title="Rubric">
      <template #aside>Pass mark {{ review.task.passMark }}%</template>
      <DataTable>
        <thead>
          <tr>
            <th scope="col">Criterion</th>
            <th scope="col" class="number">Weight</th>
            <th scope="col" class="source">Source</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(c, i) in review.task.criteria" :key="c.id">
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
    <AppCard v-if="review.task.checks.length" title="Graders">
      <DataTable>
        <thead>
          <tr>
            <th scope="col">Grader</th>
            <th scope="col">Target</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="c in checks" :key="c.name">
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
    <AppCard title="Purpose">
      <p>{{ review.task.reasoning || 'The author gave no reasoning.' }}</p>
      <details>
        <summary>Network and limits</summary>
        <p class="as-is">
          {{
            asText('question', {
              sessions: [],
              startingFiles: [],
              networkPolicy: review.task.networkPolicy,
              allowedDomains: review.task.allowedDomains,
              limits: review.task.limits,
            })
          }}
        </p>
      </details>
    </AppCard>
    <AppCard title="Reference solution">
      <p v-if="review.task.answer.finalAnswer" class="quoted">
        {{ review.task.answer.finalAnswer }}
      </p>
      <FileList :files="review.task.answer.files" />
      <p v-if="review.task.answer.removedFiles.length">
        Removes {{ review.task.answer.removedFiles.join(', ') }}
      </p>
    </AppCard>
    <AppCard title="Validation"
      ><ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      <p v-else-if="validation === null" class="muted">Not run.</p>
      <StateLine
        v-for="v in validation?.checks"
        :key="v.name"
        :tone="validationResult(v).tone"
        :state="v.outcome === 'passed' ? undefined : validationResult(v).text"
        >{{ validationName(v.name)
        }}<span v-if="v.outcome !== 'passed'" class="muted">. {{ v.detail }}</span></StateLine
      >
    </AppCard>
  </template>
</template>

<style scoped>
.change {
  gap: 4px;
}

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
