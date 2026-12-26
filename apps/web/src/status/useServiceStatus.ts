import { statusSchema, type DependencyStatus, type Status } from '@goblet/api/status';
import { useQuery } from '@tanstack/vue-query';
import { computed, type ComputedRef } from 'vue';

export type ServiceState = 'checking' | 'reachable' | 'not-reachable' | 'unknown';

export interface ServiceStatus {
  name: 'api' | DependencyStatus['name'];
  state: ServiceState;
}

const CHECK_EVERY_MS = 5_000;
const ANSWER_LIMIT_MS = 5_000;
const dependencies = ['postgresql', 'redis', 'grading-service'] as const;

async function readStatus(): Promise<Status> {
  const response = await fetch('/api/status', { signal: AbortSignal.timeout(ANSWER_LIMIT_MS) });
  if (!response.ok) throw new Error(`The API answered ${String(response.status)}`);
  return statusSchema.parse(await response.json());
}

/** The state of the API and of everything it depends on, checked again every few seconds. */
export function useServiceStatus(): ComputedRef<ServiceStatus[]> {
  const { data, status } = useQuery({
    queryKey: ['status'],
    queryFn: readStatus,
    refetchInterval: CHECK_EVERY_MS,
    // The next check is the retry, and a check is never put off because the browser is offline.
    retry: false,
    networkMode: 'always',
  });

  return computed(() => {
    const all = (api: ServiceState, others: (name: DependencyStatus['name']) => ServiceState) => [
      { name: 'api' as const, state: api },
      ...dependencies.map((name) => ({ name, state: others(name) })),
    ];

    if (status.value === 'pending') return all('checking', () => 'checking');
    // Only the API can say how the others are, so an older answer is not shown as current.
    if (status.value === 'error') return all('not-reachable', () => 'unknown');
    return all('reachable', (name) => {
      const dependency = data.value?.dependencies.find((one) => one.name === name);
      if (!dependency) return 'unknown';
      return dependency.reachable ? 'reachable' : 'not-reachable';
    });
  });
}
