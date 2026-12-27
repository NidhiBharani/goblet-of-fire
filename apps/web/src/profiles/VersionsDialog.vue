<script
  setup
  lang="ts"
  generic="Version extends { versionId: string; number: number; note: string }"
>
import { computed, ref } from 'vue';
import CodeBlock from '../ui/CodeBlock.vue';
import FormField from '../ui/FormField.vue';
import LockedOption from '../ui/LockedOption.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import PartDifferences from './PartDifferences.vue';
import type { Part } from './version-drafts';

/** Every version of a profile, a skill or a seed memory: to read, to compare and to go back to. */
const props = defineProps<{
  title: string;
  /** Newest first. */
  versions: Version[];
  /** The one the page holds now. */
  current: string | undefined;
  parts: (version: Version) => Part[];
  editable: boolean;
  /** Why no version can be taken back yet. */
  locked?: string | undefined;
}>();
const emit = defineEmits<{ close: []; choose: [version: Version] }>();
const find = (id: string) => props.versions.find((v) => v.versionId === id);
const openId = ref(props.current ?? props.versions[0]?.versionId ?? '');
const open = computed(() => find(openId.value));
const besideId = ref('');
const beside = computed(() => find(besideId.value));
const action = computed(() => {
  if (!props.editable || !open.value || openId.value === props.current) return undefined;
  const isNewest = openId.value === props.versions[0]?.versionId;
  return `${isNewest ? 'Use' : 'Restore'} version ${String(open.value.number)}`;
});
</script>
<template>
  <ModalDialog :title="title" @close="emit('close')">
    <div class="fields">
      <FormField v-slot="{ field }" label="Version">
        <select v-bind="field" v-model="openId">
          <option v-for="v in versions" :key="v.versionId" :value="v.versionId">
            Version {{ v.number }}
          </option>
        </select>
      </FormField>
      <FormField v-if="versions.length > 1" v-slot="{ field }" label="Compare with">
        <select v-bind="field" v-model="besideId">
          <option value="">None chosen</option>
          <option
            v-for="v in versions.filter((one) => one.versionId !== openId)"
            :key="v.versionId"
            :value="v.versionId"
          >
            Version {{ v.number }}
          </option>
        </select>
      </FormField>
    </div>
    <template v-if="open">
      <p class="muted">{{ open.note }}</p>
      <div class="content" tabindex="0" role="region" aria-label="Version content">
        <PartDifferences
          v-if="beside && beside !== open"
          :before="parts(open)"
          :after="parts(beside)"
          :left="'Version ' + open.number"
          :right="'Version ' + beside.number"
        />
        <template v-for="part in parts(open)" v-else :key="part.name">
          <h3>{{ part.name }}</h3>
          <CodeBlock v-if="part.text" :text="part.text" :label="part.name" wrap />
          <p v-else class="muted">None</p>
        </template>
      </div>
    </template>
    <template #actions="{ close }">
      <template v-if="action && open">
        <LockedOption v-if="locked" :reason="locked"
          ><button type="button" class="button" disabled>{{ action }}</button></LockedOption
        >
        <button v-else type="button" class="button primary" @click="emit('choose', open)">
          {{ action }}
        </button>
      </template>
      <button type="button" class="button" @click="close">Close</button>
    </template>
  </ModalDialog>
</template>
<style scoped>
.fields {
  --field-width: 180px;
}

.content {
  --code-height: 200px;

  display: grid;
  gap: 6px;
  max-height: 55vh;
  overflow-y: auto;
}
</style>
