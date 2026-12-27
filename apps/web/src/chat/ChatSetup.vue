<script setup lang="ts">
import { configSettingsSchema, settingNames, thinkingEfforts } from '@goblet/api/config';
import { computed } from 'vue';
import LockedOption from '../ui/LockedOption.vue';
import type { Choices } from './answers';
import { selection, pairFor, profileNames, type Selection } from './setup';

const props = defineProps<{ options: Choices; live: string | null; disabled: boolean }>();
const setup = defineModel<Selection>({ required: true });
const agent = defineModel<string>('agent', { required: true });
const settings = computed(() => setup.value.settings);
const capabilities = computed(() => pairFor(props.options, setup.value)?.options);
const numeric = ['temperature', 'maxOutputTokens', 'stepBudget', 'tokenBudget'] as const;
const tools = configSettingsSchema.shape.tools.unwrap().unwrap().element.options;
function locked(name: string) {
  const opt = capabilities.value?.[name];
  if (!opt?.allowed) return opt?.reason ?? 'Support is unknown.';
  for (const [key, values] of Object.entries(opt.onlyWhen ?? {})) {
    const value =
      Object.entries(settings.value).find(([k]) => k === key)?.[1] ??
      capabilities.value?.[key]?.default;
    if (!values.some((v) => v === value))
      return opt.reason ?? 'Requires ' + key + ' set to ' + values.join(' or ') + '.';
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
    settings.value.profiles.mode === 'named' ? settings.value.profiles.profileVersionId : '',
  set: (id: string) =>
    (settings.value.profiles = id
      ? { mode: 'named', profileVersionId: id }
      : { mode: 'each_agents_own', versions: [] }),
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
      <label
        >Agent<select v-model="agent">
          <option v-for="a in props.options.agents" :key="a.id" :value="a.id">{{ a.name }}</option>
        </select></label
      >
      <label
        >Saved config<select :value="setup.configVersionId" @change="choose">
          <option value="">Custom settings</option>
          <option
            v-for="c in props.options.configs"
            :key="c.configVersionId"
            :value="c.configVersionId"
            :disabled="!!c.reason"
          >
            {{ c.name }} v{{ c.version }}{{ live === c.configVersionId ? ' · Live' : ''
            }}{{ c.reason ? ' · Locked — ' + c.reason : '' }}
          </option>
        </select></label
      >
      <label
        >Harness<select
          :value="setup.harnessBuildId"
          @change="changePair($event, 'harnessBuildId')"
        >
          <option
            v-for="b in props.options.harnessBuilds"
            :key="b.id"
            :value="b.id"
            :disabled="!!b.reason"
          >
            {{ b.name }} {{ b.version }}{{ b.reason ? ' · Locked — ' + b.reason : '' }}
          </option>
        </select></label
      >
      <label
        >Model<select :value="setup.modelEntryId" @change="changePair($event, 'modelEntryId')">
          <option
            v-for="m in props.options.models"
            :key="m.id"
            :value="m.id"
            :disabled="!!modelReason(m.id)"
          >
            {{ m.name }}{{ modelReason(m.id) ? ' · Locked — ' + modelReason(m.id) : '' }}
          </option>
        </select></label
      >
      <div @change="setup.configVersionId = ''">
        <LockedOption v-if="locked('memoryMode')" :reason="locked('memoryMode')"
          ><label
            >Memory<select>
              <option>Off</option>
            </select></label
          ></LockedOption
        >
        <label v-else
          >Memory<select v-model="settings.memoryMode">
            <option
              v-for="mode in configSettingsSchema.shape.memoryMode.unwrap().options"
              :key="mode"
              :value="mode"
              :disabled="mode !== 'off' && !!unsupported('memoryMode', mode)"
            >
              {{ mode.replaceAll('_', ' ')
              }}{{
                mode !== 'off' && unsupported('memoryMode', mode)
                  ? ' · ' + unsupported('memoryMode', mode)
                  : ''
              }}
            </option>
          </select></label
        >
      </div>
    </div>
    <details @input="setup.configVersionId = ''" @change="setup.configVersionId = ''">
      <summary>More settings</summary>
      <div class="fields">
        <div v-for="key in numeric" :key="key">
          <LockedOption v-if="locked(key)" :reason="locked(key)"
            ><label
              >{{ settingNames[key] }}<input class="input" placeholder="Model default" /></label
          ></LockedOption>
          <label v-else
            >{{ settingNames[key]
            }}<input
              class="input"
              type="number"
              :value="settings[key]"
              :min="capabilities?.[key]?.min ?? (key === 'temperature' ? 0 : 1)"
              :max="capabilities?.[key]?.max ?? undefined"
              :step="key === 'temperature' ? 'any' : 1"
              placeholder="Model default"
              @input="numberInput($event, key)"
          /></label>
        </div>
        <LockedOption v-if="locked('thinkingEffort')" :reason="locked('thinkingEffort')"
          ><label
            >Thinking effort<select>
              <option>Model default</option>
            </select></label
          ></LockedOption
        >
        <label v-else
          >Thinking effort<select v-model="settings.thinkingEffort">
            <option :value="null">Model default</option>
            <option
              v-for="level in capabilities?.['thinkingEffort']?.values ?? thinkingEfforts"
              :key="level"
              :value="level"
            >
              {{ level }}
            </option>
          </select></label
        >
        <label
          >Behaviour profile<select v-model="profile">
            <option value="">Each agent’s own</option>
            <option v-for="p in profileNames(props.options)" :key="p.id" :value="p.id">
              {{ p.name }}
            </option>
          </select></label
        >
        <label
          >Skills<select v-model="settings.skills" :disabled="!!locked('skills')">
            <option
              v-for="skill in configSettingsSchema.shape.skills.unwrap().options"
              :key="skill"
              :value="skill"
              :disabled="!!unsupported('skills', skill)"
            >
              {{ skill.replaceAll('_', ' ') }} {{ unsupported('skills', skill) }}
            </option></select
          >{{ locked('skills') }}</label
        >
      </div>
      <div class="page-actions">
        <b>Tools</b>
        <label
          ><input
            type="checkbox"
            :checked="settings.tools === null"
            :disabled="!!locked('tools')"
            @change="settings.tools = settings.tools === null ? [] : null"
          />
          Harness defaults without web</label
        >
        <span v-if="locked('tools')">{{ locked('tools') }}</span>
        <template v-else-if="settings.tools">
          <label v-for="tool in tools" :key="tool"
            ><input
              v-model="settings.tools"
              type="checkbox"
              :value="tool"
              :disabled="!!unsupported('tools', tool)"
            />
            {{ tool.replaceAll('_', ' ') }} {{ unsupported('tools', tool) }}</label
          >
        </template>
      </div>
      <p class="muted">Changing harness or model resets custom settings to their defaults.</p>
    </details>
    <slot />
  </fieldset>
</template>
<style scoped>
fieldset {
  min-width: 0;
  margin: 0;
}
.fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(160px, 100%), 1fr));
  gap: 10px 14px;
}
label {
  color: var(--muted);
  min-width: 0;
}
select,
.input {
  display: block;
  width: 100%;
  margin-top: 4px;
  color: var(--text);
}
summary {
  cursor: pointer;
  font-weight: 500;
}
details[open] > * + * {
  margin-top: 10px;
}
</style>
