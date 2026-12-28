<script setup lang="ts">
import type { RoleAnswer } from '@goblet/api/platform';
import { ref } from 'vue';
import { z } from 'zod';
import { invitation, issuedInvitation, roleHints } from '../access/answers';
import { useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import ActionNote from '../ui/ActionNote.vue';
import AppCard from '../ui/AppCard.vue';
import FormField from '../ui/FormField.vue';

const props = defineProps<{ projectId: string; roles: RoleAnswer[] }>();
/** An invitation with its link, or a role given to someone who already has an account. */
const emit = defineEmits<{ sent: [invitation: { email: string; link: string }]; added: [] }>();
const session = useSession();
const project = ref(props.projectId);
const hints: Record<string, string> = roleHints;
const role = ref<string>('author');
const email = ref('');
const { readAgain } = useAnswer(() => '/invitations', invitation.array());
const { run, busy, notice, failure } = useAction();

function send() {
  return run(async () => {
    const access =
      role.value === 'admin' ? { admin: true } : { projectId: project.value, role: role.value };
    const result = await callApi('POST', '/invitations', {
      body: { email: email.value, ...access },
      answer: issuedInvitation.or(z.object({ outcome: z.literal('role_added') })),
    });
    const to = email.value;
    email.value = '';
    if ('outcome' in result) {
      emit('added');
      return 'Role added to the existing account.';
    }
    emit('sent', { email: to, link: result.link });
    await readAgain();
  });
}
</script>

<template>
  <AppCard title="Invite member">
    <form class="stack" @submit.prevent="send">
      <FormField v-slot="{ field }" label="Email">
        <input v-bind="field" v-model="email" type="email" required />
      </FormField>
      <FormField v-slot="{ field }" label="Role" :hint="hints[role]">
        <select v-bind="field" v-model="role" :disabled="!roles.length">
          <option v-for="{ id: key, name } in roles" :key="key" :value="key">
            {{ name }}
          </option>
          <option value="admin">Admin, everywhere</option>
        </select>
      </FormField>
      <FormField
        v-if="role !== 'admin' && session && session.projects.length > 1"
        v-slot="{ field }"
        label="Invitation project"
      >
        <select v-bind="field" v-model="project" required>
          <option
            v-for="entry in session.projects.filter((p) => !p.demo)"
            :key="entry.id"
            :value="entry.id"
          >
            {{ entry.name }}
          </option>
        </select>
      </FormField>
      <ActionNote :failure="failure" :notice="notice" />
      <button class="button" :disabled="busy || !roles.length">Send invitation</button>
    </form>
  </AppCard>
</template>
