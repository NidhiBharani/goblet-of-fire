<script setup lang="ts">
import { adapterListSchema, type Kit } from '@goblet/api/adapters';
import {
  adapterSchema,
  capabilityVersionSchema,
  type CapabilityVersion,
} from '@goblet/api/capabilities';
import { computed, ref } from 'vue';
import { RouterLink } from 'vue-router';
import { z } from 'zod';
import { holds, useProject, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import { callApi } from '../api/call-api';
import DataTable from '../ui/DataTable.vue';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import LockedOption from '../ui/LockedOption.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import PageHead from '../ui/PageHead.vue';
import StateBadge from '../ui/StateBadge.vue';
import { useAction } from './use-action';
import { label, values } from './setting';

const session = useSession();
const project = useProject();
const manage = computed(() => holds(session.value, 'adapter.manage'));
const { data: adapters, failure, readAgain } = useAnswer(() => '/adapters', adapterListSchema);
const {
  data: entries,
  failure: mapFailure,
  readAgain: refreshMap,
} = useAnswer(() => '/capability-entries', capabilityVersionSchema.array());
const { pending, error, run } = useAction();
const columns = computed(
  () =>
    adapters.value?.map((adapter) => {
      const current = entries.value?.find((v) => v.kind === 'adapter' && v.name === adapter.name);
      const entry =
        current?.entry.kind === 'adapter' ? current.entry : adapterSchema.parse(adapter.settings);
      return { entry, current };
    }) ?? [],
);
const settings = computed(() => [
  ...new Set(columns.value.flatMap((c) => Object.keys(c.entry.settings))),
]);
const builds = computed(() =>
  columns.value.flatMap(({ entry }) => {
    const adapter = adapters.value?.find((a) => a.name === entry.name);
    return adapter?.builds.map((build) => ({ ...build, label: entry.label })) ?? [];
  }),
);
const installed = computed(() => builds.value.filter((b) => b.installed));
const available = computed(() => builds.value.filter((b) => !b.installed));
const install = ref(false);
const buildId = ref('');
const editing = ref<CapabilityVersion>();
const json = ref('');
const reason = ref('');
function passed(kit: Kit) {
  return kit.total > 0 && kit.passed === kit.total && !kit.failures.length;
}
function close() {
  editing.value = undefined;
  install.value = false;
  error.value = '';
}
function edit(version: CapabilityVersion) {
  editing.value = version;
  json.value = JSON.stringify(version.entry, null, 2);
  reason.value = '';
}
function save() {
  const base = editing.value;
  if (!base) return;
  return run(async () => {
    await callApi(
      'POST',
      '/capability-entries/adapter/' + encodeURIComponent(base.name) + '/versions',
      {
        answer: capabilityVersionSchema,
        body: { entry: json.value, baseNumber: base.number, reason: reason.value },
      },
    );
    await refreshMap();
    close();
  });
}
function change(id: string, action: 'install' | 'remove') {
  return run(async () => {
    try {
      await callApi('POST', '/harness-builds/' + id + '/' + action, {
        answer: z.object({ installed: z.boolean() }),
      });
      close();
    } finally {
      await readAgain();
    }
  });
}
</script>
<template>
  <PageHead title="Harness adapters">
    <span v-if="adapters" class="muted"
      >{{ adapters.length }} harnesses, {{ installed.length }} installed versions</span
    >
    <template v-if="manage" #actions>
      <button
        class="button"
        @click="
          buildId = available[0]?.id ?? '';
          install = true;
        "
      >
        Install version
      </button>
    </template>
  </PageHead>
  <ErrorNote v-if="failure || mapFailure">{{ failure || mapFailure }}</ErrorNote>
  <ErrorNote v-if="error && !editing && !install">{{ error }}</ErrorNote>
  <LoadingState v-if="(!entries || !adapters) && !failure && !mapFailure" />
  <EmptyState v-else-if="adapters && !adapters.length" title="No adapters installed" />
  <template v-else-if="entries && adapters">
    <section class="card stack">
      <h2>Capability map</h2>
      <DataTable fixed :min-width="Math.max(640, 200 * (columns.length + 1))">
        <thead>
          <tr>
            <th>Setting</th>
            <th v-for="{ entry, current } in columns" :key="entry.name">
              {{ entry.label }} <span v-if="current" class="muted">· v{{ current.number }}</span>
              <button v-if="manage && current" class="link" @click="edit(current)">
                Edit JSON
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="name in settings" :key="name">
            <th>{{ label(name) }}</th>
            <td v-for="{ entry } in columns" :key="entry.name">
              <template v-for="(setting, index) in [entry.settings[name]]" :key="index">
                <LockedOption
                  v-if="!setting || setting.support === 'no' || setting.support === 'unknown'"
                  :reason="setting?.reason ?? 'Support has not been declared.'"
                  ><button class="button" disabled>Not available</button></LockedOption
                >
                <template v-else
                  >{{ values(setting)
                  }}<span v-if="setting.support === 'conditional'" class="muted">
                    · Conditional</span
                  ></template
                >
              </template>
            </td>
          </tr>
        </tbody>
      </DataTable>
    </section>
    <section class="card stack">
      <h2>Installed versions</h2>
      <DataTable :min-width="640">
        <thead>
          <tr>
            <th>Harness</th>
            <th>Version</th>
            <th>Test kit</th>
            <th>Used by</th>
            <th v-if="manage">Action</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="build in installed" :key="build.id">
            <th>{{ build.label }}</th>
            <td class="mono">{{ build.version }}</td>
            <td>
              <StateBadge :tone="passed(build.kit) ? 'good' : 'bad'"
                >{{ build.kit.passed }} of {{ build.kit.total }} checks</StateBadge
              >
              <p v-if="!passed(build.kit)">
                Unavailable · {{ build.kit.failures.join(', ') || 'Incomplete test kit' }}
              </p>
            </td>
            <td>
              <span v-if="!build.usedBy.length" class="muted">Not in use</span>
              <p v-for="use in build.usedBy" :key="use.configId + String(use.number)">
                {{ use.name }} v{{ use.number }}
                <span v-for="r in use.runs" :key="r.id"> · Run {{ r.number }}</span>
              </p>
            </td>
            <td v-if="manage">
              <button
                class="button"
                :disabled="pending || !!build.usedBy.length"
                @click="change(build.id, 'remove')"
              >
                Remove
              </button>
            </td>
          </tr>
        </tbody>
      </DataTable>
      <p v-if="!installed.length" class="muted">No installed versions</p>
    </section>
    <section class="card stack">
      <h2>Default container size and internet access</h2>
      <p>
        Experiment limits control CPUs, memory, disk and permitted addresses.
        <RouterLink
          v-if="project && holds(session, 'limits.configure', project.id)"
          class="link"
          :to="'/projects/' + project.id + '/settings#experiment-limits'"
          >Experiment limits</RouterLink
        >
      </p>
    </section>
  </template>
  <ModalDialog v-if="editing || install" labelled-by="heading" @close="close">
    <form v-if="editing" class="stack" @submit.prevent="save">
      <h2 id="heading">Capability map · {{ editing.name }} · v{{ editing.number }}</h2>
      <div class="field">
        <label for="capabilities">Capability JSON</label
        ><textarea id="capabilities" v-model="json" class="mono" rows="18" spellcheck="false" />
      </div>
      <div class="field">
        <label for="reason">Reason</label
        ><input id="reason" v-model.trim="reason" required maxlength="500" />
      </div>
      <ErrorNote v-if="error">{{ error }}</ErrorNote>
      <div class="page-actions">
        <button class="button primary" :disabled="pending || !reason">Save version</button
        ><button class="button" type="button" @click="close">Cancel</button>
      </div>
    </form>
    <div v-else class="stack">
      <h2 id="heading">Install version</h2>
      <p>
        To add a harness or a version that is missing here, add it to its harness folder and restart
        the platform.
      </p>
      <template v-if="available.length">
        <label for="release">Harness version</label>
        <select id="release" v-model="buildId">
          <option v-for="b in available" :key="b.id" :value="b.id">
            {{ b.label }} · {{ b.version }}
          </option>
        </select>
        <button
          class="button primary"
          :disabled="pending || !buildId"
          @click="change(buildId, 'install')"
        >
          Install
        </button>
      </template>
      <p v-else>All versions are installed.</p>
      <ErrorNote v-if="error">{{ error }}</ErrorNote>
      <button class="button" @click="close">Close</button>
    </div>
  </ModalDialog>
</template>
<style scoped>
button.link {
  background: none;
  border: none;
  cursor: pointer;
}
td,
th {
  overflow-wrap: anywhere;
}
</style>
