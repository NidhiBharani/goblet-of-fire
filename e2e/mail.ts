import { expect } from '@playwright/test';
import { z } from 'zod';
import { publishedAddress } from './compose.js';

const inbox = z.object({
  messages: z.array(
    z.object({
      ID: z.string(),
      Subject: z.string(),
      To: z.array(z.object({ Address: z.string() })),
    }),
  ),
});

// Mailpit is private to the test platform. Follow the path on its dynamically published web port.
const inboxAddress = () => publishedAddress('mailpit', '8025') + '/api/v1/';

/** The ids of the emails to exactly this address with this subject, newest first. */
export async function mailIds(address: string, subject: string): Promise<string[]> {
  const response = await fetch(inboxAddress() + 'messages?limit=200');
  const { messages } = inbox.parse(await response.json());
  return messages
    .filter((mail) => mail.Subject === subject && mail.To.some((to) => to.Address === address))
    .map((mail) => mail.ID);
}

/** Waits for an email that is not one of the earlier ones, and returns its text. */
export async function mailText(
  address: string,
  subject: string,
  earlier: string[] = [],
): Promise<string> {
  let id = '';
  await expect
    .poll(async () => {
      const ids = await mailIds(address, subject);
      id = ids.find((found) => !earlier.includes(found)) ?? '';
      return id;
    })
    .not.toBe('');
  const response = await fetch(inboxAddress() + 'message/' + id);
  return z.object({ Text: z.string() }).parse(await response.json()).Text;
}
