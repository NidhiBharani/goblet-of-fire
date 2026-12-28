import {
  BadGatewayException,
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import type { Setting } from '../capabilities/capabilities.schema.js';
import { thinkingEfforts } from '../configs/config.schema.js';
import { Database } from '../database/database.js';
import { toJsonList } from '../database/to-json.js';
import { admitSpend } from '../experiments/project-budget.js';
import { type CapabilityTest as Stored } from '../generated/prisma/client.js';
import {
  approveCapabilitiesSchema,
  capabilityTestSchema,
  testModelSchema,
  type ApproveCapabilities,
  type CapabilityEstimate,
  type CapabilityResult,
  type ModelContent,
  type TestModel,
} from './models.schema.js';
import { PlatformCalls } from './platform-calls.js';
import { reported } from './proxy-link.js';
import {
  addVersion,
  checkedContent,
  describeVersion,
  lockedModel,
  withVersion,
} from './versions.js';

const source = 'https://docs.litellm.ai/docs/completion/function_call';
const reasoningSource = 'https://docs.litellm.ai/docs/reasoning_content';
const tools = [
  {
    type: 'function',
    function: {
      name: 'confirm',
      description: 'Confirm the request',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
];
const response = z.object({
  choices: z.array(
    z.object({
      finish_reason: z.enum(['stop', 'tool_calls']),
      message: z.object({
        refusal: z.string().nullish(),
        content: z.string().nullish(),
        tool_calls: z.array(z.object({ function: z.object({ name: z.string() }) })).nullish(),
      }),
    }),
  ),
});
const describe = (test: Stored) =>
  capabilityTestSchema.parse({ ...test, testedAt: test.testedAt.toISOString() });
function levels(content: ModelContent) {
  const values = content.capabilities.settings.thinking_effort?.values;
  return [...new Set(values?.length ? values : thinkingEfforts)];
}
const outputTokens = 64;
const address = 'model-entries/:id/capability-tests';
@Controller()
export class CapabilityTestsController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(PlatformCalls) private readonly calls: PlatformCalls,
  ) {}
  private async entry(id: string) {
    const model = await this.db.modelEntry.findUnique({ where: { id }, include: withVersion });
    if (!model?.currentVersion) throw new NotFoundException();
    return {
      version: describeVersion(model.currentVersion),
      report: model.reported ? reported.parse(model.reported) : null,
    };
  }
  @Get(address + '/estimate')
  @Needs('model.manage')
  async estimate(@Param('id', ParseUUIDPipe) id: string): Promise<CapabilityEstimate> {
    const {
      version: { content },
    } = await this.entry(id);
    const calls = 1 + levels(content).length;
    const { inputPricePerMillion: input, outputPricePerMillion: output } = content;
    // A short question for each effort and one extra tool definition.
    return {
      calls,
      costUsd:
        input === null || output === null
          ? null
          : ((calls * 16 + 64) * input + calls * outputTokens * output) / 1000000,
    };
  }
  @Get(address)
  @Needs('model.manage')
  async list(@Param('id', ParseUUIDPipe) id: string) {
    return (
      await this.db.capabilityTest.findMany({
        where: { version: { modelEntryId: id } },
        orderBy: { testedAt: 'desc' },
      })
    ).map(describe);
  }
  @Post(address)
  @Needs('model.manage')
  async run(
    @Param('id', ParseUUIDPipe) modelEntryId: string,
    @Body({ schema: testModelSchema }) { projectId }: TestModel,
    @CurrentCaller() caller: Caller,
  ) {
    if (!(await this.db.project.findUnique({ where: { id: projectId, archivedAt: null } })))
      throw new BadRequestException('Choose an active project.');
    await admitSpend(this.db, projectId);
    const { version, report } = await this.entry(modelEntryId);
    const { content } = version;
    const settings = content.capabilities.settings;
    const results: CapabilityResult[] = [];
    for (const [setting, limit, stored] of [
      ['context_window', report?.contextWindow, content.contextWindow],
      ['max_output_tokens', report?.maxOutputTokens, content.maxOutputTokens],
    ] as const) {
      if (!limit) continue;
      const matches = stored === limit;
      results.push({
        setting,
        value: limit,
        outcome: matches ? 'as_entry' : 'differs',
        observed: 'LiteLLM reports ' + String(limit),
        correction: matches
          ? null
          : {
              support: 'yes',
              type: 'integer',
              max: limit,
              source: 'https://docs.litellm.ai/docs/proxy/model_info',
            },
      });
    }
    const efforts = levels(content);
    const accepted: string[] = [];
    for (const effort of [null, ...efforts]) {
      const setting = effort === null ? 'tool_calls' : 'thinking_effort';
      const value = effort ?? true;
      const answer = await this.calls
        .callModel({
          modelEntryId,
          projectId,
          purpose: 'model_test',
          request: {
            messages: [
              {
                role: 'user',
                content: effort === null ? 'Call confirm once.' : 'Reply only with OK.',
              },
            ],
            max_tokens: outputTokens,
            ...(effort === null ? { tools } : { reasoning_effort: effort }),
          },
        })
        .catch((error: unknown) => {
          if (error instanceof BadGatewayException) return null;
          throw error;
        });
      const reply = response.safeParse(answer).data?.choices[0]?.message;
      if (!reply || reply.refusal || (!reply.content && !reply.tool_calls?.length)) {
        results.push({
          setting,
          value,
          outcome: 'untested',
          observed: 'No usable reply.',
          correction: null,
        });
        continue;
      }
      if (effort === null) {
        const called = reply.tool_calls?.some((c) => c.function.name === 'confirm') ?? false;
        const support = called ? 'yes' : 'no';
        const matches = settings.tool_calls?.support === support;
        const observed =
          (report?.toolCalls == null
            ? ''
            : 'LiteLLM reports tool calls: ' + String(report.toolCalls) + '. ') +
          (called ? 'Called confirm.' : 'Answered without calling confirm.');
        results.push({
          setting,
          value,
          observed,
          outcome: matches ? 'as_entry' : 'differs',
          correction: matches ? null : { support, type: 'boolean', reason: observed, source },
        });
      } else {
        accepted.push(effort);
        const matches =
          settings.thinking_effort?.support === 'yes' &&
          settings.thinking_effort.values?.includes(effort);
        results.push({
          setting,
          value,
          observed: 'Accepted this effort level.',
          outcome: matches ? 'as_entry' : 'differs',
          correction: null,
        });
      }
    }
    for (const result of results)
      if (result.setting === 'thinking_effort' && result.outcome === 'differs') {
        result.correction = {
          support: 'yes',
          type: 'enum',
          values: [...new Set([...(settings.thinking_effort?.values ?? []), ...accepted])],
          param: 'reasoning_effort',
          source: reasoningSource,
        };
      }
    return describe(
      await this.db.capabilityTest.create({
        data: {
          projectId,
          versionId: version.id,
          testedById: caller.id,
          results: toJsonList(results),
        },
      }),
    );
  }
  @Post('capability-tests/:testId/approve')
  @Needs('model.manage')
  async approve(
    @Param('testId', ParseUUIDPipe) id: string,
    @Body({ schema: approveCapabilitiesSchema }) input: ApproveCapabilities,
    @CurrentCaller() caller: Caller,
  ) {
    return this.db.$transaction(async (tx) => {
      const test = await tx.capabilityTest.findUnique({
        where: { id },
        include: { version: { select: { modelEntryId: true } } },
      });
      if (!test) throw new NotFoundException();
      const model = await lockedModel(tx, test.version.modelEntryId, test.versionId);
      const { content } = describeVersion(model.currentVersion);
      const corrections = new Map<string, Setting>();
      for (const row of describe(test).results)
        if (row.correction) corrections.set(row.setting, row.correction);
      for (const name of input.settings) {
        const correction = corrections.get(name);
        if (!correction) throw new BadRequestException('Select a proposed correction.');
        content.capabilities.settings[name] = correction;
        if (name === 'context_window') content.contextWindow = correction.max ?? null;
        if (name === 'max_output_tokens') content.maxOutputTokens = correction.max ?? null;
      }
      if (model.state === 'discovered')
        await tx.modelEntry.update({ where: { id: model.id }, data: { state: 'draft' } });
      return addVersion(
        tx,
        model,
        checkedContent(content),
        'Approved capability test ' + id,
        caller.id,
      );
    });
  }
}
