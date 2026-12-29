<script setup lang="ts">
import {
  measureNames,
  networkPolicyNames,
  privateDraftSchema,
  taskListSchema,
  taskVersionSchema,
  type TaskSummary,
  type TaskVersionAnswer,
} from '@goblet/api/task';
import { isRubricResult, type RubricResult } from '@goblet/contracts';
import { checks, recordSchema, type ReviewRecord } from '@goblet/api/reviews';
import { titles } from '../reviews/review';
import ValueChange from '../ui/ValueChange.vue';
import { computed, nextTick, ref, watch } from 'vue';
import { onBeforeRouteLeave, useRouter } from 'vue-router';
import { z } from 'zod';
import { callApi, Refusal } from '../api/call-api';
import { useAction } from '../api/use-action';
import ActionNote from '../ui/ActionNote.vue';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import ChoiceButtons from '../ui/ChoiceButtons.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import PageTabs from '../ui/PageTabs.vue';
import StateBadge from '../ui/StateBadge.vue';
import StateLine from '../ui/StateLine.vue';
import { inWords } from '../ui/words';
import ItemActions from '../project-settings/ItemActions.vue';
import { holds, useSession } from '../access/session';
import CopyTask from './CopyTask.vue';
import ShareDialog from '../sharing/ShareDialog.vue';
import StartTrial from '../trials/StartTrial.vue';
import StepFields from './StepFields.vue';
import CheckFields from './CheckFields.vue';
import { editorSchema, lines, type Editor } from './draft';
import FileFields from './FileFields.vue';
import { explanation, modeChoices } from './modes';
import { describe, parts, placeOf } from './parts';
import RubricFields from './RubricFields.vue';
import RubricMarks from './RubricMarks.vue';
import VersionActions from './VersionActions.vue';

const props = defineProps<{ projectId: string; taskId: string; rubric?: boolean }>();
const router = useRouter();
const session = useSession();
const copying = ref(false);
let initial = '';
const edits = () =>
  JSON.stringify([draft.value, task.value?.name, task.value?.tags, task.value?.reviewMode]);
async function refreshTask() {
  const updated = (await callApi('GET', base.value + '/tasks', { answer: taskListSchema })).find(
    (t) => t.taskId === props.taskId,
  );
  if (updated && task.value) {
    task.value.disabled = updated.disabled;
    task.value.name = updated.name;
  }
}

const base = computed(() => '/projects/' + props.projectId);
const path = computed(() => base.value + '/tasks/' + props.taskId);
const { busy, run, failure, notice } = useAction();
const task = ref<TaskSummary>(),
  draft = ref<Editor>(),
  note = ref(''),
  noteError = ref<string>(),
  invalid = ref(false);
const basedOn = ref<string | null>(null),
  newer = ref<TaskVersionAnswer>(),
  problems = ref<Refusal['problems']>();
const latest = ref<TaskVersionAnswer>();
const advice = ref<ReviewRecord | null>();
const selected = ref(0);
const assessment = computed(() => draft.value?.steps[selected.value] ?? draft.value);
watch(selected, () => {
  result.value = undefined;
  reply.value = '';
});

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
      noteError.value = undefined;
      const t = (await callApi('GET', base.value + '/tasks', { answer: taskListSchema })).find(
        (x) => x.taskId === props.taskId,
      );
      if (!t) throw new Refusal(404, 'Task not found.', undefined);
      const saved = await callApi(
        'GET',
        path.value + '/draft' + (t.versionId ? '?fromVersionId=' + t.versionId : ''),
        {
          answer: privateDraftSchema.extend({
            oracleAdvice: recordSchema.nullish(),
            preview: z.boolean().optional(),
          }),
        },
      );
      t.hasMyDraft = !saved.preview;
      latest.value = t.versionId
        ? await callApi('GET', base.value + '/task-versions/' + t.versionId, {
            answer: taskVersionSchema,
          })
        : undefined;
      basedOn.value = saved.basedOnVersionId;
      task.value = t;
      originalMode = t.reviewMode;
      draft.value = editorSchema.parse(saved.content);
      advice.value = saved.oracleAdvice;
      initial = edits();
      const index = Number(router.currentRoute.value.query.step);
      selected.value =
        Number.isInteger(index) && index >= -1 && index < draft.value.steps.length
          ? index
          : props.rubric && draft.value.criteria.length
            ? -1
            : 0;
      if (router.currentRoute.value.hash === '#review-mode') {
        await nextTick();
        document.querySelector<HTMLButtonElement>('#review-mode [aria-pressed="true"]')?.focus();
      }
    }),
  { immediate: true },
);
watch(
  draft,
  (current, previous) => {
    if (current === previous) advice.value = null;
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
  const limits = (values: object) =>
    Object.fromEntries(
      Object.entries(values).map(([key, value]) => [key, value === '' ? null : value]),
    );
  if (!t.hasMyDraft) {
    await callApi('POST', path.value + '/draft', {
      body: { fromVersionId: basedOn.value },
      answer: privateDraftSchema,
      createOnly: true,
    });
    t.hasMyDraft = true;
  }
  await callApi('PUT', path.value + '/draft', {
    body: {
      ...d,
      sessions: d.steps.map(({ prompt }) => ({ prompt })),
      steps: d.steps.map((step) => ({ ...step, limits: limits(step.limits) })),
      limits: limits(d.limits),
      allowedDomains: d.networkPolicy === 'limited' ? d.allowedDomains : [],
    },
    answer: privateDraftSchema,
  });
  await callApi('PATCH', path.value, {
    body: {
      name: t.name,
      tags: t.tags,
      ...(originalMode === t.reviewMode ? {} : { reviewMode: t.reviewMode }),
    },
    answer: z.object({ id: z.string() }),
  });
  originalMode = t.reviewMode;
  initial = edits();
}
onBeforeRouteLeave(async (to) => {
  if (
    !draft.value ||
    edits() === initial ||
    ![path.value + '/edit', path.value + '/rubric'].includes(to.path)
  )
    return;
  let saved = false;
  await run(async () => {
    await persist();
    saved = true;
  });
  return saved;
});
watch(note, () => {
  noteError.value = undefined;
});
async function save(version: boolean) {
  await run(async () => {
    problems.value = undefined;
    noteError.value = undefined;
    try {
      await persist();
      if (!version) return 'Draft saved.';
      if (!note.value.trim()) {
        noteError.value = 'Give a reason to save a version.';
        return 'Draft saved.';
      }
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
  if (noteError.value) document.querySelector<HTMLInputElement>('.reason input')?.focus();
}
function tryReply() {
  return run(async () => {
    await persist();
    result.value = await callApi('POST', base.value + '/rubric-tries', {
      answer: tryResult,
      body: {
        taskId: props.taskId,
        reply: reply.value,
        ...(selected.value >= 0 ? { step: selected.value + 1 } : {}),
      },
      limitMs: 120000,
    });
  });
}
const limitNames = { steps: 'Steps', minutes: 'Minutes', memoryGb: 'Memory (GB)' };
</script>
<template>
  <ActionNote v-if="!draft" :failure />
  <LoadingState v-if="busy && !draft" />
  <template v-if="task && draft && assessment">
    <PageHead :title="task.name"
      ><template #breadcrumb
        ><RouterLink :to="base + '/tasks'">Tasks</RouterLink> / {{ task.key }}</template
      >
      <template #state
        ><StateBadge v-if="task.hasMyDraft" tone="neutral" sign="waiting">Private draft</StateBadge>
        <StateBadge v-if="task.disabled" tone="warn">Disabled</StateBadge></template
      >
      <span class="muted">{{
        !latest
          ? 'Not saved as a version yet'
          : basedOn === latest.versionId
            ? `Based on version ${latest.number}`
            : `Based on a version before ${latest.number}`
      }}</span>
      <template #actions
        ><div class="page-actions reason">
          <FormField label="Reason for version" :error="noteError">
            <template #default="{ field }"><input v-bind="field" v-model="note" /></template>
            <template #action>
              <button class="button" :disabled="busy" @click="save(false)">Save draft</button>
              <button class="button primary" :disabled="busy" @click="save(true)">
                {{ newer ? 'Save over newer version' : 'Save version' }}
              </button>
            </template>
          </FormField>
        </div></template
      >
    </PageHead>
    <div class="page-actions">
      <ItemActions
        :id="taskId"
        :name="task.name"
        kind="task"
        :owner-id="task.ownerId"
        :disabled="task.disabled"
        :project-id
        list
        @changed="refreshTask"
        @removed="router.push(base + '/tasks')"
      />
      <template v-if="latest">
        <button class="button" type="button" @click="copying = true">Copy task</button>
        <ShareDialog :id="latest.versionId" :project-id type="task" />
        <StartTrial
          v-if="!task.disabled && holds(session, 'experiment.run', projectId)"
          :project-id
          :task-version-id="latest.versionId"
        />
        <RouterLink class="link" :to="base + '/tasks/' + latest.versionId"
          >Saved version {{ latest.number }}</RouterLink
        >
      </template>
    </div>
    <CopyTask v-if="copying && latest" :project-id :task="latest" @close="copying = false" />
    <PageTabs label="Task"
      ><RouterLink :to="{ path: path + '/edit', query: { step: selected } }">Definition</RouterLink
      ><RouterLink :to="{ path: path + '/rubric', query: { step: selected } }">Rubric</RouterLink
      ><RouterLink v-if="task.versionId" :to="path + '/versions'">Versions</RouterLink></PageTabs
    >
    <ActionNote :failure :notice />
    <AppCard v-if="advice?.ai?.answers" title="Oracle feedback">
      <template #aside>Private draft</template>
      <p v-for="check in checks" :key="check">
        <b>{{ titles[check] }}</b> · {{ advice.ai.answers[check] }}
      </p>
      <p v-if="!advice.findings.length" class="muted">No issues found.</p>
      <div v-for="finding in advice.findings" :key="finding.id" class="stack">
        <StateLine tone="warn">{{ finding.reason }}</StateLine>
        <ValueChange
          v-if="finding.suggestion"
          :before="finding.suggestion.old"
          :after="finding.suggestion.new || null"
        />
      </div>
    </AppCard>
    <template v-if="problems">
      <ErrorNote>
        <b>The version was not saved.</b>
        <p v-for="(problem, i) in problems" :key="i">
          {{ placeOf(problem.field) }}: {{ problem.message }}
        </p>
      </ErrorNote>
    </template>
    <AppCard v-if="newer" title="Version differences"
      ><AppNote tone="warn" announce
        >A newer version was saved. Review the differences before saving again.</AppNote
      >
      <DataTable fixed :min-width="620"
        ><thead>
          <tr>
            <th scope="col" class="part">Part</th>
            <th scope="col">Version {{ newer.number }}</th>
            <th scope="col">My draft</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="part in parts" :key="part">
            <th scope="row">{{ inWords(part) }}</th>
            <td>
              <div class="text">{{ describe(newer, part) }}</div>
            </td>
            <td>
              <span v-if="describe(newer, part) === describe(draft, part)" class="muted"
                >Unchanged</span
              >
              <div v-else class="quoted new">{{ describe(draft, part) }}</div>
            </td>
          </tr>
        </tbody></DataTable
      >
    </AppCard>
    <AppNote v-if="latest || newer"><b>Effect on results.</b> {{ impact }}</AppNote>

    <AppCard v-if="!rubric" title="Shared settings">
      <FormField v-slot="{ field }" label="Overall pass mark (%)"
        ><input
          v-bind="field"
          v-model.number="draft.overallPassMark"
          type="number"
          min="1"
          max="100"
      /></FormField>
      <FileFields v-model="draft.startingFiles" label="Starting files" />
    </AppCard>
    <StepFields
      v-model="draft"
      v-model:selected="selected"
      :memory="task.tags.measures === 'memory'"
      :invalid
    />
    <RubricFields
      v-if="rubric"
      :model-value="assessment"
      :prompts="selected < 0 ? draft.steps : draft.steps.slice(0, selected + 1)"
    />
    <div class="columns" :class="{ even: rubric }">
      <div class="column">
        <template v-if="!rubric">
          <AppCard title="Reference solution">
            <FormField v-slot="{ field }" label="Final answer">
              <textarea v-bind="field" v-model="assessment.answer.finalAnswer" />
            </FormField>
            <FileFields v-model="assessment.answer.files" label="Solution files" />
            <FormField v-slot="{ field }" label="Removed files, one per line">
              <textarea
                v-bind="field"
                class="mono"
                rows="2"
                :value="assessment.answer.removedFiles.join('\n')"
                @change="assessment.answer.removedFiles = lines($event)"
              />
            </FormField>
            <p class="muted">Hidden from the harness and Engineers.</p>
          </AppCard>
          <AppCard title="Limits and tags">
            <FormField v-slot="{ field }" label="Name"
              ><input v-bind="field" v-model="task.name"
            /></FormField>
            <div class="fields">
              <FormField v-slot="{ field }" label="Task set">
                <input v-bind="field" :value="task.taskSetName" readonly />
              </FormField>
              <FormField v-slot="{ field }" label="Focus"
                ><input v-bind="field" v-model="task.tags.focus"
              /></FormField>
              <FormField v-slot="{ field }" label="Measures"
                ><select v-bind="field" v-model="task.tags.measures">
                  <option v-for="(label, id) in measureNames" :key="id" :value="id">
                    {{ label }}
                  </option>
                </select></FormField
              >
              <FormField
                v-for="(label, key) in limitNames"
                :key="key"
                v-slot="{ field }"
                :label="label"
                ><input
                  v-bind="field"
                  v-model.number="draft.limits[key]"
                  type="number"
                  step="any"
                  placeholder="From the experiment"
              /></FormField>
              <FormField v-slot="{ field }" label="Network policy"
                ><select v-bind="field" v-model="draft.networkPolicy">
                  <option v-for="(label, id) in networkPolicyNames" :key="id" :value="id">
                    {{ label }}
                  </option>
                </select></FormField
              >
            </div>
            <FormField
              v-if="draft.networkPolicy === 'limited'"
              v-slot="{ field }"
              label="Allowed domains, one per line"
            >
              <textarea
                v-bind="field"
                class="mono"
                :value="draft.allowedDomains.join('\n')"
                @change="draft.allowedDomains = lines($event)"
              />
            </FormField>
          </AppCard>
        </template>
        <AppCard v-if="rubric" title="Test result">
          <FormField v-slot="{ field }" label="Reply">
            <textarea v-bind="field" v-model="reply" rows="4" />
          </FormField>
          <button class="button" :disabled="busy || !reply" @click="tryReply">
            Save draft and try reply
          </button>
          <StateLine v-if="result && !result.judgeCalibrated" tone="warn"
            >The judge is not calibrated.</StateLine
          >
          <RubricMarks
            v-if="result?.rubric"
            :result="result.rubric"
            :criteria="assessment.criteria"
            :model="result.realModel"
          />
          <ErrorNote v-else-if="result">The judge gave no usable marks.</ErrorNote>
        </AppCard>
        <AppCard id="review-mode" title="Review mode">
          <ChoiceButtons
            class="review-mode"
            label="Review mode"
            :choices="modeChoices"
            :chosen="task.reviewMode"
            @choose="task.reviewMode = $event"
          />
          <p>{{ explanation[task.reviewMode] }}</p>
          <p class="muted">Save a version to validate it and prepare it for use.</p>
        </AppCard>
      </div>
      <div class="column">
        <!-- Kept while the rubric is open, so that a value it could not read still stops a save. -->
        <CheckFields
          v-show="!rubric"
          :key="selected"
          :model-value="assessment"
          @invalid="invalid = $event"
        />
        <VersionActions
          v-if="task.versionId"
          :key="task.versionId"
          :project-id
          :version-id="task.versionId"
        />
      </div>
    </div>
  </template>
</template>

<style scoped>
.part {
  width: 110px;
}

td {
  vertical-align: top;
}

.text {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

/* Two and two, where the four do not fit in one row. */
@media (max-width: 480px) {
  .column .review-mode {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    width: 100%;
  }
}
</style>
