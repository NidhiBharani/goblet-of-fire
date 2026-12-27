<script setup lang="ts">
import {
  modelDetailSchema,
  modelSchema,
  modelVersionSchema,
  modelContentSchema,
  draftAnswerSchema,
  webDraftSchema,
  type ModelContent,
  type ModelVersion,
} from '@goblet/api/models';
import { computed, ref, watch } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import { callApi } from '../api/call-api';
import { showMoment } from '../experiments/show-moment';
import LoadingState from '../ui/LoadingState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import PageHead from '../ui/PageHead.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import StateBadge from '../ui/StateBadge.vue';
import { useAction } from './use-action';
import { label } from './setting';
import ModelEditor from './ModelEditor.vue';

const props = defineProps<{ id: string }>();
const path = computed(() => '/model-entries/' + props.id);
const session = useSession();
const router = useRouter();
const { data: model, failure, readAgain } = useAnswer(() => path.value, modelDetailSchema);
const {
  data: versions,
  failure: historyFailure,
  readAgain: history,
} = useAnswer(() => path.value + '/versions', modelVersionSchema.array());
const { pending, error, run } = useAction();
const manage = computed(
  () => holds(session.value, 'model.manage') && model.value?.state !== 'retired',
);
const editable = computed(() => manage.value && model.value?.state !== 'disabled');
const registering = computed(
  () =>
    !model.value?.family &&
    model.value?.currentVersion.content.origin === 'template' &&
    model.value.currentVersion.number === 1,
);
const template = ref<ModelContent>();
const revision = ref(0);
const dirty = ref(false);
const notice = ref('');
const pages = ref('');
const projectId = ref(session.value?.projects[0]?.id);
const modal = ref<'disable' | 'web' | 'restore'>();
const restoring = ref<ModelVersion>();
const reason = ref('');
function close() {
  modal.value = undefined;
  error.value = '';
  reason.value = '';
}
function useTemplate() {
  return run(async () => {
    template.value = await callApi('GET', path.value + '/template', { answer: modelContentSchema });
    revision.value++;
    dirty.value = true;
  });
}
watch(
  () => model.value?.currentVersion.id,
  () => {
    template.value = undefined;
    dirty.value = false;
    if (registering.value && editable.value) void useTemplate();
  },
  { immediate: true },
);
async function refresh() {
  close();
  await Promise.all([readAgain(), history()]);
  notice.value = 'New version saved.';
}
function approve() {
  return run(async () => {
    await callApi('POST', path.value + '/approve', { answer: modelSchema });
    await readAgain();
    notice.value = 'Model approved.';
  });
}
function disable() {
  return run(async () => {
    await callApi('POST', path.value + '/disable', {
      answer: modelDetailSchema.pick({ configs: true }),
    });
    await router.push('/models');
  });
}
function restore() {
  return run(async () => {
    await callApi('POST', path.value + '/restore', {
      answer: modelVersionSchema,
      body: {
        baseVersionId: model.value?.currentVersion.id,
        versionId: restoring.value?.id,
        reason: reason.value,
      },
    });
    await refresh();
  });
}
function draft() {
  const parsed = webDraftSchema.safeParse({
    projectId: projectId.value,
    pages: pages.value.trim().split(/\s+/),
  });
  if (!parsed.success) {
    error.value = 'Choose a project and enter one to five HTTPS addresses.';
    return;
  }
  return run(async () => {
    const result = await callApi('POST', path.value + '/web-drafts', {
      answer: draftAnswerSchema,
      body: parsed.data,
      showGatewayError: true,
      limitMs: 270000,
    });
    if ('template' in result) {
      close();
      template.value = result.template;
      revision.value++;
      dirty.value = true;
      notice.value = 'No reliable sources found. Fill in the template.';
    } else await refresh();
  });
}
</script>
<template>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!model" />
  <template v-if="model">
    <PageHead :title="model.name">
      <template #breadcrumb
        ><RouterLink to="/models">Models</RouterLink> /
        {{ registering ? 'Register model' : 'Model entry' }}</template
      >
      <template #state
        ><StateBadge :tone="model.state === 'approved' ? 'good' : 'neutral'">{{
          label(model.state)
        }}</StateBadge></template
      >
      <span v-if="model.state === 'draft' || model.state === 'discovered'" class="muted"
        >{{
          model.currentVersion.content.origin === 'web_lookup'
            ? 'Drafted from public documentation. '
            : ''
        }}Unavailable until approved.</span
      >
      <template v-if="manage" #actions>
        <div class="page-actions">
          <template v-if="editable">
            <button v-if="!model.family" class="button" :disabled="pending" @click="useTemplate">
              Use blank template
            </button>
            <button
              v-if="!model.family && model.state !== 'approved'"
              class="button"
              :disabled="pending"
              @click="modal = 'web'"
            >
              Draft from web
            </button>
            <button v-if="model.state === 'approved'" class="button" @click="modal = 'disable'">
              Disable
            </button>
          </template>
          <button
            v-if="model.state !== 'approved' || model.warning"
            class="button primary"
            :disabled="pending || dirty || (registering && editable)"
            @click="approve"
          >
            {{ model.state === 'disabled' ? 'Restore' : 'Approve' }}
          </button>
        </div>
      </template>
    </PageHead>
    <ErrorNote v-if="model.warning">{{ model.warning }}</ErrorNote>
    <ErrorNote v-if="error && !modal">{{ error }}</ErrorNote>
    <p v-if="dirty && model.state !== 'approved'" class="muted">
      Save the version before approval.
    </p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <ModelEditor
      :key="model.currentVersion.id + String(revision)"
      :initial="template ?? model.currentVersion.content"
      :version="model.currentVersion"
      :editable="editable && !pending"
      @dirty="dirty = $event"
      @saved="refresh"
    >
      <section class="card stack">
        <h2>Version history</h2>
        <ErrorNote v-if="historyFailure">{{ historyFailure }}</ErrorNote>
        <details v-for="v in versions" :key="v.id">
          <summary>
            Version {{ v.number }} · {{ v.savedBy?.name ?? 'Platform' }},
            {{ showMoment(v.createdAt) }}
            <p class="muted">{{ v.note }}</p>
          </summary>
          <pre class="quoted mono">{{ JSON.stringify(v.content, null, 2) }}</pre>
          <button
            v-if="editable && v.id !== model.currentVersion.id"
            type="button"
            class="button"
            @click="
              restoring = v;
              modal = 'restore';
            "
          >
            Restore version {{ v.number }}
          </button>
        </details>
      </section>
      <section class="card stack">
        <h2>Used by</h2>
        <p>Configs · {{ model.configs.map((c) => c.name).join(', ') || 'None' }}</p>
        <p>Runs · {{ model.runs.map((r) => r.number).join(', ') || 'None' }}</p>
        <p>{{ model.requiresRescore ? 'Rescore required' : 'No rescore required' }}</p>
      </section>
    </ModelEditor>
    <ModalDialog v-if="modal" labelled-by="title" @close="close">
      <div class="stack">
        <template v-if="modal === 'disable'">
          <h2 id="title">Disable {{ model.name }}</h2>
          <p>Configs using this model cannot start until changed.</p>
          <p>{{ model.configs.map((c) => c.name).join(', ') || 'No configs use this model.' }}</p>
          <button class="button primary" :disabled="pending" @click="disable">
            Confirm disable
          </button>
        </template>
        <template v-else-if="modal === 'restore'">
          <h2 id="title">Restore version {{ restoring?.number }} as a new version</h2>
          <div class="field">
            <label for="restore-reason">Reason for restoring</label
            ><input id="restore-reason" v-model.trim="reason" maxlength="500" />
          </div>
          <button class="button primary" :disabled="pending || !reason" @click="restore">
            Restore as new version
          </button>
        </template>
        <template v-else>
          <h2 id="title">Draft from public documentation</h2>
          <p>The default model drafts a new version. Review its sources before approval.</p>
          <label for="project">Project charged for the draft</label>
          <select id="project" v-model="projectId">
            <option v-for="p in session?.projects" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>
          <div class="field">
            <label for="pages">Documentation pages · one HTTPS address per line, up to five</label
            ><textarea id="pages" v-model="pages" rows="5" />
          </div>
          <button class="button primary" :disabled="pending" @click="draft">
            Create web draft
          </button>
        </template>
        <ErrorNote v-if="error">{{ error }}</ErrorNote>
        <button class="button" :disabled="pending" @click="close">Cancel</button>
      </div>
    </ModalDialog>
  </template>
</template>
<style scoped>
summary {
  cursor: pointer;
}
pre {
  max-height: 280px;
  overflow: auto;
}
</style>
