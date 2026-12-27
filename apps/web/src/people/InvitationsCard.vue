<script setup lang="ts">
import { builtInProjectRole } from '@goblet/api/account';
import { ref } from 'vue';
import { z } from 'zod';
import { invitation, roles } from '../access/answers';
import { useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';

const props = defineProps<{ projectId: string }>();
const emit = defineEmits<{ changed: [] }>();
const session = useSession();
const project = ref(props.projectId);
const role = ref<keyof typeof roles>('author');
const email = ref('');
const issued = z.object({ id: z.guid(), link: z.url() });
const latest = ref<z.infer<typeof issued>>();
const { data, failure: loadError, readAgain } = useAnswer(() => '/invitations', invitation.array());
const { run, busy, notice, failure } = useAction();

function send(id?: string) {
  return run(async () => {
    latest.value = undefined;
    if (id)
      latest.value = await callApi('POST', '/invitations/' + id + '/send-again', {
        answer: issued,
      });
    else {
      const access =
        role.value === 'admin' ? { admin: true } : { projectId: project.value, role: role.value };
      const result = await callApi('POST', '/invitations', {
        body: { email: email.value, ...access },
        answer: issued.or(z.object({ outcome: z.literal('role_added') })),
      });
      email.value = '';
      if ('outcome' in result) {
        emit('changed');
        return 'Role added to the existing account.';
      }
      latest.value = result;
    }
    await readAgain();
    return 'Invitation queued. Copy the link now if needed.';
  });
}
function cancel(id: string) {
  return run(async () => {
    await callApi('DELETE', '/invitations/' + id, { answer: z.undefined() });
    if (latest.value?.id === id) latest.value = undefined;
    await readAgain();
    return 'Invitation cancelled.';
  });
}
function copy(link: string) {
  return run(async () => {
    try {
      await navigator.clipboard.writeText(link);
      return 'Link copied.';
    } catch {
      return 'Select the invitation link and copy it manually.';
    }
  });
}
</script>
<template>
  <section class="card stack">
    <h2>Invite member</h2>
    <form class="stack" @submit.prevent="send()">
      <label class="field">Email<input v-model="email" type="email" required /></label>
      <label class="stack"
        >Role<select v-model="role" class="input">
          <option v-for="key in builtInProjectRole.options" :key="key" :value="key">
            {{ roles[key] }}
          </option>
          <option value="admin">Admin, everywhere</option>
        </select></label
      >
      <label v-if="role !== 'admin'" class="stack"
        >Invitation project<select v-model="project" class="input" required>
          <option v-for="entry in session?.projects" :key="entry.id" :value="entry.id">
            {{ entry.name }}
          </option>
        </select></label
      >
      <button class="button primary" :disabled="busy">Send invitation</button>
    </form>
    <ErrorNote v-if="failure || loadError">{{ failure || loadError }}</ErrorNote>
    <p v-if="notice" role="status">{{ notice }}</p>
    <div v-if="latest" class="stack">
      <input aria-label="Invitation link" class="input" readonly :value="latest.link" />
      <button class="button" @click="copy(latest.link)">Copy link</button>
    </div>
    <h2>Invitations</h2>
    <article v-for="entry in data" :key="entry.id" class="stack">
      <p>{{ entry.email }} · {{ roles[entry.role] }} · {{ entry.project ?? 'All projects' }}</p>
      <p>{{ entry.state }} · Link expiry {{ new Date(entry.expiresAt).toLocaleString() }}</p>
      <div v-if="entry.state === 'sent' || entry.state === 'expired'" class="page-actions">
        <button class="button" :disabled="busy" @click="send(entry.id)">Send again</button>
        <button class="button" :disabled="busy" @click="cancel(entry.id)">Cancel</button>
      </div>
    </article>
  </section>
</template>
