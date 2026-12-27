<script setup lang="ts">
import DataTable from '../ui/DataTable.vue';
import type { AgentSummary } from '@goblet/api/agent';
import { plannedComparisons, type Plan } from '@goblet/api/plan';
import type { PlanReview } from '@goblet/api/plan-review';
import { measureNames, type TaskVersionSummary } from '@goblet/api/task';
import { computed, ref } from 'vue';

/** The agents an experiment covers, and which of their tasks it uses. */
const props = defineProps<{
  agents: AgentSummary[];
  tasks: TaskVersionSummary[];
  review: PlanReview;
}>();
const plan = defineModel<Plan>('plan', { required: true });

/** Whether each planned task is a main task. A task that is not in it is not used. */
const planned = computed(
  () => new Map(plan.value.tasks.map(({ taskVersionId, main }) => [taskVersionId, main])),
);
const covered = computed(() =>
  props.tasks.filter(({ agent }) => plan.value.agentIds.includes(agent.id)),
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
    props.tasks.filter(({ agent }) => agent.id === agentId),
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
  const counted = (count: number, noun: string) =>
    `${count.toLocaleString('en')} ${noun}${count === 1 ? '' : 's'}`;
  const tasks = `(${counted(mainTaskCount, 'main task')} × ${counted(main, 'trial')} + ${counted(otherTaskCount, 'other task')} × ${counted(other, 'trial')})`;
  return `${counted(configCount, 'config')} × ${tasks} = ${counted(trialCount, 'trial')}`;
});
</script>

<template>
  <section class="card stack" aria-labelledby="agents">
    <h2 id="agents">Agents</h2>
    <div class="agents">
      <label v-for="{ id, name, taskCount } in agents" :key="id" class="pick">
        <input
          type="checkbox"
          :checked="plan.agentIds.includes(id)"
          @change="cover(id, checkedOf($event))"
        />
        <b>{{ name }}</b>
        <span class="muted">{{ taskCount }} {{ taskCount === 1 ? 'task' : 'tasks' }}</span>
      </label>
    </div>
    <template v-if="plan.compared.length">
      <h3>Separate verdicts by agent</h3>
      <p class="muted">
        Each needs at least 10 main tasks and adds one comparison to the Holm correction. Planned
        comparisons · {{ plannedComparisons(plan) }}
      </p>
      <div v-for="agent in eligible" :key="agent.id" class="agents">
        <label v-for="config in plan.compared" :key="config.configVersionId" class="pick">
          <input
            type="checkbox"
            :checked="config.verdictAgentIds?.includes(agent.id) ?? false"
            @change="requestFor(config, agent.id, $event)"
          />
          {{ agent.name }} · {{ config.label }}</label
        >
      </div>
    </template>
  </section>
  <section class="card stack" aria-labelledby="tasks">
    <h2 id="tasks">Tasks</h2>
    <p>Main tasks decide the verdict. The others check for regressions.</p>
    <div class="numbers">
      <div>
        <label for="main-trials">Trials per main task</label>
        <input
          id="main-trials"
          v-model.number="plan.trialsPerTask.main"
          class="input"
          type="number"
          min="1"
          step="1"
          required
        /><button
          v-if="
            review.settings.trialsPerMainTask.reset.source === 'project' &&
            review.settings.trialsPerMainTask.source === 'this experiment'
          "
          class="link"
          type="button"
          @click="plan.trialsPerTask.main = review.settings.trialsPerMainTask.reset.value"
        >
          Changed · Reset to {{ review.settings.trialsPerMainTask.reset.value }}
        </button>
      </div>
      <div>
        <label for="other-trials">Trials per other task</label>
        <input
          id="other-trials"
          v-model.number="plan.trialsPerTask.other"
          class="input"
          type="number"
          min="1"
          step="1"
          required
        /><button
          v-if="
            review.settings.trialsPerOtherTask.reset.source === 'project' &&
            review.settings.trialsPerOtherTask.source === 'this experiment'
          "
          class="link"
          type="button"
          @click="plan.trialsPerTask.other = review.settings.trialsPerOtherTask.reset.value"
        >
          Changed · Reset to {{ review.settings.trialsPerOtherTask.reset.value }}
        </button>
      </div>
      <div>
        <label for="tag">Tag</label>
        <select id="tag" v-model="tag">
          <option :value="undefined">All</option>
          <option v-for="name in tags" :key="name" :value="name">{{ name }}</option>
        </select>
      </div>
      <p class="size">{{ size }}</p>
    </div>
    <p v-if="covered.length === 0" class="muted">Tasks appear once an agent is chosen.</p>
    <DataTable v-else class="list" :min-width="640">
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
          <th scope="col">Version</th>
          <th scope="col">Agent</th>
          <th scope="col">Focus</th>
          <th scope="col">Measures</th>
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
          <td>{{ task.number }}</td>
          <td>{{ task.agent.name }}</td>
          <td>{{ task.tags.focus }}</td>
          <td>{{ measureNames[task.tags.measures] }}</td>
        </tr>
      </tbody>
    </DataTable>
  </section>
</template>

<style scoped>
.agents,
.numbers {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 8px 14px;
}

.pick,
.box {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.pick {
  min-height: 30px;
  padding: 0 11px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  cursor: pointer;
}

.pick b {
  font-weight: 600;
}

.numbers label {
  display: block;
  margin-bottom: 4px;
  color: var(--muted);
}

.numbers .input {
  width: 130px;
}

.size {
  padding-bottom: 6px;
}

.list {
  max-height: 420px;
  overflow-y: auto;
}

input[type='checkbox'] {
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--accent);
}

@media (max-width: 860px) {
  .pick {
    min-height: 44px;
  }
}
</style>
