<script setup lang="ts">
import type { CoverageVersion } from '@goblet/api/config';
import { useAnswer } from '../api/use-answer';
import Differences from './ConfigDifferences.vue';
import type { ProfileName } from './coverage';
import { optionPath, optionsSchema } from './options';
const props = defineProps<{
  from: CoverageVersion;
  to: CoverageVersion;
  profiles: ProfileName[];
}>();
const { data } = useAnswer(() => optionPath(props.to), optionsSchema);
</script>
<template>
  <Differences
    :from="from"
    :to="to"
    :options="data ?? {}"
    :profiles="profiles"
    :left="'Version ' + from.number"
    :right="'Version ' + to.number"
  />
</template>
