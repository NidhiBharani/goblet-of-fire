<script setup lang="ts">
import type { Options } from '@goblet/api/allowed-options';
import { thinkingEfforts, type ModelSettings } from '@goblet/api/config';
import { computed } from 'vue';
import NumberSetting from '../experiments/NumberSetting.vue';
import FormField from '../ui/FormField.vue';
import { inWords } from '../ui/words';
import type { Errors } from './library';

const props = defineProps<{ options?: Options; errors?: Errors }>();
const settings = defineModel<ModelSettings>({ required: true });
const effort = computed({
  get: () => settings.value.thinkingEffort,
  set: (thinkingEffort) => (settings.value = { ...settings.value, thinkingEffort }),
});
const efforts = computed(() => props.options?.thinkingEffort?.values ?? thinkingEfforts);
function locked(key: keyof ModelSettings) {
  const option = props.options?.[key];
  if (!props.options || settings.value[key] !== null) return;
  if (!option?.allowed) return option?.reason ?? 'This model uses its default.';
  const choices = option.onlyWhen?.thinkingEffort;
  if (
    choices &&
    !choices.includes(
      settings.value.thinkingEffort ?? props.options.thinkingEffort?.default ?? null,
    )
  )
    return 'Choose ' + choices.join(' or ') + ' thinking effort to change this setting.';
}
</script>
<template>
  <div class="fields">
    <FormField
      v-slot="{ field }"
      label="Thinking effort"
      :error="errors?.thinkingEffort"
      :locked="locked('thinkingEffort')"
    >
      <select v-bind="field" v-model="effort" :disabled="!!locked('thinkingEffort')">
        <option :value="null">Model default</option>
        <option
          v-if="settings.thinkingEffort && !efforts.includes(settings.thinkingEffort)"
          :value="settings.thinkingEffort"
          disabled
        >
          {{ inWords(settings.thinkingEffort) }} (unsupported)
        </option>
        <option v-for="value in efforts" :key="value" :value="value">
          {{ inWords(value) }}
        </option>
      </select>
    </FormField>
    <FormField
      v-slot="{ field }"
      label="Temperature"
      :error="errors?.temperature"
      :locked="locked('temperature')"
    >
      <NumberSetting
        v-bind="field"
        has-default
        :disabled="!!locked('temperature')"
        :model-value="settings.temperature"
        :min="options?.temperature?.min ?? 0"
        step="any"
        @update:model-value="settings = { ...settings, temperature: $event }"
      />
    </FormField>
    <FormField
      v-slot="{ field }"
      label="Max output tokens"
      :error="errors?.maxOutputTokens"
      :locked="locked('maxOutputTokens')"
      :hint="
        options?.maxOutputTokens?.max
          ? 'At most ' + options.maxOutputTokens.max.toLocaleString('en') + ' per call.'
          : undefined
      "
    >
      <NumberSetting
        v-bind="field"
        has-default
        :disabled="!!locked('maxOutputTokens')"
        :model-value="settings.maxOutputTokens"
        min="1"
        step="1"
        @update:model-value="settings = { ...settings, maxOutputTokens: $event }"
      />
    </FormField>
    <FormField
      v-slot="{ field }"
      label="Proxy timeout (seconds)"
      :error="errors?.timeoutSeconds"
      hint="Maximum wait without a response during a model call. Leave blank to inherit the proxy setting. Trial and step limits still apply."
    >
      <NumberSetting
        v-bind="field"
        has-default
        placeholder="Proxy default"
        min="1"
        max="2000000"
        step="1"
        :model-value="settings.timeoutSeconds ?? null"
        @update:model-value="settings = { ...settings, timeoutSeconds: $event }"
      />
    </FormField>
  </div>
</template>
