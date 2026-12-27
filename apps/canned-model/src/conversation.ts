import { z } from 'zod';
import { DEFAULT_SCRIPT } from './scripts.js';

const textPart = z.object({ type: z.literal('text'), text: z.string() });

const message = z.object({
  role: z.string(),
  content: z
    .union([z.string(), z.array(z.union([textPart, z.object({ type: z.string() })]))])
    .nullish(),
});

/** The part of an OpenAI chat request the canned model reads. It ignores the rest. */
export const chatRequest = z.object({
  model: z.string(),
  messages: z.array(message).nonempty(),
  tools: z.array(z.object({ function: z.object({ name: z.string() }) })).nullish(),
  stream: z.boolean().nullish(),
  stream_options: z.object({ include_usage: z.boolean().nullish() }).nullish(),
});

type Message = z.infer<typeof message>;

/** The marker that names a script: `[canned-model: NAME]`. README.md documents it as a contract. */
const marker = /\[canned-model:([^\]]*)\]/;

/**
 * Finds which script a conversation follows and how many of its replies have been given. Both come
 * from the conversation itself, which every call carries whole, so sessions cannot mix.
 */
export function readConversation(messages: Message[]): { script: string; repliesGiven: number } {
  let script = DEFAULT_SCRIPT;
  let start = 0;
  for (const [index, { role, content }] of messages.entries()) {
    const name = role === 'user' && marker.exec(textOf(content))?.[1];
    if (typeof name !== 'string') continue;
    script = name.trim();
    start = index;
    break;
  }
  const repliesGiven = messages.slice(start).filter(({ role }) => role === 'assistant').length;
  return { script, repliesGiven };
}

export function textOf(content: Message['content']): string {
  if (!content) return '';
  if (typeof content === 'string') return content;
  return content.map((part) => ('text' in part ? part.text : '')).join('\n');
}
