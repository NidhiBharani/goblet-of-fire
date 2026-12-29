import { Body, Controller, Inject, Post } from '@nestjs/common';
import { z } from 'zod';
import { linkSchema, upstreamFor, SETTINGS, type Settings, type Upstream } from './settings.js';

const limit = z.int().positive().max(2147483647).nullish().catch(null);
const price = z.number().nonnegative().nullish().catch(null);
const fields = z.object({
  max_input_tokens: limit,
  max_output_tokens: limit,
  input_cost_per_token: price,
  output_cost_per_token: price,
  supports_function_calling: z.boolean().nullish().catch(null),
});
const name = z
  .string()
  .min(1)
  .max(500)
  .refine((text) => !/\p{Cc}/u.test(text));
const list = z.object({ data: z.array(fields.extend({ id: name })) });
const info = z.object({
  data: z.array(
    z.object({
      model_name: name,
      litellm_params: z.object({ model: name.optional() }).optional(),
      model_info: fields.nullish(),
    }),
  ),
});

@Controller('models')
export class DiscoveryController {
  constructor(@Inject(SETTINGS) private readonly settings: Settings) {}

  @Post()
  async discover(@Body() body: unknown) {
    const parsed = z.object({ link: linkSchema.optional() }).safeParse(body);
    if (!parsed.success) return { result: 'wrong_address', models: [] };
    const upstream = upstreamFor(this.settings, parsed.data.link);
    if (upstream.kind === 'not_set') return { result: 'wrong_address', models: [] };
    try {
      const response = await request(upstream, upstream.url + '/models');
      if ([401, 403].includes(response.status)) return { result: 'key_refused', models: [] };
      if (!response.ok) return { result: 'wrong_address', models: [] };
      const { data } = list.parse(await response.json());
      if (!data.length && !this.settings.openAI) return { result: 'no_models', models: [] };
      const details = await modelInfo(upstream);
      const models = data.map((item) => {
        const detail = details.find((row) => row.model_name === item.id);
        const values = { ...item, ...detail?.model_info };
        return {
          name: item.id,
          realModel: detail?.litellm_params?.model ?? null,
          contextWindow: values.max_input_tokens ?? null,
          maxOutputTokens: values.max_output_tokens ?? null,
          inputPricePerMillion: perMillion(values.input_cost_per_token),
          outputPricePerMillion: perMillion(values.output_cost_per_token),
          toolCalls: values.supports_function_calling ?? null,
        };
      });
      // Direct Luna credentials are independent of the LiteLLM catalogue.
      if (this.settings.openAI) {
        const luna = {
          name: 'gpt-6-luna',
          realModel: 'gpt-6-luna',
          contextWindow: 922000,
          maxOutputTokens: 128000,
          inputPricePerMillion: null,
          outputPricePerMillion: null,
          toolCalls: true,
        };
        return { result: 'ok', models: [luna, ...models.filter((m) => m.name !== luna.name)] };
      }
      return { result: 'ok', models };
    } catch {
      return { result: 'wrong_address', models: [] };
    }
  }
}
type Link = Exclude<Upstream, { kind: 'not_set' }>;
function request(link: Link, url: string) {
  return fetch(url, {
    headers: link.kind === 'set' ? { authorization: 'Bearer ' + link.key } : {},
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
}

/** Ordinary keys may read the list without access to model info. */
async function modelInfo(link: Link) {
  try {
    const response = await request(link, link.url.replace(/\/v1$/, '') + '/model/info');
    return response.ok ? info.parse(await response.json()).data : [];
  } catch {
    return [];
  }
}

function perMillion(cost: number | null | undefined) {
  return cost == null ? null : cost * 1_000_000;
}
