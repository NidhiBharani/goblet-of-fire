<script setup lang="ts">
import {
  modelDetailSchema,
  modelSchema,
  modelVersionSchema,
  modelContentSchema,
  draftAnswerSchema,
  webDraftSchema,
  type CapabilityResult,
  type ModelContent,
  type ModelVersion,
} from '@goblet/api/models';
import { computed, ref, watch } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { holds, useSession } from '../access/session';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import { callApi } from '../api/call-api';
import { showMoment } from '../experiments/show-moment';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import CodeBlock from '../ui/CodeBlock.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import PageHead from '../ui/PageHead.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import StateBadge from '../ui/StateBadge.vue';
import { inWords } from '../ui/words';
import CapabilityTests from './CapabilityTests.vue';
import ModelEditor from './ModelEditor.vue';
import RunCapabilityTest from './RunCapabilityTest.vue';

const props = defineProps<{ id: string }>();
const path = computed(() => '/model-entries/' + props.id);
const session = useSession();
const router = useRouter();
const { data: model, failure, retry, readAgain } = useAnswer(() => path.value, modelDetailSchema);
const {
  data: versions,
  failure: historyFailure,
  readAgain: history,
  retry: retryVersions,
} = useAnswer(() => path.value + '/versions', modelVersionSchema.array());
const { busy: pending, failure: error, run } = useAction();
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
const results = ref<CapabilityResult[]>();
const notice = ref('');
const pages = ref('');
const projectId = ref(session.value?.projects.find((p) => !p.demo)?.id);
const modal = ref<'disable' | 'web' | 'restore'>();
const restoring = ref<ModelVersion>();
const reason = ref('');
const signs = {
  discovered: 'waiting',
  draft: 'waiting',
  approved: undefined,
  disabled: 'locked',
  retired: 'over',
} as const;
/** Configs of different projects can have one name, so each is shown with its project. */
const configs = computed(() =>
  model.value?.configs.map(({ id, name, projectId: owner }) => {
    const project = session.value?.projects.find((p) => p.id === owner)?.name;
    return { id, text: project ? name + ', ' + project : name };
  }),
);
function close() {
  modal.value = undefined;
  error.value = undefined;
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
const titles = computed(() => ({
  disable: 'Disable ' + (model.value?.name ?? 'model'),
  restore: 'Restore version ' + String(restoring.value?.number ?? '') + ' as a new version',
  web: 'Draft from public documentation',
}));
const submits = {
  disable: 'Confirm disable',
  restore: 'Restore as new version',
  web: 'Create web draft',
};
const actions = { disable, restore, web: draft };
</script>
<template>
  <PageHead v-if="!model" title="Model entry"
    ><template #breadcrumb
      ><RouterLink to="/models">Models</RouterLink> / Model entry</template
    ></PageHead
  >
  <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!model" />
  <template v-if="model">
    <PageHead :title="model.name">
      <template #breadcrumb
        ><RouterLink to="/models">Models</RouterLink> /
        {{ registering ? 'Register model' : 'Model entry' }}</template
      >
      <template #state
        ><StateBadge
          :tone="model.state === 'approved' ? 'good' : 'neutral'"
          :sign="signs[model.state]"
          >{{ inWords(model.state) }}</StateBadge
        ></template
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
            <RunCapabilityTest v-model="projectId" :path="path + '/capability-tests'" :dirty />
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
    <AppNote v-if="model.warning" tone="warn"
      >{{ model.warning
      }}<template v-if="manage"> Check the settings and prices, then approve it again.</template>
    </AppNote>
    <ErrorNote v-if="error && !modal">{{ error }}</ErrorNote>
    <p v-if="dirty && model.state !== 'approved'" class="muted">
      Save the version before approval.
    </p>
    <AppNote v-if="notice" tone="good" announce>{{ notice }}</AppNote>
    <ModelEditor
      :key="model.currentVersion.id + String(revision)"
      :initial="template ?? model.currentVersion.content"
      :version="model.currentVersion"
      :editable="editable && !pending"
      :dirty="dirty"
      :results
      @dirty="dirty = $event"
      @saved="refresh"
    >
      <template v-if="editable" #tests>
        <CapabilityTests
          :path="path + '/capability-tests'"
          :version-id="model.currentVersion.id"
          :dirty
          @approved="refresh"
          @tested="results = $event"
        />
      </template>
      <AppCard title="Version history">
        <ErrorNote v-if="historyFailure" :retry="retryVersions">{{ historyFailure }}</ErrorNote>
        <LoadingState v-else-if="!versions" />
        <div class="rows">
          <details v-for="v in versions" :key="v.id">
            <summary>
              Version {{ v.number }} · {{ v.savedBy?.name ?? 'Platform' }},
              {{ showMoment(v.createdAt) }}
              <span class="muted line">{{ v.note }}</span>
            </summary>
            <div class="stack">
              <CodeBlock
                :text="JSON.stringify(v.content, null, 2)"
                :label="'Version ' + String(v.number)"
              />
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
            </div>
          </details>
        </div>
      </AppCard>
      <AppCard title="Used by">
        <dl class="values">
          <dt>Model configs</dt>
          <dd v-if="!configs?.length" class="muted">None</dd>
          <dd v-else>
            <span v-for="config in configs" :key="config.id" class="line">{{ config.text }}</span>
          </dd>
          <dt>Runs</dt>
          <dd v-if="!model.runs.length" class="muted">None</dd>
          <dd v-else class="page-actions">
            <RouterLink
              v-for="r in model.runs"
              :key="r.id"
              class="name"
              :to="'/projects/' + r.projectId + '/experiments/' + r.experimentId + '/run'"
              >Run {{ r.number }}</RouterLink
            >
          </dd>
        </dl>
        <AppNote v-if="model.requiresRescore" tone="warn">Rescore required</AppNote>
      </AppCard>
    </ModelEditor>
    <ModalDialog v-if="modal" v-slot="{ close: dismiss }" :title="titles[modal]" @close="close">
      <form class="stack" @submit.prevent="actions[modal]()">
        <template v-if="modal === 'disable'">
          <p>
            To start new trials with these model configs, select an available model in a new
            version.
          </p>
          <p v-if="!configs?.length" class="muted">No model configs use this entry.</p>
          <ul v-else class="rows">
            <li v-for="config in configs" :key="config.id">{{ config.text }}</li>
          </ul>
        </template>
        <FormField v-else-if="modal === 'restore'" v-slot="{ field }" label="Reason for restoring"
          ><input v-bind="field" v-model.trim="reason" maxlength="500"
        /></FormField>
        <template v-else>
          <p>The default model drafts a new version. Review its sources before approval.</p>
          <FormField v-slot="{ field }" label="Project charged for the draft">
            <select v-bind="field" v-model="projectId">
              <option
                v-for="p in session?.projects.filter((p) => !p.demo)"
                :key="p.id"
                :value="p.id"
              >
                {{ p.name }}
              </option>
            </select>
          </FormField>
          <FormField
            v-slot="{ field }"
            label="Documentation pages"
            hint="One HTTPS address per line, up to five"
          >
            <textarea v-bind="field" v-model="pages" class="mono" rows="5" spellcheck="false" />
          </FormField>
        </template>
        <ErrorNote v-if="error">{{ error }}</ErrorNote>
        <div class="page-actions">
          <button class="button primary" :disabled="pending || (modal === 'restore' && !reason)">
            {{ submits[modal] }}
          </button>
          <button class="button" type="button" :disabled="pending" @click="dismiss">Cancel</button>
        </div>
      </form>
    </ModalDialog>
  </template>
</template>
<style scoped>
summary {
  font-weight: 400;
}
.line {
  display: block;
}
details > .stack {
  --code-height: 280px;

  margin-top: 8px;
}
.rows > details:first-child {
  padding-top: 0;
}
</style>
