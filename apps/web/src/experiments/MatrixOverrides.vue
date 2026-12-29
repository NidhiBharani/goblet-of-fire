<script setup lang="ts">
import { harnessSettingsSchema, thinkingEfforts } from '@goblet/api/config';
import type { MatrixRequest } from '@goblet/api/matrix';
import { computed, ref } from 'vue';
import CheckOption from '../ui/CheckOption.vue';
import FormField from '../ui/FormField.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import { memoryModes } from '../configs/library';
import { configVersionName, inWords } from '../ui/words';
import { type Alternatives, dimensionNames, skillModes, useMatrixResources } from './matrix';

type Settings = NonNullable<MatrixRequest['settings']>;
const props = defineProps<{ projectId: string; initial: Settings | undefined }>();
const settings = defineModel<Alternatives>({ required: true });
const shape = harnessSettingsSchema.shape;
const { skills, seeds } = useMatrixResources(props.projectId);
const numeric = [
  'temperature',
  'maxOutputTokens',
  'timeoutSeconds',
  'stepBudget',
  'tokenBudget',
] as const;
const text = ref<Record<string, string>>(
  Object.fromEntries(
    numeric.map((d) => [d, props.initial?.[d]?.map((v) => v ?? 'default').join(', ') ?? '']),
  ),
);
function update(key: (typeof numeric)[number], event: Event) {
  if (!(event.target instanceof HTMLInputElement)) return;
  const value = event.target.value;
  text.value[key] = value;
  const values = value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((v) => (v.toLowerCase() === 'default' ? null : Number(v)));
  // Keep malformed input visible. The request schema rejects it before preview.
  settings.value = { ...settings.value, [key]: values };
}
function toggle<T>(list: T[], item: T) {
  if (list.includes(item)) list.splice(list.indexOf(item), 1);
  else list.push(item);
}
const numbers = computed(() =>
  numeric.map((key) => {
    const invalid = settings.value[key].some((v) =>
      v === null ? key === 'stepBudget' || key === 'tokenBudget' : !Number.isFinite(v),
    );
    return { key, error: invalid ? 'Enter numbers separated by commas.' : undefined };
  }),
);
const open = Object.values(props.initial ?? {}).some((list) => list?.length);
const otherSeeds = computed(() =>
  settings.value.seedMemoryVersionId.filter(
    (id) => id && !seeds.data.value?.some((s) => s.versionId === id),
  ),
);
</script>
<template>
  <details :open="open">
    <summary>Settings to vary</summary>
    <div class="stack">
      <p class="muted">
        Leave a setting empty to keep each saved value. Every choice combines with every other
        setting.
      </p>
      <div class="fields">
        <FormField
          v-for="{ key, error } in numbers"
          :key="key"
          v-slot="{ field }"
          :label="dimensionNames[key]"
          :error
        >
          <input
            v-bind="field"
            :value="text[key]"
            autocomplete="off"
            @input="update(key, $event)"
          />
        </FormField>
      </div>
      <p class="muted">
        Separate numbers with commas. Use “default” to inherit temperature and max output tokens
        from the model or timeout from the proxy.
      </p>
      <div class="field" role="group" aria-label="Thinking effort">
        <span class="label">Thinking effort</span>
        <div class="toolbar">
          <CheckOption
            v-for="effort in [null, ...thinkingEfforts]"
            :key="effort ?? 'default'"
            v-model="settings.thinkingEffort"
            :name="
              effort === 'none'
                ? 'No thinking'
                : effort === 'xhigh'
                  ? 'Extra high'
                  : inWords(effort ?? 'Model default')
            "
            :value="effort"
          />
        </div>
      </div>
      <div class="field" role="group" aria-label="Memory mode">
        <span class="label">Memory mode</span>
        <div class="toolbar">
          <CheckOption
            v-for="mode in shape.memoryMode.options"
            :key="mode"
            v-model="settings.memoryMode"
            :name="memoryModes[mode]"
            :value="mode"
          />
        </div>
      </div>
      <div class="field" role="group" aria-label="Seed memory">
        <span class="label">Seed memory</span>
        <ErrorNote v-if="seeds.failure.value" what="Seeds" :retry="seeds.retry.value">{{
          seeds.failure.value
        }}</ErrorNote>
        <div class="toolbar">
          <CheckOption v-model="settings.seedMemoryVersionId" name="No seed" :value="null" />
          <CheckOption
            v-for="s in seeds.data.value"
            :key="s.versionId"
            v-model="settings.seedMemoryVersionId"
            :name="configVersionName(s)"
            :value="s.versionId"
          />
          <CheckOption
            v-for="id in otherSeeds"
            :key="id ?? ''"
            v-model="settings.seedMemoryVersionId"
            :name="'Unavailable seed ' + id?.slice(0, 8)"
            :value="id"
          />
        </div>
      </div>
      <div class="field" role="group" aria-label="Skill mode">
        <span class="label">Skill mode</span>
        <div class="toolbar">
          <CheckOption
            v-for="mode in shape.skills.options"
            :key="mode"
            v-model="settings.skills"
            :name="skillModes[mode]"
            :value="mode"
          />
        </div>
      </div>
      <h3>Skill combinations</h3>
      <p class="muted">
        Each row is one choice. Leave it unchecked for no selected skills. Use a separate row for
        each combination.
      </p>
      <ErrorNote v-if="skills.failure.value" what="Skills" :retry="skills.retry.value">{{
        skills.failure.value
      }}</ErrorNote>
      <div
        v-for="(combination, i) in settings.skillVersionIds"
        :key="i"
        role="group"
        :aria-label="'Skill combination ' + String(i + 1)"
        class="toolbar"
      >
        <b>{{ i + 1 }}. {{ combination.length ? '' : 'None' }}</b>
        <CheckOption
          v-for="skill in skills.data.value"
          :key="skill.versionId"
          :checked="combination.includes(skill.versionId)"
          :name="configVersionName(skill)"
          @change="toggle(combination, skill.versionId)"
        />
        <CheckOption
          v-for="id in combination.filter(
            (id) => !skills.data.value?.some((s) => s.versionId === id),
          )"
          :key="id"
          :checked="true"
          :name="'Unavailable skill ' + id.slice(0, 8)"
          @change="toggle(combination, id)"
        />
        <button class="link" type="button" @click="settings.skillVersionIds.splice(i, 1)">
          Remove combination
        </button>
      </div>
      <div>
        <button type="button" class="button" @click="settings.skillVersionIds.push([])">
          Add skill combination
        </button>
      </div>
      <h3>Tool sets</h3>
      <div
        v-for="(tools, i) in settings.tools"
        :key="i"
        class="toolbar"
        role="group"
        :aria-label="'Tool set ' + String(i + 1)"
      >
        <b>{{ i + 1 }}. {{ tools === null ? 'Harness defaults' : tools.length ? '' : 'None' }}</b>
        <template v-if="tools !== null">
          <CheckOption
            v-for="tool in shape.tools.unwrap().element.options"
            :key="tool"
            :name="inWords(tool)"
            :checked="tools.includes(tool)"
            @change="toggle(tools, tool)"
          />
        </template>
        <button class="link" type="button" @click="settings.tools.splice(i, 1)">
          Remove tool set
        </button>
      </div>
      <div class="toolbar">
        <button type="button" class="button" @click="settings.tools.push([])">Add tool set</button>
        <button
          type="button"
          class="button"
          :disabled="settings.tools.includes(null)"
          @click="settings.tools.push(null)"
        >
          Add harness defaults
        </button>
      </div>
      <h3>Instructions</h3>
      <FormField
        v-for="(_, i) in settings.instructions"
        :key="i"
        :label="'Instructions ' + String(i + 1)"
        hint="An empty text clears the instructions for this choice."
      >
        <template #default="{ field }">
          <textarea v-bind="field" v-model="settings.instructions[i]" rows="2" />
        </template>
        <template #action
          ><button type="button" class="link" @click="settings.instructions.splice(i, 1)">
            Remove instructions
          </button></template
        >
      </FormField>
      <div>
        <button type="button" class="button" @click="settings.instructions.push('')">
          Add instructions
        </button>
      </div>
    </div>
  </details>
</template>
<style scoped>
.fields {
  --field-width: 150px;
}
summary {
  cursor: pointer;
}
.stack {
  margin-top: 10px;
}
.toolbar {
  gap: 6px;
}
</style>
