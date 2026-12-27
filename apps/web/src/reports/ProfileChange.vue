<script setup lang="ts">
import type { ConfigSettings } from '@goblet/api/config';
import { computed } from 'vue';
import { shown, useCoverage } from '../configs/coverage';
import ValueChange from '../ui/ValueChange.vue';

/** A change of behaviour profiles. A config keeps the ids of their versions, so their names are read here. */
type Profiles = ConfigSettings['profiles'] | null;
const props = defineProps<{ projectId: string; before: Profiles; after: Profiles }>();
const { data, failure } = useCoverage(props.projectId);
const say = (value: Profiles) => value && shown('profiles', value, data.value?.profiles ?? []);
const words = computed(() => ({ before: say(props.before), after: say(props.after) }));
</script>

<template>
  <span v-if="!data && !failure" class="muted">Loading</span>
  <!-- A version whose profile was archived, or that this person may not read, has no name. -->
  <template v-else-if="words.before === words.after">Changed to other profile versions</template>
  <ValueChange v-else :before="words.before" :after="words.after" />
</template>
