import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

/** Filters of a list that are kept in the page's address, each by its key. */
export function useQueryFilters() {
  const route = useRoute();
  const router = useRouter();
  // A second filter can change before the navigation for the first has finished.
  const filters = ref(route.query);
  watch(
    () => route.query,
    (value) => {
      filters.value = value;
    },
  );
  return (key: string) =>
    computed({
      get: () => {
        const value = filters.value[key];
        return typeof value === 'string' ? value : '';
      },
      set: (value: string) => {
        const { [key]: previous, ...other } = filters.value;
        if (previous === value) return;
        filters.value = value ? { ...other, [key]: value } : other;
        void router.replace({ query: filters.value });
      },
    });
}
