import { expect } from '@playwright/test';
import { publishedAddress } from './compose.js';
// Mailpit is private to the test platform. Follow the path on its dynamically published web port.
export async function mailText(address: string, subject: string) {
  const inbox = publishedAddress('mailpit', '8025') + '/api/v1/';
  let id = '';
  await expect
    .poll(async () => {
      const list: unknown = await (await fetch(inbox + 'messages?limit=200')).json();
      if (
        !list ||
        typeof list !== 'object' ||
        !('messages' in list) ||
        !Array.isArray(list.messages)
      )
        return false;
      const messages: unknown[] = list.messages;
      for (const row of messages) {
        if (
          row &&
          typeof row === 'object' &&
          'Subject' in row &&
          row.Subject === subject &&
          'To' in row &&
          JSON.stringify(row.To).includes(address) &&
          'ID' in row &&
          typeof row.ID === 'string'
        ) {
          id = row.ID;
          return true;
        }
      }
      return false;
    })
    .toBe(true);
  const mail: unknown = await (await fetch(inbox + 'message/' + id)).json();
  if (!mail || typeof mail !== 'object' || !('Text' in mail) || typeof mail.Text !== 'string')
    throw new Error('Missing email body');
  return mail.Text;
}
