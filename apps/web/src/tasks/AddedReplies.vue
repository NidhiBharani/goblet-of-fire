<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { addedReplySchema, replyCandidate } from '@goblet/api/judge';
import { callApi } from '../api/call-api';
import { useAnswer } from '../api/use-answer';
import { useAction } from '../api/use-action';
import ActionNote from '../ui/ActionNote.vue';
import AppCard from '../ui/AppCard.vue';
import FormField from '../ui/FormField.vue';
import CheckField from '../ui/CheckField.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import CodeBlock from '../ui/CodeBlock.vue';
import { inWords } from '../ui/words';
import ReplyMarks from './ReplyMarks.vue';
import RubricMarks from './RubricMarks.vue';

const emit = defineEmits<{ finished: [] }>();
const path = '/calibration-replies/replies';
const { data: list, readAgain, failure } = useAnswer(() => path, addedReplySchema.array());
const {
  data: candidates,
  readAgain: refresh,
  failure: problem,
} = useAnswer(() => '/calibration-replies/candidates', replyCandidate.array());
const { busy, run, notice, failure: error } = useAction();
const adding = ref(false),
  knownBad = ref(false),
  trial = ref(''),
  selected = ref('');
const candidate = computed(
  () => candidates.value?.find((c) => c.trialId === trial.value) ?? candidates.value?.[0],
);
const current = computed(
  () =>
    list.value?.find((r) => r.id === selected.value) ??
    list.value?.find((r) => r.state === 'marking') ??
    list.value?.[0],
);
const evidence = computed(() => (adding.value ? candidate.value : current.value));
const marks = ref<{ id: string; met: boolean | null; note: string }[]>([]);
watch(
  current,
  (r) => {
    marks.value =
      r?.criteria.map(({ id }) => {
        const saved = r.marks.find((m) => m.id === id);
        return { id, met: saved?.met ?? null, note: saved?.note ?? '' };
      }) ?? [];
  },
  { immediate: true },
);
const marked = computed(() => marks.value.filter((m) => m.met !== null && m.note.trim()));
function choose(event: Event) {
  if (event.target instanceof HTMLSelectElement) {
    if (adding.value) trial.value = event.target.value;
    else selected.value = event.target.value;
    notice.value = undefined;
  }
}
function add() {
  return run(async () => {
    const saved = await callApi('POST', path, {
      answer: addedReplySchema,
      body: { trialId: candidate.value?.trialId, knownBad: knownBad.value },
    });
    selected.value = saved.id;
    knownBad.value = false;
    adding.value = false;
    await Promise.all([readAgain(), refresh()]);
  });
}
function save(finish: boolean) {
  return run(async () => {
    const reply = current.value;
    if (!reply) return;
    const base = path + '/' + reply.id;
    await callApi('PUT', base + '/marks', { answer: addedReplySchema, body: marked.value });
    if (finish) {
      await callApi('POST', base + '/finish', { answer: addedReplySchema });
      emit('finished');
    }
    selected.value = reply.id;
    await readAgain();
    return finish ? 'Reply labelled.' : 'Marks saved.';
  });
}
</script>
<template>
  <AppCard title="Additional labelled replies">
    <template #aside
      ><button
        class="button"
        :disabled="busy"
        @click="
          adding = !adding;
          notice = undefined;
        "
      >
        {{ adding ? 'Cancel' : 'Add replies' }}
      </button></template
    >
    <ErrorNote v-if="failure || problem">{{ failure || problem }}</ErrorNote>
    <template v-if="adding">
      <FormField v-if="candidate" label="Saved reply" v-slot="{ field }"
        ><select v-bind="field" :value="candidate.trialId" :disabled="busy" @change="choose">
          <option v-for="(c, i) in candidates" :key="c.trialId" :value="c.trialId">
            {{ i + 1 }} · {{ c.reply.slice(0, 80) || c.files[0]?.path }}
          </option>
        </select></FormField
      >
      <p v-else class="muted">No saved rubric replies available.</p>
    </template>
    <FormField v-else-if="current" label="Added reply" v-slot="{ field }"
      ><select v-bind="field" :value="current.id" :disabled="busy" @change="choose">
        <option v-for="r in list" :key="r.id" :value="r.id">
          {{ r.number }} · {{ inWords(r.state) }} {{ r.knownBad ? '· Known bad' : '' }}
        </option>
      </select></FormField
    >
    <template v-if="evidence">
      <p v-for="(s, i) in evidence.sessions" :key="i">{{ s.prompt }}</p>
      <p class="quoted">{{ evidence.reply }}</p>
      <div v-for="file in evidence.files" :key="file.path">
        {{ file.path }}<CodeBlock :text="file.content" wrap />
      </div>
      <p v-if="evidence.hidden" class="muted">
        The config and judge’s marks stay hidden until marking is finished.
      </p>
      <template v-if="adding">
        <CheckField label="Known bad reply" v-model="knownBad" />
        <button class="button" :disabled="busy" @click="add">Add reply</button>
      </template>
      <template v-else-if="current">
        <ReplyMarks
          v-model="marks"
          :criteria="current.criteria"
          :locked="busy || current.hidden === false"
        />
        <div v-if="current.state === 'marking'" class="page-actions">
          <button class="button" :disabled="busy || !marked.length" @click="save(false)">
            Save marks
          </button>
          <button
            class="button primary"
            :disabled="busy || marked.length !== marks.length"
            @click="save(true)"
          >
            Finish marking
          </button>
        </div>
        <template v-else-if="!current.hidden && current.judge">
          <p>Config version · {{ current.configVersionId }}</p>
          <RubricMarks :result="current.judge" :criteria="current.criteria" />
        </template>
      </template>
    </template>
    <ActionNote :failure="error" :notice />
  </AppCard>
</template>
