import { Controller, Get, Headers, Inject, UnauthorizedException } from '@nestjs/common';

/** The public fields from LiteLLM's model list and model info. A test may change its own list. */
export interface Catalogue {
  key?: string;
  models: {
    model_name: string;
    litellm_params: { model: string };
    model_info: Record<string, number | boolean>;
  }[];
}

export const CATALOGUE = Symbol('CATALOGUE');
export function sampleCatalogue(): Catalogue {
  return {
    models: [
      {
        model_name: 'gpt-6-luna',
        litellm_params: { model: 'gpt-6-luna' },
        model_info: {},
      },
      { model_name: 'mistral-5-nano', litellm_params: { model: 'mistral-5-nano' }, model_info: {} },
      {
        model_name: 'mistral-large-4',
        litellm_params: { model: 'mistral/mistral-large-4' },
        model_info: {
          max_input_tokens: 1048576,
          input_cost_per_token: 0.000002,
          output_cost_per_token: 0.000006,
        },
      },
      {
        model_name: 'acme-large-2',
        litellm_params: { model: 'acme-large-2' },
        model_info: { max_input_tokens: 8192, supports_function_calling: true },
      },
    ],
  };
}

@Controller()
export class ModelsController {
  constructor(@Inject(CATALOGUE) private readonly catalogue: Catalogue) {}

  @Get('v1/models')
  list(@Headers('authorization') authorization?: string) {
    this.check(authorization);
    return {
      object: 'list',
      data: this.catalogue.models.map(({ model_name: id }) => ({ id, object: 'model' })),
    };
  }

  @Get('model/info')
  info(@Headers('authorization') authorization?: string) {
    this.check(authorization);
    return { data: this.catalogue.models };
  }

  private check(authorization?: string) {
    if (this.catalogue.key && authorization !== 'Bearer ' + this.catalogue.key)
      throw new UnauthorizedException();
  }
}
