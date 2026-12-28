<script setup lang="ts">
import ItemActions from '../project-settings/ItemActions.vue';
import { configVersionSchema } from '@goblet/api/config';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import { showMoment } from '../experiments/show-moment';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import PageFailure from '../ui/PageFailure.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import PageTabs from '../ui/PageTabs.vue';
import StateBadge from '../ui/StateBadge.vue';
import ValueChange from '../ui/ValueChange.vue';
import { harnessName } from '../ui/words';
import { shown, useCoverage } from './coverage';
import SettingsList from './SettingsList.vue';
import VersionResult from './VersionResult.vue';

/** One saved version of a config. It never changes, so there is nothing to fill in. */
const props = defineProps<{ projectId: string; versionId: string }>();
const {
  data: config,
  failure,
  retry,
} = useAnswer(
  () => `/projects/${props.projectId}/config-versions/${props.versionId}`,
  configVersionSchema,
);
const session = useSession();
const { data } = useCoverage(props.projectId);
const path = computed(() => '/projects/' + props.projectId + '/configs/' + props.versionId);
const version = computed(() => data.value?.versions.find((v) => v.versionId === props.versionId));
const base = computed(() =>
  data.value?.versions.find((v) => v.versionId === version.value?.startedFromId),
);
</script>

<template>
  <PageFailure v-if="failure" title="Config" :retry
    ><template #breadcrumb
      ><RouterLink :to="`/projects/${projectId}/configs`">Configs</RouterLink></template
    >{{ failure }}</PageFailure
  >
  <LoadingState v-else-if="!config" />
  <template v-else>
    <PageHead :title="config.name">
      <template #breadcrumb>
        <RouterLink :to="`/projects/${projectId}/configs`">Configs</RouterLink> / {{ config.name }}
      </template>
      <template #state
        ><StateBadge v-if="config.archivedAt" tone="neutral" sign="over">Archived</StateBadge
        ><StateBadge v-if="version && version.modelState !== 'approved'" tone="warn"
          >{{ version.model }} is {{ version.modelState }}</StateBadge
        ></template
      >
      <span class="muted">Version {{ config.number }}</span>
      <template #actions
        ><div class="page-actions">
          <ItemActions
            :id="config.configId"
            :project-id="projectId"
            kind="config"
            :name="config.name"
            :owner-id="config.ownerId"
            :archived-at="config.archivedAt"
          /><RouterLink
            v-if="!config.archivedAt && holds(session, 'chat.use', projectId)"
            class="button"
            :to="{ path: `/projects/${projectId}/playground`, query: { version: versionId } }"
            >Open in Playground</RouterLink
          ><RouterLink
            v-if="!config.archivedAt && holds(session, 'config.edit', projectId) && version"
            class="button primary"
            :to="path + '/edit'"
            >New version</RouterLink
          >
        </div></template
      >
    </PageHead>
    <PageTabs label="Config"
      ><RouterLink :to="path">Settings</RouterLink
      ><RouterLink :to="path + '/versions'">Versions</RouterLink></PageTabs
    >
    <AppNote v-if="config.warning" tone="warn">{{ config.warning }}</AppNote>
    <div class="columns">
      <AppCard title="Settings">
        <SettingsList :settings="config.settings" :profiles="data?.profiles ?? []">
          <dt>Harness</dt>
          <dd>{{ harnessName(config.harness.name) }}</dd>
          <dt>Harness version</dt>
          <dd>{{ config.harness.version }}</dd>
          <dt>Model</dt>
          <dd>{{ config.model }}</dd>
        </SettingsList>
      </AppCard>
      <AppCard title="This version">
        <dl class="values">
          <dt>Change note</dt>
          <dd>{{ config.note }}</dd>
          <dt>Saved</dt>
          <dd>
            {{ version ? (version.author ?? 'Platform') + ', ' : ''
            }}{{ showMoment(config.createdAt) }}
          </dd>
          <template v-if="base">
            <dt>Based on</dt>
            <dd>
              <RouterLink class="name" :to="`/projects/${projectId}/configs/${base.versionId}`"
                >Version {{ base.number }}</RouterLink
              >
            </dd>
          </template>
          <template v-for="d in version?.differences" :key="d.part">
            <dt>{{ d.name }}</dt>
            <dd>
              <ValueChange
                :before="shown(d.part, d.from, data?.profiles ?? [])"
                :after="shown(d.part, d.to, data?.profiles ?? [])"
              />
            </dd>
          </template>
          <template v-if="version">
            <dt>Result</dt>
            <dd><VersionResult :version="version" /></dd>
          </template>
        </dl>
      </AppCard>
    </div>
  </template>
</template>
