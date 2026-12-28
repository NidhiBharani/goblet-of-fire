<script setup lang="ts">
import type { Options } from '@goblet/api/allowed-options';
import { ref, watch } from 'vue';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import { optionPath, optionsSchema, supportedChanges, type Pair } from './options';
const props = defineProps<{ pair: Pair }>();
const emit = defineEmits<{ loaded: [options: Options | undefined] }>();
const { data, failure, retry } = useAnswer(() => optionPath(props.pair), optionsSchema);
const report = ref('');
let previous: Options | undefined;
let build: string | undefined;
watch(
  data,
  (options) => {
    if (options) {
      if (previous && build !== props.pair.harnessBuildId) {
        const changed = supportedChanges(previous, options);
        report.value = changed.length
          ? 'Supported settings changed: ' + changed.join(', ').toLowerCase()
          : 'No change in supported settings';
      }
      previous = options;
      build = props.pair.harnessBuildId;
    }
    emit('loaded', options);
  },
  { immediate: true },
);
</script>
<template>
  <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!data" />
  <template v-else
    ><p v-if="report" class="muted">{{ report }}</p>
    <ErrorNote v-if="!data.toolCalls?.allowed"
      >{{ data.toolCalls?.reason ?? 'Tool calls are unavailable.' }} Choose another
      model.</ErrorNote
    ></template
  >
</template>
