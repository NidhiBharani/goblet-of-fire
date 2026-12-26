import { statusSchema, type DependencyStatus, type Status } from '@goblet/api/status';
import { useQuery } from '@tanstack/vue-query';
import { computed, type ComputedRef } from 'vue';
import { callApi, Refusal } from '../api/call-api';

export type ServiceState = 'checking' | 'reachable' | 'not-reachable' | 'unknown';

export interface ServiceStatus {
  name: 'api' | DependencyStatus['name'];
  state: ServiceState;
}

const CHECK_EVERY_MS = 5_000;
const ANSWER_LIMIT_MS = 5_000;
const dependencies = ['postgresql', 'redis', 'grading-service'] as const;

function readStatus(): Promise<Status> {
  return callApi('GET', '/status', { answer: statusSchema, limitMs: ANSWER_LIMIT_MS });
}

/** The state of the API and of everything it depends on, checked again every few seconds. */
export function useServiceStatus(): ComputedRef<ServiceStatus[]> {
  const { data, error, status } = useQuery({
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
    if (error.value instanceof Refusal && error.value.notReachable) {
      const { notReachable } = error.value;
      return all('reachable', (name) => (name === notReachable ? 'not-reachable' : 'unknown'));
    }
    if (status.value === 'error') return all('not-reachable', () => 'unknown');
    return all('reachable', (name) => {
      const dependency = data.value?.dependencies.find((one) => one.name === name);
      if (!dependency) return 'unknown';
      return dependency.reachable ? 'reachable' : 'not-reachable';
    });
  });
}
