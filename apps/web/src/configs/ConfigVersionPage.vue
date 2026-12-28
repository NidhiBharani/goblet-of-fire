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
  edit?: boolean;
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
    v-else-if="!edit && version && data && !failure"
    :key="version.versionId"
    :project-id
    :kind
    :version
    :versions="data.versions"
  />
  <template v-else>
    <PageHead :title="version ? version.name + ' · New version' : 'New ' + singular[kind]">
      <template #breadcrumb
        ><RouterLink :to="root">{{ titles[kind] }}</RouterLink
        ><template v-if="version">
          /
          <RouterLink :to="root + '/' + configId + '/' + version.versionId"
            >Version {{ version.number }}</RouterLink
          ></template
        ></template
      >
    </PageHead>
    <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
    <ErrorNote v-else-if="configId && !version">This version is unavailable.</ErrorNote>
    <ErrorNote v-else-if="data?.archivedAt"
      >Restore this {{ singular[kind] }} before saving another version.</ErrorNote
    >
    <ModelEditor
      v-else-if="kind === 'model-configs' && (!version || 'model' in version)"
      :key="route.path"
      :project-id
      :root
      :source="version"
      :latest="data"
    />
    <HarnessEditor
      v-else-if="kind === 'harness-configs' && (!version || 'harness' in version)"
      :key="route.path"
      :project-id
      :root
      :source="version"
      :latest="data"
    />
  </template>
</template>
