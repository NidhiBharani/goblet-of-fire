import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

const usage = z.strictObject({
  prompt_tokens: z.int().nonnegative(),
  completion_tokens: z.int().nonnegative(),
});

const toolCall = z.strictObject({ name: z.string(), arguments: z.record(z.string(), z.json()) });

/** What every reply the model really gives carries, whatever it says. */
const answered = {
  usage,
  /** The visible reasoning that came before it. Left out, the provider returns none. */
  reasoning: z.string().min(1).optional(),
  /** Answer with a rate limit for this long before giving the reply. */
  rate_limited_for_seconds: z.number().positive().optional(),
  /** The model behind the name asked for, as LiteLLM reports it. */
  real_model: z.string().min(1).optional(),
  cost_usd: z.number().nonnegative().optional(),
};

const fault = z.enum([
  'unreachable',
  'silent',
  'cut_off',
  'bad_key',
  'context_limit',
  'against_rules',
]);

const apiError = {
  message: z.string(),
  type: z.string(),
  param: z.string().nullable(),
  code: z.string().nullable(),
};

const reply = z.union([
  z.strictObject({ text: z.string(), ...answered }),
  z.strictObject({
    tool_calls: z.array(toolCall).nonempty(),
    /** What the model says before its calls. */
    text: z.string().optional(),
    ...answered,
  }),
  z.strictObject({ refusal: z.string(), ...answered }),
  z.strictObject({ fault }),
  /** An error spelled out, for a session that takes the canned model for the model gateway. */
  z.strictObject({ error: z.strictObject({ status: z.int().min(400).max(599), ...apiError }) }),
]);

const replies = z.strictObject({
  cycle_identical: z.boolean().optional(),
  forbidden_text: z.array(z.string()).optional(),
  replies: z.array(reply).nonempty(),
  /** Give the last reply again for ever, instead of ending. */
  repeat_last: z.boolean().default(false),
});

const script = replies.extend({
  /** Select a script without putting a test marker in a shipped question. */
  when_user_contains: z.array(z.string().min(1)).nonempty().optional(),
  when_system_contains: z.object({ text: z.string(), then: replies }).optional(),
  forbidden_tools: z.array(z.string()).optional(),
  /** What the models named here say instead. Every other model gets the replies above. */
  by_model: z
    .record(z.string().min(1), replies)
    .default({})
    .transform((models) => new Map(Object.entries(models))),
});

export type Fault = z.infer<typeof fault>;
export type Reply = z.infer<typeof reply>;
export type Script = z.infer<typeof script>;

/** Answers a session that names no script. */
export const DEFAULT_SCRIPT = 'default';

/** Reads every script in the folders. A script's name is its file name without `.json`. */
export function loadScripts(folders: string[]): Map<string, Script> {
  const scripts = new Map<string, Script>();
  for (const folder of folders) {
    for (const file of readdirSync(folder).filter((name) => name.endsWith('.json'))) {
      const path = join(folder, file);
      const name = file.slice(0, -'.json'.length);
      if (scripts.has(name)) throw new Error(`Two scripts are named "${name}". One is ${path}`);
      scripts.set(name, readScript(path));
    }
  }
  if (!scripts.has(DEFAULT_SCRIPT)) {
    throw new Error(`No folder holds the script "${DEFAULT_SCRIPT}"`);
  }
  return scripts;
}

function readScript(path: string): Script {
  try {
    return script.parse(JSON.parse(readFileSync(path, 'utf8')));
  } catch (cause) {
    const reason = cause instanceof z.ZodError ? z.prettifyError(cause) : String(cause);
    throw new Error(`${path} is not a valid script: ${reason}`, { cause });
  }
}
