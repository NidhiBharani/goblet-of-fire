<script setup lang="ts">
import ActionNote from '../ui/ActionNote.vue';
import FormField from '../ui/FormField.vue';
import AppNote from '../ui/AppNote.vue';
import AppCard from '../ui/AppCard.vue';
import VersionActions from './VersionActions.vue';
import { computed, nextTick, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { z } from 'zod';
import { isRubricResult, type RubricResult } from '@goblet/contracts';
import {
  measureNames,
  networkPolicyNames,
  privateDraftSchema,
  taskListSchema,
  taskVersionSchema,
  type TaskSummary,
  type TaskVersionAnswer,
} from '@goblet/api/task';
import { agentListSchema } from '@goblet/api/agent';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import { callApi, Refusal } from '../api/call-api';
import ErrorNote from '../ui/ErrorNote.vue';
import PageHead from '../ui/PageHead.vue';
import PageTabs from '../ui/PageTabs.vue';
import LoadingState from '../ui/LoadingState.vue';
import DataTable from '../ui/DataTable.vue';
import FileFields from './FileFields.vue';
import CheckFields from './CheckFields.vue';
import RubricFields from './RubricFields.vue';
import RubricMarks from './RubricMarks.vue';
import { editorSchema, lines, type Editor } from './draft';
import { modes, explanation } from './modes';
import { parts, describe } from './parts';

const props = defineProps<{ projectId: string; taskId: string; rubric?: boolean }>();
const router = useRouter();
const base = computed(() => '/projects/' + props.projectId);
const path = computed(() => base.value + '/tasks/' + props.taskId);
const { data: agents, failure: agentError } = useAnswer(
  () => base.value + '/agents',
  agentListSchema,
);
const { busy, run, failure, notice } = useAction();
const task = ref<TaskSummary>(),
  draft = ref<Editor>(),
  note = ref(''),
  invalid = ref(false);
const basedOn = ref<string | null>(null),
  newer = ref<TaskVersionAnswer>(),
  problems = ref<Refusal['problems']>();
const latest = ref<TaskVersionAnswer>();
const impact = computed(() => {
  const previous = newer.value ?? latest.value;
  const current = draft.value;
  if (!previous || !current) return 'No earlier results.';
  const changed = parts.filter((part) => describe(previous, part) !== describe(current, part));
  if (changed.includes('question')) return 'Rerun this task. The question changed.';
  if (!changed.length) return 'No change to earlier results.';
  return changed.every((part) => part === 'checks')
    ? 'Rescore saved replies for free.'
    : 'Rescore saved replies.';
});
const reply = ref('');
const tryResult = z.object({
  rubric: z.custom<RubricResult>(isRubricResult).nullable(),
  realModel: z.string().nullable(),
  judgeCalibrated: z.boolean(),
});
const result = ref<z.infer<typeof tryResult>>();
let originalMode: TaskSummary['reviewMode'] | undefined;
watch(
  path,
  () =>
    run(async () => {
      draft.value = undefined;
      newer.value = undefined;
      result.value = undefined;
      note.value = '';
      reply.value = '';
      problems.value = undefined;
      const t = (await callApi('GET', base.value + '/tasks', { answer: taskListSchema })).find(
        (x) => x.taskId === props.taskId,
      );
      if (!t) throw new Refusal(404, 'Task not found.', undefined);
      const saved = await callApi(t.hasMyDraft ? 'GET' : 'POST', path.value + '/draft', {
        answer: privateDraftSchema,
        body: t.hasMyDraft ? undefined : { fromVersionId: t.versionId },
      });
      latest.value = t.versionId
        ? await callApi('GET', base.value + '/task-versions/' + t.versionId, {
            answer: taskVersionSchema,
          })
        : undefined;
      basedOn.value = saved.basedOnVersionId;
      task.value = t;
      originalMode = t.reviewMode;
      draft.value = editorSchema.parse(saved.content);
      if (router.currentRoute.value.hash === '#review-mode') {
        await nextTick();
        document.querySelector<HTMLInputElement>('#review-mode input:checked')?.focus();
      }
    }),
  { immediate: true },
);
watch(
  draft,
  () => {
    result.value = undefined;
    notice.value = undefined;
  },
  { deep: true },
);
async function persist() {
  const t = task.value,
    d = draft.value;
  if (!t || !d || invalid.value)
    throw new Refusal(422, 'Correct the check before saving.', undefined);
  const limits = Object.fromEntries(
    Object.entries(d.limits).map(([key, value]) => [key, value === '' ? null : value]),
  );
  await callApi('PUT', path.value + '/draft', {
    body: { ...d, limits, allowedDomains: d.networkPolicy === 'limited' ? d.allowedDomains : [] },
    answer: privateDraftSchema,
  });
  await callApi('PATCH', path.value, {
    body: {
      name: t.name,
      agentId: t.agent.id,
      tags: t.tags,
      ...(originalMode === t.reviewMode ? {} : { reviewMode: t.reviewMode }),
    },
    answer: z.object({ id: z.string() }),
  });
  originalMode = t.reviewMode;
}
function save(version: boolean) {
  return run(async () => {
    problems.value = undefined;
    try {
      await persist();
      if (!version) return 'Draft saved.';
      if (!note.value.trim()) return 'Give a reason for this version.';
      const saved = await callApi('POST', path.value + '/versions', {
        answer: taskVersionSchema,
        body: { note: note.value, basedOnVersionId: newer.value?.versionId ?? basedOn.value },
      });
      await router.push(base.value + '/tasks/' + saved.versionId);
    } catch (error) {
      if (error instanceof Refusal) {
        if (error.problems) {
          problems.value = error.problems;
          return;
        }
        if (error.versionId) {
          newer.value = await callApi('GET', base.value + '/task-versions/' + error.versionId, {
            answer: taskVersionSchema,
          });
          return;
        }
      }
      throw error;
    }
  });
}
function tryReply() {
  return run(async () => {
    await persist();
    result.value = await callApi('POST', base.value + '/rubric-tries', {
      answer: tryResult,
      body: { taskId: props.taskId, reply: reply.value },
      limitMs: 120000,
    });
  });
}
</script>
<template>
  <ErrorNote v-if="agentError">{{ agentError }}</ErrorNote>
  <ActionNote v-if="!draft" :failure />
  <LoadingState v-if="busy && !draft" />
  <template v-if="task && draft">
    <PageHead :title="task.name"
      ><template #breadcrumb
        ><RouterLink :to="base + '/tasks'">Tasks</RouterLink> / {{ task.key }}</template
      >
      <span class="muted">Private draft</span>
      <template #actions
        ><div class="page-actions">
          <button class="button" :disabled="busy" @click="save(false)">Save draft</button>
          <input
            v-model="note"
            class="input"
            aria-label="Reason for version"
            placeholder="Reason for version"
          />
          <button class="button primary" :disabled="busy" @click="save(true)">
            {{ newer ? 'Save over newer version' : 'Save version' }}
          </button>
          <ActionNote :failure :notice /></div
      ></template>
    </PageHead>
    <AppNote>Effect on results · {{ impact }}</AppNote>
    <ErrorNote v-if="problems"
      ><p v-for="(problem, i) in problems" :key="i">
        {{ problem.field }} · {{ problem.message }}
      </p></ErrorNote
    >
    <AppCard v-if="newer" title="Version differences"
      ><AppNote tone="warn" announce
        >A newer version was saved. Review the differences before saving again.</AppNote
      >
      <DataTable fixed
        ><thead>
          <tr>
            <th>Part</th>
            <th>Version {{ newer.number }}</th>
            <th>My draft</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="part in parts" :key="part">
            <th>{{ part }}</th>
            <td class="quoted">{{ describe(newer, part) }}</td>
            <td class="quoted">
              {{
                describe(newer, part) === describe(draft, part)
                  ? 'Unchanged'
                  : describe(draft, part)
              }}
            </td>
          </tr>
        </tbody></DataTable
      >
    </AppCard>
    <PageTabs label="Task"
      ><RouterLink :to="path + '/edit'">Definition</RouterLink
      ><RouterLink :to="path + '/rubric'">Rubric</RouterLink
      ><RouterLink v-if="task.versionId" :to="path + '/versions'">Versions</RouterLink></PageTabs
    >
    <div class="columns">
      <div class="column">
        <RubricFields v-if="rubric" v-model="draft" />
        <template v-else>
          <AppCard title="Prompt"
            ><template #aside>
              <button class="button" @click="draft.sessions.push({ prompt: '' })">
                Add session
              </button>
            </template>
            <div v-for="(s, i) in draft.sessions" :key="i" class="field">
              <label>Session {{ i + 1 }}<textarea v-model="s.prompt" rows="4" /></label>
              <button
                v-if="draft.sessions.length > 1"
                class="button"
                @click="draft.sessions.splice(i, 1)"
              >
                Remove session
              </button>
            </div>
            <FileFields v-model="draft.startingFiles" label="Starting files" />
          </AppCard>
          <AppCard title="Reference solution">
            <FormField v-slot="{ field }" label="Final answer">
              <textarea v-bind="field" v-model="draft.answer.finalAnswer" />
            </FormField>
            <FileFields v-model="draft.answer.files" label="Solution files" />
            <FormField v-slot="{ field }" label="Removed files, one per line">
              <textarea
                v-bind="field"
                :value="draft.answer.removedFiles.join('\n')"
                @change="draft.answer.removedFiles = lines($event)"
              />
            </FormField>
          </AppCard>
          <AppCard title="Limits and tags">
            <div class="page-actions">
              <label
                v-for="(label, key) in {
                  steps: 'Steps',
                  minutes: 'Minutes',
                  memoryGb: 'Memory (GB)',
                }"
                :key="key"
                class="field"
                >{{ label
                }}<input
                  v-model.number="draft.limits[key]"
                  type="number"
                  step="any"
                  placeholder="Inherit"
              /></label>
            </div>
            <label
              >Network policy
              <select v-model="draft.networkPolicy" class="input">
                <option v-for="(label, id) in networkPolicyNames" :key="id" :value="id">
                  {{ label }}
                </option>
              </select></label
            >
            <label v-if="draft.networkPolicy === 'limited'" class="field"
              >Allowed domains, one per line<textarea
                :value="draft.allowedDomains.join('\n')"
                @change="draft.allowedDomains = lines($event)"
              />
            </label>
            <FormField v-slot="{ field }" label="Name"
              ><input v-bind="field" v-model="task.name"
            /></FormField>
            <label
              >Agent
              <select v-model="task.agent.id" class="input">
                <option v-for="a in agents" :key="a.id" :value="a.id">{{ a.name }}</option>
              </select></label
            >
            <FormField v-slot="{ field }" label="Focus"
              ><input v-bind="field" v-model="task.tags.focus"
            /></FormField>
            <label
              >Measures
              <select v-model="task.tags.measures" class="input">
                <option v-for="(label, id) in measureNames" :key="id" :value="id">
                  {{ label }}
                </option>
              </select></label
            >
          </AppCard></template
        >
      </div>
      <div class="column">
        <AppCard v-if="rubric" title="Test result">
          <FormField v-slot="{ field }" label="Reply">
            <textarea v-bind="field" v-model="reply" rows="4" />
          </FormField>
          <button class="button" :disabled="busy || !reply" @click="tryReply">
            Save draft and try reply
          </button>
          <p v-if="result && !result.judgeCalibrated">Judge not calibrated</p>
          <RubricMarks
            v-if="result?.rubric"
            :result="result.rubric"
            :criteria="draft.criteria"
            :model="result.realModel"
          />
          <ErrorNote v-else-if="result">The judge gave no usable marks.</ErrorNote>
        </AppCard>
        <VersionActions
          v-if="rubric && task.versionId"
          :key="task.versionId"
          :project-id
          :version-id="task.versionId"
        />
        <CheckFields v-show="!rubric" v-model="draft" @invalid="invalid = $event" />
        <AppCard id="review-mode" title="Review mode">
          <div class="page-actions">
            <label v-for="(label, id) in modes" :key="id"
              ><input v-model="task.reviewMode" type="radio" :value="id" />{{ label }}</label
            >
          </div>
          <p>{{ explanation[task.reviewMode] }}</p>
          <p class="muted">Save a version to validate it and prepare it for use.</p>
          <RouterLink v-if="task.versionId" class="link" :to="base + '/tasks/' + task.versionId"
            >Open version {{ task.number }}</RouterLink
          >
        </AppCard>
      </div>
    </div>
  </template>
</template>
