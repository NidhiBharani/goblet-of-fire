<script setup lang="ts">
import { showMoment } from '../experiments/show-moment';
import AppCard from '../ui/AppCard.vue';
import { harnessValues, modelValues, type Version } from './library';
import AppNote from '../ui/AppNote.vue';
import { useResources } from './resources';
import ErrorNote from '../ui/ErrorNote.vue';
import { harnessName } from '../ui/words';
const props = defineProps<{
  projectId: string;
  version: Version;
  showWarning?: boolean;
  origin: Version | undefined;
}>();
const { resourceName, failure, retry } = useResources(
  props.projectId,
  'harness' in props.version,
  true,
);
</script>
<template>
  <AppNote v-if="showWarning && version.warning" tone="warn">{{ version.warning }}</AppNote>
  <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
  <div class="columns">
    <AppCard v-if="'model' in version" title="Model settings">
      <dl class="values">
        <dt>Model</dt>
        <dd>{{ version.model }}</dd>
        <dt>Model entry</dt>
        <dd>Version {{ version.modelEntryNumber }}</dd>
        <dt>Real model</dt>
        <dd>{{ version.realModel ?? 'Unknown' }}</dd>
        <template v-for="(value, label) in modelValues(version.settings)" :key="label"
          ><dt>{{ label }}</dt>
          <dd>{{ value }}</dd></template
        >
      </dl>
    </AppCard>
    <AppCard v-else title="Harness settings">
      <dl class="values">
        <dt>Harness</dt>
        <dd>{{ harnessName(version.harness.name) }}</dd>
        <dt>Harness version</dt>
        <dd>{{ version.harness.version }}</dd>
        <template
          v-for="(value, label) in harnessValues(version.settings, resourceName)"
          :key="label"
          ><dt>{{ label }}</dt>
          <dd>{{ value }}</dd></template
        >
      </dl>
    </AppCard>
    <AppCard title="This version">
      <dl class="values">
        <dt>Change note</dt>
        <dd>{{ version.note }}</dd>
        <template v-if="origin">
          <dt>Based on</dt>
          <dd>Version {{ origin.number }}</dd>
        </template>
        <dt>Saved</dt>
        <dd>{{ showMoment(version.createdAt) }}</dd>
      </dl>
    </AppCard>
  </div>
</template>
<style scoped>
.values {
  --label-width: 134px;
}
</style>
