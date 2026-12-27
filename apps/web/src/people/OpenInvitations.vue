<script setup lang="ts">
import { computed } from 'vue';
import { z } from 'zod';
import { invitation, issuedInvitation } from '../access/answers';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import { showMoment } from '../experiments/show-moment';
import ActionNote from '../ui/ActionNote.vue';
import PersonName from '../ui/PersonName.vue';
import StateBadge from '../ui/StateBadge.vue';

/** Rows for people who were invited and have no account yet, for the table of members. */
defineProps<{ names: Record<string, string> }>();
const emit = defineEmits<{ sent: [invitation: { email: string; link: string }] }>();
const { data, failure: loadError, readAgain } = useAnswer(() => '/invitations', invitation.array());
const { run, busy, notice, failure } = useAction();
const open = computed(
  () => data.value?.filter(({ state }) => state === 'sent' || state === 'expired') ?? [],
);

function sendAgain({ id, email }: { id: string; email: string }) {
  return run(async () => {
    const { link } = await callApi('POST', '/invitations/' + id + '/send-again', {
      answer: issuedInvitation,
    });
    emit('sent', { email, link });
    await readAgain();
  });
}
function cancel(id: string) {
  return run(async () => {
    await callApi('DELETE', '/invitations/' + id, { answer: z.undefined() });
    await readAgain();
    return 'Invitation cancelled.';
  });
}
</script>

<template>
  <tbody v-if="open.length || loadError || failure || notice">
    <tr v-for="entry in open" :key="entry.id">
      <th scope="row"><PersonName :name="entry.email" /></th>
      <td>
        {{ names[entry.role] ?? 'Custom role' }}
        <p v-if="entry.project" class="muted">{{ entry.project }}</p>
      </td>
      <td>
        <StateBadge v-if="entry.state === 'sent'" tone="neutral" sign="waiting">Invited</StateBadge>
        <StateBadge v-else tone="warn">Invitation expired</StateBadge>
        <p class="muted">
          {{ entry.state === 'sent' ? 'Until' : 'Since' }} {{ showMoment(entry.expiresAt) }}
        </p>
      </td>
      <td>
        <div class="page-actions">
          <button class="link" :disabled="busy" @click="sendAgain(entry)">Send again</button>
          <button class="link" :disabled="busy" @click="cancel(entry.id)">Cancel</button>
        </div>
      </td>
    </tr>
    <tr v-if="loadError || failure || notice">
      <td colspan="4"><ActionNote :failure="loadError || failure" :notice="notice" /></td>
    </tr>
  </tbody>
</template>
