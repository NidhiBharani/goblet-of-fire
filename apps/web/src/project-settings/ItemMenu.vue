<script setup lang="ts">
import { ref } from 'vue';
import type { ItemAnswer } from '@goblet/api/platform';
import { holds, useSession } from '../access/session';
import ModalDialog from '../ui/ModalDialog.vue';
import ItemActions from './ItemActions.vue';
import { inWords } from '../ui/words';

const props = defineProps<{
  projectId: string;
  kind: ItemAnswer['kind'];
  id: string;
  name: string;
  ownerId?: string | undefined;
  disabled?: boolean | undefined;
  editPath?: string | undefined;
}>();
const open = ref(false);
const session = useSession();
const emit = defineEmits<{ removed: [] }>();
function changed() {
  open.value = false;
  if (props.kind === 'saved_setup') emit('removed');
}
function removed() {
  open.value = false;
  emit('removed');
}
</script>
<template>
  <button
    v-if="
      editPath ||
      holds(session, 'item.archive', projectId, ownerId) ||
      holds(session, 'item.delete', projectId)
    "
    type="button"
    class="link"
    :aria-label="'Manage ' + name"
    @click="open = true"
  >
    Manage
  </button>
  <Teleport to="body">
    <ModalDialog v-if="open" :title="name" @close="open = false">
      <p class="muted">{{ inWords(kind) }}{{ disabled ? ' · Disabled' : '' }}</p>
      <div class="toolbar">
        <RouterLink v-if="editPath" class="link" :to="editPath" @click="open = false"
          >Edit</RouterLink
        >
        <ItemActions
          :id="props.id"
          :name
          :owner-id
          :disabled
          :project-id
          :kind
          list
          @removed="removed"
          @changed="changed"
        />
      </div>
      <template #actions="{ close }"
        ><button type="button" class="button" @click="close">Close</button></template
      >
    </ModalDialog>
  </Teleport>
</template>
