<script setup lang="ts">
import { partSchema, type TrailEntry } from '@goblet/api/trail';
import { computed, ref, watch } from 'vue';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import { inWords } from '../ui/words';
import AppCard from '../ui/AppCard.vue';
import PageHead from '../ui/PageHead.vue';
import DataTable from '../ui/DataTable.vue';
import PersonName from '../ui/PersonName.vue';
import FilterPills from '../ui/FilterPills.vue';
import ValueChange from '../ui/ValueChange.vue';
import EmptyState from '../ui/EmptyState.vue';
import LoadingState from '../ui/LoadingState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import { trail, visible } from './trail';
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
const { data, failure } = useAnswer(() => {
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
    name: id.slice(0, 1).toUpperCase() + id.slice(1),
    count: data.value?.countByPart[id] ?? 0,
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
  new_runs: 'New runs',
  rerun_task: 'Rerun this task',
  rescore: 'Rescore',
  none: 'No rescore needed',
};
</script>
<template>
  <PageHead title="Change history"
    ><template #actions
      ><RouterLink
        v-if="holds(session, 'experiment.view', projectId)"
        class="button"
        :to="root + '/runs'"
        >Compare runs</RouterLink
      ></template
    ></PageHead
  >
  <AppCard>
    <FilterPills label="Configuration" :choices="options(0, 3)" @choose="toggle" />
    <FilterPills label="Scoring" :choices="options(3, 9)" @choose="toggle" />
    <div class="toolbar">
      <label
        >Author
        <select class="input" v-model="by">
          <option value="">Anyone</option>
          <option value="platform">Platform</option>
          <option v-for="a in data?.authors" :key="a.id" :value="a.id">{{ a.name }}</option>
        </select></label
      >
      <span v-if="data">{{ data.total }} changes</span
      ><button v-if="changed || by" class="link" @click="clear">Clear filters</button>
    </div>
  </AppCard>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote><LoadingState v-else-if="!data" />
  <EmptyState
    v-else-if="!days.length"
    :title="by || changed ? 'No matching changes' : 'No changes yet'"
  />
  <template v-else>
    <AppCard v-for="[day, entries] in days" :key="day" :title="day" flush>
      <DataTable :min-width="740"
        ><thead>
          <tr>
            <th>Time and author</th>
            <th>Item</th>
            <th>Change</th>
            <th>Effect on results</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="e in entries" :key="e.versionId">
            <td>
              <time :datetime="e.at">{{
                new Date(e.at).toLocaleTimeString('en-GB')
              }}</time><PersonName v-if="e.by" :name="e.by.name" />
              <p v-else>{{ e.savedById ? 'Author not recorded' : 'Platform · automatic' }}</p>
            </td>
            <td>
              <RouterLink
                v-if="e.kind === 'config' || e.kind === 'task'"
                class="name"
                :to="root + '/' + e.kind + 's/' + e.versionId"
                >{{ e.itemName }}</RouterLink><strong v-else>{{ e.itemName }}</strong>
              <p class="muted">
                {{ inWords(e.kind) }} ·
                {{ e.number === null ? 'version not recorded' : 'v' + e.number }}
              </p>
            </td>
            <td>
              <p v-for="(d, index) in e.differences" :key="index">
                {{ d.name }} <ValueChange :before="visible(d.before)" :after="visible(d.after)" />
              </p>
              <p v-if="!e.differences.length">No recorded differences</p>
              <p class="muted">Reason · {{ e.reason ?? 'Not recorded' }}</p>
            </td>
            <td>
              {{ effects[e.effect.kind] }}
              <p v-if="e.effect.kind === 'rescore'">
                {{ e.effect.savedReplies }} saved replies {{ e.effect.free ? '· free' : '' }}
              </p>
              <template
                v-if="
                  ['model_entry', 'harness_build', 'judge'].includes(e.kind) &&
                  holds(session, 'config.view', projectId)
                "
              >
                <p>Configs · {{ e.usedBy.configs.length }}</p>
                <p v-for="c in e.usedBy.configs" :key="c.versionId">
                  <RouterLink class="link" :to="root + '/configs/' + c.versionId"
                    >{{ c.name }} v{{ c.number }}</RouterLink
                  >
                </p>
                <template v-if="holds(session, 'experiment.view', projectId)"
                  ><p>Runs · {{ e.usedBy.runs.length }}</p>
                  <p v-for="r in e.usedBy.runs" :key="r.runId">
                    <RouterLink class="link" :to="root + '/runs/' + r.runId"
                      >Run {{ r.number }}</RouterLink
                    >
                  </p></template
                ></template
              >
            </td>
          </tr>
        </tbody></DataTable
      ></AppCard
    >
    <div class="page-actions">
      <button v-if="cursors.length" class="button" @click="cursors.pop()">Newer changes</button
      ><button v-if="data.cursor" class="button" @click="cursors.push(data.cursor)">
        Older changes
      </button>
    </div>
  </template>
</template>
