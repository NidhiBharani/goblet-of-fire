<script setup lang="ts">
import type { ExperimentAnswer } from '@goblet/api/experiment';
import type { Plan } from '@goblet/api/plan';
import type { PlanReview } from '@goblet/api/plan-review';
import { measureNames, type TaskVersionSummary } from '@goblet/api/task';
import { computed, ref } from 'vue';
import { useMayReset } from './may-reset';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import FormField from '../ui/FormField.vue';
import { counted } from '../ui/words';

const props = defineProps<{
  choices: ExperimentAnswer['taskSetChoices'];
  tasks: TaskVersionSummary[];
  review: PlanReview;
}>();
const mayBeReset = useMayReset();
const plan = defineModel<Plan>('plan', { required: true });

/** Whether each planned task is a main task. A task that is not in it is not used. */
const planned = computed(
  () => new Map(plan.value.tasks.map(({ taskVersionId, main }) => [taskVersionId, main])),
);
const tagsOf = ({ tags }: TaskVersionSummary) => [tags.focus, measureNames[tags.measures]];
const tags = computed(() => [...new Set(props.tasks.flatMap(tagsOf))].sort());
const tag = ref<string>();
/** A tag that no task in the publication has any more narrows nothing. */
const shown = computed(() => {
  const chosen = tag.value;
  if (chosen === undefined || !tags.value.includes(chosen)) return props.tasks;
  return props.tasks.filter((task) => tagsOf(task).includes(chosen));
});

/** Uses the tasks, as main tasks or not, or leaves them out. The plan keeps the list's order. */
function set(tasks: TaskVersionSummary[], use: 'main' | 'other' | 'no'): void {
  const next = new Map(planned.value);
  for (const { versionId } of tasks) {
    if (use === 'no') next.delete(versionId);
    else next.set(versionId, use === 'main');
  }
  plan.value.tasks = props.tasks.flatMap(({ versionId }) => {
    const main = next.get(versionId);
    return main === undefined ? [] : [{ taskVersionId: versionId, main }];
  });
}

/** Using tasks leaves those that are used already as they are. */
function useAll(tasks: TaskVersionSummary[], checked: boolean): void {
  if (checked) {
    set(
      tasks.filter(({ versionId }) => !planned.value.has(versionId)),
      'other',
    );
  } else set(tasks, 'no');
}

/** A main task is a used one, so marking it uses it. */
function markAll(tasks: TaskVersionSummary[], checked: boolean): void {
  if (checked) set(tasks, 'main');
  else
    set(
      tasks.filter(({ versionId }) => planned.value.get(versionId)),
      'other',
    );
}

const isUsed = ({ versionId }: TaskVersionSummary) => planned.value.has(versionId);
const isMain = ({ versionId }: TaskVersionSummary) => planned.value.get(versionId) === true;
/** One box for all shown tasks: ticked for all, empty for none, and in between for some. */
const allShown = computed(() => {
  const box = (is: (task: TaskVersionSummary) => boolean) => {
    const count = shown.value.filter(is).length;
    const checked = count > 0 && count === shown.value.length;
    return { checked, indeterminate: count > 0 && !checked };
  };
  return { used: box(isUsed), main: box(isMain) };
});

function checkedOf(event: Event): boolean {
  return event.target instanceof HTMLInputElement && event.target.checked;
}

const size = computed(() => {
  const { configCount, mainTaskCount, otherTaskCount, trialCount } = props.review;
  const { main, other } = plan.value.trialsPerTask;
  const tasks = `(${counted(mainTaskCount, 'main task')} × ${counted(main, 'trial')} + ${counted(otherTaskCount, 'other task')} × ${counted(other, 'trial')})`;
  return `${counted(configCount, 'config')} × ${tasks} = ${counted(trialCount, 'trial')}`;
});
</script>

<template>
  <AppCard title="Tasks">
    <FormField v-slot="{ field }" label="Task set version">
      <select v-bind="field" v-model="plan.taskSetVersionId" @change="plan.tasks = []">
        <option :value="null" disabled>Choose a published version</option>
        <option v-for="choice in choices" :key="choice.id" :value="choice.id">
          {{ choice.name }} v{{ choice.number }}
        </option>
      </select>
    </FormField>
    <p>
      Every config runs the same tasks. Main tasks decide the verdict. The others check for
      regressions.
    </p>
    <p v-if="choices.length > 1 && plan.tasks.length" class="muted">
      Changing the version clears the task selection.
    </p>
    <div class="fields numbers">
      <FormField v-slot="{ field }" label="Trials per main task">
        <input
          v-bind="field"
          v-model.number="plan.trialsPerTask.main"
          type="number"
          min="1"
          step="1"
          required
        /><button
          v-if="
            mayBeReset &&
            review.settings.trialsPerMainTask.reset.source === 'project' &&
            review.settings.trialsPerMainTask.source === 'this experiment'
          "
          class="link"
          type="button"
          @click="plan.trialsPerTask.main = review.settings.trialsPerMainTask.reset.value"
        >
          Changed · Reset to {{ review.settings.trialsPerMainTask.reset.value }}
        </button>
      </FormField>
      <FormField v-slot="{ field }" label="Trials per other task">
        <input
          v-bind="field"
          v-model.number="plan.trialsPerTask.other"
          type="number"
          min="1"
          step="1"
          required
        /><button
          v-if="
            mayBeReset &&
            review.settings.trialsPerOtherTask.reset.source === 'project' &&
            review.settings.trialsPerOtherTask.source === 'this experiment'
          "
          class="link"
          type="button"
          @click="plan.trialsPerTask.other = review.settings.trialsPerOtherTask.reset.value"
        >
          Changed · Reset to {{ review.settings.trialsPerOtherTask.reset.value }}
        </button>
      </FormField>
      <FormField v-slot="{ field }" label="Tag">
        <select v-bind="field" v-model="tag">
          <option :value="undefined">All</option>
          <option v-for="name in tags" :key="name" :value="name">{{ name }}</option>
        </select>
      </FormField>
    </div>
    <p>{{ size }}</p>
    <p v-if="tasks.length === 0" class="muted">
      Choose a published task set version to select tasks.
    </p>
    <DataTable v-else class="list" :min-width="570" :max-rows="8">
      <thead>
        <tr>
          <th scope="col">
            <label class="box">
              <input
                type="checkbox"
                aria-label="Use all shown"
                v-bind="allShown.used"
                @change="useAll(shown, checkedOf($event))"
              />
              Used
            </label>
          </th>
          <th scope="col">
            <label class="box">
              <input
                type="checkbox"
                aria-label="Main all shown"
                v-bind="allShown.main"
                @change="markAll(shown, checkedOf($event))"
              />
              Main
            </label>
          </th>
          <th scope="col">Task</th>
          <th scope="col" class="number">Version</th>
          <th scope="col">Tags</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="task in shown" :key="task.versionId">
          <td>
            <input
              type="checkbox"
              :aria-label="`Use ${task.name}`"
              :checked="isUsed(task)"
              @change="useAll([task], checkedOf($event))"
            />
          </td>
          <td>
            <input
              type="checkbox"
              :aria-label="`Main ${task.name}`"
              :checked="isMain(task)"
              @change="markAll([task], checkedOf($event))"
            />
          </td>
          <th scope="row">{{ task.name }}</th>
          <td class="number">{{ task.number }}</td>
          <td>
            {{ task.tags.focus }}
            <p class="muted">{{ measureNames[task.tags.measures] }}</p>
          </td>
        </tr>
      </tbody>
    </DataTable>
    <p v-if="tasks.length" class="muted">
      {{ counted(shown.length, 'task') }} shown, {{ shown.filter(isUsed).length }} used,
      {{ shown.filter(isMain).length }} main
    </p>
  </AppCard>
</template>

<style scoped>
.fields {
  --field-width: 240px;
  gap: 8px;
}

.numbers {
  --field-width: 130px;
  gap: 10px 14px;
}

.list {
  --lines: 2;
}

.box {
  display: flex;
  align-items: center;
  gap: 7px;
}

/* A box in a cell is as high as its line, so that every row is of one height. */
td > input {
  display: block;
}

/* A row has two lines, so only the name may take a second one. */
tbody td {
  white-space: nowrap;
}
</style>
