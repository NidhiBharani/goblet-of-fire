<script setup lang="ts">
import type { Options } from '@goblet/api/allowed-options';
import { harnessSettingsSchema, type HarnessSettings } from '@goblet/api/config';
import { computed } from 'vue';
import { holds, useSession } from '../access/session';
import NumberSetting from '../experiments/NumberSetting.vue';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import CheckOption from '../ui/CheckOption.vue';
import FormField from '../ui/FormField.vue';
import StateLine from '../ui/StateLine.vue';
import { inWords } from '../ui/words';
import HarnessResources from './HarnessResources.vue';
import { memoryModes, skillModes, type Errors } from './library';

const props = defineProps<{
  projectId: string;
  manage?: boolean;
  options?: Options;
  limit?: number;
  errors?: Errors;
}>();
const session = useSession();
const emit = defineEmits<{ invalid: [invalid: boolean] }>();
const settings = defineModel<HarnessSettings>({ required: true });
function fieldFor<K extends keyof HarnessSettings>(key: K) {
  return computed({
    get: () => settings.value[key],
    set: (value: HarnessSettings[K]) => (settings.value = { ...settings.value, [key]: value }),
  });
}
const instructions = fieldFor('instructions');
const memory = fieldFor('memoryMode');
const skills = fieldFor('skills');
const tools = fieldFor('tools');
const toolNames = harnessSettingsSchema.shape.tools.unwrap().element.options;
function allowed(key: string, value: string) {
  const option = props.options?.[key];
  return !props.options || (!!option?.allowed && (!option.values || option.values.includes(value)));
}
function toggle(tool: (typeof toolNames)[number]) {
  const current = tools.value ?? [];
  tools.value = toolNames.filter((t) => (t === tool ? !current.includes(t) : current.includes(t)));
}
</script>
<template>
  <AppCard title="Trial budgets">
    <div class="fields">
      <FormField
        v-slot="{ field }"
        label="Step budget"
        :error="errors?.stepBudget"
        hint="Maximum model calls per trial."
      >
        <NumberSetting
          v-bind="field"
          min="1"
          :model-value="settings.stepBudget"
          @update:model-value="settings = { ...settings, stepBudget: $event ?? NaN }"
        />
      </FormField>
      <FormField
        v-slot="{ field }"
        label="Token budget"
        :error="errors?.tokenBudget"
        :hint="limit ? 'At most ' + limit.toLocaleString('en') + ' per trial.' : undefined"
      >
        <NumberSetting
          v-bind="field"
          min="1"
          :model-value="settings.tokenBudget"
          @update:model-value="settings = { ...settings, tokenBudget: $event ?? NaN }"
        />
      </FormField>
    </div>
  </AppCard>
  <AppCard title="Instructions and tools">
    <FormField v-slot="{ field }" label="System instructions" :error="errors?.instructions">
      <textarea
        v-bind="field"
        v-model="instructions"
        rows="3"
        placeholder="Leave empty for no added instructions."
      />
    </FormField>
    <div class="toolbar" role="group" aria-label="Tools">
      <CheckOption
        name="Harness defaults without web"
        :checked="tools === null"
        @change="tools = tools === null ? [] : null"
      />
      <CheckOption
        v-for="tool in toolNames"
        :key="tool"
        :name="inWords(tool)"
        :checked="!!tools?.includes(tool)"
        :disabled="!tools?.includes(tool) && !allowed('tools', tool)"
        @change="toggle(tool)"
      />
    </div>
    <StateLine v-if="errors?.tools" tone="bad">{{ errors.tools }}</StateLine>
    <p v-else-if="tools?.length === 0" class="muted">No tools selected.</p>
    <p v-else-if="options?.tools?.reason" class="muted">{{ options.tools.reason }}</p>
  </AppCard>
  <AppCard title="Skills and memory">
    <div class="fields">
      <FormField v-slot="{ field }" label="Skill mode" :error="errors?.skills">
        <select v-bind="field" v-model="skills">
          <option
            v-for="(label, key) in skillModes"
            :key
            :value="key"
            :disabled="key !== 'own_and_profile' && !allowed('skills', key)"
          >
            {{ label }}
          </option>
        </select>
      </FormField>
      <FormField
        v-slot="{ field }"
        label="Memory"
        :error="errors?.memoryMode"
        :hint="options?.memoryMode?.reason ?? undefined"
      >
        <select v-bind="field" v-model="memory">
          <option
            v-for="(label, key) in memoryModes"
            :key
            :value="key"
            :disabled="key !== 'off' && !allowed('memoryMode', key)"
          >
            {{ label }}
          </option>
        </select>
      </FormField>
    </div>
    <AppNote v-if="memory === 'shared'" tone="warn"
      >Shared memory carries over between trials. There will be no verdict.</AppNote
    >
    <HarnessResources
      v-if="holds(session, 'config.view', projectId)"
      v-model="settings"
      :project-id
      :manage="!!manage"
      :max-characters="options?.memoryMode?.maxCharacters"
      @invalid="emit('invalid', $event)"
    />
  </AppCard>
</template>
