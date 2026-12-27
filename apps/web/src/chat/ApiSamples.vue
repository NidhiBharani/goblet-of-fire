<script setup lang="ts">
import { computed, ref } from 'vue';
import FilterPills from '../ui/FilterPills.vue';
import CopyButton from './CopyButton.vue';
import type { Choices } from './answers';

const props = defineProps<{ address: string; options: Choices }>();
const languages = ['curl', 'JavaScript', 'Python'] as const;
const language = ref<(typeof languages)[number]>('curl');
const detailed = ref(true);
const selected = ref('');
function choose(event: Event) {
  if (event.target instanceof HTMLSelectElement) selected.value = event.target.value;
}
const configs = computed(() => props.options.configs.filter((c) => !c.reason));
const config = computed(
  () =>
    configs.value.find((c) => c.configVersionId === selected.value) ||
    configs.value.find((c) => c.configVersionId === props.options.liveConfigVersionId) ||
    configs.value[0],
);
const request = computed(() => {
  const c = config.value;
  if (!c) return '';
  const body = JSON.stringify(
    { message: 'Which tasks can you help with?', config: c.slug + '@' + String(c.version) },
    null,
    2,
  );
  const url = JSON.stringify(props.address);
  switch (language.value) {
    case 'curl':
      return `curl ${url} \\
  -H "Authorization: Bearer $GOBLET_KEY" \\
  -H "Content-Type: application/json" \\
  -d '${body}'`;
    case 'JavaScript':
      return `fetch(${url}, {
  method: 'POST',
  headers: {
    Authorization: 'Bearer ' + process.env.GOBLET_KEY,
    'Content-Type': 'application/json'
  },
  body: JSON.stringify(${body})
}).then(res => res.json()).then(console.log)`;
    case 'Python':
      return `import json, os
from urllib.request import Request, urlopen

request = Request(${url},
    data=json.dumps(${body}).encode(),
    headers={
        "Authorization": "Bearer " + os.environ["GOBLET_KEY"],
        "Content-Type": "application/json"
    })
with urlopen(request) as response:
    print(json.load(response))`;
  }
});
const response = computed(() => {
  const c = config.value;
  if (!c) return '';
  const build = props.options.harnessBuilds.find((b) => b.id === c.harnessBuildId);
  const model = props.options.models.find((m) => m.id === c.modelEntryId);
  return JSON.stringify(
    {
      session: 'example',
      reply: 'I can help analyse files.',
      files: [],
      config: {
        name: c.name,
        version: c.version,
        harness: build && build.name + ' ' + build.version,
        model: model?.name,
        memory: c.settings.memoryMode,
      },
      ...(detailed.value && {
        steps: [
          {
            type: 'message',
            time: '2026-01-01T12:00:00Z',
            sender: 'assistant',
            text: 'I can help analyse files.',
            reasoning: null,
          },
        ],
        usage: { seconds: 2, tokens: 120, cost: 0.001 },
      }),
    },
    null,
    2,
  );
});
</script>
<template>
  <section class="card stack">
    <h2>Request</h2>
    <template v-if="config">
      <FilterPills
        label="Language"
        :choices="languages.map((id) => ({ id, name: id, pressed: language === id }))"
        @choose="language = $event"
      />
      <div class="page-actions">
        <label for="sample-version">Config</label>
        <select id="sample-version" :value="config.configVersionId" @change="choose">
          <option v-for="c in configs" :key="c.configVersionId" :value="c.configVersionId">
            {{ c.name }} v{{ c.version }}
          </option></select
        ><CopyButton :text="request" label="Copy request" />
      </div>
      <pre class="quoted mono">{{ request }}</pre>
      <p class="muted">
        Set the GOBLET_KEY environment variable to a key for this agent.
        {{ language === 'JavaScript' ? 'Run with Node.js.' : '' }} Omit “config” to use the live
        config. Include the same “session” string on each call to continue a chat.
      </p>
    </template>
    <p v-else>No config can run. Choose a working config in Chat first.</p>
  </section>
  <section v-if="config" class="card stack">
    <h2>Response</h2>
    <FilterPills
      label="Example"
      :choices="[
        { id: 'details', name: 'With details', pressed: detailed },
        { id: 'chat', name: 'Chat only', pressed: !detailed },
      ]"
      @choose="detailed = $event === 'details'"
    />
    <pre class="quoted mono">{{ response }}</pre>
    <p class="muted">
      {{
        detailed
          ? 'A details key also returns the steps and usage.'
          : 'The reply, files and config are returned without steps or usage.'
      }}
    </p>
  </section>
</template>
