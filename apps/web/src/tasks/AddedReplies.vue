<script setup lang="ts">
import { addedReplySchema, replyCandidate } from '@goblet/api/judge';
import { computed, ref, watch } from 'vue';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import ActionNote from '../ui/ActionNote.vue';
import AppNote from '../ui/AppNote.vue';
import CheckField from '../ui/CheckField.vue';
import CodeBlock from '../ui/CodeBlock.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import StateBadge from '../ui/StateBadge.vue';
import { counted } from '../ui/words';
import ReplyMarks from './ReplyMarks.vue';
import RubricMarks from './RubricMarks.vue';

/**
 * Saved replies of trials that a person marks and adds to the calibration set. What the judge gave
 * is not in the API's answer until the person has finished.
 */
const emit = defineEmits<{ finished: [] }>();
const path = '/calibration-replies/replies';
const { data: list, readAgain, failure, retry } = useAnswer(() => path, addedReplySchema.array());
const {
  data: candidates,
  readAgain: refresh,
  failure: problem,
  retry: retryCandidates,
} = useAnswer(() => '/calibration-replies/candidates', replyCandidate.array());
const { busy, run, notice, failure: error } = useAction();

const unfinished = computed(() => list.value?.filter((r) => r.state === 'marking') ?? []);
const open = ref<'choose' | 'mark'>();
const trial = ref('');
const knownBad = ref(false);
const selected = ref('');
const candidate = computed(
  () => candidates.value?.find((c) => c.trialId === trial.value) ?? candidates.value?.[0],
);
const current = computed(
  () =>
    list.value?.find((r) => r.id === selected.value) ?? unfinished.value[0] ?? list.value?.at(-1),
);
const shown = computed(() => (open.value === 'choose' ? candidate.value : current.value));

const marks = ref<{ id: string; met: boolean | null; note: string }[]>([]);
// Not at every new answer: a mark without its note is not saved, and stays here.
watch(
  () => current.value?.id,
  () => {
    const r = current.value;
    marks.value =
      r?.criteria.map(({ id }) => {
        const saved = r.marks.find((m) => m.id === id);
        return { id, met: saved?.met ?? null, note: saved?.note ?? '' };
      }) ?? [];
  },
  { immediate: true },
);
const marked = computed(() => marks.value.filter((m) => m.met !== null && m.note.trim()));

function show(what: 'choose' | 'mark') {
  notice.value = undefined;
  open.value = what;
}
function choose(event: Event) {
  if (!(event.target instanceof HTMLSelectElement)) return;
  if (open.value === 'choose') trial.value = event.target.value;
  else selected.value = event.target.value;
  notice.value = undefined;
}
function add() {
  return run(async () => {
    const saved = await callApi('POST', path, {
      answer: addedReplySchema,
      body: { trialId: candidate.value?.trialId, knownBad: knownBad.value },
    });
    await Promise.all([readAgain(), refresh()]);
    selected.value = saved.id;
    knownBad.value = false;
    open.value = 'mark';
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
    // It stays the one shown, whichever is unfinished next.
    selected.value = reply.id;
    await readAgain();
    return finish ? 'Reply labelled.' : 'Marks saved.';
  });
}
</script>

<template>
  <ErrorNote v-if="failure || problem" :retry="[retry, retryCandidates]">{{
    failure || problem
  }}</ErrorNote>
  <template v-if="list && candidates">
    <p v-if="list.length">
      {{ counted(list.length, 'reply', 'replies') }} added from trials{{
        unfinished.length ? `, ${String(unfinished.length)} still to mark` : ''
      }}.
    </p>
    <div class="page-actions">
      <button v-if="list.length" class="button" @click="show('mark')">
        {{ unfinished.length ? 'Continue marking' : 'View added replies' }}
      </button>
      <button class="button" @click="show('choose')">Add replies</button>
    </div>
  </template>
  <ModalDialog v-if="open" title="Additional labelled replies" @close="open = undefined">
    <template v-if="open === 'choose'">
      <FormField v-if="candidate" v-slot="{ field }" label="Saved reply">
        <select v-bind="field" :value="candidate.trialId" :disabled="busy" @change="choose">
          <option v-for="(c, i) in candidates" :key="c.trialId" :value="c.trialId">
            {{ i + 1 }}. {{ c.reply.slice(0, 80) || c.files[0]?.path }}
          </option>
        </select>
      </FormField>
      <p v-else class="muted">
        No saved replies left to add. A trial of a task with a rubric leaves one here.
      </p>
    </template>
    <FormField v-else v-slot="{ field }" label="Added reply">
      <select v-bind="field" :value="current?.id" :disabled="busy" @change="choose">
        <option v-for="r in list" :key="r.id" :value="r.id">
          {{ r.number }}, {{ r.state === 'marking' ? 'to mark' : 'labelled'
          }}{{ r.knownBad ? ', known bad' : '' }}
        </option>
      </select>
    </FormField>
    <template v-if="shown">
      <p class="muted">
        {{ shown.scope === 'task' ? 'Mark the whole task.' : 'Mark only the last step.' }}
      </p>
      <template v-for="(turn, i) in shown.trajectory" :key="i">
        <p class="text">
          <span v-if="shown.trajectory.length > 1" class="muted"
            >Step {{ i + 1 }}, session {{ turn.session }}</span
          >
          {{ turn.prompt }}
        </p>
        <p v-if="turn.reply" class="quoted">{{ turn.reply }}</p>
        <div v-for="file in turn.files" :key="file.path">
          <span class="mono">{{ file.path }}</span>
          <CodeBlock :text="file.content" :label="file.path" wrap />
        </div>
        <p v-for="removed in turn.removed_files" :key="removed">
          Removed <span class="mono">{{ removed }}</span>
        </p>
      </template>
    </template>
    <CheckField
      v-if="open === 'choose' && candidate"
      v-model="knownBad"
      label="Known bad reply"
      :disabled="busy"
    />
    <template v-else-if="open === 'mark' && current">
      <p v-if="current.knownBad"><StateBadge tone="bad">Known bad reply</StateBadge></p>
      <AppNote v-if="current.hidden" locked
        >The config and the judge’s marks stay hidden until marking is finished.</AppNote
      >
      <ReplyMarks
        v-model="marks"
        :criteria="current.criteria"
        :labelled="current.state !== 'marking'"
        :busy
      />
      <section v-if="!current.hidden && current.judge" class="stack" aria-label="Judge’s marks">
        <h3>Judge’s marks</h3>
        <RubricMarks :result="current.judge" :criteria="current.criteria" />
      </section>
    </template>
    <ActionNote :failure="error" :notice />
    <template #actions="{ close }">
      <button
        v-if="open === 'choose'"
        class="button primary"
        :disabled="busy || !candidate"
        @click="add"
      >
        Add reply
      </button>
      <template v-else-if="current?.state === 'marking'">
        <button
          class="button primary"
          :disabled="busy || marked.length !== marks.length"
          @click="save(true)"
        >
          Finish marking
        </button>
        <button class="button" :disabled="busy || !marked.length" @click="save(false)">
          Save marks
        </button>
      </template>
      <button class="button" type="button" @click="close">Close</button>
    </template>
  </ModalDialog>
</template>

<style scoped>
.text {
  overflow-wrap: anywhere;
  white-space: pre-line;
}
</style>
