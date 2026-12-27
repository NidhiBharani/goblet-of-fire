<script setup lang="ts">
import type { Settings, TraceEvent } from '@goblet/contracts';
import {
  BookOpen,
  CirclePause,
  CirclePlay,
  CircleStop,
  Cpu,
  Database,
  MessageSquare,
  Reply,
  TriangleAlert,
  Wrench,
  type LucideIcon,
} from '@lucide/vue';
import { computed } from 'vue';
import StateBadge from '../ui/StateBadge.vue';
import LongText from './LongText.vue';
import { hasReply, showCost, showCount, showDuration } from './trace-figures';
import {
  callEndings,
  faults,
  limitUnits,
  purposeGroups,
  senders,
  sessionEndings,
} from './trace-names';

/** One event of a trace. A tool call and its result have the same number. */
const props = defineProps<{
  event: TraceEvent;
  chat?: boolean;
  offset: string;
  step?: number | undefined;
  callNumber?: number | undefined;
}>();

type Look = 'talk' | 'model' | 'tool' | 'stop' | 'other';
const kinds: Record<TraceEvent['type'], { label: string; icon: LucideIcon; look: Look }> = {
  session_started: { label: 'Session started', icon: CirclePlay, look: 'other' },
  session_ended: { label: 'Session ended', icon: CircleStop, look: 'other' },
  message: { label: 'Message', icon: MessageSquare, look: 'talk' },
  model_call: { label: 'Model call', icon: Cpu, look: 'model' },
  tool_call: { label: 'Tool call', icon: Wrench, look: 'tool' },
  tool_result: { label: 'Tool result', icon: Reply, look: 'tool' },
  limit_reached: { label: 'Limit reached', icon: CirclePause, look: 'stop' },
  error: { label: 'Error', icon: TriangleAlert, look: 'stop' },
  memory_loaded: { label: 'Memory loaded', icon: Database, look: 'other' },
  memory_written: { label: 'Memory written', icon: Database, look: 'other' },
  skill_offered: { label: 'Skills offered', icon: BookOpen, look: 'other' },
  skill_used: { label: 'Skill used', icon: BookOpen, look: 'other' },
};
const kind = computed(() => kinds[props.event.type]);
const label = computed(() => {
  const { event, callNumber } = props;
  if (event.type === 'session_started') return `Session ${String(event.session)} started`;
  if (event.type === 'session_ended') return `Session ${String(event.session)} ended`;
  return callNumber === undefined ? kind.value.label : `${kind.value.label} ${String(callNumber)}`;
});

function listSettings({ temperature, thinking_effort, max_output_tokens }: Settings) {
  const orDefault = (value: string | number | null) =>
    typeof value === 'number' ? showCount(value) : (value ?? 'Model default');
  return [
    { name: 'Temperature', value: orDefault(temperature) },
    { name: 'Thinking effort', value: orDefault(thinking_effort) },
    { name: 'Max output tokens', value: orDefault(max_output_tokens) },
  ];
}

const count = (value: number | null) => (value === null ? 'unknown' : showCount(value));

/** Each argument by its name. Arguments that are not an object, such as broken text, have none. */
const callArguments = computed(() => {
  if (props.event.type !== 'tool_call') return [];
  const given = props.event.arguments;
  const show = (value: unknown) =>
    typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return typeof given === 'object' && given !== null && !Array.isArray(given)
    ? Object.entries(given).map(([name, value]) => ({ name, value: show(value) }))
    : [{ name: 'Arguments', value: show(given) }];
});
</script>

<template>
  <li :class="{ session: event.type === 'session_started' }">
    <span class="icon" :class="kind.look">
      <component :is="kind.icon" :size="13" :stroke-width="2" aria-hidden="true" />
    </span>
    <span class="mono muted">{{ offset }}</span>
    <div class="kind">
      <b>{{ label }}</b><span v-if="step" class="muted">Step {{ step }}</span>
      <span v-if="event.type === 'message'" class="muted">{{
        chat && event.sender === 'user' ? 'From you' : senders[event.sender]
      }}</span>
    </div>
    <div class="body">
      <dl v-if="event.type === 'session_started'" class="values">
        <dt>Harness version</dt>
        <dd>{{ event.harness_version }}</dd>
        <dt>Model</dt>
        <dd>{{ event.settings.model }}</dd>
        <template v-for="{ name, value } in listSettings(event.settings)" :key="name">
          <dt>{{ name }}</dt>
          <dd>{{ value }}</dd>
        </template>
      </dl>

      <template v-else-if="event.type === 'message'">
        <div v-if="event.reasoning !== null" class="reasoning" role="group" aria-label="Reasoning">
          <span class="muted">Reasoning</span>
          <LongText :text="event.reasoning" />
        </div>
        <LongText v-if="event.text !== ''" :text="event.text" />
        <span v-else class="muted">No text</span>
      </template>

      <template v-else-if="event.type === 'model_call'">
        <StateBadge v-if="event.ending !== 'answered'" :tone="callEndings[event.ending].tone">
          {{ callEndings[event.ending].label }}
        </StateBadge>
        <dl class="values">
          <dt>Asked for</dt>
          <dd>{{ event.settings_sent.model }}</dd>
          <dt>Answered by</dt>
          <dd v-if="event.real_model !== null">{{ event.real_model }}</dd>
          <dd v-else class="muted">{{ hasReply(event) ? 'Not reported' : 'No reply' }}</dd>
          <template v-for="{ name, value } in listSettings(event.settings_sent)" :key="name">
            <dt>{{ name }}</dt>
            <dd>{{ value }}</dd>
          </template>
          <template v-if="hasReply(event)">
            <dt>Tokens</dt>
            <dd>{{ count(event.input_tokens) }} in, {{ count(event.output_tokens) }} out</dd>
          </template>
          <template v-if="event.cost_usd !== null">
            <dt>Cost</dt>
            <dd>{{ showCost(event.cost_usd) }}</dd>
          </template>
          <dt>Time</dt>
          <dd>{{ showDuration(Math.max(event.duration_ms - event.rate_limit_wait_ms, 0)) }}</dd>
          <template v-if="event.rate_limit_wait_ms > 0">
            <dt>Rate limit wait</dt>
            <dd>{{ showDuration(event.rate_limit_wait_ms) }}</dd>
          </template>
          <template v-if="event.retries > 0">
            <dt>Retries</dt>
            <dd>{{ event.retries }}</dd>
          </template>
        </dl>
      </template>

      <template v-else-if="event.type === 'tool_call'">
        <div class="line">
          <span class="mono">{{ event.tool }}</span>
          <span class="tag">{{ purposeGroups[event.purpose_group] }}</span>
        </div>
        <dl v-if="callArguments.length > 0" class="values">
          <template v-for="{ name, value } in callArguments" :key="name">
            <dt>{{ name }}</dt>
            <dd class="mono"><LongText :text="value" /></dd>
          </template>
        </dl>
        <span v-else class="muted">No arguments</span>
      </template>

      <template v-else-if="event.type === 'tool_result'">
        <div class="line">
          <span class="mono">{{ event.tool }}</span>
          <StateBadge :tone="event.failed ? 'bad' : 'good'">
            {{ event.failed ? 'Failed' : 'Succeeded' }}
          </StateBadge>
          <span class="muted">{{
            event.duration_ms === null ? 'Time not reported' : showDuration(event.duration_ms)
          }}</span>
        </div>
        <LongText v-if="event.output !== ''" class="mono" :text="event.output" />
        <span v-else class="muted">No output</span>
      </template>

      <template v-else-if="event.type === 'limit_reached'">
        {{ showCount(event.value) }} {{ limitUnits[event.limit] }}, on step {{ event.step }}
      </template>

      <template v-else-if="event.type === 'error'">
        <StateBadge tone="bad">{{ faults[event.fault] }}</StateBadge>
        <dl class="values">
          <dt>Where</dt>
          <dd>{{ event.where }}</dd>
          <dt>Message</dt>
          <dd><LongText :text="event.message" /></dd>
        </dl>
      </template>

      <template v-else-if="event.type === 'memory_loaded' || event.type === 'memory_written'">
        <b>{{ event.source }}</b>
        <LongText v-if="event.type === 'memory_loaded'" :text="event.text || 'Empty'" />
        <dl v-else class="values">
          <dt>Before</dt>
          <dd><LongText :text="event.before ?? 'Empty'" /></dd>
          <dt>After</dt>
          <dd><LongText :text="event.after ?? 'Empty'" /></dd>
        </dl>
      </template>
      <template v-else-if="event.type === 'skill_offered' || event.type === 'skill_used'">
        <span v-if="event.type === 'skill_offered' && !event.skills.length">None</span>
        <div
          v-for="skill in event.type === 'skill_used' ? [event.skill] : event.skills"
          :key="skill.name"
        >
          {{ skill.name }} <span v-if="skill.version">v{{ skill.version }}</span>
        </div>
      </template>
      <template v-else-if="event.type === 'session_ended'">
        {{ sessionEndings[event.reason] }}
      </template>
    </div>
  </li>
</template>

<style scoped>
li {
  display: grid;
  grid-template-columns: 22px 40px 116px minmax(0, 1fr);
  gap: 4px 10px;
  align-items: start;
  padding: 8px 0;
}

li + li {
  border-top: 1px solid var(--border);
}

li.session {
  background: var(--quiet);
  font-weight: 500;
}
.icon {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  margin-top: -1px;
  border-radius: 5px;
}

.talk {
  color: var(--accent-hover);
  background: var(--accent-bg);
}

.model {
  color: var(--model);
  background: var(--model-bg);
}

.tool {
  color: var(--tool);
  background: var(--tool-bg);
}

.stop {
  color: var(--bad);
  background: var(--bad-bg);
}

.other {
  color: var(--muted);
  background: var(--track);
}

.kind b {
  font-weight: 500;
}

.kind .muted {
  display: block;
}

.body {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  min-width: 0;
}

.body > * {
  max-width: 100%;
}

.line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
}

.line .mono {
  overflow-wrap: anywhere;
}

.values {
  width: 100%;
  gap: 2px 14px;
}

.values dt {
  overflow-wrap: anywhere;
}

.reasoning {
  padding: 6px 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--quiet);
}

.tag {
  padding: 0 7px;
  border-radius: 5px;
  font-weight: 600;
  background: var(--track);
}

@media (max-width: 860px) {
  li {
    grid-template-columns: 22px 40px minmax(0, 1fr);
  }

  .body {
    grid-column: 1 / -1;
  }

  .kind .muted {
    display: inline;
    margin-left: 6px;
  }
}
</style>
