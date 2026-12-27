<script setup lang="ts">
import DraftPage from './DraftPage.vue';
import OverridesCard from './OverridesCard.vue';
import PlanConfigs from './PlanConfigs.vue';
import PlanTasks from './PlanTasks.vue';
import ReadinessChecks from './ReadinessChecks.vue';

defineProps<{ projectId: string; experimentId: string }>();
</script>

<template>
  <DraftPage
    v-slot="{ draft, parts, review }"
    :project-id="projectId"
    :experiment-id="experimentId"
  >
    <section class="card field" aria-labelledby="name-heading">
      <h2 id="name-heading">Name</h2>
      <input
        v-model="draft.name"
        aria-labelledby="name-heading"
        required
        maxlength="120"
        autocomplete="off"
      />
    </section>
    <PlanConfigs
      v-model:plan="draft.plan"
      :versions="parts.configVersions"
      :comparisons="review.comparisons"
    />
    <section class="card field" aria-labelledby="hypothesis-heading">
      <h2 id="hypothesis-heading">Hypothesis</h2>
      <label for="hypothesis">Expected outcome</label>
      <textarea id="hypothesis" v-model="draft.plan.hypothesis" rows="2" maxlength="5000" />
    </section>
    <PlanTasks
      v-model:plan="draft.plan"
      :agents="parts.agents"
      :tasks="parts.tasks"
      :review="review"
    />
    <ReadinessChecks :items="review.readiness" />
    <OverridesCard :overrides="review.overrides" />
  </DraftPage>
</template>

<style scoped>
.field h2 {
  margin-bottom: 8px;
}
</style>
