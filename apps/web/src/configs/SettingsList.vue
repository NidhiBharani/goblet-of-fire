<script setup lang="ts">
import { configSettingsSchema, settingNames, type ConfigSettings } from '@goblet/api/config';
import { inWords } from '../ui/words';
defineProps<{ settings: ConfigSettings; profile?: string | undefined }>();
function shown(setting: keyof ConfigSettings, value: ConfigSettings[keyof ConfigSettings]): string {
  if (setting === 'tools' && value === null) return 'Harness defaults without web';
  if (value === null) return 'Model default';
  if (Array.isArray(value)) return inWords(value.join(', ')) || 'None';
  if (typeof value === 'object')
    return value.mode === 'named' ? value.profileVersionId : 'Each agent’s own';
  return typeof value === 'number' ? value.toLocaleString('en') : inWords(value);
}
</script>
<template>
  <dl class="values">
    <slot />
    <template v-for="key in configSettingsSchema.keyof().options" :key="key">
      <dt>{{ settingNames[key] }}</dt>
      <dd>{{ key === 'profiles' && profile ? profile : shown(key, settings[key]) }}</dd>
    </template>
  </dl>
</template>
