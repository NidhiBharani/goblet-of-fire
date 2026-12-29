<script setup lang="ts">
import { counted } from '../ui/words';
import TableDetails from '../ui/TableDetails.vue';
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
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import { callApi } from '../api/call-api';
import { showMoment } from '../experiments/show-moment';
import AllowedMark from '../ui/AllowedMark.vue';
import AppNote from '../ui/AppNote.vue';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import PageHead from '../ui/PageHead.vue';
import StateBadge from '../ui/StateBadge.vue';
import { plainWords } from '../ui/words';
import { settingName, values } from './setting';

const session = useSession();
const project = useProject();
const manage = computed(() => holds(session.value, 'adapter.manage'));
const {
  data: adapters,
  failure,
  retry,
  readAgain,
} = useAnswer(() => '/adapters', adapterListSchema);
const {
  data: entries,
  failure: mapFailure,
  retry: retryMap,
  readAgain: refreshMap,
} = useAnswer(() => '/capability-entries', capabilityVersionSchema.array());
const { busy: pending, failure: error, run } = useAction();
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
const removing = ref<{ id: string; label: string; version: string }>();
const notice = ref('');
const install = ref(false);
const buildId = ref('');
const history = ref<{ label: string; versions: CapabilityVersion[] }>();
function openHistory(name: string, label: string) {
  return run(async () => {
    const versions = await callApi(
      'GET',
      '/capability-entries/adapter/' + encodeURIComponent(name) + '/versions',
      { answer: capabilityVersionSchema.array() },
    );
    history.value = { label, versions };
  });
}
const editing = ref<CapabilityVersion>();
const json = ref('');
const reason = ref('');
function passed(kit: Kit) {
  return kit.total > 0 && kit.passed === kit.total && !kit.failures.length;
}
function openInstall() {
  buildId.value = available.value[0]?.id ?? '';
  install.value = true;
}
function close() {
  history.value = undefined;
  removing.value = undefined;
  editing.value = undefined;
  install.value = false;
  error.value = undefined;
}
function edit(version: CapabilityVersion) {
  editing.value = version;
  json.value = JSON.stringify(version.entry, null, 2);
  reason.value = '';
}
/** Typing starts at the end of a filled field, which would open the JSON at its last line. */
function toStart(event: FocusEvent) {
  const field = event.target;
  if (!(field instanceof HTMLTextAreaElement)) return;
  field.setSelectionRange(0, 0);
  // The browser brings the end into view after the focus.
  requestAnimationFrame(() => (field.scrollTop = 0));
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
      notice.value =
        action === 'remove' && removing.value
          ? removing.value.label +
            ' ' +
            removing.value.version +
            ' removed. Use Install version to bring it back.'
          : 'Version installed.';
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
      >{{ adapters.length }} {{ adapters.length === 1 ? 'harness' : 'harnesses' }},
      {{ installed.length }} installed {{ installed.length === 1 ? 'version' : 'versions' }}</span
    >
    <template v-if="manage" #actions>
      <button class="button" @click="openInstall">Install version</button>
    </template>
  </PageHead>
  <AppNote v-if="notice" tone="good">{{ notice }}</AppNote>
  <ErrorNote v-if="failure || mapFailure" what="Harness adapters" :retry="[retry, retryMap]">{{
    failure || mapFailure
  }}</ErrorNote>
  <ErrorNote v-if="error && !editing && !install && !removing">{{ error }}</ErrorNote>
  <LoadingState v-if="(!entries || !adapters) && !failure && !mapFailure" />
  <EmptyState v-else-if="adapters && !adapters.length" title="No adapters installed" />
  <template v-else-if="entries && adapters">
    <AppCard title="Capability map">
      <DataTable fixed :min-width="Math.max(640, 200 * (columns.length + 1))">
        <thead>
          <tr>
            <th scope="col">Setting</th>
            <th v-for="{ entry, current } in columns" :key="entry.name" scope="col">
              {{ entry.label }}
              <template v-if="current">
                v{{ current.number }}
                <span class="page-actions">
                  <button
                    class="link"
                    :disabled="pending"
                    @click="openHistory(entry.name, entry.label)"
                  >
                    History
                  </button>
                  <button v-if="manage" class="link" @click="edit(current)">Edit JSON</button>
                </span>
              </template>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="name in settings" :key="name">
            <th scope="row">{{ settingName(name) }}</th>
            <td v-for="{ entry } in columns" :key="entry.name">
              <template v-for="(setting, index) in [entry.settings[name]]" :key="index">
                <template
                  v-if="!setting || setting.support === 'no' || setting.support === 'unknown'"
                >
                  <StateBadge tone="neutral" sign="locked">Not available</StateBadge>
                  <p class="muted">{{ setting?.reason ?? 'Support has not been declared.' }}</p>
                </template>
                <AllowedMark v-else allowed
                  >{{ values(setting, name)
                  }}<span v-if="setting.support === 'conditional'" class="muted">
                    · Conditional</span
                  ></AllowedMark
                >
              </template>
            </td>
          </tr>
        </tbody>
      </DataTable>
    </AppCard>
    <AppCard title="Installed versions">
      <DataTable v-if="installed.length" :min-width="860">
        <thead>
          <tr>
            <th scope="col">Harness</th>
            <th scope="col">Version</th>
            <th scope="col">Test kit</th>
            <th scope="col">Used by</th>
            <th v-if="manage" scope="col"><span class="hidden-text">Action</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="build in installed" :key="build.id">
            <th scope="row" class="whole">{{ build.label }}</th>
            <td class="mono whole">{{ build.version }}</td>
            <td>
              <StateBadge v-if="!build.kit.total" tone="warn">No result</StateBadge>
              <StateBadge v-else :tone="passed(build.kit) ? 'good' : 'bad'" class="whole"
                >{{ build.kit.passed }} of {{ build.kit.total }} checks</StateBadge
              >
              <p v-if="!passed(build.kit)" class="muted">
                Unavailable:
                {{
                  build.kit.total
                    ? build.kit.failures.map(plainWords).join(', ') || 'incomplete test kit'
                    : 'the test kit has not been run'
                }}
              </p>
            </td>
            <td>
              <span v-if="!build.usedBy.length" class="muted">Not in use</span>
              <TableDetails
                :fold="build.usedBy.length > 1 || build.usedBy.some((use) => use.runs.length > 3)"
                :summary="counted(build.usedBy.length, 'config version')"
                ><p v-for="use in build.usedBy" :key="use.configId + String(use.number)">
                  {{ use.name }} v{{ use.number }}, {{ use.projectName
                  }}<span v-if="use.runs.length" class="muted"
                    >, {{ use.runs.length === 1 ? 'run' : 'runs' }}
                    {{ use.runs.map((r) => r.number).join(', ') }}</span
                  >
                </p></TableDetails
              >
            </td>
            <td v-if="manage" class="number">
              <button
                class="button"
                :disabled="pending || !!build.usedBy.length"
                @click="removing = build"
              >
                Remove
              </button>
            </td>
          </tr>
        </tbody>
      </DataTable>
      <p v-else class="muted">No installed versions</p>
      <p v-if="manage && installed.some((b) => b.usedBy.length)" class="muted">
        A build used by a harness config cannot be removed.
      </p>
    </AppCard>
    <AppCard title="Default container size and internet access">
      <p>
        Experiment limits control CPUs, memory, disk and permitted addresses.
        <RouterLink
          v-if="project && holds(session, 'limits.configure', project.id)"
          class="link"
          :to="'/projects/' + project.id + '/settings#experiment-limits'"
          >Experiment limits</RouterLink
        >
      </p>
    </AppCard>
  </template>
  <ModalDialog
    v-if="editing"
    v-slot="{ close: dismiss }"
    :title="
      'Capability map, ' +
      (editing.entry.kind === 'adapter' ? editing.entry.label : editing.name) +
      ' v' +
      String(editing.number)
    "
    @close="close"
  >
    <form class="stack" @submit.prevent="save">
      <FormField v-slot="{ field }" label="Capability JSON">
        <textarea
          v-bind="field"
          v-model="json"
          class="mono"
          rows="18"
          spellcheck="false"
          @focus.once="toStart"
        />
      </FormField>
      <FormField v-slot="{ field }" label="Reason"
        ><input v-bind="field" v-model.trim="reason" required maxlength="500"
      /></FormField>
      <ErrorNote v-if="error">{{ error }}</ErrorNote>
      <div class="page-actions">
        <button class="button primary" :disabled="pending || !reason">Save version</button
        ><button class="button" type="button" @click="dismiss">Cancel</button>
      </div>
    </form>
  </ModalDialog>
  <ModalDialog v-if="history" :title="'Version history, ' + history.label" @close="close">
    <div class="rows">
      <details v-for="version in history.versions" :key="version.id">
        <summary>
          Version {{ version.number }} · {{ version.savedBy?.name ?? 'Platform' }} ·
          {{ showMoment(version.createdAt) }}
        </summary>
        <p>{{ version.note }}</p>
        <pre class="mono">{{ JSON.stringify(version.entry, null, 2) }}</pre>
      </details>
    </div>
    <template #actions="{ close: dismiss }"
      ><button class="button" @click="dismiss">Close</button></template
    >
  </ModalDialog>
  <ModalDialog v-if="removing" title="Remove harness version" @close="close">
    <p>
      Remove {{ removing.label }} {{ removing.version }} for all projects? You can install this
      version again.
    </p>
    <ErrorNote v-if="error">{{ error }}</ErrorNote>
    <template #actions="{ close: dismiss }"
      ><button class="button primary" :disabled="pending" @click="change(removing.id, 'remove')">
        Remove version</button
      ><button class="button" @click="dismiss">Cancel</button></template
    >
  </ModalDialog>
  <ModalDialog v-if="install" title="Install version" @close="close">
    <FormField v-if="available.length" v-slot="{ field }" label="Harness version">
      <select v-bind="field" v-model="buildId">
        <option v-for="b in available" :key="b.id" :value="b.id">
          {{ b.label }} {{ b.version }}
        </option>
      </select>
    </FormField>
    <p v-else>All versions are installed.</p>
    <p class="muted">
      To add a harness or a version that is missing here, add it to its harness folder and restart
      the platform.
    </p>
    <ErrorNote v-if="error">{{ error }}</ErrorNote>
    <template #actions="{ close: dismiss }">
      <button
        v-if="available.length"
        class="button primary"
        :disabled="pending || !buildId"
        @click="change(buildId, 'install')"
      >
        Install
      </button>
      <button class="button" @click="dismiss">Close</button>
    </template>
  </ModalDialog>
</template>
<style scoped>
pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
td,
th {
  overflow-wrap: anywhere;
}
.whole {
  white-space: nowrap;
}
</style>
