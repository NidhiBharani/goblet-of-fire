import { expect } from 'vitest';
import { z } from 'zod';

export async function readMail(url: string, to: string, subject: string, skip = 0) {
  const list = z.object({
    messages: z.array(
      z.object({
        ID: z.string(),
        Subject: z.string(),
        To: z.array(z.object({ Address: z.string() })),
      }),
    ),
  });
  let id = '';
  await expect
    .poll(
      async () => {
        const { messages } = list.parse(
          await (await fetch(url + '/api/v1/messages?limit=200')).json(),
        );
        const found = messages.filter(
          (m) => m.Subject === subject && m.To.some((person) => person.Address === to),
        );
        id = found[0]?.ID ?? '';
        return found.length;
      },
      { timeout: 20000 },
    )
    .toBeGreaterThan(skip);
  const body: unknown = await (await fetch(url + '/api/v1/message/' + id)).json();
  return z.object({ Text: z.string() }).parse(body).Text;
}

export function tokenIn(text: string, path: string) {
  const token = new RegExp('/' + path + '/([\\w-]+)').exec(text)?.[1];
  if (!token) throw new Error('Expected a link for ' + path);
  return token;
}
