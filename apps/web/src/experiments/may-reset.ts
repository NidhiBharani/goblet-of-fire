import { inject, ref, type InjectionKey, type Ref } from 'vue';

/** Whether the plan here can still be changed, so that a setting can be put back. Not on a locked plan or in another person's draft. */
export const mayReset: InjectionKey<Ref<boolean>> = Symbol('mayReset');

export const useMayReset = () => inject(mayReset, () => ref(true), true);
