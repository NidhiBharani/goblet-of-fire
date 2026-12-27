<script setup lang="ts">
import { harnessBuildListSchema, configChangeSchema } from '@goblet/api/config';
import { assignmentsSchema, modelSchema } from '@goblet/api/models';
import { limitsInForceSchema } from '@goblet/api/experiment-limits';
import { agentListSchema } from '@goblet/api/agent';
import { computed } from 'vue';
import { z } from 'zod';
import { useRoute } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
import PageFailure from '../ui/PageFailure.vue';
import LoadingState from '../ui/LoadingState.vue';
import { useCoverage } from './coverage';
import ConfigEditor from './ConfigEditor.vue';
const props = defineProps<{ projectId: string; versionId?: string }>();
const route = useRoute();
const root = '/projects/' + props.projectId;
const { data, fresh, failure, retry } = useCoverage(props.projectId);
const {
  data: models,
  failure: noModels,
  retry: retryModels,
} = useAnswer(() => '/model-entries', modelSchema.array());
const {
  data: jobs,
  failure: noJobs,
  retry: retryJobs,
} = useAnswer(() => '/model-assignments', assignmentsSchema);
const {
  data: limits,
  failure: noLimits,
  retry: retryLimits,
} = useAnswer(() => '/experiment-limits', limitsInForceSchema);
const {
  data: builds,
  failure: noBuilds,
  retry: retryBuilds,
} = useAnswer(() => '/harness-builds', harnessBuildListSchema);
const {
  data: agents,
  failure: noAgents,
  retry: retryAgents,
} = useAnswer(() => root + '/agents', agentListSchema);
const {
  data: drafts,
  failure: noDrafts,
  retry: retryDrafts,
} = useAnswer(
  () => root + '/drafts',
  z.array(
    z.object({
      id: z.string(),
      itemId: z.string(),
      kind: z.string(),
      basedOnVersionId: z.string().nullable(),
      content: z.unknown(),
    }),
  ),
);
const source = computed(() => data.value?.versions.find((v) => v.versionId === props.versionId));
const draft = computed(() =>
  drafts.value?.find((d) => d.kind === 'config' && d.itemId === source.value?.configId),
);
const saved = computed(
  () =>
    configChangeSchema.omit({ reason: true, configVersionId: true }).safeParse(draft.value?.content)
      .data,
);
// The editor takes its first values once, and a link here can name a profile version saved just now.
const profile = computed(() => data.value?.profiles.find((p) => p.id === route.query.profile)?.id);
const waiting = computed(() => !!route.query.profile && !profile.value && !fresh.value);
const problem = computed(
  () =>
    failure.value ||
    noModels.value ||
    noJobs.value ||
    noLimits.value ||
    noBuilds.value ||
    noAgents.value ||
    noDrafts.value,
);
</script>
<template>
  <PageFailure
    v-if="problem"
    title="Config editor"
    :retry="[retry, retryModels, retryJobs, retryLimits, retryBuilds, retryAgents, retryDrafts]"
    ><template #breadcrumb><RouterLink :to="root + '/configs'">Configs</RouterLink></template
    >{{ problem }}</PageFailure
  >
  <LoadingState
    v-else-if="waiting || !models || !jobs || !limits || !data || !builds || !drafts || !agents"
  />
  <ErrorNote v-else-if="versionId && !source">This version is unavailable.</ErrorNote>
  <ErrorNote v-else-if="!builds.length || !models.some((m) => m.state === 'approved')"
    >An installed build and an approved model are required.</ErrorNote
  >
  <ConfigEditor
    v-else
    :key="route.fullPath"
    :project-id="projectId"
    :source="source"
    :versions="data.versions"
    :profiles="data.profiles"
    :own-profiles="data.ownProfiles"
    :models="models"
    :builds="builds"
    :limit="limits.limits.tokensPerTrial"
    :default-model="jobs.default_model?.modelEntryId"
    :profile="profile"
    :own-seed="
      agents.some((a) =>
        data?.profiles.some(
          (p) =>
            p.seeded &&
            p.profileId === a.profileId &&
            data?.profiles.find((v) => v.profileId === p.profileId)?.id === p.id,
        ),
      )
    "
    :draft="draft"
    :saved="saved"
  />
</template>
