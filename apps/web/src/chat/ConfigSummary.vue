<script setup lang="ts">
import type { ConfigSettings, HarnessSettings } from '@goblet/api/config';
import { modelValues, harnessValues, skillModes, memoryModes } from '../configs/library';
import { inWords } from '../ui/words';
import { useResources } from '../configs/resources';
import { holds, useSession } from '../access/session';
import ErrorNote from '../ui/ErrorNote.vue';
const props = defineProps<{
  projectId: string;
  settings: ConfigSettings;
  harness?: HarnessSettings | undefined;
}>();
const { resourceName, failure, retry } = useResources(
  props.projectId,
  holds(useSession().value, 'config.view', props.projectId),
  true,
);
</script>
<template>
  <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
  <dl class="values">
    <slot />
    <template v-for="(value, label) in modelValues(settings)" :key="label"
      ><dt>{{ label }}</dt>
      <dd>{{ value }}</dd></template
    >
    <template v-if="harness">
      <template v-for="(value, label) in harnessValues(harness, resourceName)" :key="label"
        ><dt>{{ label }}</dt>
        <dd>{{ value }}</dd></template
      >
    </template>
    <template v-else>
      <dt>Step budget</dt>
      <dd>{{ settings.stepBudget }}</dd>
      <dt>Token budget</dt>
      <dd>{{ settings.tokenBudget.toLocaleString('en') }}</dd>
      <dt>Tools</dt>
      <dd>
        {{
          settings.tools === null
            ? 'Harness defaults without web'
            : settings.tools.map(inWords).join(', ') || 'None'
        }}
      </dd>
      <dt>Skill mode</dt>
      <dd>{{ skillModes[settings.skills] }}</dd>
      <dt>Memory</dt>
      <dd>{{ memoryModes[settings.memoryMode] }}</dd>
    </template>
  </dl>
</template>
<style scoped>
.values {
  --label-width: 130px;
}
dd {
  overflow-wrap: anywhere;
  white-space: pre-line;
}
</style>
