<script setup lang="ts">
import { activityPage } from '@goblet/api/platform';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import { showDayAndTime } from '../experiments/show-moment';
import AppCard from '../ui/AppCard.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import { deed } from './activity-words';

/** The latest changes. Who signed in is only in the full log. */
defineProps<{ projectId: string }>();
const { data, failure, retry } = useAnswer(() => '/activity?signIns=no', activityPage);
const entries = computed(() => data.value?.entries.slice(0, 5));
</script>

<template>
  <AppCard title="Recent activity">
    <template #aside
      ><RouterLink class="link" :to="`/projects/${projectId}/people/activity`"
        >View all</RouterLink
      ></template
    >
    <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
    <LoadingState v-else-if="!entries" />
    <p v-else-if="!entries.length" class="muted">No changes yet</p>
    <dl v-else class="values">
      <template v-for="entry in entries" :key="entry.id">
        <dt>
          <time :datetime="entry.at">{{ showDayAndTime(entry.at) }}</time>
        </dt>
        <dd>{{ entry.personName }} {{ deed(entry) }}</dd>
      </template>
    </dl>
  </AppCard>
</template>
