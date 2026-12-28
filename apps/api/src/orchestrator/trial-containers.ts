import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import type { TestRun, UnitTests, OutputFile } from '@goblet/contracts';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  parseTrialOutput,
  type StartingFile,
  type StepDecision,
  type TrialOutput,
  type TrialSpec,
} from '@goblet/contracts';
import { extract, pack } from 'tar-stream';
import { z } from 'zod';
import type { AttemptLimits } from './attempt-limits.js';
import { readStdoutLines } from './docker-logs.js';
import { callInternal, PlatformFault } from './internal-call.js';
import { ORCHESTRATOR_SETTINGS, type OrchestratorSettings } from './orchestrator-settings.js';
import { findChanges, type Changes } from './workspace-changes.js';

/** The Docker API version every call names, so that a newer Docker answers in the same form. */
const API = '/v1.44';
/** Where the runner reads the trial spec and leaves the trial output (docs/design/design-document.md#adapter-interfaces). */
const HOME = '/home/agent';
const SPEC_FILE = 'trial-spec.json';
const OUTPUT_FILE = 'trial-output.json';
const WORKSPACE = '/workspace';
/** The name a trial's container finds the model gateway by. */
export const GATEWAY_ADDRESS = 'http://gateway:3000/v1';
/** The name it finds the egress proxy by, when its network policy lets it go further. */
const EGRESS_PROXY_ADDRESS = 'http://egress-proxy:3128';
/** The settings programs read to find a proxy. Each is read in both cases. */
const PROXY_SETTINGS = Object.entries({
  HTTP_PROXY: EGRESS_PROXY_ADDRESS,
  HTTPS_PROXY: EGRESS_PROXY_ADDRESS,
  // A model call goes straight to the model gateway.
  NO_PROXY: `${new URL(GATEWAY_ADDRESS).hostname},localhost,127.0.0.1`,
}).flatMap(([name, value]) => [`${name}=${value}`, `${name.toLowerCase()}=${value}`]);
/** The runner keeps what an output carries far below this. */
const LARGEST_OUTPUT = 100_000_000;
/** Time enough to read a workspace that fills the disk limit. */
const WORKSPACE_READ_LIMIT_MS = 5 * 60_000;

const PLATFORM_LABEL = 'goblet.platform';
const ATTEMPT_LABEL = 'goblet.attempt';
/** On the network of an attempt that the egress proxy joins. */
const EGRESS_LABEL = 'goblet.egress';

const containerAnswer = z.object({
  State: z.object({
    Status: z.string(),
    Running: z.boolean(),
    ExitCode: z.number(),
    OOMKilled: z.boolean(),
    StartedAt: z.string(),
    FinishedAt: z.string(),
  }),
  Mounts: z.array(z.object({ Type: z.string(), Name: z.string().optional() })),
});
const networkAnswer = z.object({
  Labels: z.record(z.string(), z.string()).nullable(),
  IPAM: z.object({ Config: z.tuple([z.object({ Subnet: z.string() })], z.unknown()) }),
});
const labelled = z.array(z.object({ Labels: z.record(z.string(), z.string()).nullable() }));
const volumesAnswer = z.object({
  Volumes: z
    .array(z.object({ Name: z.string(), UsageData: z.object({ Size: z.number() }).nullish() }))
    .nullable(),
});

/** A trial's container that has been started. */
export interface ContainerState {
  running: boolean;
  startedAt: number;
  /** Now, while it runs. */
  endedAt: number;
  exitCode: number;
  /** Whether the kernel killed anything in it for passing the memory limit. */
  outOfMemory: boolean;
  volumes: string[];
}

/**
 * The container and the network of each attempt, and the only code that calls Docker. An attempt's
 * id names both, so whoever knows the id can find them after a restart. Any call can throw a
 * `PlatformFault`.
 */
@Injectable()
export class TrialContainers {
  private readonly logger = new Logger(TrialContainers.name);

  constructor(@Inject(ORCHESTRATOR_SETTINGS) private readonly settings: OrchestratorSettings) {}

  /**
   * Makes the attempt's own network and returns its subnet. The model gateway joins it, and the
   * egress proxy when the attempt may go further.
   */
  async createNetwork(attemptId: string, { egress }: { egress: boolean }): Promise<string> {
    const name = this.nameOf(attemptId);
    await this.expect('POST', '/networks/create', {
      Name: name,
      Internal: true,
      // Without this the machine itself has an address on the network, and through it every port the
      // machine publishes can be reached, the platform's own included.
      Options: { 'com.docker.network.bridge.gateway_mode_ipv4': 'isolated' },
      Labels: { ...this.labels(attemptId), ...(egress && { [EGRESS_LABEL]: 'yes' }) },
    });
    await this.expect('POST', `/networks/${name}/connect`, {
      Container: this.settings.gatewayContainer,
      EndpointConfig: { Aliases: ['gateway'] },
    });
    if (egress) {
      await this.expect('POST', `/networks/${name}/connect`, {
        Container: this.settings.egressProxyContainer,
        EndpointConfig: { Aliases: [new URL(EGRESS_PROXY_ADDRESS).hostname] },
      });
    }
    const answer = await this.expect('GET', `/networks/${name}`);
    return networkAnswer.parse(await answer.json()).IPAM.Config[0].Subnet;
  }

  /** Whether the attempt has a network that was made for the egress proxy to join. */
  async hasEgress(attemptId: string): Promise<boolean> {
    const answer = await this.call('GET', `/networks/${this.nameOf(attemptId)}`);
    if (answer.status === 404) return false;
    const { Labels } = networkAnswer.parse(await (await checked(answer)).json());
    return Labels?.[EGRESS_LABEL] !== undefined;
  }

  /**
   * Starts the runner of an image on the attempt's network, within these limits and with the trial
   * spec copied in. With egress, programs in it are told of the egress proxy in the way they all know.
   */
  async start(
    attemptId: string,
    image: string,
    spec: TrialSpec | null,
    { processors, memoryBytes, diskBytes }: AttemptLimits,
    { egress }: { egress: boolean },
  ): Promise<void> {
    const { processes, runnerImageTag } = this.settings;
    const name = this.nameOf(attemptId);
    await this.expect('POST', `/containers/create?name=${name}`, {
      Image: `${image}:${runnerImageTag}`,
      Env: egress ? PROXY_SETTINGS : spec ? [] : ['CHAT=1'],
      Labels: this.labels(attemptId),
      HostConfig: {
        NetworkMode: name,
        NanoCpus: Math.round(processors * 1e9),
        Memory: memoryBytes,
        // The same as the memory: no swap.
        MemorySwap: memoryBytes,
        PidsLimit: processes,
        // Only the image's two volumes can be written, the harness home and the workspace.
        ReadonlyRootfs: true,
        IpcMode: 'none',
        Ulimits: [
          // One file can never pass the disk limit. `diskUse` watches all of them together.
          { Name: 'fsize', Soft: diskBytes, Hard: diskBytes },
          { Name: 'msgqueue', Soft: 0, Hard: 0 },
          { Name: 'core', Soft: 0, Hard: 0 },
        ],
        CapDrop: ['ALL'],
        SecurityOpt: ['no-new-privileges'],
        // The trace is read back from this log, whatever the machine's own choice is.
        LogConfig: { Type: 'json-file', Config: {} },
      },
    });
    if (spec) await this.nextMessage(attemptId, spec);
    await this.expect('POST', `/containers/${name}/start`);
  }

  async nextMessage(id: string, spec: TrialSpec) {
    await this.expect(
      'PUT',
      `/containers/${this.nameOf(id)}/archive?path=${HOME}`,
      await packFile(SPEC_FILE, JSON.stringify(spec)),
    );
  }

  /** Replaying the decision for N can never release the runner waiting on N+1. */
  async decide(id: string, decision: StepDecision) {
    const name = 'decision-' + String(decision.position) + '.json';
    await this.expect(
      'PUT',
      '/containers/' + this.nameOf(id) + '/archive?path=' + HOME,
      await packFile(name, JSON.stringify(decision)),
    );
  }

  /** Nothing when the attempt has no container, or one that was never started. */
  async find(attemptId: string): Promise<ContainerState | undefined> {
    const answer = await this.call('GET', `/containers/${this.nameOf(attemptId)}/json`);
    if (answer.status === 404) return undefined;
    const { State: state, Mounts: mounts } = containerAnswer.parse(
      await (await checked(answer)).json(),
    );
    if (state.Status === 'created') return undefined;
    return {
      running: state.Running,
      startedAt: Date.parse(state.StartedAt),
      endedAt: state.Running ? Date.now() : Date.parse(state.FinishedAt),
      exitCode: state.ExitCode,
      outOfMemory: state.OOMKilled,
      volumes: mounts.flatMap(({ Type, Name }) => (Type === 'volume' && Name ? [Name] : [])),
    };
  }

  /** The bytes in the container's volumes: the workspace and the harness home. */
  async diskUse({ volumes }: ContainerState): Promise<number> {
    const answer = await this.expect('GET', '/system/df?type=volume');
    const all = volumesAnswer.parse(await answer.json()).Volumes ?? [];
    return all
      .filter(({ Name }) => volumes.includes(Name))
      .reduce((sum, { UsageData }) => sum + Math.max(UsageData?.Size ?? 0, 0), 0);
  }

  /** Every line the container printed so far. With a signal it waits for more until it aborts. */
  async *readLines(attemptId: string, follow?: AbortSignal): AsyncGenerator<string, void> {
    const address = `/containers/${this.nameOf(attemptId)}/logs?stdout=1&follow=${follow ? '1' : '0'}`;
    const { body } = await checked(
      await this.call('GET', address, undefined, follow && { signal: follow }),
    );
    if (body) yield* readStdoutLines(body);
  }

  /** Sends the stop signal, and kills the container when the grace period is over. */
  async stop(attemptId: string): Promise<void> {
    const { stopGraceSeconds } = this.settings;
    const address = `/containers/${this.nameOf(attemptId)}/stop?t=${String(stopGraceSeconds)}`;
    // Docker answers when the container has ended.
    const signal = AbortSignal.timeout((stopGraceSeconds + 30) * 1000);
    await this.expect('POST', address, undefined, { signal });
  }

  async kill(attemptId: string): Promise<void> {
    // 409: it has just ended by itself.
    await checked(await this.call('POST', `/containers/${this.nameOf(attemptId)}/kill`), [409]);
  }

  /** What the runner saved, or null when it saved nothing that can be read. */
  async readOutput(attemptId: string): Promise<TrialOutput | null> {
    const path = `${HOME}/${OUTPUT_FILE}`;
    const address = `/containers/${this.nameOf(attemptId)}/archive?path=${path}`;
    const answer = await this.call('GET', address);
    if (answer.status === 404) return null;
    const { body } = await checked(answer);
    const text = body && (await unpackFile(body, LARGEST_OUTPUT));
    try {
      return text ? parseTrialOutput(JSON.parse(text)) : null;
    } catch {
      return null;
    }
  }

  /**
   * What differs in the workspace of a container that has ended from the files it started with. Null
   * when the agent left more than can be read, which is no fault of the platform.
   */
  async readChanges(attemptId: string, startingFiles: StartingFile[]): Promise<Changes | null> {
    const address = `/containers/${this.nameOf(attemptId)}/archive?path=${WORKSPACE}`;
    const signal = AbortSignal.timeout(WORKSPACE_READ_LIMIT_MS);
    const { body } = await this.expect('GET', address, undefined, { signal });
    if (!body) return null;
    try {
      return await findChanges(body, WORKSPACE, startingFiles);
    } catch (error) {
      this.logger.warn(`Attempt ${attemptId}: its workspace was not read: ${String(error)}`);
      return null;
    }
  }

  /** Removes the container with its volumes. One that is already gone is no error. */
  async remove(attemptId: string): Promise<void> {
    const address = `/containers/${this.nameOf(attemptId)}?force=1&v=1`;
    await checked(await this.call('DELETE', address), [404]);
  }

  /** Removes the network. Do this last: while there is one, `attemptsLeft` names the attempt. */
  async removeNetwork(attemptId: string): Promise<void> {
    const name = this.nameOf(attemptId);
    // Each may have left already, or never have joined. If one is still there, the removal fails.
    for (const Container of [this.settings.gatewayContainer, this.settings.egressProxyContainer]) {
      await this.call('POST', `/networks/${name}/disconnect`, { Container, Force: true });
    }
    await checked(await this.call('DELETE', `/networks/${name}`), [404]);
  }

  /** The attempts that have a container or a network now. */
  async attemptsLeft(): Promise<string[]> {
    const label = `${PLATFORM_LABEL}=${this.settings.platformName}`;
    const filters = encodeURIComponent(JSON.stringify({ label: [label] }));
    const lists = await Promise.all(
      [`/containers/json?all=1&filters=${filters}`, `/networks?filters=${filters}`].map(
        async (address) => labelled.parse(await (await this.expect('GET', address)).json()),
      ),
    );
    return [...new Set(lists.flat().flatMap(({ Labels }) => Labels?.[ATTEMPT_LABEL] ?? []))];
  }

  /** A fresh, offline container for each suite. No trial network or agent volume is reused. */
  async tests(check: UnitTests, files: OutputFile[], limits: AttemptLimits): Promise<TestRun> {
    const id = randomUUID();
    const name = this.nameOf(id);
    const failed = (output: string): TestRun => ({
      name: check.name,
      exit_code: null,
      passed: 0,
      failed: 0,
      output,
    });
    const { memoryBytes, diskBytes, processors, timeLimitSeconds } = limits;
    try {
      await this.expect('POST', '/containers/create?name=' + name, {
        Image: 'test-runner:' + this.settings.runnerImageTag,
        Labels: { [PLATFORM_LABEL]: this.settings.platformName, 'goblet.suite': id },
        HostConfig: {
          NetworkMode: 'none',
          ReadonlyRootfs: true,
          Memory: memoryBytes,
          MemorySwap: memoryBytes,
          NanoCpus: Math.round(processors * 1e9),
          PidsLimit: this.settings.processes,
          IpcMode: 'none',
          CapDrop: ['ALL'],
          SecurityOpt: ['no-new-privileges'],
          Tmpfs: { '/workspace': 'size=' + String(diskBytes) + ',mode=1777' },
          LogConfig: { Type: 'json-file', Config: { 'max-size': '1m', 'max-file': '1' } },
        },
        Env: ['TMPDIR=/workspace', 'HOME=/workspace'],
      });
      const input = JSON.stringify({
        files: [...files, ...check.test_files],
        command: check.command,
      });
      await this.expect(
        'PUT',
        '/containers/' + name + '/archive?path=/input',
        await packFile('check.json', input),
      );
      await this.expect('POST', '/containers/' + name + '/start');
      const deadline = Date.now() + timeLimitSeconds * 1000;
      for (;;) {
        const state = await this.find(id);
        if (!state || state.outOfMemory) return failed('Test container could not run.');
        if (!state.running) {
          let output = '';
          for await (const line of this.readLines(id))
            output = (output + line + '\n').slice(-64000);
          const count = (kind: string) =>
            Number(new RegExp('(\\d+) ' + kind).exec(output)?.[1] ?? 0);
          return {
            name: check.name,
            exit_code: [0, 1].includes(state.exitCode) ? state.exitCode : null,
            output,
            passed: count('passed'),
            failed: count('failed'),
          };
        }
        if (Date.now() >= deadline) return failed('Test command exceeded the time limit.');
        await setTimeout(200);
      }
    } catch {
      return failed('Test command could not start.');
    } finally {
      await this.remove(id);
    }
  }

  async removeSuites() {
    const filters = encodeURIComponent(
      JSON.stringify({
        label: [PLATFORM_LABEL + '=' + this.settings.platformName, 'goblet.suite'],
      }),
    );
    const response = await this.expect('GET', '/containers/json?all=1&filters=' + filters);
    for (const { Labels } of labelled.parse(await response.json())) {
      const id = Labels?.['goblet.suite'];
      if (id && z.uuid().safeParse(id).success) await this.remove(id);
    }
  }

  private nameOf(attemptId: string): string {
    // The Docker proxy lets the orchestrator touch only names of this form (compose.yaml).
    return `${this.settings.platformName}-trial-${attemptId}`;
  }

  private labels(attemptId: string): Record<string, string> {
    return { [PLATFORM_LABEL]: this.settings.platformName, [ATTEMPT_LABEL]: attemptId };
  }

  private async expect(
    method: string,
    path: string,
    body?: object,
    init?: RequestInit,
  ): Promise<Response> {
    return checked(await this.call(method, path, body, init));
  }

  private async call(
    method: string,
    path: string,
    body?: object,
    init?: RequestInit,
  ): Promise<Response> {
    const isTar = body instanceof Uint8Array;
    return callInternal('Docker', `${this.settings.dockerProxyUrl}${API}${path}`, {
      method,
      ...(body && {
        headers: { 'content-type': isTar ? 'application/x-tar' : 'application/json' },
        body: isTar ? new Uint8Array(body) : JSON.stringify(body),
      }),
      ...init,
    });
  }
}

/** Refuses an answer that is an error, unless its status is one of these. */
async function checked(answer: Response, allowed: number[] = []): Promise<Response> {
  if (answer.ok || answer.status === 304 || allowed.includes(answer.status)) return answer;
  const text = await answer.text();
  let message = text.trim();
  try {
    message = z.object({ message: z.string() }).parse(JSON.parse(text)).message;
  } catch {
    // The proxy in front of Docker answers in plain text.
  }
  throw new PlatformFault(`Docker refused: ${message}`);
}

async function packFile(name: string, content: string): Promise<Uint8Array> {
  const archive = pack();
  archive.entry({ name }, content);
  archive.finalize();
  const parts: Uint8Array[] = [];
  for await (const part of archive) parts.push(z.instanceof(Uint8Array).parse(part));
  return Buffer.concat(parts);
}

/** The text of the one file in an archive, or nothing when it is not a file, or too large. */
async function unpackFile(
  stream: ReadableStream<Uint8Array>,
  largest: number,
): Promise<string | undefined> {
  const chunks: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of stream) {
    length += chunk.length;
    if (length > largest) return undefined;
    chunks.push(chunk);
  }
  const archive = extract();
  archive.end(Buffer.concat(chunks));
  for await (const entry of archive) {
    if (entry.header.type !== 'file') return undefined;
    const parts: Uint8Array[] = [];
    for await (const part of entry) parts.push(z.instanceof(Uint8Array).parse(part));
    return Buffer.concat(parts).toString('utf8');
  }
  return undefined;
}
