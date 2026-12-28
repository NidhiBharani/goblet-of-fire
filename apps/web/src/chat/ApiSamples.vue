<script setup lang="ts">
import { computed, ref } from 'vue';
import AppCard from '../ui/AppCard.vue';
import ChoiceButtons from '../ui/ChoiceButtons.vue';
import CodeBlock from '../ui/CodeBlock.vue';
import CopyButton from '../ui/CopyButton.vue';

const props = defineProps<{
  address: string;
  version:
    | { name: string; modelConfigVersionId: string | null; harnessConfigVersionId: string | null }
    | null
    | undefined;
}>();
const languages = ['curl', 'JavaScript', 'Python'] as const;
const language = ref<(typeof languages)[number]>('curl');
const example = ref<'details' | 'chat'>('details');
const detailed = computed(() => example.value === 'details');
const request = computed(() => {
  const body = JSON.stringify({ message: 'Which tasks can you help with?' }, null, 2);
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
  const c = props.version;
  if (!c) return '';
  return JSON.stringify(
    {
      session: 'example',
      reply: 'I can help analyse files.',
      files: [],
      config: {
        name: c.name,
        modelConfigVersionId: c.modelConfigVersionId,
        harnessConfigVersionId: c.harnessConfigVersionId,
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
  <AppCard title="Request">
    <template #aside><CopyButton :text="request" label="Copy request" /></template>
    <div role="group" aria-label="Language">
      <ChoiceButtons
        :choices="languages.map((value) => ({ value, name: value }))"
        :chosen="language"
        @choose="language = $event"
      />
    </div>
    <CodeBlock :text="request" label="Request" />
    <p class="muted">
      Set GOBLET_KEY to a key for this deployment.
      {{ language === 'JavaScript' ? 'Run with Node.js.' : '' }}
      Remove “config” from older requests. Only the deployment selects both versions.
    </p>
    <p class="muted">
      Use the same “session” string on each call to continue a conversation. If either version
      changes, start a new session.
    </p>
  </AppCard>
  <AppCard v-if="version" title="Response">
    <div role="group" aria-label="Example">
      <ChoiceButtons
        :choices="[
          { value: 'details', name: 'With details' },
          { value: 'chat', name: 'Chat only' },
        ]"
        :chosen="example"
        @choose="example = $event"
      />
    </div>
    <CodeBlock :text="response" label="Response" />
    <p class="muted">
      The full config also names the harness, model and memory mode.
      {{
        detailed
          ? 'A details key also returns the steps and usage.'
          : 'The reply, files and config are returned without steps or usage.'
      }}
    </p>
  </AppCard>
</template>
