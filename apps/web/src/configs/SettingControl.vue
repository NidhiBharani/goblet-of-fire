<script setup lang="ts">
import {
  configSettingsSchema,
  settingNames,
  thinkingEfforts,
  type ConfigSettings,
} from '@goblet/api/config';
import type { Options } from '@goblet/api/allowed-options';
import { computed } from 'vue';
import NumberSetting from '../experiments/NumberSetting.vue';
import LockedOption from '../ui/LockedOption.vue';
import StateLine from '../ui/StateLine.vue';
import { inWords } from '../ui/words';
import { profileName, shown, type ProfileName } from './coverage';
import { locked, type Field } from './options';

const props = defineProps<{
  field: Field;
  options: Options;
  settings: ConfigSettings;
  profiles: ProfileName[];
  column?: string;
  limit?: number | undefined;
  /** The id and the descriptions of a `FormField` around it. */
  control?: Record<string, string | undefined>;
}>();
const emit = defineEmits<{ change: [settings: ConfigSettings] }>();
const label = computed(() => settingNames[props.field] + (props.column ? ', ' + props.column : ''));
const reason = computed(() => locked(props.field, props.options, props.settings));
const option = computed(() => props.options[props.field]);
const allowed = (value: string) => !option.value?.values || option.value.values.includes(value);
const tools = configSettingsSchema.shape.tools.unwrap().unwrap().element.options;
const choices = computed(() => {
  switch (props.field) {
    case 'skills':
      return configSettingsSchema.shape.skills.unwrap().options.filter(allowed);
    case 'memoryMode':
      return configSettingsSchema.shape.memoryMode
        .unwrap()
        .options.filter((v) => v === 'off' || allowed(v));
    default:
      return option.value?.values ?? thinkingEfforts;
  }
});
function choose(event: Event) {
  if (!(event.target instanceof HTMLSelectElement)) return;
  const value = event.target.value;
  const current = props.settings;
  const next = { ...current };
  switch (props.field) {
    case 'profiles':
      next.profiles = value
        ? { mode: 'named', profileVersionId: value }
        : { mode: 'each_agents_own', versions: [] };
      break;
    case 'memoryMode':
      next.memoryMode = configSettingsSchema.shape.memoryMode.parse(value);
      break;
    case 'skills':
      next.skills = configSettingsSchema.shape.skills.parse(value);
      break;
    case 'thinkingEffort':
      next.thinkingEffort = value || null;
      if (locked('temperature', props.options, next)) next.temperature = null;
      break;
  }
  emit('change', next);
}
function toggle(tool: (typeof tools)[number]) {
  const current = props.settings.tools ?? [];
  emit('change', {
    ...props.settings,
    tools: tools.filter((t) => (t === tool ? !current.includes(t) : current.includes(t))),
  });
}
const max = computed(() => {
  const max = option.value?.max;
  return props.field === 'tokenBudget' && props.limit
    ? Math.min(props.limit, max ?? Infinity)
    : (max ?? undefined);
});
</script>
<template>
  <LockedOption v-if="reason" wide :reason="reason"
    ><input
      v-bind="control"
      :aria-label="label"
      disabled
      :value="shown(field, settings[field], profiles)"
  /></LockedOption>
  <select
    v-else-if="field === 'profiles'"
    v-bind="control"
    :aria-label="label"
    :value="settings.profiles.mode === 'named' ? settings.profiles.profileVersionId : ''"
    @change="choose"
  >
    <option value="">Each agent’s own</option>
    <option v-for="p in profiles" :key="p.id" :value="p.id">
      {{ profileName(p.id, profiles) }}
    </option>
  </select>
  <template v-else-if="field === 'memoryMode' || field === 'skills' || field === 'thinkingEffort'">
    <select v-bind="control" :aria-label="label" :value="settings[field] ?? ''" @change="choose">
      <option v-if="field === 'thinkingEffort'" value="">Model default</option>
      <option v-for="value in choices" :key="value" :value="value">
        {{ shown(field, value, []) }}
      </option>
    </select>
    <StateLine
      v-if="field === 'memoryMode' && settings.memoryMode === 'shared'"
      class="note"
      tone="warn"
      >Shared memory gets no verdict. Trials run one after another.</StateLine
    >
  </template>
  <div v-else-if="field === 'tools'" role="group" :aria-label="label" class="tools">
    <label
      ><input
        type="checkbox"
        :checked="settings.tools === null"
        @change="emit('change', { ...settings, tools: settings.tools === null ? [] : null })"
      />
      Harness defaults without web</label
    >
    <label v-for="t in tools" :key="t" :class="{ muted: !allowed(t) }"
      ><input
        type="checkbox"
        :disabled="!allowed(t)"
        :checked="!!settings.tools?.includes(t)"
        @change="toggle(t)"
      />
      {{ inWords(t) }}</label
    >
    <StateLine v-if="tools.some((t) => !allowed(t))" class="note" tone="locked">{{
      option?.reason ?? 'Only the listed tools are supported.'
    }}</StateLine>
  </div>
  <template v-else>
    <NumberSetting
      v-bind="control"
      :aria-label="label"
      :model-value="settings[field]"
      :has-default="field !== 'stepBudget' && field !== 'tokenBudget'"
      :min="option?.min ?? (field === 'temperature' ? 0 : 1)"
      :step="field === 'temperature' ? 'any' : 1"
      :max="max"
      @update:model-value="emit('change', { ...settings, [field]: $event })"
    />
    <p v-if="max !== undefined" class="muted note">At most {{ max.toLocaleString('en') }}</p>
  </template>
</template>
<style scoped>
select,
input:not([type='checkbox']) {
  width: 100%;
}

.note {
  margin-top: 4px;
}

.tools {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  padding: 5px 0;
}

.tools label {
  display: inline-flex;
  align-items: center;
  gap: 7px;
}
</style>
