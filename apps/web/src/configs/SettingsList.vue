<script setup lang="ts">
import { configSettingsSchema, settingNames, type ConfigSettings } from '@goblet/api/config';
import { shown, type ProfileName } from './coverage';
defineProps<{ settings: ConfigSettings; profile?: string | undefined; profiles?: ProfileName[] }>();
</script>
<template>
  <dl class="values">
    <slot />
    <template v-for="key in configSettingsSchema.keyof().options" :key="key">
      <dt>{{ settingNames[key] }}</dt>
      <dd>
        {{ key === 'profiles' && profile ? profile : shown(key, settings[key], profiles ?? []) }}
      </dd>
    </template>
  </dl>
</template>
<style scoped>
.values {
  --label-width: 130px;
}
</style>
