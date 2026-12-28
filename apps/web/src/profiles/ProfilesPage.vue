<script setup lang="ts">
import { profileListSchema } from '@goblet/api/profile';
import { computed, ref } from 'vue';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import ListDetail from '../ui/ListDetail.vue';
import PageHead from '../ui/PageHead.vue';
import { harnessName } from '../ui/words';
import ProfileEditor from './ProfileEditor.vue';
const props = defineProps<{ projectId: string }>();
const root = '/projects/' + props.projectId;
const session = useSession();
const {
  data: profiles,
  failure: noProfiles,
  retry,
  readAgain,
} = useAnswer(() => root + '/profiles', profileListSchema);
const selected = ref<string>();
const current = computed(
  () => profiles.value?.find((p) => p.id === selected.value) ?? profiles.value?.[0],
);
const creating = ref(false);
/** A save opens the editor anew. A version someone else saves leaves what is typed there. */
const saves = ref(0);
async function saved(id: string) {
  await readAgain();
  selected.value = id;
  creating.value = false;
  saves.value += 1;
}
</script>
<template>
  <PageHead title="Agent profiles"
    ><span class="muted">Versioned instructions, skills and seed memory for one harness</span>
    <template #actions
      ><button
        v-if="current && holds(session, 'profile.edit', projectId)"
        class="button primary"
        type="button"
        @click="creating = true"
      >
        New profile
      </button></template
    ></PageHead
  >
  <ErrorNote v-if="noProfiles" what="Agent profiles" :retry="retry">{{ noProfiles }}</ErrorNote>
  <LoadingState v-else-if="!profiles" />
  <template v-else>
    <template v-if="current">
      <ListDetail
        label="Profiles"
        :items="profiles"
        :item-key="(p) => p.id"
        v-bind="creating ? {} : { selected: current }"
        @choose="
          selected = $event.id;
          creating = false;
        "
      >
        <template #item="{ item }"
          ><span
            ><b>{{ item.name }}</b
            >{{ ' ' }}
            <span class="muted"
              >Version {{ item.number }} ·
              {{ item.harnessName ? harnessName(item.harnessName) : 'Older profile' }}</span
            ></span
          ></template
        >
        <ProfileEditor
          :key="creating ? 'new' : current.id + '/' + saves"
          :project-id="projectId"
          :profiles="profiles"
          :source="current"
          :creating="creating"
          @saved="saved"
        />
      </ListDetail>
    </template>
    <EmptyState v-else title="No agent profiles"
      >Every profile is archived. Restore one to use it or to start a new one.</EmptyState
    >
  </template>
</template>
