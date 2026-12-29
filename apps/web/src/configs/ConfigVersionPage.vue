<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import ConfigDetail from './ConfigDetail.vue';
import HarnessEditor from './HarnessEditor.vue';
import ModelEditor from './ModelEditor.vue';
import { detailSchema, singular, titles, type Library } from './library';

const props = defineProps<{
  projectId: string;
  kind: Library;
  configId?: string;
  versionId?: string;
}>();
const route = useRoute();
const root = computed(() => '/projects/' + props.projectId + '/' + props.kind);
const { data, failure, retry, fresh } = useAnswer(
  () => (props.configId ? root.value + '/' + props.configId : undefined),
  detailSchema,
);
const version = computed(() =>
  props.versionId ? data.value?.versions.find((v) => v.versionId === props.versionId) : data.value,
);
</script>
<template>
  <LoadingState v-if="configId && !failure && (!data || (!version && !fresh))" />
  <ConfigDetail
    v-else-if="version && data && !failure"
    :key="version.versionId"
    :project-id
    :kind
    :version
    :versions="data.versions"
    :latest="data"
  />
  <template v-else>
    <PageHead :title="'New ' + singular[kind]">
      <template #breadcrumb
        ><RouterLink :to="root">{{ titles[kind] }}</RouterLink></template
      >
    </PageHead>
    <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
    <ErrorNote v-else-if="configId && !version">This version is unavailable.</ErrorNote>
    <ModelEditor
      v-else-if="kind === 'model-configs'"
      :key="route.path"
      :project-id
      :root
      :source="undefined"
      :latest="data"
    />
    <HarnessEditor v-else :key="route.path" :project-id :root :source="undefined" :latest="data" />
  </template>
</template>
