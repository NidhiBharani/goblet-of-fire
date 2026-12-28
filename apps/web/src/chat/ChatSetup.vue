<script setup lang="ts">
import { configSettingsSchema, settingNames, thinkingEfforts } from '@goblet/api/config';
import { computed } from 'vue';
import FormField from '../ui/FormField.vue';
import LockedChoices from '../ui/LockedChoices.vue';
import { harnessBuild, inWords, plainWords } from '../ui/words';
import type { Choices } from './answers';
import { selection, pairFor, profileNames, type Selection } from './setup';

const props = defineProps<{ options: Choices; disabled: boolean }>();
const setup = defineModel<Selection>({ required: true });
const settings = computed(() => setup.value.settings);
const capabilities = computed(() => pairFor(props.options, setup.value)?.options);
const numeric = ['temperature', 'maxOutputTokens', 'stepBudget', 'tokenBudget'] as const;
const memoryModes = configSettingsSchema.shape.memoryMode.unwrap().options;
const skills = configSettingsSchema.shape.skills.unwrap().options;
const tools = configSettingsSchema.shape.tools.unwrap().unwrap().element.options;
function nameOf(key: string) {
  const setting = configSettingsSchema.keyof().safeParse(key).data;
  return setting ? settingNames[setting].toLowerCase() : plainWords(key);
}
function locked(name: string) {
  const opt = capabilities.value?.[name];
  if (!opt?.allowed) return opt?.reason ?? 'Support is unknown.';
  for (const [key, values] of Object.entries(opt.onlyWhen ?? {})) {
    const value =
      Object.entries(settings.value).find(([k]) => k === key)?.[1] ??
      capabilities.value?.[key]?.default;
    if (!values.some((v) => v === value))
      return opt.reason ?? 'Requires ' + nameOf(key) + ' set to ' + values.join(' or ') + '.';
  }
  return '';
}
function unsupported(name: string, value: string) {
  const list = capabilities.value?.[name]?.values;
  return (
    locked(name) || (list && !list.includes(value) ? 'Unavailable for this harness and model.' : '')
  );
}
function modelReason(id: string) {
  const pair = props.options.pairs.find(
    (p) => p.harnessBuildId === setup.value.harnessBuildId && p.modelEntryId === id,
  );
  return pair ? pair.reason : 'No matching harness build.';
}
/** Every choice the selects have disabled. The reasons are listed below them. */
const lockedChoices = computed(() => {
  const { configs, harnessBuilds, models } = props.options;
  const all: { name: string; reason: string | null }[] = [
    ...profileNames(props.options).map((p) => ({
      name: p.name,
      reason: p.incompatibleBuilds[setup.value.harnessBuildId] ?? null,
    })),
    ...configs.map((c) => ({ name: c.name + ' v' + String(c.version), reason: c.reason })),
    ...harnessBuilds.map((b) => ({ name: harnessBuild(b), reason: b.reason })),
    ...models.map((m) => ({ name: m.name, reason: modelReason(m.id) })),
    ...(locked('memoryMode')
      ? []
      : memoryModes.map((mode) => ({
          name: 'Memory ' + plainWords(mode),
          reason: mode === 'off' ? null : unsupported('memoryMode', mode),
        }))),
  ];
  return all.flatMap(({ name, reason }) => (reason ? [{ name, reason }] : []));
});
/** The reasons why some of a setting's values are not offered, once each. */
function gaps(name: string, values: readonly string[]) {
  const without = values.filter((value) => unsupported(name, value)).map(plainWords);
  return without.length ? 'Not supported here: ' + without.join(', ') + '.' : undefined;
}
function limits(key: (typeof numeric)[number]) {
  const { min, max } = capabilities.value?.[key] ?? {};
  if (max == null) return undefined;
  return (min == null ? 'Up to ' : String(min) + ' to ') + max.toLocaleString('en');
}
function choose(event: Event) {
  if (!(event.target instanceof HTMLSelectElement)) return;
  const id = event.target.value;
  if (id) setup.value = selection(props.options, id);
  else setup.value.configVersionId = '';
}
function changePair(event: Event, field: 'harnessBuildId' | 'modelEntryId') {
  if (!(event.target instanceof HTMLSelectElement)) return;
  const next = selection(props.options, '');
  next.harnessBuildId = setup.value.harnessBuildId;
  next.modelEntryId = setup.value.modelEntryId;
  next[field] = event.target.value;
  next.settings.profiles = settings.value.profiles;
  if (pairFor(props.options, next)?.reason) {
    const compatible = props.options.pairs.find(
      (p) => p.harnessBuildId === next.harnessBuildId && !p.reason,
    );
    if (compatible) next.modelEntryId = compatible.modelEntryId;
  }
  setup.value = next;
}
const profile = computed({
  get: () =>
    settings.value.profiles.mode === 'named'
      ? settings.value.profiles.profileVersionId
      : settings.value.profiles.mode === 'none'
        ? ''
        : 'legacy',
  set: (id: string) =>
    (settings.value.profiles = id ? { mode: 'named', profileVersionId: id } : { mode: 'none' }),
});
function numberInput(event: Event, key: (typeof numeric)[number]) {
  const input = event.target;
  if (!(input instanceof HTMLInputElement)) return;
  if ((key === 'temperature' || key === 'maxOutputTokens') && !input.value)
    settings.value[key] = null;
  else settings.value[key] = input.valueAsNumber;
}
</script>
<template>
  <fieldset class="card stack" :disabled="disabled" aria-label="Chat config">
    <div class="fields">
      <FormField v-slot="{ field }" label="Saved config">
        <select v-bind="field" :value="setup.configVersionId" @change="choose">
          <option value="">Custom settings</option>
          <option
            v-for="c in props.options.configs"
            :key="c.configVersionId"
            :value="c.configVersionId"
            :disabled="!!c.reason"
          >
            {{ c.name }} v{{ c.version }}
          </option>
        </select>
      </FormField>
      <FormField v-slot="{ field }" label="Harness">
        <select
          v-bind="field"
          :value="setup.harnessBuildId"
          @change="changePair($event, 'harnessBuildId')"
        >
          <option
            v-for="b in props.options.harnessBuilds"
            :key="b.id"
            :value="b.id"
            :disabled="!!b.reason"
          >
            {{ harnessBuild(b) }}
          </option>
        </select>
      </FormField>
      <FormField v-slot="{ field }" label="Model">
        <select
          v-bind="field"
          :value="setup.modelEntryId"
          @change="changePair($event, 'modelEntryId')"
        >
          <option
            v-for="m in props.options.models"
            :key="m.id"
            :value="m.id"
            :disabled="!!modelReason(m.id)"
          >
            {{ m.name }}
          </option>
        </select>
      </FormField>
      <FormField v-slot="{ field }" label="Agent profile">
        <select v-bind="field" v-model="profile" @change="setup.configVersionId = ''">
          <option value="">No profile</option>
          <option v-if="profile === 'legacy'" value="legacy" disabled>Choose a profile</option>
          <option
            v-for="p in profileNames(props.options)"
            :key="p.id"
            :value="p.id"
            :disabled="!!p.incompatibleBuilds[setup.harnessBuildId]"
          >
            {{ p.name }}
          </option>
        </select>
      </FormField>
      <FormField
        v-slot="{ field }"
        label="Memory"
        :locked="locked('memoryMode') || undefined"
        @change="setup.configVersionId = ''"
      >
        <input v-if="locked('memoryMode')" v-bind="field" disabled value="Not available" />
        <select v-else v-bind="field" v-model="settings.memoryMode">
          <option
            v-for="mode in memoryModes"
            :key="mode"
            :value="mode"
            :disabled="mode !== 'off' && !!unsupported('memoryMode', mode)"
          >
            {{ inWords(mode) }}
          </option>
        </select>
      </FormField>
    </div>
    <slot name="summary" />
    <p class="muted">Changing harness or model resets custom settings except the profile.</p>
    <details @input="setup.configVersionId = ''" @change="setup.configVersionId = ''">
      <summary>More settings</summary>
      <div class="fields">
        <FormField
          v-for="key in numeric"
          :key="key"
          v-slot="{ field }"
          :label="settingNames[key]"
          :locked="locked(key) || undefined"
          :hint="limits(key)"
        >
          <input v-if="locked(key)" v-bind="field" disabled value="Not available" />
          <input
            v-else
            v-bind="field"
            type="number"
            :value="settings[key]"
            :min="capabilities?.[key]?.min ?? (key === 'temperature' ? 0 : 1)"
            :max="capabilities?.[key]?.max ?? undefined"
            :step="key === 'temperature' ? 'any' : 1"
            placeholder="Model default"
            @input="numberInput($event, key)"
          />
        </FormField>
        <FormField
          v-slot="{ field }"
          label="Thinking effort"
          :locked="locked('thinkingEffort') || undefined"
        >
          <input v-if="locked('thinkingEffort')" v-bind="field" disabled value="Not available" />
          <select v-else v-bind="field" v-model="settings.thinkingEffort">
            <option :value="null">Model default</option>
            <option
              v-for="level in capabilities?.['thinkingEffort']?.values ?? thinkingEfforts"
              :key="level"
              :value="level"
            >
              {{ inWords(level) }}
            </option>
          </select>
        </FormField>
        <FormField
          v-slot="{ field }"
          label="Skills"
          :locked="locked('skills') || undefined"
          :hint="gaps('skills', skills)"
        >
          <select v-bind="field" v-model="settings.skills" :disabled="!!locked('skills')">
            <option
              v-for="skill in skills"
              :key="skill"
              :value="skill"
              :disabled="!!unsupported('skills', skill)"
            >
              {{ inWords(skill) }}
            </option>
          </select>
        </FormField>
      </div>
      <div class="tools" role="group" aria-label="Tools">
        <span class="muted">Tools</span>
        <label
          ><input
            type="checkbox"
            :checked="settings.tools === null"
            :disabled="!!locked('tools')"
            @change="settings.tools = settings.tools === null ? [] : null"
          />
          Harness defaults without web</label
        >
        <template v-if="!locked('tools') && settings.tools">
          <label v-for="tool in tools" :key="tool"
            ><input
              v-model="settings.tools"
              type="checkbox"
              :value="tool"
              :disabled="!!unsupported('tools', tool)"
            />
            {{ inWords(tool) }}</label
          >
        </template>
        <span v-if="locked('tools') || (settings.tools && gaps('tools', tools))" class="muted">{{
          locked('tools') || gaps('tools', tools)
        }}</span>
      </div>
    </details>
    <LockedChoices :choices="lockedChoices" />
    <slot />
  </fieldset>
</template>
<style scoped>
fieldset {
  min-width: 0;
  margin: 0;
}
.fields {
  --field-width: 140px;
}
.tools,
.tools label {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 16px;
}
.tools label {
  gap: 6px;
}
details[open] > * + * {
  margin-top: 10px;
}
@media (max-width: 860px) {
  .tools label {
    min-height: 44px;
  }
}
</style>
