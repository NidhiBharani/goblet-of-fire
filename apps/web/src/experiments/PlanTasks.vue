<script setup lang="ts">
import type { AgentSummary } from '@goblet/api/agent';
import { plannedComparisons, type Plan } from '@goblet/api/plan';
import type { PlanReview } from '@goblet/api/plan-review';
import { measureNames, type TaskVersionSummary } from '@goblet/api/task';
import { computed, ref } from 'vue';
import { useMayReset } from './may-reset';
import AppCard from '../ui/AppCard.vue';
import CheckOption from '../ui/CheckOption.vue';
import DataTable from '../ui/DataTable.vue';
import FormField from '../ui/FormField.vue';
import { counted } from '../ui/words';

/** The agents an experiment covers, and which of their tasks it uses. */
const props = defineProps<{
  agents: AgentSummary[];
  tasks: TaskVersionSummary[];
  review: PlanReview;
}>();
const mayBeReset = useMayReset();
const plan = defineModel<Plan>('plan', { required: true });

/** Whether each planned task is a main task. A task that is not in it is not used. */
const planned = computed(
  () => new Map(plan.value.tasks.map(({ taskVersionId, main }) => [taskVersionId, main])),
);
const covered = computed(() =>
  props.tasks.filter(({ agent }) => !agent || plan.value.agentIds.includes(agent.id)),
);
const tagsOf = ({ tags }: TaskVersionSummary) => [tags.focus, measureNames[tags.measures]];
const tags = computed(() => [...new Set(covered.value.flatMap(tagsOf))].sort());
const tag = ref<string>();
/** A tag that no covered task has any more narrows nothing. */
const shown = computed(() => {
  const chosen = tag.value;
  if (chosen === undefined || !tags.value.includes(chosen)) return covered.value;
  return covered.value.filter((task) => tagsOf(task).includes(chosen));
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

/** An agent comes with all its tasks, and goes with them. */
function cover(agentId: string, checked: boolean): void {
  const others = plan.value.agentIds.filter((id) => id !== agentId);
  plan.value.agentIds = checked ? [...others, agentId] : others;
  useAll(
    props.tasks.filter(({ agent }) => agent?.id === agentId),
    checked,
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

function requestFor(config: Plan['compared'][number], id: string, event: Event) {
  const others = (config.verdictAgentIds ?? []).filter((agent) => agent !== id);
  config.verdictAgentIds = checkedOf(event) ? [...others, id] : others;
}
const eligible = computed(() =>
  props.agents.filter((agent) => props.review.eligibleAgentIds.includes(agent.id)),
);
const size = computed(() => {
  const { configCount, mainTaskCount, otherTaskCount, trialCount } = props.review;
  const { main, other } = plan.value.trialsPerTask;
  const tasks = `(${counted(mainTaskCount, 'main task')} × ${counted(main, 'trial')} + ${counted(otherTaskCount, 'other task')} × ${counted(other, 'trial')})`;
  return `${counted(configCount, 'config')} × ${tasks} = ${counted(trialCount, 'trial')}`;
});
</script>

<template>
  <AppCard title="Agents">
    <div class="fields">
      <CheckOption
        v-for="{ id, name, taskCount } in agents"
        :key="id"
        :name="name"
        :note="counted(taskCount, 'task')"
        :checked="plan.agentIds.includes(id)"
        @change="cover(id, checkedOf($event))"
      />
    </div>
    <template v-if="plan.compared.length">
      <h3>Separate verdicts by agent</h3>
      <p class="muted">
        Each needs at least 10 main tasks and adds one comparison to the Holm correction.
        {{ counted(plannedComparisons(plan), 'planned comparison') }}.
      </p>
      <div v-if="eligible.length" class="fields">
        <template v-for="agent in eligible" :key="agent.id">
          <CheckOption
            v-for="config in plan.compared"
            :key="config.configVersionId"
            :name="agent.name"
            :note="config.label"
            :checked="config.verdictAgentIds?.includes(agent.id) ?? false"
            @change="requestFor(config, agent.id, $event)"
          />
        </template>
      </div>
      <p v-else class="muted">No chosen agent has 10 main tasks.</p>
    </template>
  </AppCard>
  <AppCard title="Tasks">
    <p>Main tasks decide the verdict. The others check for regressions.</p>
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
    <p v-if="covered.length === 0" class="muted">Tasks appear once an agent is chosen.</p>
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
          <th scope="col">Agent</th>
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
          <td>{{ task.agent?.name ?? 'None' }}</td>
          <td>
            {{ task.tags.focus }}
            <p class="muted">{{ measureNames[task.tags.measures] }}</p>
          </td>
        </tr>
      </tbody>
    </DataTable>
    <p v-if="covered.length" class="muted">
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
