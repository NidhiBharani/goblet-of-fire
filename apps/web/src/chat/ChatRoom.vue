<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { z } from 'zod';
import { RouterLink } from 'vue-router';
import { showMoment } from '../experiments/show-moment';
import { useAnswer } from '../api/use-answer';
import { holds, useSession } from '../access/session';
import { callApi, reasonOf } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useChanges } from '../api/use-changes';
import SettingsList from '../configs/SettingsList.vue';
import { harnessBuild, harnessText } from '../ui/words';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import CodeBlock from '../ui/CodeBlock.vue';
import PageHead from '../ui/PageHead.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import ChatTabs from './ChatTabs.vue';
import ChatSetup from './ChatSetup.vue';
import ReplyDetails from './ReplyDetails.vue';
import { conversations, conversation, type Choices, type Chat } from './answers';
import { madeOf, selection, problem, profileNames } from './setup';

const props = defineProps<{
  projectId: string;
  options: Choices;
  version: string;
  deployment?: Choices['deployments'][number];
}>();
const emit = defineEmits<{ refresh: [] }>();
const root = '/projects/' + props.projectId;
const session = useSession();
const see = computed(() => holds(session.value, 'chat.details', props.projectId));
const { busy, failure, run } = useAction();
const access = useAction();
function request() {
  return access.run(async () => {
    await callApi('POST', '/access-requests', {
      answer: z.undefined(),
      body: { permission: 'chat.details', projectId: props.projectId },
    });
    return 'Access requested. Admins are notified once a day.';
  });
}

const {
  data: records,
  failure: historyError,
  retry,
  readAgain,
} = useAnswer(() => root + '/chats', conversations);
const history = computed(
  () => records.value?.filter((c) => c.deploymentId === (props.deployment?.id ?? null)) ?? [],
);
const setup = ref(selection(props.options, props.version));
const chat = ref<Chat>();
const text = ref('');
const selected = ref('');
const sent = ref('');
const streamError = ref('');
const deployed = computed(() =>
  props.options.configs.find((c) => c.configVersionId === props.version),
);
const paused = computed(() => !!props.deployment && !props.deployment.enabled);
const input = computed(() => {
  if (props.deployment) return { deploymentId: props.deployment.id };
  const { configVersionId, harnessBuildId, modelEntryId, settings } = setup.value;
  return configVersionId
    ? { configVersionId }
    : { setup: { harnessBuildId, modelEntryId, settings } };
});
const signature = computed(() => JSON.stringify(input.value));
const changed = computed(
  () =>
    !!chat.value &&
    (props.deployment
      ? chat.value.configVersionId !== props.version
      : signature.value !== sent.value),
);
const refused = computed(() => {
  if (!props.deployment) return problem(props.options, setup.value);
  if (paused.value)
    return 'This deployment is disabled. Previous conversations are still available.';
  return deployed.value
    ? deployed.value.reason
    : 'This deployment has no available config version.';
});
const replying = computed(() => chat.value?.state === 'replying');
const ended = computed(() => chat.value?.state === 'ended');
const disabled = computed(() => busy.value || replying.value);
const canSend = computed(
  () => !!text.value.trim() && !disabled.value && !refused.value && !changed.value && !ended.value,
);
const path = (id: string) => root + '/chats/' + id;
const replies = computed(
  () =>
    chat.value?.sessions.flatMap((s) => s.replies).filter((r) => r.reply !== null || r.failed) ??
    [],
);
const chosen = computed(
  () => replies.value.find((r) => r.id === selected.value) ?? replies.value.at(-1),
);
const picked = computed(() => {
  const { harnessBuildId, modelEntryId, settings, configVersionId } =
    props.deployment && deployed.value ? deployed.value : setup.value;
  const build = props.options.harnessBuilds.find((b) => b.id === harnessBuildId);
  const saved = props.options.configs.find((c) => c.configVersionId === configVersionId);
  return {
    name: saved?.name ?? 'Unsaved',
    version: saved?.version ?? null,
    harness: build ? harnessBuild(build) : 'Unavailable',
    model: props.options.models.find((m) => m.id === modelEntryId)?.name ?? 'Unavailable',
    settings,
  };
});
const active = computed(() => chat.value?.config ?? picked.value);
const profile = computed(() => {
  const name = (id: string | null) =>
    id === null
      ? 'No profile'
      : (profileNames(props.options).find((v) => v.id === id)?.name ?? 'Profile version ' + id);
  if (chat.value) return name(chat.value.config.profileVersionId);
  if (props.deployment)
    return props.deployment.unresolved
      ? 'Profile choice required'
      : name(props.deployment.profileVersionId);
  const p = setup.value.settings.profiles;
  if (p.mode === 'each_agents_own') return 'Legacy profile selection';
  return name(p.mode === 'named' ? p.profileVersionId : null);
});
watch(failure, (reason) => {
  if (reason && props.deployment) emit('refresh');
});
watch(signature, () => {
  failure.value = undefined;
});
function open(event: Event) {
  if (!(event.target instanceof HTMLSelectElement)) return;
  const id = event.target.value;
  return run(async () => {
    const result = await callApi('GET', path(id), { answer: conversation });
    if (result.deploymentId !== (props.deployment?.id ?? null))
      throw new Error('Choose a conversation from this history.');
    const { harnessBuildId, modelEntryId, settings } = result.config;
    if (!props.deployment)
      setup.value = {
        harnessBuildId,
        modelEntryId,
        settings: structuredClone(settings),
        configVersionId: result.configVersionId ?? '',
      };
    sent.value = signature.value;
    text.value = '';
    selected.value = '';
    streamError.value = '';
    chat.value = result;
  });
}

async function read() {
  const before = chat.value;
  if (!before) return;
  try {
    const result = await callApi('GET', path(before.id), { answer: conversation });
    if (chat.value === before) {
      chat.value = result;
      streamError.value = '';
    }
  } catch (error) {
    streamError.value = reasonOf(error);
  }
}
useChanges(
  () => (chat.value && !ended.value && !busy.value ? path(chat.value.id) + '/progress' : undefined),
  read,
  (data) =>
    chat.value?.state !== 'ready' ||
    !!streamError.value ||
    !z.object({ state: z.literal('ready') }).safeParse(data).success,
);

async function end() {
  if (chat.value && !ended.value)
    chat.value = await callApi('POST', path(chat.value.id) + '/end', { answer: conversation });
}
async function start() {
  const previous = chat.value;
  const result = await callApi('POST', root + '/chats', {
    answer: conversation,
    body: { ...input.value, replayOf: previous?.id },
  });
  sent.value = signature.value;
  selected.value = '';
  streamError.value = '';
  chat.value = result;
  void readAgain();
  return result;
}
function send() {
  if (!canSend.value) return;
  return run(async () => {
    const current = chat.value ?? (await start());
    await callApi('POST', path(current.id) + '/messages', {
      answer: z.object({ replyId: z.guid() }),
      body: { text: text.value },
    });
    selected.value = '';
    text.value = '';
    chat.value = { ...current, state: 'replying' };
    await read();
  });
}
function newSession() {
  return run(async () => {
    if (!chat.value) return;
    await callApi('POST', path(chat.value.id) + '/sessions', {
      answer: z.object({ id: z.guid() }),
    });
    await read();
  });
}
const endedWhy = computed(() => {
  const reason = chat.value?.reason;
  if (!reason) return 'Chat ended.';
  // Only its owner sees a chat here.
  return reason === 'Ended by owner'
    ? 'Chat ended by you.'
    : `Chat ended: ${reason.toLowerCase()}.`;
});
function fresh() {
  return run(async () => {
    await end();
    chat.value = undefined;
    text.value = '';
    selected.value = '';
    streamError.value = '';
  });
}
</script>
<template>
  <template v-if="!deployment">
    <PageHead title="Playground">
      <span class="muted"
        >Private conversations count towards project spend and stay out of experiment results.</span
      >
      <template #actions>
        <RouterLink
          v-if="holds(session, 'config.live', projectId) && setup.configVersionId && !refused"
          class="button"
          :to="{ path: root + '/deployments', query: { version: setup.configVersionId } }"
          >Deploy this version</RouterLink
        >
      </template>
    </PageHead>
    <ChatTabs :project-id />
    <ChatSetup v-model="setup" :options :disabled>
      <template #summary>
        <p class="page-actions">
          <b>{{ madeOf(picked) }}</b>
        </p>
      </template>
      <ErrorNote v-if="refused">{{ refused }}</ErrorNote>
      <AppNote v-if="changed" tone="warn"
        >Replay these messages with the new settings. The original conversation stays available.
        <template #actions>
          <button class="button" type="button" :disabled="!!refused" @click="run(start)">
            Apply and replay
          </button>
        </template>
      </AppNote>
    </ChatSetup>
  </template>
  <AppNote v-else-if="refused" tone="warn">{{ refused }}</AppNote>
  <AppNote v-else-if="changed" tone="warn">
    This conversation used a different config version. Start a new chat or replay its messages with
    the current version.
    <template #actions>
      <button class="button" :disabled="disabled" @click="run(start)">
        Replay with current version
      </button>
    </template>
  </AppNote>
  <ErrorNote v-if="historyError" what="Conversations" :retry>{{ historyError }}</ErrorNote>
  <ErrorNote v-if="failure || streamError">{{ failure || streamError }}</ErrorNote>
  <div class="columns">
    <AppCard flush title="Conversation">
      <template #aside>
        <button
          v-if="chat"
          class="button"
          type="button"
          :disabled="disabled || ended || changed || !!refused"
          @click="newSession"
        >
          New session
        </button>
        <button
          v-if="chat && !ended"
          class="button"
          type="button"
          :disabled="busy"
          @click="run(end)"
        >
          End chat
        </button>
        <button class="button" type="button" :disabled="busy" @click="fresh">New chat</button>
      </template>
      <FormField
        v-if="history.length"
        v-slot="{ field }"
        label="Previous conversation"
        class="history"
      >
        <select v-bind="field" :value="chat?.id ?? ''" :disabled="disabled" @change="open">
          <option value="" disabled>Choose a conversation</option>
          <option v-for="item in history" :key="item.id" :value="item.id">
            {{ item.config.name
            }}{{ item.config.version ? ' v' + String(item.config.version) : '' }} ·
            {{ showMoment(item.createdAt) }}
          </option>
        </select>
      </FormField>
      <div class="messages" tabindex="0" role="log" aria-label="Conversation">
        <div>
          <p v-if="!chat" class="muted">Send a message to start a chat.</p>
          <template v-for="group in chat?.sessions" :key="group.id">
            <p class="divider">
              Session {{ group.number
              }}{{ group.number > 1 ? '. Files and conversation reset.' : '' }}
            </p>
            <template v-for="r in group.replies" :key="r.id">
              <p class="bubble mine">{{ r.text }}</p>
              <div v-if="r.reply !== null || r.failed" class="answer">
                <AppNote v-if="r.failed" tone="bad"
                  >The harness could not finish this reply.</AppNote
                >
                <p
                  v-else-if="r.reply"
                  class="bubble"
                  :class="{ chosen: see && chosen?.id === r.id }"
                >
                  {{ r.reply }}
                </p>
                <p v-else class="bubble muted">Empty reply</p>
                <details v-for="file in r.files" :key="file.path">
                  <summary class="mono">{{ file.path }}</summary>
                  <CodeBlock :text="file.content ?? 'Content unavailable'" :label="file.path" />
                </details>
                <button
                  v-if="see"
                  class="link"
                  type="button"
                  :aria-pressed="chosen?.id === r.id"
                  @click="selected = r.id"
                >
                  {{ chosen?.id === r.id ? 'Details shown' : 'View details' }}
                </button>
              </div>
            </template>
          </template>
          <p v-if="replying" class="muted" role="status">Reply in progress…</p>
          <p v-else-if="chat?.state === 'starting'" class="muted" role="status">Starting chat…</p>
          <p v-else-if="ended" class="muted" role="status">
            {{ endedWhy }} Start a new chat to continue.
          </p>
        </div>
      </div>
      <form @submit.prevent="send">
        <FormField v-slot="{ field }" label="Message">
          <textarea
            v-bind="field"
            v-model="text"
            rows="2"
            :disabled="busy || ended || (!!deployment && (!!refused || changed))"
            @keydown.enter.exact.prevent="send"
          />
        </FormField>
        <button class="button primary" :disabled="!canSend">Send</button>
      </form>
    </AppCard>
    <div class="column">
      <AppCard title="Reply details">
        <template v-if="see && chosen" #aside
          >Reply {{ replies.indexOf(chosen) + 1 }} of {{ replies.length }}</template
        >
        <template v-if="!see">
          <p>Viewing the steps, memory, tools and cost of a reply requires permission.</p>
          <ErrorNote v-if="access.failure.value">{{ access.failure.value }}</ErrorNote>
          <AppNote v-if="access.notice.value" tone="good" announce>{{
            access.notice.value
          }}</AppNote>
          <button
            v-else
            class="button"
            type="button"
            :disabled="access.busy.value"
            @click="request"
          >
            Request access
          </button>
        </template>
        <ReplyDetails
          v-else-if="chat && chosen"
          :path="path(chat.id) + '/replies/' + chosen.id + '/details'"
        />
        <p v-else class="muted">Details appear after a reply.</p>
      </AppCard>
      <AppCard v-if="!deployment || chat || deployed" title="Active config">
        <SettingsList :settings="active.settings" :profile="profile">
          <template v-if="deployment">
            <dt>Deployment</dt>
            <dd>{{ deployment.name }}</dd>
          </template>
          <dt>Config</dt>
          <dd>{{ active.name }} {{ active.version ? 'v' + String(active.version) : '' }}</dd>
          <dt>Harness</dt>
          <dd>{{ harnessText(active.harness) }}</dd>
          <dt>Model</dt>
          <dd>{{ active.model }}</dd>
        </SettingsList>
      </AppCard>
    </div>
  </div>
</template>
<style scoped>
.history {
  margin: 12px 14px 0;
}
.messages {
  display: flex;
  flex-direction: column-reverse;
  height: min(460px, 65vh);
  overflow-y: auto;
}
.messages > div {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-bottom: auto;
  padding: 14px;
}
.divider {
  display: flex;
  align-items: center;
  gap: 12px;
  color: var(--muted);
}
.divider::before,
.divider::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--border);
}
.bubble {
  padding: 7px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.mine {
  align-self: flex-end;
  max-width: 80%;
  border-color: var(--accent);
  color: var(--on-solid);
  background: var(--accent);
}
.answer {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  align-self: flex-start;
  gap: 4px;
  max-width: 80%;
}
.answer details {
  max-width: 100%;
  overflow-wrap: anywhere;
}
.chosen {
  border-color: var(--accent);
  background: var(--accent-bg);
}
form {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  padding: 10px 14px 12px;
  border-top: 1px solid var(--border);
}
form > .field {
  flex: 1;
}
</style>
