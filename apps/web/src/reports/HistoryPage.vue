<script setup lang="ts">
import { partSchema, type TrailEntry } from '@goblet/api/trail';
import { computed, ref, watch } from 'vue';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import { counted, harnessName, inWords } from '../ui/words';
import AppCard from '../ui/AppCard.vue';
import PageHead from '../ui/PageHead.vue';
import DataTable from '../ui/DataTable.vue';
import PersonName from '../ui/PersonName.vue';
import FilterPills from '../ui/FilterPills.vue';
import StateLine from '../ui/StateLine.vue';
import EmptyState from '../ui/EmptyState.vue';
import LoadingState from '../ui/LoadingState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import TableDetails from '../ui/TableDetails.vue';
import ChangeList from './ChangeList.vue';
import { trail } from './trail';
const props = defineProps<{ projectId: string }>();
const session = useSession();
const root = computed(() => '/projects/' + props.projectId);
const by = ref(''),
  changed = ref(''),
  cursors = ref<string[]>([]);
watch(
  [by, changed, root],
  () => {
    cursors.value = [];
  },
  { flush: 'sync' },
);
const { data, failure, retry } = useAnswer(() => {
  const q = new URLSearchParams();
  if (by.value) q.set('by', by.value);
  if (changed.value) q.set('changed', changed.value);
  const cursor = cursors.value.at(-1);
  if (cursor) q.set('cursor', cursor);
  return root.value + '/trail?' + q.toString();
}, trail);
const days = computed(() => {
  const groups = new Map<string, TrailEntry[]>();
  for (const e of data.value?.entries ?? []) {
    const day = new Date(e.at).toLocaleDateString('en-GB', { dateStyle: 'long' });
    groups.set(day, [...(groups.get(day) ?? []), e]);
  }
  return [...groups];
});
function options(start: number, end: number) {
  return partSchema.options.slice(start, end).map((id) => ({
    id,
    name: inWords(id),
    // Before the first answer there is no count, which is not a count of none.
    ...(data.value && { count: data.value.countByPart[id] ?? 0 }),
    pressed: changed.value === id,
  }));
}
function toggle(id: string) {
  changed.value = changed.value === id ? '' : id;
}
function clear() {
  by.value = '';
  changed.value = '';
}
const effects = {
  new_runs: { words: 'New runs', tone: 'warn' },
  rerun_task: { words: 'Rerun this task', tone: 'warn' },
  rescore: { words: 'Rescore', tone: 'warn' },
  none: { words: 'No rescore needed', tone: 'good' },
} as const;
const showTime = (at: string) =>
  new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
/** The page of a version, for the kinds that have one. */
function configPage(kind: string, configId: string, versionId: string) {
  const library = kind === 'model_config' ? 'model-configs' : 'harness-configs';
  return `${root.value}/${library}/${configId}/${versionId}`;
}
function pageOf(e: TrailEntry) {
  if (e.kind === 'model_config' || e.kind === 'harness_config')
    return configPage(e.kind, e.itemId, e.versionId);
  if (e.kind === 'task') return `${root.value}/tasks/${e.versionId}`;
  if (e.kind === 'adapter_map') return '/adapters';
  return e.kind === 'model_entry' ? '/models/' + e.itemId : undefined;
}
/** Whether a version is the first of its item, which has nothing to differ from. */
const isFirst = (e: TrailEntry) =>
  e.kind !== 'diagnosis' &&
  // An old harness build may have no number. Later versions can fill in only what was empty.
  (e.number === null ? e.differences.every(({ before }) => before === null) : e.number === 1);
</script>
<template>
  <PageHead title="Change history"
    ><span class="muted">Models, harnesses, settings, tasks, rubrics and checks</span
    ><template #actions
      ><div class="page-actions">
        <RouterLink
          v-if="holds(session, 'experiment.view', projectId)"
          class="button primary"
          :to="root + '/runs'"
          >Compare runs</RouterLink
        >
      </div></template
    ></PageHead
  >
  <AppCard class="filters">
    <FilterPills label="Configuration" :choices="options(0, 3)" @choose="toggle" />
    <FilterPills label="Scoring" :choices="options(3, 9)" @choose="toggle" />
  </AppCard>
  <div class="split">
    <p class="muted" aria-live="polite">
      <template v-if="data">{{ counted(data.total, 'change') }}</template>
      <button v-if="(changed || by) && days.length" type="button" class="link clear" @click="clear">
        Clear filters
      </button>
    </p>
    <div class="toolbar">
      <div class="field">
        <label for="author">Author</label>
        <select id="author" v-model="by">
          <option value="">Anyone</option>
          <option value="platform">Platform</option>
          <option v-for="a in data?.authors" :key="a.id" :value="a.id">{{ a.name }}</option>
        </select>
      </div>
    </div>
  </div>
  <ErrorNote v-if="failure" what="Changes" :retry>{{ failure }}</ErrorNote><LoadingState
    v-else-if="!data"
  />
  <EmptyState
    v-else-if="!days.length"
    :title="by || changed ? 'No matching changes' : 'No changes yet'"
  >
    {{
      by || changed
        ? 'No version was saved by this author with this kind of change.'
        : 'Saved versions of model configs, harness configs, tasks and checks appear here.'
    }}
    <template v-if="by || changed" #actions
      ><button type="button" class="button" @click="clear">Clear filters</button></template
    >
  </EmptyState>
  <template v-else>
    <AppCard>
      <DataTable class="trail" fixed>
        <thead>
          <tr>
            <th scope="col" class="when">Time</th>
            <th scope="col" class="who">Author</th>
            <th scope="col" class="item">Item</th>
            <th scope="col">Change</th>
            <th scope="col" class="effect">Effect on results</th>
          </tr>
        </thead>
        <tbody v-for="[day, entries] in days" :key="day">
          <tr class="day">
            <th scope="rowgroup" colspan="5">{{ day }}</th>
          </tr>
          <tr v-for="e in entries" :key="e.versionId">
            <td class="mono muted">
              <time :datetime="e.at">{{ showTime(e.at) }}</time>
            </td>
            <td>
              <PersonName v-if="e.by" :name="e.by.name" />
              <span v-else class="muted">{{
                e.savedById ? 'Author not recorded' : 'Platform'
              }}</span>
            </td>
            <td>
              <RouterLink
                v-if="pageOf(e)"
                class="name table-preview"
                :title="e.itemName"
                :to="pageOf(e)!"
                >{{ e.itemName }}</RouterLink><b v-else>{{
                e.kind === 'harness_build' ? harnessName(e.itemName) : e.itemName
              }}</b>
              <p class="muted">
                {{ inWords(e.kind) }},
                {{ e.number === null ? 'version not recorded' : 'version ' + e.number }}
              </p>
            </td>
            <td>
              <details v-if="e.differences.length && isFirst(e)">
                <summary>First version</summary>
                <ChangeList :changes="e.differences" :project-id first />
              </details>
              <ChangeList
                v-else-if="e.differences.length"
                compact
                :changes="e.differences"
                :project-id
              />
              <p v-else>No recorded differences</p>
              <TableDetails
                v-if="e.reason !== 'First version'"
                :fold="(e.reason?.length ?? 0) > 100"
                summary="Reason for change"
              >
                <p class="muted reason">Reason: {{ e.reason ?? 'not recorded' }}</p>
              </TableDetails>
            </td>
            <td>
              <StateLine :tone="effects[e.effect.kind].tone">{{
                effects[e.effect.kind].words
              }}</StateLine>
              <p v-if="e.effect.kind === 'rescore'" class="muted">
                {{ e.effect.savedReplies.toLocaleString('en') }} saved
                {{ e.effect.savedReplies === 1 ? 'reply' : 'replies'
                }}{{ e.effect.free ? ', free' : '' }}
              </p>
              <details v-if="e.usedBy.configs.length || e.usedBy.runs.length">
                <summary>
                  <template v-if="e.kind === 'model_config' || e.kind === 'harness_config'"
                    >Source for</template
                  >
                  <template v-else
                    >Used by {{ counted(e.usedBy.configs.length, 'config') }},</template
                  >
                  {{ counted(e.usedBy.runs.length, 'run') }}
                </summary>
                <p v-for="c in e.usedBy.configs" :key="c.versionId">
                  <RouterLink class="name" :to="configPage(c.kind, c.configId, c.versionId)"
                    >{{ c.name }} v{{ c.number }}</RouterLink
                  >
                </p>
                <p
                  v-if="
                    (e.kind === 'model_config' || e.kind === 'harness_config') &&
                    e.usedBy.runs.length
                  "
                  class="muted"
                >
                  Open a run to check its overrides.
                </p>
                <p v-if="e.usedBy.runs.length" class="runs">
                  <RouterLink
                    v-for="r in e.usedBy.runs"
                    :key="r.runId"
                    class="name"
                    :to="root + '/runs/' + r.runId"
                    >Run {{ r.number }}</RouterLink
                  >
                </p>
              </details>
            </td>
          </tr>
        </tbody>
      </DataTable>
    </AppCard>
    <div v-if="cursors.length || data.cursor" class="page-actions">
      <button v-if="cursors.length" type="button" class="button" @click="cursors.pop()">
        Newer changes</button
      ><button v-if="data.cursor" type="button" class="button" @click="cursors.push(data.cursor)">
        Older changes
      </button>
    </div>
  </template>
</template>

<style scoped>
.filters {
  --label-width: 90px;
}

.clear {
  margin-left: 10px;
}

.when {
  width: 56px;
}

.who {
  width: 120px;
}

.item {
  width: 200px;
}

.effect {
  width: 195px;
}

.trail tr > * {
  vertical-align: top;
  overflow-wrap: anywhere;
}

.day > th {
  padding-top: 14px;
  font-weight: 600;
}

tbody:first-of-type > .day > th {
  padding-top: 10px;
}

.reason,
.line + details,
summary + * {
  margin-top: 4px;
}

.runs {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 10px;
}

/* On a phone each change is a block under the last, not a table to scroll. */
@media (max-width: 860px) {
  .trail :deep(table),
  .trail tbody,
  .trail tr,
  .trail :is(th, td) {
    display: block;
    padding-right: 0;
    padding-left: 0;
  }

  .trail thead {
    display: none;
  }

  .trail tr {
    padding: 8px 0;
  }

  .trail :is(th, td) {
    padding-top: 2px;
    padding-bottom: 2px;
  }

  /* The time and the author share the first line. */
  .trail td:nth-child(-n + 2) {
    display: inline-block;
    width: auto;
    margin-right: 12px;
  }
}
</style>
